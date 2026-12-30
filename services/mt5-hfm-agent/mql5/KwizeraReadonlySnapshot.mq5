//+------------------------------------------------------------------+
//| KwizeraReadonlySnapshot.mq5                                      |
//| Read-only HFM Demo: account + quotes + candles + symbol catalog  |
//| NEVER calls OrderSend / PositionClose / trade functions.         |
//| Catalog discovery does NOT mass-SymbolSelect the universe.       |
//+------------------------------------------------------------------+
#property copyright "KWIZERA AI STUDIO"
#property version   "1.51"
#property description "Read-only snapshot + on-demand CopyRates/CopyTicks. No trading."

#include <Trade/AccountInfo.mqh>

// P13-F039 transport contract. Additive envelope over the existing schemas.
#define KWIZERA_EXPERT_VERSION "1.51"
#define KWIZERA_BUILD_ID       "kwz-f040-r1"
#define KWIZERA_CONTRACT       "hfm-snapshot-transport-v1"
#define KWIZERA_PRODUCER       "KwizeraReadonlySnapshot"
#define KWIZERA_TICK_MS        500
#define KWIZERA_SLICE_MS       200      // Candle work budget per timer event
#define KWIZERA_SLICE_SERIES   54       // Hard cap on series per timer event
#define KWIZERA_CANDLE_PERIOD_MAX_MS 6000 // Keeps candle age inside the 15 s LIVE limit
#define KWIZERA_SYNC_GRACE_MS  6000     // Wait for history synchronization
#define KWIZERA_SLOW_COPY_MS   1000
#define KWIZERA_BACKOFF_MS     60000    // Pause after a slow failed acquisition
#define KWIZERA_GEN_LIMIT_MS   60000    // Abandon an overlong generation
#define KWIZERA_MAX_BARS       80       // 108 x 80 bars stays inside the candle bound
#define KWIZERA_QUOTE_MAX      65536
#define KWIZERA_CANDLE_MAX     1500000
#define KWIZERA_RESPONSE_MAX   262144
#define KWIZERA_SYMBOLS        9
#define KWIZERA_TIMEFRAMES     12
#define KWIZERA_SERIES         108

input int SnapshotIntervalSec = 3;     // Quote/account timer (seconds)
input int CandleBars = 64;             // Bars per timeframe (bounded for VPS)
input int CandleEveryN = 2;            // Candle generation period in quote intervals (max 6 s)
input int CatalogBatchSize = 20;       // Symbols per timer tick (catalog)
input int CatalogRefreshSec = 21600;   // Full rediscovery interval (6h)
input int MaxOnDemandBars = 300;       // Hard cap for history request CopyRates
input int MaxOnDemandTicks = 500;      // Hard cap for CopyTicksRange
input int MaxExtraQuoteSymbols = 8;    // Bounded extra SymbolSelect for charts

ulong g_seq = 0;
string g_extraQuotes[];                // STEP 2: bounded chart-context symbols
ulong  g_lastChartTickMsc = 0;

// Catalog discovery state (separate from quote snapshot).
bool   g_catalogRunning = false;
bool   g_catalogComplete = false;
int    g_catalogIndex = 0;
int    g_generalTotal = 0;
int    g_selectedTotal = 0;
int    g_enumerated = 0;
int    g_duplicateCount = 0;
int    g_customCount = 0;
int    g_validCount = 0;
datetime g_catalogStartedAt = 0;
datetime g_catalogCompletedAt = 0;
string g_catalogVersion = "";
string g_seenNames[];   // duplicate detection within current run (bounded)

string JsonEscape(const string s)
  {
   string out = s;
   StringReplace(out, "\\", "\\\\");
   StringReplace(out, "\"", "\\\"");
   StringReplace(out, "\n", "\\n");
   StringReplace(out, "\r", "\\r");
   return out;
  }

string NumOrNull(const double v)
  {
   if(!MathIsValidNumber(v))
      return "null";
   return DoubleToString(v, 8);
  }

string GmtIsoNow()
  {
   return TimeToString(TimeGMT(), TIME_DATE|TIME_SECONDS) + "Z";
  }

bool CatalogRefreshRequested()
  {
   // Agent may drop a request file to force rediscovery without login restart.
   int h = FileOpen("kwizera_catalog_refresh.request", FILE_READ|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(h == INVALID_HANDLE)
      h = FileOpen("kwizera_catalog_refresh.request", FILE_READ|FILE_TXT|FILE_ANSI);
   if(h == INVALID_HANDLE)
      return false;
   FileClose(h);
   FileDelete("kwizera_catalog_refresh.request", FILE_COMMON);
   FileDelete("kwizera_catalog_refresh.request");
   return true;
  }

string ReadTextFile(const string name)
  {
   int h = FileOpen(name, FILE_READ|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(h == INVALID_HANDLE)
      h = FileOpen(name, FILE_READ|FILE_TXT|FILE_ANSI);
   if(h == INVALID_HANDLE)
      return "";
   string out = "";
   while(!FileIsEnding(h))
     {
      string line = FileReadString(h);
      if(StringLen(out) > 0)
         out += "\n";
      out += line;
      if(StringLen(out) > 4096)
         break;
     }
   FileClose(h);
   return out;
  }

// --- P13-F039 publication primitives ---------------------------------
int    g_lock = INVALID_HANDLE;
string g_instance = "";
long   g_instanceStarted = 0;
long   g_publishFailures = 0;
string g_lastPublishError = "";
long   g_lastWriteMs = 0;

string IsoAt(const long t)
  {
   return TimeToString((datetime)t, TIME_DATE|TIME_SECONDS) + "Z";
  }

string Bool(const bool v)
  {
   return v ? "true" : "false";
  }

string StrOrNull(const string v)
  {
   return StringLen(v) > 0 ? "\"" + JsonEscape(v) + "\"" : "null";
  }

bool PublishFailed(const string name, const string why)
  {
   g_publishFailures++;
   g_lastPublishError = why;
   if(g_publishFailures <= 5 || g_publishFailures % 100 == 0)
      Print("KwizeraReadonlySnapshot: publish failed file=", name, " reason=", why, " err=", GetLastError(),
            " total=", g_publishFailures);
   return false;
  }

// One fixed temporary name per publication; readers only ever see a complete file.
bool PublishBytes(const string name, const uchar &bytes[], const int len, const int maxBytes)
  {
   ulong t0 = GetTickCount64();
   if(len <= 0 || len > maxBytes)
      return PublishFailed(name, "PAYLOAD_OUT_OF_BOUNDS");
   string tmp = name + ".tmp";
   int h = FileOpen(tmp, FILE_WRITE|FILE_BIN|FILE_COMMON);
   if(h == INVALID_HANDLE)
      return PublishFailed(name, "TEMP_OPEN_FAILED");
   uint written = FileWriteArray(h, bytes, 0, len);
   FileFlush(h);
   ulong size = FileSize(h);
   FileClose(h);
   if((int)written != len || size != (ulong)len)
     {
      FileDelete(tmp, FILE_COMMON);
      return PublishFailed(name, "SHORT_WRITE");
     }
   if(!FileMove(tmp, FILE_COMMON, name, FILE_COMMON|FILE_REWRITE))
     {
      FileDelete(tmp, FILE_COMMON);
      return PublishFailed(name, "REPLACE_FAILED");
     }
   g_lastWriteMs = (long)(GetTickCount64() - t0);
   return true;
  }

bool PublishText(const string name, const string body, const int maxBytes)
  {
   uchar bytes[];
   int len = StringToCharArray(body, bytes, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   return PublishBytes(name, bytes, len, maxBytes);
  }

int AppendBytes(uchar &buf[], int len, const string text)
  {
   uchar part[];
   int n = StringToCharArray(text, part, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   if(n <= 0)
      return len;
   ArrayResize(buf, len + n, 262144);
   ArrayCopy(buf, part, len, 0, n);
   return len + n;
  }

// body holds the object members without the closing brace.
bool PublishSealed(const string name, uchar &buf[], int len, const int maxBytes)
  {
   uchar key[], digest[];
   ArrayResize(buf, len);
   if(CryptEncode(CRYPT_HASH_SHA256, buf, key, digest) != 32)
      return PublishFailed(name, "CHECKSUM_FAILED");
   string hex = "";
   for(int i = 0; i < 32; i++)
      hex += StringFormat("%02x", digest[i]);
   int total = AppendBytes(buf, len, ",\"integrity\":{\"algorithm\":\"sha256\",\"payloadBytes\":"
                           + IntegerToString(len) + ",\"sha256\":\"" + hex + "\"}}");
   return PublishBytes(name, buf, total, maxBytes);
  }

string ProducerIdentity(const string kind, const string generationId, const string server)
  {
   return "\"contract\":\"" + KWIZERA_CONTRACT + "\","
        + "\"kind\":\"" + kind + "\","
        + "\"producer\":\"" + KWIZERA_PRODUCER + "\","
        + "\"producerVersion\":\"" + KWIZERA_EXPERT_VERSION + "\","
        + "\"buildId\":\"" + KWIZERA_BUILD_ID + "\","
        + "\"compiledAt\":" + IntegerToString((long)__DATETIME__) + ","
        + "\"terminalBuild\":" + IntegerToString(TerminalInfoInteger(TERMINAL_BUILD)) + ","
        + "\"instanceId\":\"" + g_instance + "\","
        + "\"instanceStartedAt\":" + IntegerToString(g_instanceStarted) + ","
        + "\"generationId\":\"" + generationId + "\","
        + "\"provider\":\"HFM_MT5\","
        + "\"brokerServer\":\"" + JsonEscape(server) + "\",";
  }

string BarJson(const MqlRates &r)
  {
   return "{\"time\":" + IntegerToString((long)r.time)
        + ",\"open\":" + NumOrNull(r.open)
        + ",\"high\":" + NumOrNull(r.high)
        + ",\"low\":" + NumOrNull(r.low)
        + ",\"close\":" + NumOrNull(r.close)
        + ",\"tickVolume\":" + IntegerToString((long)r.tick_volume)
        + ",\"realVolume\":" + IntegerToString((long)r.real_volume)
        + ",\"spread\":" + IntegerToString((long)r.spread) + "}";
  }

// Oldest first. Each series is built in its own preallocated string.
string BarsJson(const MqlRates &rates[], const int copied)
  {
   string out;
   StringInit(out, copied * 170 + 16);
   StringAdd(out, "[");
   for(int i = copied - 1; i >= 0; i--)
     {
      if(i != copied - 1)
         StringAdd(out, ",");
      StringAdd(out, BarJson(rates[i]));
     }
   StringAdd(out, "]");
   return out;
  }

bool WriteTextFile(const string name, const string body)
  {
   return PublishText(name, body, KWIZERA_RESPONSE_MAX);
  }

void DeleteRequest(const string name)
  {
   FileDelete(name, FILE_COMMON);
   FileDelete(name);
  }

ENUM_TIMEFRAMES ParseTimeframe(const string tf)
  {
   if(tf == "M1" || tf == "1m") return PERIOD_M1;
   if(tf == "M2" || tf == "2m") return PERIOD_M2;
   if(tf == "M3" || tf == "3m") return PERIOD_M3;
   if(tf == "M5" || tf == "5m") return PERIOD_M5;
   if(tf == "M10" || tf == "10m") return PERIOD_M10;
   if(tf == "M15" || tf == "15m") return PERIOD_M15;
   if(tf == "M20" || tf == "20m") return PERIOD_M20;
   if(tf == "M30" || tf == "30m") return PERIOD_M30;
   if(tf == "H1" || tf == "1h") return PERIOD_H1;
   if(tf == "H2" || tf == "2h") return PERIOD_H2;
   if(tf == "H3" || tf == "3h") return PERIOD_H3;
   if(tf == "H4" || tf == "4h") return PERIOD_H4;
   if(tf == "H6" || tf == "6h") return PERIOD_H6;
   if(tf == "H8" || tf == "8h") return PERIOD_H8;
   if(tf == "H12" || tf == "12h") return PERIOD_H12;
   if(tf == "D1" || tf == "1d") return PERIOD_D1;
   if(tf == "W1" || tf == "1w") return PERIOD_W1;
   if(tf == "MN1" || tf == "1M") return PERIOD_MN1;
   return PERIOD_CURRENT;
  }

string FieldAt(const string line, const int idx)
  {
   string parts[];
   int n = StringSplit(line, '|', parts);
   if(idx < 0 || idx >= n)
      return "";
   return parts[idx];
  }

void ProcessQuoteWatchRequest()
  {
   // Format: one symbol per line, max MaxExtraQuoteSymbols. Clears watch when empty file body.
   string raw = ReadTextFile("kwizera_quote_watch.request");
   if(StringLen(raw) <= 0)
      return;
   DeleteRequest("kwizera_quote_watch.request");
   string lines[];
   int n = StringSplit(raw, '\n', lines);
   ArrayResize(g_extraQuotes, 0);
   int kept = 0;
   for(int i = 0; i < n && kept < MaxExtraQuoteSymbols; i++)
     {
      string sym = lines[i];
      StringTrimLeft(sym);
      StringTrimRight(sym);
      StringReplace(sym, "\r", "");
      if(StringLen(sym) < 2 || StringLen(sym) > 32)
         continue;
      if(!SymbolSelect(sym, true))
         continue;
      ArrayResize(g_extraQuotes, kept + 1);
      g_extraQuotes[kept] = sym;
      kept++;
     }
   WriteTextFile(
      "kwizera_quote_watch.status.json",
      "{\"provider\":\"HFM_MT5\",\"environment\":\"demo\",\"count\":" + IntegerToString(kept)
      + ",\"writtenAt\":\"" + GmtIsoNow() + "\",\"ordersEnabled\":false}"
   );
  }

bool ProcessHistoryRequest()
  {
   // Line: requestId|symbol|timeframe|count|startPos
   // startPos = bar index from present (0 = latest). Expert never executes trades.
   string raw = ReadTextFile("kwizera_history.request");
   if(StringLen(raw) <= 0)
      return false;
   DeleteRequest("kwizera_history.request");
   string line = raw;
   int nl = StringFind(line, "\n");
   if(nl >= 0)
      line = StringSubstr(line, 0, nl);
   StringReplace(line, "\r", "");

   string requestId = FieldAt(line, 0);
   string symbol = FieldAt(line, 1);
   string tfName = FieldAt(line, 2);
   int count = (int)StringToInteger(FieldAt(line, 3));
   int startPos = (int)StringToInteger(FieldAt(line, 4));
   if(StringLen(requestId) < 1)
      requestId = "unknown";
   if(count < 1) count = 1;
   if(count > MaxOnDemandBars) count = MaxOnDemandBars;
   if(startPos < 0) startPos = 0;
   if(startPos > 50000) startPos = 50000;

   ENUM_TIMEFRAMES tf = ParseTimeframe(tfName);
   string err = "";
   int copied = 0;
   string barsJson = "[]";
   bool available = false;
   // Clocks precede acquisition so they never postdate the bars.
   long broker = (long)TimeCurrent();
   long gmt = (long)TimeGMT();

   if(tf == PERIOD_CURRENT)
      err = "UNSUPPORTED_TIMEFRAME";
   else if(StringLen(symbol) < 2 || StringLen(symbol) > 32)
      err = "INVALID_SYMBOL";
   else if(!SymbolSelect(symbol, true))
      err = "SYMBOL_SELECT_FAILED";
   else
     {
      MqlRates rates[];
      ArraySetAsSeries(rates, true);
      copied = CopyRates(symbol, tf, startPos, count, rates);
      if(copied <= 0)
         err = "COPYRATES_EMPTY";
      else
        {
         available = true;
         barsJson = BarsJson(rates, copied);
        }
     }

   bool hasMore = available && (copied >= count);
   string json = "{";
   json += "\"source\":\"mql5_ondemand_copyrates\",";
   json += "\"provider\":\"HFM_MT5\",";
   json += "\"environment\":\"demo\",";
   json += "\"schemaVersion\":1,";
   json += "\"expertVersion\":\"" + KWIZERA_EXPERT_VERSION + "\",";
   json += "\"requestId\":\"" + JsonEscape(requestId) + "\",";
   json += "\"symbol\":\"" + JsonEscape(symbol) + "\",";
   json += "\"timeframe\":\"" + JsonEscape(tfName) + "\",";
   json += "\"requestedCount\":" + IntegerToString(count) + ",";
   json += "\"startPos\":" + IntegerToString(startPos) + ",";
   json += "\"count\":" + IntegerToString(copied > 0 ? copied : 0) + ",";
   json += "\"available\":" + (available ? "true" : "false") + ",";
   json += "\"hasMore\":" + (hasMore ? "true" : "false") + ",";
   json += "\"error\":" + (StringLen(err) > 0 ? ("\"" + JsonEscape(err) + "\"") : "null") + ",";
   json += "\"brokerTime\":" + IntegerToString(broker) + ",";
   json += "\"gmtTime\":" + IntegerToString(gmt) + ",";
   json += "\"retrievedAt\":\"" + IsoAt(gmt) + "\",";
   json += "\"candles\":" + barsJson + ",";
   json += "\"placesOrders\":false,\"mutatesBroker\":false,\"acceptsForExecution\":false";
   json += "}";
   WriteTextFile("kwizera_history.response.json", json);
   return true;
  }

// Milliseconds are decimal on the file wire. Reject garbage before conversion.
bool ParseTickMs(const string raw, long &value)
  {
   int n = StringLen(raw);
   if(n == 0 || n > 14) return false;
   for(int i=0; i<n; ++i)
     {
      ushort c = StringGetCharacter(raw,i);
      if(c < '0' || c > '9') return false;
     }
   value = StringToInteger(raw);
   return true;
  }

bool ProcessTicksRequest()
  {
   // Line: requestId|symbol|count|fromMs|toMs
   // fromMs/toMs = 0 means "latest count ticks via CopyTicks"
   string raw = ReadTextFile("kwizera_ticks.request");
   if(StringLen(raw) <= 0)
      return false;
   DeleteRequest("kwizera_ticks.request");
   string line = raw;
   int nl = StringFind(line, "\n");
   if(nl >= 0)
      line = StringSubstr(line, 0, nl);
   StringReplace(line, "\r", "");

   string requestId = FieldAt(line, 0);
   string symbol = FieldAt(line, 1);
   int count = (int)StringToInteger(FieldAt(line, 2));
   long fromMs=0, toMs=0;
   string fields[];
   bool valid = StringSplit(line,'|',fields)==5 && ParseTickMs(FieldAt(line,3),fromMs) && ParseTickMs(FieldAt(line,4),toMs);
   if(StringLen(requestId)<1) requestId="unknown";
   if(count<1) count=1;
   count = MathMin(count,MathMax(1,MathMin(MaxOnDemandTicks,500)));
   string err = "";
   int copied = 0;
   string ticksJson;
   StringInit(ticksJson, count * 200 + 16);
   StringAdd(ticksJson, "[");
   bool available = false;

   // Both zero explicitly requests latest. A historical page covers at most one M1 bar.
   MqlTick ticks[501];
   if(!valid || (fromMs==0)!=(toMs==0) || toMs<fromMs || toMs-fromMs>60000)
      err = "INVALID_TICK_RANGE";
   else if(StringLen(symbol) < 2 || StringLen(symbol) > 32)
      err = "INVALID_SYMBOL";
   else if(!SymbolSelect(symbol, true))
      err = "SYMBOL_SELECT_FAILED";
   else
     {
      ResetLastError();
      if(fromMs>0)
         copied = CopyTicksRange(symbol,ticks,COPY_TICKS_ALL,fromMs,toMs);
      else
         copied = CopyTicks(symbol,ticks,COPY_TICKS_ALL,0,count);
      int tickError=GetLastError();
      if(copied>500 || tickError==ERR_HISTORY_SMALL_BUFFER)
        {
         copied=0;
         err="TICK_RANGE_TOO_DENSE";
        }
      else if(tickError!=0 || copied<=0)
        {
         err=tickError==0 && copied==0 ? "COPYTICKS_EMPTY" : "COPYTICKS_FAILED";
         copied=0;
        }
      else
        {
         available=true;
         int offset=MathMax(0,copied-count);
         copied-=offset;
         bool first = true;
         for(int i=offset; i<offset+copied; ++i)
           {
            if(!first)
               StringAdd(ticksJson, ",");
            first = false;
            StringAdd(ticksJson, "{\"time\":" + IntegerToString((long)ticks[i].time)
               + ",\"timeMsc\":" + IntegerToString((long)ticks[i].time_msc)
               + ",\"bid\":" + NumOrNull(ticks[i].bid)
               + ",\"ask\":" + NumOrNull(ticks[i].ask)
               + ",\"last\":" + NumOrNull(ticks[i].last)
               + ",\"volume\":" + IntegerToString((long)ticks[i].volume)
               + ",\"volumeReal\":" + NumOrNull(ticks[i].volume_real)
               + ",\"flags\":" + IntegerToString((long)ticks[i].flags) + "}");
           }
        }
     }
   StringAdd(ticksJson, "]");

   string json = "{";
   json += "\"source\":\"mql5_ondemand_copyticks\",";
   json += "\"provider\":\"HFM_MT5\",";
   json += "\"environment\":\"demo\",";
   json += "\"schemaVersion\":1,";
   json += "\"expertVersion\":\"" + KWIZERA_EXPERT_VERSION + "\",";
   json += "\"requestId\":\"" + JsonEscape(requestId) + "\",";
   json += "\"symbol\":\"" + JsonEscape(symbol) + "\",";
   json += "\"requestedCount\":" + IntegerToString(count) + ",";
   json += "\"count\":" + IntegerToString(copied > 0 ? copied : 0) + ",";
   json += "\"available\":" + (available ? "true" : "false") + ",";
   json += "\"error\":" + (StringLen(err) > 0 ? ("\"" + JsonEscape(err) + "\"") : "null") + ",";
   json += "\"acquisition\":\"CopyTicks\",";
   json += "\"brokerTime\":" + IntegerToString((long)TimeCurrent()) + ",";
   json += "\"gmtTime\":" + IntegerToString((long)TimeGMT()) + ",";
   json += "\"retrievedAt\":\"" + GmtIsoNow() + "\",";
   json += "\"ticks\":" + ticksJson + ",";
   json += "\"placesOrders\":false,\"mutatesBroker\":false,\"acceptsForExecution\":false";
   json += "}";
   WriteTextFile("kwizera_ticks.response.json", json);
   return true;
  }

void WriteChartTick()
  {
   // Lightweight OnTick path for the chart symbol the Expert is attached to.
   string symbol = _Symbol;
   MqlTick tick;
   if(!SymbolInfoTick(symbol, tick))
      return;
   if((ulong)tick.time_msc != 0 && (ulong)tick.time_msc == g_lastChartTickMsc)
      return;
   g_lastChartTickMsc = (ulong)tick.time_msc;
   string json = "{";
   json += "\"source\":\"mql5_ontick\",";
   json += "\"provider\":\"HFM_MT5\",";
   json += "\"environment\":\"demo\",";
   json += "\"symbol\":\"" + JsonEscape(symbol) + "\",";
   json += "\"bid\":" + ((tick.bid > 0) ? NumOrNull(tick.bid) : "null") + ",";
   json += "\"ask\":" + ((tick.ask > 0) ? NumOrNull(tick.ask) : "null") + ",";
   json += "\"last\":" + NumOrNull(tick.last) + ",";
   json += "\"time\":" + IntegerToString((long)tick.time) + ",";
   json += "\"timeMsc\":" + IntegerToString((long)tick.time_msc) + ",";
   json += "\"volume\":" + IntegerToString((long)tick.volume) + ",";
   json += "\"flags\":" + IntegerToString((long)tick.flags) + ",";
   json += "\"acquisitionMethod\":\"OnTick\",";
   json += "\"writtenAt\":\"" + GmtIsoNow() + "\",";
   json += "\"placesOrders\":false";
   json += "}";
   WriteTextFile("kwizera_chart_tick.json", json);
  }

// At most one acquisition per event; the other waits for the next event.
bool ProcessAcquisitionRequests()
  {
   static bool ticksFirst=false;
   if(ticksFirst && ProcessTicksRequest()) { ticksFirst=false; return true; }
   if(ProcessHistoryRequest()) { ticksFirst=true; return true; }
   if(!ticksFirst && ProcessTicksRequest()) { ticksFirst=false; return true; }
   return false;
  }

void WriteCatalogMeta(const string status)
  {
   string server = AccountInfoString(ACCOUNT_SERVER);
   string json = "{";
   json += "\"source\":\"mql5_catalog\",";
   json += "\"schemaVersion\":1,";
   json += "\"provider\":\"HFM_MT5\",";
   json += "\"environment\":\"demo\",";
   json += "\"brokerServer\":\"" + JsonEscape(server) + "\",";
   json += "\"catalogVersion\":\"" + JsonEscape(g_catalogVersion) + "\",";
   json += "\"discoveryStatus\":\"" + status + "\",";
   json += "\"enumerationStartedAt\":\"" + (g_catalogStartedAt > 0 ? TimeToString(g_catalogStartedAt, TIME_DATE|TIME_SECONDS) + "Z" : "") + "\",";
   json += "\"enumerationCompletedAt\":\"" + (g_catalogCompletedAt > 0 ? TimeToString(g_catalogCompletedAt, TIME_DATE|TIME_SECONDS) + "Z" : "") + "\",";
   json += "\"writtenAt\":\"" + GmtIsoNow() + "\",";
   json += "\"generalSymbolCount\":" + IntegerToString(g_generalTotal) + ",";
   json += "\"selectedSymbolCount\":" + IntegerToString(g_selectedTotal) + ",";
   json += "\"enumeratedCount\":" + IntegerToString(g_enumerated) + ",";
   json += "\"validCount\":" + IntegerToString(g_validCount) + ",";
   json += "\"duplicateCount\":" + IntegerToString(g_duplicateCount) + ",";
   json += "\"customCount\":" + IntegerToString(g_customCount) + ",";
   json += "\"batchIndex\":" + IntegerToString(g_catalogIndex) + ",";
   json += "\"artifactReady\":" + ((status == "COMPLETE") ? "true" : "false") + ",";
   json += "\"note\":\"Catalog artifact separate from quote snapshot. No OrderSend. No mass SymbolSelect.\"";
   json += "}";

   int h = FileOpen("kwizera_catalog_meta.json", FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(h == INVALID_HANDLE)
      h = FileOpen("kwizera_catalog_meta.json", FILE_WRITE|FILE_TXT|FILE_ANSI);
   if(h == INVALID_HANDLE)
     {
      Print("KwizeraCatalog: meta FileOpen failed ", GetLastError());
      return;
     }
   FileWriteString(h, json);
   FileClose(h);
  }

bool SeenName(const string name)
  {
   int n = ArraySize(g_seenNames);
   for(int i = 0; i < n; i++)
     {
      if(g_seenNames[i] == name)
         return true;
     }
   return false;
  }

void RememberName(const string name)
  {
   int n = ArraySize(g_seenNames);
   ArrayResize(g_seenNames, n + 1);
   g_seenNames[n] = name;
  }

void AppendFieldError(string &errors, bool &firstErr, const string field, const string reason)
  {
   if(!firstErr)
      errors += ",";
   firstErr = false;
   errors += "\"" + field + "\":\"" + reason + "\"";
  }

string JsonIntProp(const string symbol, const ENUM_SYMBOL_INFO_INTEGER prop, const string field, string &errors, bool &firstErr)
  {
   long v = 0;
   if(!SymbolInfoInteger(symbol, prop, v))
     {
      AppendFieldError(errors, firstErr, field, "UNAVAILABLE");
      return "null";
     }
   return IntegerToString(v);
  }

string JsonBoolProp(const string symbol, const ENUM_SYMBOL_INFO_INTEGER prop, const string field, string &errors, bool &firstErr)
  {
   long v = 0;
   if(!SymbolInfoInteger(symbol, prop, v))
     {
      AppendFieldError(errors, firstErr, field, "UNAVAILABLE");
      return "null";
     }
   return (v != 0) ? "true" : "false";
  }

string JsonDoubleProp(const string symbol, const ENUM_SYMBOL_INFO_DOUBLE prop, const string field, string &errors, bool &firstErr)
  {
   double v = 0.0;
   if(!SymbolInfoDouble(symbol, prop, v))
     {
      AppendFieldError(errors, firstErr, field, "UNAVAILABLE");
      return "null";
     }
   if(!MathIsValidNumber(v))
     {
      AppendFieldError(errors, firstErr, field, "INVALID");
      return "null";
     }
   return DoubleToString(v, 8);
  }

string JsonStringProp(const string symbol, const ENUM_SYMBOL_INFO_STRING prop, const string field, string &errors, bool &firstErr)
  {
   string v = "";
   if(!SymbolInfoString(symbol, prop, v))
     {
      AppendFieldError(errors, firstErr, field, "UNAVAILABLE");
      return "null";
     }
   if(StringLen(v) == 0)
     {
      AppendFieldError(errors, firstErr, field, "EMPTY");
      return "null";
     }
   return "\"" + JsonEscape(v) + "\"";
  }

string BuildSessionSummary(const string symbol, string &errors, bool &firstErr)
  {
   // Day 0..6, session indices 0..7 (trade + quote). No SymbolSelect.
   // Emits primary tradeFrom/To (index 0 / first valid) plus tradeWindows/quoteWindows arrays.
   string out = "{";
   bool firstDay = true;
   int tradeSessionDays = 0;
   int quoteSessionDays = 0;
   for(int day = 0; day <= 6; day++)
     {
      string tradeWindows = "[";
      string quoteWindows = "[";
      bool firstTradeW = true;
      bool firstQuoteW = true;
      long primaryTradeFrom = -1;
      long primaryTradeTo = -1;
      long primaryQuoteFrom = -1;
      long primaryQuoteTo = -1;
      int tradeCount = 0;
      int quoteCount = 0;
      for(int idx = 0; idx < 8; idx++)
        {
         datetime fromT = 0;
         datetime toT = 0;
         if(SymbolInfoSessionTrade(symbol, (ENUM_DAY_OF_WEEK)day, idx, fromT, toT))
           {
            long f = (long)fromT;
            long t = (long)toT;
            // Zero-length windows are explicit closed slots — skip in window arrays.
            if(t > f)
              {
               if(!firstTradeW)
                  tradeWindows += ",";
               firstTradeW = false;
               tradeWindows += "{\"fromSec\":" + IntegerToString(f) + ",\"toSec\":" + IntegerToString(t) + "}";
               if(primaryTradeFrom < 0)
                 {
                  primaryTradeFrom = f;
                  primaryTradeTo = t;
                 }
               tradeCount++;
              }
           }
         datetime qFrom = 0;
         datetime qTo = 0;
         if(SymbolInfoSessionQuote(symbol, (ENUM_DAY_OF_WEEK)day, idx, qFrom, qTo))
           {
            long f = (long)qFrom;
            long t = (long)qTo;
            if(t > f)
              {
               if(!firstQuoteW)
                  quoteWindows += ",";
               firstQuoteW = false;
               quoteWindows += "{\"fromSec\":" + IntegerToString(f) + ",\"toSec\":" + IntegerToString(t) + "}";
               if(primaryQuoteFrom < 0)
                 {
                  primaryQuoteFrom = f;
                  primaryQuoteTo = t;
                 }
               quoteCount++;
              }
           }
        }
      tradeWindows += "]";
      quoteWindows += "]";
      // Always emit days 0..6 so closed weekdays are explicit (empty windows).
      if(!firstDay)
         out += ",";
      firstDay = false;
      out += "\"" + IntegerToString(day) + "\":{";
      if(primaryTradeFrom >= 0)
        {
         out += "\"tradeFrom\":" + IntegerToString(primaryTradeFrom) + ",";
         out += "\"tradeTo\":" + IntegerToString(primaryTradeTo);
        }
      else
        {
         out += "\"tradeFrom\":0,\"tradeTo\":0";
        }
      out += ",";
      if(primaryQuoteFrom >= 0)
        {
         out += "\"quoteFrom\":" + IntegerToString(primaryQuoteFrom) + ",";
         out += "\"quoteTo\":" + IntegerToString(primaryQuoteTo);
        }
      else
        {
         out += "\"quoteFrom\":0,\"quoteTo\":0";
        }
      out += ",\"tradeWindows\":" + tradeWindows;
      out += ",\"quoteWindows\":" + quoteWindows;
      out += "}";
      if(tradeCount > 0)
         tradeSessionDays++;
      if(quoteCount > 0)
         quoteSessionDays++;
     }
   if(firstDay)
      AppendFieldError(errors, firstErr, "sessions", "EMPTY");
   out += ",\"tradeSessionDays\":" + IntegerToString(tradeSessionDays);
   out += ",\"quoteSessionDays\":" + IntegerToString(quoteSessionDays);
   out += ",\"sessionIndexScan\":8";
   out += "}";
   return out;
  }

string BuildSymbolRecord(const string symbol)
  {
   string errors = "";
   bool firstErr = true;

   bool isCustom = false;
   bool exists = SymbolExist(symbol, isCustom);
   if(!exists)
     {
      AppendFieldError(errors, firstErr, "symbolExists", "NOT_FOUND");
     }

   long customFlag = 0;
   bool customOk = SymbolInfoInteger(symbol, SYMBOL_CUSTOM, customFlag);
   bool customSymbol = isCustom || (customOk && customFlag != 0);

   string json = "{";
   json += "\"symbol\":\"" + JsonEscape(symbol) + "\",";
   json += "\"symbolExists\":" + (exists ? "true" : "false") + ",";
   json += "\"customSymbol\":" + (customSymbol ? "true" : "false") + ",";
   json += "\"description\":" + JsonStringProp(symbol, SYMBOL_DESCRIPTION, "description", errors, firstErr) + ",";
   json += "\"path\":" + JsonStringProp(symbol, SYMBOL_PATH, "path", errors, firstErr) + ",";
   json += "\"isin\":" + JsonStringProp(symbol, SYMBOL_ISIN, "isin", errors, firstErr) + ",";
   // Path + description drive classification. Sector/industry/category string APIs vary by build.
   json += "\"categoryRaw\":null,";
   json += "\"sector\":" + JsonIntProp(symbol, SYMBOL_SECTOR, "sector", errors, firstErr) + ",";
   json += "\"industry\":" + JsonIntProp(symbol, SYMBOL_INDUSTRY, "industry", errors, firstErr) + ",";
   json += "\"sectorName\":null,";
   json += "\"industryName\":null,";
   AppendFieldError(errors, firstErr, "categoryRaw", "NOT_QUERIED");
   AppendFieldError(errors, firstErr, "sectorName", "NOT_QUERIED");
   AppendFieldError(errors, firstErr, "industryName", "NOT_QUERIED");
   json += "\"selected\":" + JsonBoolProp(symbol, SYMBOL_SELECT, "selected", errors, firstErr) + ",";
   json += "\"visible\":" + JsonBoolProp(symbol, SYMBOL_VISIBLE, "visible", errors, firstErr) + ",";
   json += "\"digits\":" + JsonIntProp(symbol, SYMBOL_DIGITS, "digits", errors, firstErr) + ",";
   json += "\"point\":" + JsonDoubleProp(symbol, SYMBOL_POINT, "point", errors, firstErr) + ",";
   json += "\"tickSize\":" + JsonDoubleProp(symbol, SYMBOL_TRADE_TICK_SIZE, "tickSize", errors, firstErr) + ",";
   json += "\"tickValue\":" + JsonDoubleProp(symbol, SYMBOL_TRADE_TICK_VALUE, "tickValue", errors, firstErr) + ",";
   json += "\"tickValueProfit\":" + JsonDoubleProp(symbol, SYMBOL_TRADE_TICK_VALUE_PROFIT, "tickValueProfit", errors, firstErr) + ",";
   json += "\"tickValueLoss\":" + JsonDoubleProp(symbol, SYMBOL_TRADE_TICK_VALUE_LOSS, "tickValueLoss", errors, firstErr) + ",";
   json += "\"contractSize\":" + JsonDoubleProp(symbol, SYMBOL_TRADE_CONTRACT_SIZE, "contractSize", errors, firstErr) + ",";
   json += "\"volumeMin\":" + JsonDoubleProp(symbol, SYMBOL_VOLUME_MIN, "volumeMin", errors, firstErr) + ",";
   json += "\"volumeMax\":" + JsonDoubleProp(symbol, SYMBOL_VOLUME_MAX, "volumeMax", errors, firstErr) + ",";
   json += "\"volumeStep\":" + JsonDoubleProp(symbol, SYMBOL_VOLUME_STEP, "volumeStep", errors, firstErr) + ",";
   json += "\"volumeLimit\":" + JsonDoubleProp(symbol, SYMBOL_VOLUME_LIMIT, "volumeLimit", errors, firstErr) + ",";
   json += "\"tradeCalcMode\":" + JsonIntProp(symbol, SYMBOL_TRADE_CALC_MODE, "tradeCalcMode", errors, firstErr) + ",";
   json += "\"tradeMode\":" + JsonIntProp(symbol, SYMBOL_TRADE_MODE, "tradeMode", errors, firstErr) + ",";
   json += "\"orderMode\":" + JsonIntProp(symbol, SYMBOL_ORDER_MODE, "orderMode", errors, firstErr) + ",";
   json += "\"executionMode\":" + JsonIntProp(symbol, SYMBOL_TRADE_EXEMODE, "executionMode", errors, firstErr) + ",";
   json += "\"fillingMode\":" + JsonIntProp(symbol, SYMBOL_FILLING_MODE, "fillingMode", errors, firstErr) + ",";
   json += "\"expirationMode\":" + JsonIntProp(symbol, SYMBOL_EXPIRATION_MODE, "expirationMode", errors, firstErr) + ",";
   json += "\"stopsLevel\":" + JsonIntProp(symbol, SYMBOL_TRADE_STOPS_LEVEL, "stopsLevel", errors, firstErr) + ",";
   json += "\"freezeLevel\":" + JsonIntProp(symbol, SYMBOL_TRADE_FREEZE_LEVEL, "freezeLevel", errors, firstErr) + ",";
   json += "\"marginInitial\":" + JsonDoubleProp(symbol, SYMBOL_MARGIN_INITIAL, "marginInitial", errors, firstErr) + ",";
   json += "\"marginMaintenance\":" + JsonDoubleProp(symbol, SYMBOL_MARGIN_MAINTENANCE, "marginMaintenance", errors, firstErr) + ",";
   json += "\"marginHedged\":" + JsonDoubleProp(symbol, SYMBOL_MARGIN_HEDGED, "marginHedged", errors, firstErr) + ",";
   json += "\"marginHedgedUseLeg\":" + JsonBoolProp(symbol, SYMBOL_MARGIN_HEDGED_USE_LEG, "marginHedgedUseLeg", errors, firstErr) + ",";
   json += "\"liquidityRate\":" + JsonDoubleProp(symbol, SYMBOL_TRADE_LIQUIDITY_RATE, "liquidityRate", errors, firstErr) + ",";
   // Spread / float are static contract metadata here — not a live quote substitute.
   json += "\"spread\":" + JsonIntProp(symbol, SYMBOL_SPREAD, "spread", errors, firstErr) + ",";
   json += "\"spreadFloat\":" + JsonBoolProp(symbol, SYMBOL_SPREAD_FLOAT, "spreadFloat", errors, firstErr) + ",";
   {
      long tradeModeVal = 0;
      if(SymbolInfoInteger(symbol, SYMBOL_TRADE_MODE, tradeModeVal))
         json += "\"tradeAllowed\":" + (tradeModeVal != SYMBOL_TRADE_MODE_DISABLED ? "true" : "false") + ",";
      else
        {
         AppendFieldError(errors, firstErr, "tradeAllowed", "UNAVAILABLE");
         json += "\"tradeAllowed\":null,";
        }
   }
   json += "\"startTime\":" + JsonIntProp(symbol, SYMBOL_START_TIME, "startTime", errors, firstErr) + ",";
   json += "\"expirationTime\":" + JsonIntProp(symbol, SYMBOL_EXPIRATION_TIME, "expirationTime", errors, firstErr) + ",";
   json += "\"currencyBase\":" + JsonStringProp(symbol, SYMBOL_CURRENCY_BASE, "currencyBase", errors, firstErr) + ",";
   json += "\"currencyProfit\":" + JsonStringProp(symbol, SYMBOL_CURRENCY_PROFIT, "currencyProfit", errors, firstErr) + ",";
   json += "\"currencyMargin\":" + JsonStringProp(symbol, SYMBOL_CURRENCY_MARGIN, "currencyMargin", errors, firstErr) + ",";
   json += "\"synchronized\":" + (SymbolIsSynchronized(symbol) ? "true" : "false") + ",";
   json += "\"sessions\":" + BuildSessionSummary(symbol, errors, firstErr) + ",";
   json += "\"fieldErrors\":{" + errors + "}";
   json += "}";
   return json;
  }

void StartCatalogDiscovery()
  {
   g_catalogRunning = true;
   g_catalogComplete = false;
   g_catalogIndex = 0;
   g_enumerated = 0;
   g_duplicateCount = 0;
   g_customCount = 0;
   g_validCount = 0;
   g_catalogStartedAt = TimeGMT();
   g_catalogCompletedAt = 0;
   g_catalogVersion = IntegerToString((long)g_catalogStartedAt);
   g_generalTotal = SymbolsTotal(false);
   g_selectedTotal = SymbolsTotal(true);
   ArrayResize(g_seenNames, 0);

   // Truncate NDJSON temp by rewrite.
   int h = FileOpen("kwizera_catalog_symbols.ndjson.tmp", FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(h == INVALID_HANDLE)
      h = FileOpen("kwizera_catalog_symbols.ndjson.tmp", FILE_WRITE|FILE_TXT|FILE_ANSI);
   if(h != INVALID_HANDLE)
      FileClose(h);

   FileDelete("kwizera_catalog.ready", FILE_COMMON);
   FileDelete("kwizera_catalog.ready");
   WriteCatalogMeta("IN_PROGRESS");
   Print("KwizeraCatalog: start general=", g_generalTotal, " selected=", g_selectedTotal);
  }

void FinishCatalogDiscovery()
  {
   // Promote tmp → final NDJSON (copy via read/write; MQL has no atomic rename).
   int src = FileOpen("kwizera_catalog_symbols.ndjson.tmp", FILE_READ|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(src == INVALID_HANDLE)
      src = FileOpen("kwizera_catalog_symbols.ndjson.tmp", FILE_READ|FILE_TXT|FILE_ANSI);
   int dst = FileOpen("kwizera_catalog_symbols.ndjson", FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(dst == INVALID_HANDLE)
      dst = FileOpen("kwizera_catalog_symbols.ndjson", FILE_WRITE|FILE_TXT|FILE_ANSI);
   if(src != INVALID_HANDLE && dst != INVALID_HANDLE)
     {
      while(!FileIsEnding(src))
        {
         string line = FileReadString(src);
         if(StringLen(line) > 0)
           {
            FileWriteString(dst, line);
            FileWriteString(dst, "\n");
           }
        }
     }
   if(src != INVALID_HANDLE)
      FileClose(src);
   if(dst != INVALID_HANDLE)
      FileClose(dst);

   g_catalogRunning = false;
   g_catalogComplete = true;
   g_catalogCompletedAt = TimeGMT();
   WriteCatalogMeta("COMPLETE");

   int ready = FileOpen("kwizera_catalog.ready", FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(ready == INVALID_HANDLE)
      ready = FileOpen("kwizera_catalog.ready", FILE_WRITE|FILE_TXT|FILE_ANSI);
   if(ready != INVALID_HANDLE)
     {
      FileWriteString(ready, g_catalogVersion);
      FileClose(ready);
     }
   Print("KwizeraCatalog: complete enumerated=", g_enumerated, " valid=", g_validCount,
         " dup=", g_duplicateCount, " custom=", g_customCount);
  }

void ProcessCatalogBatch()
  {
   if(CatalogRefreshRequested())
     {
      g_catalogComplete = false;
      g_catalogRunning = false;
      g_catalogCompletedAt = 0;
     }

   if(g_catalogComplete)
     {
      if(CatalogRefreshSec > 0 && (TimeGMT() - g_catalogCompletedAt) >= CatalogRefreshSec)
        {
         g_catalogComplete = false;
         g_catalogRunning = false;
        }
      else
         return;
     }

   if(!g_catalogRunning)
      StartCatalogDiscovery();

   int batch = CatalogBatchSize;
   if(batch < 1) batch = 1;
   if(batch > 50) batch = 50;

   int h = FileOpen("kwizera_catalog_symbols.ndjson.tmp", FILE_READ|FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON);
   if(h == INVALID_HANDLE)
      h = FileOpen("kwizera_catalog_symbols.ndjson.tmp", FILE_READ|FILE_WRITE|FILE_TXT|FILE_ANSI);
   if(h == INVALID_HANDLE)
     {
      Print("KwizeraCatalog: ndjson open failed ", GetLastError());
      WriteCatalogMeta("FAILED");
      g_catalogRunning = false;
      return;
     }
   FileSeek(h, 0, SEEK_END);

   int processed = 0;
   ulong batchStart = GetTickCount64();
   while(processed < batch && g_catalogIndex < g_generalTotal)
     {
      if(processed > 0 && GetTickCount64() - batchStart > 500)
         break;
      string name = SymbolName(g_catalogIndex, false);
      g_catalogIndex++;
      processed++;
      if(StringLen(name) == 0)
         continue;
      if(SeenName(name))
        {
         g_duplicateCount++;
         continue;
        }
      RememberName(name);
      string rec = BuildSymbolRecord(name);
      FileWriteString(h, rec);
      FileWriteString(h, "\n");
      g_enumerated++;
      bool isCustom = false;
      if(SymbolExist(name, isCustom))
         g_validCount++;
      long customFlag = 0;
      if((isCustom) || (SymbolInfoInteger(name, SYMBOL_CUSTOM, customFlag) && customFlag != 0))
         g_customCount++;
     }
   FileClose(h);
   WriteCatalogMeta("IN_PROGRESS");

   if(g_catalogIndex >= g_generalTotal)
      FinishCatalogDiscovery();
  }

int   g_quoteCount = 0;
long  g_newestTickMs = 0;

void AppendQuote(string &json, const string symbol, bool &first)
  {
   // Select only when acquiring a subscribed quote — never mass-select the catalog.
   if(!SymbolSelect(symbol, true))
      return;
   MqlTick tick;
   double bid = 0, ask = 0, last = 0;
   long tickTime = 0;
   long tickTimeMs = 0;
   long volume = 0;
   double realVolume = 0;
   ulong flags = 0;
   string acquisitionMethod = "SymbolInfoDouble";
   bool haveTick = SymbolInfoTick(symbol, tick);
   if(haveTick)
     {
      bid = tick.bid;
      ask = tick.ask;
      last = tick.last;
      tickTime = (long)tick.time;
      tickTimeMs = (long)tick.time_msc;
      volume = (long)tick.volume;
      realVolume = (double)tick.volume_real;
      flags = tick.flags;
      acquisitionMethod = "SymbolInfoTick";
     }
   else
     {
      bid = SymbolInfoDouble(symbol, SYMBOL_BID);
      ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
      last = SymbolInfoDouble(symbol, SYMBOL_LAST);
      tickTime = SymbolInfoInteger(symbol, SYMBOL_TIME);
     }
   double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
   double tickSize = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
   long digits = SymbolInfoInteger(symbol, SYMBOL_DIGITS);
   long brokerSpreadPts = SymbolInfoInteger(symbol, SYMBOL_SPREAD);
   if(!first)
      json += ",";
   first = false;
   g_quoteCount++;
   long seenMs = tickTimeMs > 0 ? tickTimeMs : tickTime * 1000;
   if(seenMs > g_newestTickMs)
      g_newestTickMs = seenMs;
   json += "{";
   json += "\"symbol\":\"" + JsonEscape(symbol) + "\",";
   // Never invent prices: emit null when Bid/Ask are non-positive.
   json += "\"bid\":" + ((bid > 0 && MathIsValidNumber(bid)) ? NumOrNull(bid) : "null") + ",";
   json += "\"ask\":" + ((ask > 0 && MathIsValidNumber(ask)) ? NumOrNull(ask) : "null") + ",";
   json += "\"last\":" + (MathIsValidNumber(last) ? NumOrNull(last) : "null") + ",";
   if(ask > 0 && bid > 0 && MathIsValidNumber(ask) && MathIsValidNumber(bid) && ask >= bid)
      json += "\"spread\":" + NumOrNull(ask - bid) + ",";
   else
      json += "\"spread\":null,";
   json += "\"brokerSpreadPoints\":" + IntegerToString(brokerSpreadPts) + ",";
   json += "\"digits\":" + IntegerToString(digits) + ",";
   json += "\"point\":" + NumOrNull(point) + ",";
   json += "\"tickSize\":" + NumOrNull(tickSize) + ",";
   json += "\"tickTime\":" + IntegerToString(tickTime) + ",";
   json += "\"tickTimeMs\":" + IntegerToString(tickTimeMs) + ",";
   json += "\"tickVolume\":" + IntegerToString(volume) + ",";
   json += "\"realVolume\":" + NumOrNull(realVolume) + ",";
   json += "\"tickFlags\":" + IntegerToString((long)flags) + ",";
   json += "\"acquisitionMethod\":\"" + acquisitionMethod + "\",";
   json += "\"provider\":\"HFM_MT5\",";
   json += "\"environment\":\"demo\"";
   json += "}";
  }

// --- P13-F039 incremental candle generations -------------------------
string g_candleSymbols[KWIZERA_SYMBOLS] = {"EURUSD","GBPUSD","USDJPY","USDCHF","USDCAD","AUDUSD","NZDUSD","XAUUSD","XAGUSD"};
ENUM_TIMEFRAMES g_tfs[KWIZERA_TIMEFRAMES];
string g_tfNames[KWIZERA_TIMEFRAMES];
int    g_tfCount = 0;

// Per-series state for the generation under construction. Never visible to readers.
int    g_seriesState[KWIZERA_SERIES];   // 0 pending, 1 collected, 2 unavailable
string g_seriesBars[KWIZERA_SERIES];
string g_seriesMeta[KWIZERA_SERIES];
// Learned per series: some terminals serve history without raising the sync flag.
bool   g_seriesServedUnsynced[KWIZERA_SERIES];
ulong  g_seriesRetryMs[KWIZERA_SERIES];

bool   g_genActive = false;
long   g_genNumber = 0;
long   g_genSeq = 0;
long   g_genBroker = 0;
long   g_genGmt = 0;
string g_genServer = "";
ulong  g_genStartMs = 0;
ulong  g_nextGenMs = 0;
int    g_genCursor = 0;
int    g_genRemaining = 0;
int    g_genCollected = 0;
int    g_genShort = 0;
int    g_genRecords = 0;
int    g_genChars = 0;
int    g_genSlices = 0;
int    g_genDeferred = 0;
long   g_genCopyUs = 0;
long   g_genSerializeUs = 0;
long   g_genMaxSliceMs = 0;
long   g_genMaxCopyMs = 0;
int    g_genBars = 64;

string g_lastGenId = "";
string g_lastGenState = "NONE";
long   g_lastGenAt = 0;
long   g_genAborted = 0;
long   g_lastGenWriteMs = 0;

void RegisterTimeframe(const ENUM_TIMEFRAMES tf, const string name)
  {
   g_tfs[g_tfCount] = tf;
   g_tfNames[g_tfCount] = name;
   g_tfCount++;
  }

void RegisterTimeframes()
  {
   g_tfCount = 0;
   ArrayInitialize(g_seriesServedUnsynced, false);
   ArrayInitialize(g_seriesRetryMs, 0);
   // STEP 1C.2 — all twelve required acquisition timeframes (bounded CandleBars).
   RegisterTimeframe(PERIOD_M1, "M1");
   RegisterTimeframe(PERIOD_M3, "M3");
   RegisterTimeframe(PERIOD_M5, "M5");
   RegisterTimeframe(PERIOD_M15, "M15");
   RegisterTimeframe(PERIOD_M30, "M30");
   RegisterTimeframe(PERIOD_H1, "H1");
   RegisterTimeframe(PERIOD_H2, "H2");
   RegisterTimeframe(PERIOD_H4, "H4");
   RegisterTimeframe(PERIOD_H6, "H6");
   RegisterTimeframe(PERIOD_H12, "H12");
   RegisterTimeframe(PERIOD_D1, "D1");
   RegisterTimeframe(PERIOD_W1, "W1");
  }

int QuoteIntervalSec()
  {
   int sec = SnapshotIntervalSec;
   if(sec < 2) sec = 2;
   if(sec > 30) sec = 30;
   return sec;
  }

ulong CandlePeriodMs()
  {
   int everyN = CandleEveryN;
   if(everyN < 1) everyN = 1;
   ulong period = (ulong)everyN * (ulong)QuoteIntervalSec() * 1000;
   // Consumers age a generation from its start and keep serving it until the
   // next one is published, so the period must leave room below 15 s.
   if(period > KWIZERA_CANDLE_PERIOD_MAX_MS)
      period = KWIZERA_CANDLE_PERIOD_MAX_MS;
   return period;
  }

void ClearGeneration()
  {
   for(int i = 0; i < KWIZERA_SERIES; i++)
     {
      g_seriesState[i] = 0;
      g_seriesBars[i] = "";
      g_seriesMeta[i] = "";
     }
   g_genActive = false;
  }

void AbortGeneration(const string why)
  {
   ClearGeneration();
   g_genAborted++;
   g_lastGenState = why;
   g_nextGenMs = GetTickCount64() + 3000;
   Print("KwizeraReadonlySnapshot: candle generation abandoned reason=", why);
  }

void StartGeneration()
  {
   ClearGeneration();
   g_genBars = CandleBars;
   if(g_genBars < 1) g_genBars = 1;
   if(g_genBars > KWIZERA_MAX_BARS) g_genBars = KWIZERA_MAX_BARS;
   g_genActive = true;
   g_genNumber++;
   g_genSeq = (long)g_seq;
   // The earliest clock pair of the generation: a legacy reader can only
   // under-state closure, never treat a forming bar as closed.
   g_genBroker = (long)TimeCurrent();
   g_genGmt = (long)TimeGMT();
   g_genServer = AccountInfoString(ACCOUNT_SERVER);
   g_genStartMs = GetTickCount64();
   g_nextGenMs = g_genStartMs + CandlePeriodMs();
   g_genCursor = 0;
   g_genRemaining = KWIZERA_SERIES;
   g_genCollected = 0;
   g_genShort = 0;
   g_genRecords = 0;
   g_genChars = 0;
   g_genSlices = 0;
   g_genDeferred = 0;
   g_genCopyUs = 0;
   g_genSerializeUs = 0;
   g_genMaxSliceMs = 0;
   g_genMaxCopyMs = 0;
  }

string SeriesHead(const int idx)
  {
   return "{\"symbol\":\"" + g_candleSymbols[idx / KWIZERA_TIMEFRAMES] + "\",\"timeframe\":\""
        + g_tfNames[idx % KWIZERA_TIMEFRAMES] + "\",\"requested\":" + IntegerToString(g_genBars) + ",";
  }

void MarkUnavailable(const int idx, const string why)
  {
   g_seriesState[idx] = 2;
   g_seriesMeta[idx] = SeriesHead(idx) + "\"count\":0,\"state\":\"UNAVAILABLE\",\"error\":\"" + why + "\"}";
   g_genRemaining--;
  }

// Returns false when the series was deferred for synchronization.
bool CollectSeries(const int idx, const bool graceOver)
  {
   string symbol = g_candleSymbols[idx / KWIZERA_TIMEFRAMES];
   ENUM_TIMEFRAMES tf = g_tfs[idx % KWIZERA_TIMEFRAMES];
   if(!SymbolSelect(symbol, true))
     {
      MarkUnavailable(idx, "SYMBOL_SELECT_FAILED");
      return true;
     }
   ulong t0 = GetMicrosecondCount();
   // Asking for the series starts its background build without blocking.
   bool synced = (SeriesInfoInteger(symbol, tf, SERIES_SYNCHRONIZED) != 0);
   if(!synced && GetTickCount64() < g_seriesRetryMs[idx])
     {
      MarkUnavailable(idx, "HISTORY_NOT_SYNCHRONIZED");
      return true;
     }
   if(!synced && !graceOver && !g_seriesServedUnsynced[idx])
     {
      g_genDeferred++;
      g_genCopyUs += (long)(GetMicrosecondCount() - t0);
      return false;
     }
   long broker = (long)TimeCurrent();
   long gmt = (long)TimeGMT();
   MqlRates rates[];
   ArraySetAsSeries(rates, true);
   int copied = CopyRates(symbol, tf, 0, g_genBars, rates);
   ulong t1 = GetMicrosecondCount();
   g_genCopyUs += (long)(t1 - t0);
   long copyMs = (long)((t1 - t0) / 1000);
   if(copyMs > g_genMaxCopyMs)
      g_genMaxCopyMs = copyMs;
   if(copied <= 0)
     {
      g_seriesServedUnsynced[idx] = false;
      if(!synced && copyMs >= KWIZERA_SLOW_COPY_MS)
         g_seriesRetryMs[idx] = GetTickCount64() + KWIZERA_BACKOFF_MS;
      MarkUnavailable(idx, synced ? "COPYRATES_EMPTY" : "HISTORY_NOT_SYNCHRONIZED");
      return true;
     }
   g_seriesRetryMs[idx] = 0;
   if(!synced)
     {
      synced = (SeriesInfoInteger(symbol, tf, SERIES_SYNCHRONIZED) != 0);
      g_seriesServedUnsynced[idx] = !synced && copyMs < KWIZERA_SLOW_COPY_MS;
     }
   g_seriesBars[idx] = BarsJson(rates, copied);
   g_genSerializeUs += (long)(GetMicrosecondCount() - t1);
   bool full = (copied >= g_genBars);
   g_seriesMeta[idx] = SeriesHead(idx)
      + "\"count\":" + IntegerToString(copied)
      + ",\"state\":\"" + (full ? "COMPLETE" : "SHORT") + "\",\"error\":null"
      + ",\"synchronized\":" + Bool(synced)
      + ",\"brokerTime\":" + IntegerToString(broker)
      + ",\"observedAt\":" + IntegerToString(gmt)
      + ",\"firstBarTime\":" + IntegerToString((long)rates[copied - 1].time)
      + ",\"lastBarTime\":" + IntegerToString((long)rates[0].time) + "}";
   g_seriesState[idx] = 1;
   g_genCollected++;
   if(!full)
      g_genShort++;
   g_genRecords += copied;
   g_genChars += StringLen(g_seriesBars[idx]);
   g_genRemaining--;
   return true;
  }

void PublishGeneration()
  {
   if(g_genCollected == 0)
     {
      AbortGeneration("NO_HISTORY_AVAILABLE");
      return;
     }
   string genId = g_instance + "-c" + IntegerToString(g_genNumber);
   bool complete = (g_genCollected == KWIZERA_SERIES && g_genShort == 0);
   string state = complete ? "COMPLETE" : "PARTIAL";
   uchar buf[];
   ArrayResize(buf, 0, g_genChars + 65536);
   int len = AppendBytes(buf, 0, "{\"source\":\"mql5_readonly_candles\",\"provider\":\"HFM_MT5\","
      + "\"environment\":\"demo\",\"schemaVersion\":1,"
      + "\"seq\":" + IntegerToString(g_genSeq) + ","
      + "\"brokerTime\":" + IntegerToString(g_genBroker) + ","
      + "\"gmtTime\":" + IntegerToString(g_genGmt) + ","
      + "\"retrievedAt\":\"" + IsoAt(g_genGmt) + "\","
      + "\"expertVersion\":\"" + KWIZERA_EXPERT_VERSION + "\","
      + "\"candles\":{");
   bool firstSym = true;
   for(int s = 0; s < KWIZERA_SYMBOLS; s++)
     {
      bool firstTf = true;
      for(int t = 0; t < KWIZERA_TIMEFRAMES; t++)
        {
         int idx = s * KWIZERA_TIMEFRAMES + t;
         if(g_seriesState[idx] != 1)
            continue;
         string prefix = ",";
         if(firstTf)
           {
            prefix = (firstSym ? "\"" : ",\"") + g_candleSymbols[s] + "\":{";
            firstSym = false;
            firstTf = false;
           }
         len = AppendBytes(buf, len, prefix + "\"" + g_tfNames[t] + "\":");
         len = AppendBytes(buf, len, g_seriesBars[idx]);
         g_seriesBars[idx] = "";
        }
      if(!firstTf)
         len = AppendBytes(buf, len, "}");
     }
   long publishedAt = (long)TimeGMT();
   len = AppendBytes(buf, len, "},\"transport\":{" + ProducerIdentity("candles", genId, g_genServer)
      + "\"generation\":" + IntegerToString(g_genNumber) + ","
      + "\"seq\":" + IntegerToString(g_genSeq) + ","
      + "\"observedAt\":" + IntegerToString(g_genGmt) + ","
      + "\"publishedAt\":" + IntegerToString(publishedAt) + ","
      + "\"provenance\":\"CopyRates\","
      + "\"requestedBars\":" + IntegerToString(g_genBars) + ","
      + "\"expectedSeries\":" + IntegerToString(KWIZERA_SERIES) + ","
      + "\"seriesCount\":" + IntegerToString(g_genCollected) + ","
      + "\"recordCount\":" + IntegerToString(g_genRecords) + ","
      + "\"completeness\":\"" + state + "\","
      + "\"generationComplete\":true,"
      + "\"error\":" + (complete ? "null" : "\"SERIES_INCOMPLETE\"") + ","
      + "\"generationMs\":" + IntegerToString((long)(GetTickCount64() - g_genStartMs)) + ","
      + "\"slices\":" + IntegerToString(g_genSlices) + ","
      + "\"maxSliceMs\":" + IntegerToString(g_genMaxSliceMs) + ","
      + "\"maxCopyMs\":" + IntegerToString(g_genMaxCopyMs) + ","
      + "\"copyMs\":" + IntegerToString(g_genCopyUs / 1000) + ","
      + "\"serializeMs\":" + IntegerToString(g_genSerializeUs / 1000) + ","
      + "\"deferrals\":" + IntegerToString(g_genDeferred) + ","
      + "\"previousPublishMs\":" + IntegerToString(g_lastGenWriteMs) + ","
      + "\"series\":[");
   for(int i = 0; i < KWIZERA_SERIES; i++)
      len = AppendBytes(buf, len, (i > 0 ? "," : "") + g_seriesMeta[i]);
   len = AppendBytes(buf, len, "]}");
   ulong t0 = GetTickCount64();
   if(PublishSealed("kwizera_readonly_candles.json", buf, len, KWIZERA_CANDLE_MAX))
     {
      g_lastGenWriteMs = (long)(GetTickCount64() - t0);
      g_lastGenId = genId;
      g_lastGenState = state;
      g_lastGenAt = publishedAt;
     }
   else
      g_lastGenState = "PUBLISH_FAILED";
   ClearGeneration();
  }

// Bounded slice of candle work. Every series is visited in fixed rotation.
void ProcessCandleSlice()
  {
   ulong now = GetTickCount64();
   bool connected = (TerminalInfoInteger(TERMINAL_CONNECTED) != 0);
   if(!g_genActive)
     {
      if(!connected || now + KWIZERA_TICK_MS / 2 < g_nextGenMs)
         return;
      StartGeneration();
     }
   else if(!connected)
     {
      AbortGeneration("TERMINAL_DISCONNECTED");
      return;
     }
   else if(AccountInfoString(ACCOUNT_SERVER) != g_genServer)
     {
      AbortGeneration("SERVER_CHANGED");
      return;
     }
   else if(now - g_genStartMs > KWIZERA_GEN_LIMIT_MS)
     {
      AbortGeneration("GENERATION_TIMEOUT");
      return;
     }

   if(g_genRemaining == 0)
     {
      // Assembly and publication take an event of their own.
      PublishGeneration();
      return;
     }

   bool graceOver = (now - g_genStartMs) >= KWIZERA_SYNC_GRACE_MS;
   g_genSlices++;
   int visited = 0, done = 0;
   while(g_genRemaining > 0 && visited < KWIZERA_SERIES && done < KWIZERA_SLICE_SERIES)
     {
      int idx = g_genCursor;
      g_genCursor = (g_genCursor + 1) % KWIZERA_SERIES;
      visited++;
      if(g_seriesState[idx] != 0)
         continue;
      if(CollectSeries(idx, graceOver))
         done++;
      if(GetTickCount64() - now >= KWIZERA_SLICE_MS)
         break;
     }
   long spent = (long)(GetTickCount64() - now);
   if(spent > g_genMaxSliceMs)
      g_genMaxSliceMs = spent;
  }

// --- Quote publication -----------------------------------------------
ulong g_nextQuoteMs = 0;
long  g_maxHandlerMs = 0;
long  g_lastHandlerMs = 0;
long  g_missedCycles = 0;
long  g_lastBroker = 0;
long  g_brokerAdvancedAt = 0;
bool  g_brokerAdvanceSeen = false;

void WriteSnapshot()
  {
   g_seq++;
   string login = IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   string server = AccountInfoString(ACCOUNT_SERVER);
   string company = AccountInfoString(ACCOUNT_COMPANY);
   string currency = AccountInfoString(ACCOUNT_CURRENCY);
   long leverage = AccountInfoInteger(ACCOUNT_LEVERAGE);
   long tradeMode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   bool tradeAllowed = (bool)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED);
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double credit = AccountInfoDouble(ACCOUNT_CREDIT);
   double profit = AccountInfoDouble(ACCOUNT_PROFIT);
   double margin = AccountInfoDouble(ACCOUNT_MARGIN);
   double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double marginLevel = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);
   int positions = PositionsTotal();
   int pending = OrdersTotal();
   long broker = (long)TimeCurrent();
   long observed = (long)TimeGMT();
   if(g_lastBroker == 0)
     {
      g_lastBroker = broker;
      g_brokerAdvancedAt = observed;
     }
   else if(broker > g_lastBroker)
     {
      g_lastBroker = broker;
      g_brokerAdvancedAt = observed;
      g_brokerAdvanceSeen = true;
     }

   string json = "{";
   json += "\"source\":\"mql5_readonly_snapshot\",";
   json += "\"schemaVersion\":2,";
   json += "\"seq\":" + IntegerToString((long)g_seq) + ",";
   json += "\"brokerTime\":" + IntegerToString(broker) + ",";
   json += "\"gmtTime\":" + IntegerToString(observed) + ",";
   json += "\"retrievedAt\":\"" + IsoAt(observed) + "\",";
   json += "\"account\":{";
   json += "\"loginExact\":\"" + JsonEscape(login) + "\",";
   json += "\"server\":\"" + JsonEscape(server) + "\",";
   json += "\"company\":\"" + JsonEscape(company) + "\",";
   json += "\"currency\":\"" + JsonEscape(currency) + "\",";
   json += "\"leverage\":\"" + IntegerToString(leverage) + "\",";
   json += "\"tradeMode\":" + IntegerToString(tradeMode) + ",";
   json += "\"tradeAllowed\":" + (tradeAllowed ? "true" : "false") + ",";
   json += "\"demoAccount\":" + ((tradeMode == ACCOUNT_TRADE_MODE_DEMO) ? "true" : "false") + ",";
   json += "\"balance\":" + NumOrNull(balance) + ",";
   json += "\"equity\":" + NumOrNull(equity) + ",";
   json += "\"credit\":" + NumOrNull(credit) + ",";
   json += "\"profit\":" + NumOrNull(profit) + ",";
   json += "\"usedMargin\":" + NumOrNull(margin) + ",";
   json += "\"freeMargin\":" + NumOrNull(freeMargin) + ",";
   json += "\"marginLevel\":" + NumOrNull(marginLevel) + ",";
   json += "\"openPositionsCount\":" + IntegerToString(positions) + ",";
   json += "\"pendingOrdersCount\":" + IntegerToString(pending);
   json += "},";

   // Core quote universe + bounded STEP 2 chart-context extras (never full catalog).
   json += "\"quotes\":[";
   bool firstQ = true;
   g_quoteCount = 0;
   g_newestTickMs = 0;
   string candidates[] = {"EURUSD","GBPUSD","USDJPY","USDCHF","USDCAD","AUDUSD","NZDUSD","XAUUSD","XAGUSD"};
   for(int i=0;i<ArraySize(candidates);i++)
      AppendQuote(json, candidates[i], firstQ);
   for(int ei=0; ei<ArraySize(g_extraQuotes); ei++)
     {
      string esym = g_extraQuotes[ei];
      bool already = false;
      for(int ci=0; ci<ArraySize(candidates); ci++)
        {
         if(candidates[ci] == esym)
           {
            already = true;
            break;
           }
        }
      if(!already)
         AppendQuote(json, esym, firstQ);
     }
   json += "],";
   json += "\"expertVersion\":\"" + KWIZERA_EXPERT_VERSION + "\",";
   // Candles travel only in the dedicated candle publication.
   json += "\"candlesIncluded\":false,";
   json += "\"candles\":{},";

   json += "\"catalogDiscoveryStatus\":\"" + (g_catalogComplete ? "COMPLETE" : (g_catalogRunning ? "IN_PROGRESS" : "IDLE")) + "\",";
   json += "\"catalogEnumerated\":" + IntegerToString(g_enumerated) + ",";
   json += "\"catalogGeneralTotal\":" + IntegerToString(g_generalTotal) + ",";
   json += "\"ordersEnabled\":false,";
   json += "\"note\":\"Periodic read-only snapshot. No OrderSend. Catalog is a separate artifact.\",";

   bool connected = (TerminalInfoInteger(TERMINAL_CONNECTED) != 0);
   bool full = (g_quoteCount >= ArraySize(candidates));
   string err = !connected ? "TERMINAL_DISCONNECTED" : (full ? "" : "QUOTES_INCOMPLETE");
   json += "\"transport\":{" + ProducerIdentity("quotes", g_instance + "-q" + IntegerToString((long)g_seq), server)
      + "\"seq\":" + IntegerToString((long)g_seq) + ","
      + "\"observedAt\":" + IntegerToString(observed) + ","
      + "\"heartbeatAt\":" + IntegerToString(observed) + ","
      + "\"publishedAt\":" + IntegerToString((long)TimeGMT()) + ","
      + "\"intervalSec\":" + IntegerToString(QuoteIntervalSec()) + ","
      + "\"terminalConnected\":" + Bool(connected) + ","
      + "\"newestTickTimeMs\":" + IntegerToString(g_newestTickMs) + ","
      + "\"brokerAdvanceObserved\":" + Bool(g_brokerAdvanceSeen) + ","
      + "\"brokerUnchangedSince\":" + IntegerToString(g_brokerAdvancedAt) + ","
      + "\"provenance\":\"SymbolInfoTick\","
      + "\"recordCount\":" + IntegerToString(g_quoteCount) + ","
      + "\"completeness\":\"" + (full ? "COMPLETE" : "PARTIAL") + "\","
      + "\"generationComplete\":true,"
      + "\"error\":" + StrOrNull(err) + ","
      + "\"candleGenerationId\":" + StrOrNull(g_lastGenId) + ","
      + "\"candleGenerationState\":\"" + g_lastGenState + "\","
      + "\"candlePublishedAt\":" + IntegerToString(g_lastGenAt) + ","
      + "\"candleGenerationActive\":" + Bool(g_genActive) + ","
      + "\"candleGenerationsAborted\":" + IntegerToString(g_genAborted) + ","
      + "\"missedCycles\":" + IntegerToString(g_missedCycles) + ","
      + "\"lastHandlerMs\":" + IntegerToString(g_lastHandlerMs) + ","
      + "\"maxHandlerMs\":" + IntegerToString(g_maxHandlerMs) + ","
      + "\"publishFailures\":" + IntegerToString(g_publishFailures) + ","
      + "\"lastPublishError\":" + StrOrNull(g_lastPublishError) + "}";

   uchar buf[];
   int len = AppendBytes(buf, 0, json);
   PublishSealed("kwizera_readonly_snapshot.json", buf, len, KWIZERA_QUOTE_MAX);
  }

bool PublishQuotesIfDue()
  {
   ulong now = GetTickCount64();
   if(now + KWIZERA_TICK_MS / 2 < g_nextQuoteMs)
      return false;
   ulong period = (ulong)QuoteIntervalSec() * 1000;
   g_nextQuoteMs += period;
   if(g_nextQuoteMs <= now)
     {
      g_missedCycles += (long)((now - g_nextQuoteMs) / period) + 1;
      g_nextQuoteMs = now + period;
     }
   WriteSnapshot();
   return true;
  }

int OnInit()
  {
   // Exclusive handle: a second instance in this terminal cannot publish.
   g_lock = FileOpen("kwizera_producer.lock", FILE_WRITE|FILE_BIN|FILE_COMMON);
   if(g_lock == INVALID_HANDLE)
     {
      Print("KwizeraReadonlySnapshot: another producer instance holds the writer lock; refusing to start");
      return(INIT_FAILED);
     }
   g_instanceStarted = (long)TimeGMT();
   g_instance = IntegerToString(g_instanceStarted) + "-" + IntegerToString((long)(GetMicrosecondCount() % 1000000))
              + "-" + IntegerToString(ChartID() % 100000);
   string leftovers[] = {"kwizera_readonly_snapshot.json.tmp", "kwizera_readonly_candles.json.tmp",
                         "kwizera_history.response.json.tmp", "kwizera_ticks.response.json.tmp",
                         "kwizera_chart_tick.json.tmp", "kwizera_quote_watch.status.json.tmp"};
   for(int i = 0; i < ArraySize(leftovers); i++)
      if(FileIsExist(leftovers[i], FILE_COMMON))
         FileDelete(leftovers[i], FILE_COMMON);
   RegisterTimeframes();
   if(!EventSetMillisecondTimer(KWIZERA_TICK_MS))
     {
      FileClose(g_lock);
      g_lock = INVALID_HANDLE;
      return(INIT_FAILED);
     }
   WriteSnapshot();
   g_nextQuoteMs = GetTickCount64() + (ulong)QuoteIntervalSec() * 1000;
   Print("KwizeraReadonlySnapshot: v", KWIZERA_EXPERT_VERSION, " build=", KWIZERA_BUILD_ID,
         " contract=", KWIZERA_CONTRACT, " compiledAt=", (long)__DATETIME__, " instance=", g_instance,
         " timer=", QuoteIntervalSec(), "s catalogBatch=", CatalogBatchSize);
   return(INIT_SUCCEEDED);
  }

void OnDeinit(const int reason)
  {
   if(g_lock == INVALID_HANDLE)
      return;
   EventKillTimer();
   ClearGeneration();
   FileClose(g_lock);
   g_lock = INVALID_HANDLE;
   Print("KwizeraReadonlySnapshot: stopped instance=", g_instance, " reason=", reason);
  }

void OnTimer()
  {
   // One event queue serves this program, so quotes go first and all other
   // work in the same event is bounded.
   ulong t0 = GetTickCount64();
   bool quoteCycle = PublishQuotesIfDue();
   // No two blocking acquisitions in a row. Idle slots remain available to candles.
   static bool reserveSlice=false;
   ProcessQuoteWatchRequest();
   if(!reserveSlice && ProcessAcquisitionRequests())
     {
      reserveSlice=true;
      PublishQuotesIfDue();
     }
   else
     {
      reserveSlice=false;
      ProcessCandleSlice();
     }
   if(quoteCycle)
     {
      PublishQuotesIfDue();
      ProcessCatalogBatch();
     }
   g_lastHandlerMs = (long)(GetTickCount64() - t0);
   if(g_lastHandlerMs > g_maxHandlerMs)
      g_maxHandlerMs = g_lastHandlerMs;
  }

void OnTick()
  {
   // Chart-symbol event tick (lightweight). Multi-symbol still uses timer SymbolInfoTick.
   WriteChartTick();
  }
