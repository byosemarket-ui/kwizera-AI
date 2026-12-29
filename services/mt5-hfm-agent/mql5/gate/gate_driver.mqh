// Driver appended to the substituted producer source for the isolated gate.
string gate_last = "";
ulong  gate_started = 0;
bool   gate_running = false;

void GateLog(const string line)
  {
   int h = FileOpen("gate_events.log", FILE_READ|FILE_WRITE|FILE_TXT|FILE_ANSI|FILE_COMMON|FILE_SHARE_READ);
   if(h == INVALID_HANDLE) return;
   FileSeek(h, 0, SEEK_END);
   FileWriteString(h, line + "\n");
   FileClose(h);
  }

void GateReset()
  {
   g_seq = 0; g_genNumber = 0; g_nextGenMs = 0; g_lastGenId = ""; g_lastGenState = "NONE"; g_lastGenAt = 0;
   g_genAborted = 0; g_maxHandlerMs = 0; g_lastHandlerMs = 0; g_missedCycles = 0; g_lastBroker = 0;
   g_brokerAdvancedAt = 0; g_brokerAdvanceSeen = false; g_publishFailures = 0; g_lastPublishError = "";
  }

void GateApply(const string cmd)
  {
   string kv[];
   StringSplit(cmd, ' ', kv);
   for(int i = 1; i < ArraySize(kv); i++)
     {
      string p[];
      if(StringSplit(kv[i], '=', p) != 2) continue;
      string k = p[0];
      int v = (int)StringToInteger(p[1]);
      if(k == "connected") gate_connected = v != 0;
      else if(k == "synced") gate_synced = v != 0;
      else if(k == "history") gate_history = v != 0;
      else if(k == "failmove") gate_fail_move = v != 0;
      else if(k == "delay") gate_copy_delay = v;
      else if(k == "available") gate_available = v;
      else if(k == "bars") CandleBars = v;
      else if(k == "every") { CandleEveryN = v; GateLog("period ms=" + IntegerToString((long)CandlePeriodMs())); }
      else if(k == "interval") { SnapshotIntervalSec = v; g_nextQuoteMs = GetTickCount64(); }
      else if(k == "freeze") { gate_frozen = v != 0; gate_frozen_at = GateNow() - (v > 1 ? v : 0); }
      else if(k == "now") g_nextGenMs = 0;
      else if(k == "expire") g_genStartMs -= KWIZERA_SYNC_GRACE_MS;
      else if(k == "overrun") g_genStartMs -= KWIZERA_GEN_LIMIT_MS + 1000;
      else if(k == "restart")
        {
         ProducerDeinit(REASON_RECOMPILE);
         GateReset();
         gate_running = ProducerInit() == INIT_SUCCEEDED;
         GateLog("restarted " + g_instance);
        }
      else if(k == "contend")
        {
         int held = g_lock;
         int rc = ProducerInit();
         ProducerDeinit(REASON_INITFAILED);
         g_lock = held;
         GateLog("contend rc=" + IntegerToString(rc));
        }
      else if(k == "oversize")
        {
         string big; StringInit(big, 70000, 'x');
         GateLog("oversize published=" + Bool(PublishText("gate_oversize.json", big, KWIZERA_QUOTE_MAX)));
        }
      else if(k == "stop") { TerminalClose(0); }
     }
   GateLog("applied " + kv[0]);
  }

int OnInit()
  {
   gate_started = GetTickCount64();
   gate_running = ProducerInit() == INIT_SUCCEEDED;
   GateLog("init " + Bool(gate_running) + " " + g_instance);
   return gate_running ? INIT_SUCCEEDED : INIT_FAILED;
  }

void OnDeinit(const int reason) { ProducerDeinit(reason); }

void OnTimer()
  {
   string cmd = ReadTextFile("gate_control.txt");
   if(StringLen(cmd) > 0 && cmd != gate_last) { gate_last = cmd; GateApply(cmd); }
   int before = gate_copies;
   ulong seq = g_seq;
   string gen = g_lastGenId;
   ulong t0 = GetTickCount64();
   ProducerTimer();
   ulong spent = GetTickCount64() - t0;
   GateLog("event t=" + IntegerToString((long)(t0 - gate_started)) + " ms=" + IntegerToString((long)spent)
      + " copies=" + IntegerToString(gate_copies - before) + " quote=" + Bool(seq != g_seq)
      + " gen=" + (gen != g_lastGenId ? g_lastGenId : "-") + " state=" + g_lastGenState
      + " active=" + Bool(g_genActive) + " failures=" + IntegerToString(g_publishFailures));
   if(GetTickCount64() - gate_started > 900000) TerminalClose(1);
  }

void OnTick() { ProducerTick(); }
