// Controlled market-data substitutes for the isolated VPS producer gate.
// Never compiled into the production Expert Advisor.
bool   gate_connected = true;
bool   gate_synced = true;
bool   gate_history = true;
bool   gate_fail_move = false;
bool   gate_frozen = false;
int    gate_copy_delay = 0;
int    gate_available = 1000;
int    gate_copies = 0;
long   gate_frozen_at = 0;
long   gate_skew = 0;
string gate_server = "HFMarketsGlobal-Demo";

long GateNow() { return (long)TimeGMT() + 7200 - gate_skew; }
long GateBroker() { return gate_frozen ? gate_frozen_at : GateNow(); }
datetime GateTimeCurrent() { return (datetime)GateBroker(); }
bool GateSymbolSelect(string s, bool v) { return true; }

bool GateSymbolInfoTick(string s, MqlTick &t)
  {
   ZeroMemory(t);
   t.time = (datetime)GateBroker();
   t.time_msc = gate_frozen ? gate_frozen_at * 1000 : GateNow() * 1000 + (long)(GetTickCount64() % 1000);
   t.bid = 1.10000 + (double)(GateBroker() % 100) * 0.00001;
   t.ask = t.bid + 0.0001;
   return true;
  }

int GateTerminalInfoInteger(ENUM_TERMINAL_INFO_INTEGER p)
  {
   if(p == TERMINAL_CONNECTED) return gate_connected ? 1 : 0;
   return TerminalInfoInteger(p);
  }

string GateAccountInfoString(ENUM_ACCOUNT_INFO_STRING p)
  {
   if(p == ACCOUNT_SERVER) return gate_server;
   if(p == ACCOUNT_CURRENCY) return "USD";
   return "Gate Fixture";
  }

long GateAccountInfoInteger(ENUM_ACCOUNT_INFO_INTEGER p)
  {
   if(p == ACCOUNT_LOGIN) return 10000001;
   if(p == ACCOUNT_TRADE_MODE) return ACCOUNT_TRADE_MODE_DEMO;
   return 0;
  }

long GateSeriesInfoInteger(string s, ENUM_TIMEFRAMES tf, ENUM_SERIES_INFO_INTEGER p) { return gate_synced ? 1 : 0; }

int GateCopyRates(string s, ENUM_TIMEFRAMES tf, int start, int count, MqlRates &rates[])
  {
   gate_copies++;
   if(gate_copy_delay > 0) Sleep(gate_copy_delay);
   if(!gate_history) return -1;
   int n = MathMin(count, gate_available);
   int period = PeriodSeconds(tf);
   long tip = (GateBroker() / period) * period - (long)start * period;
   ArrayResize(rates, n);
   bool series = ArrayGetAsSeries(rates);
   for(int i = 0; i < n; i++)
     {
      int k = series ? i : n - 1 - i;
      long t = tip - (long)i * period;
      double base = 1234.5 + (double)((t / period) % 50) * 0.25;
      rates[k].time = (datetime)t;
      rates[k].open = base;
      rates[k].high = base + 1.5;
      rates[k].low = base - 1.5;
      rates[k].close = base + 0.5;
      rates[k].tick_volume = 1000 + i;
      rates[k].real_volume = 0;
      rates[k].spread = 25;
     }
   return n;
  }

bool GateFileMove(string a, int fa, string b, int fb)
  {
   if(gate_fail_move) return false;
   return FileMove(a, fa, b, fb);
  }

int GateCopyTicks(string symbol, MqlTick &ticks[], uint flags, ulong from, uint count)
  {
   if(ArraySize(ticks)!=501 || count>500) return -1;
   for(int i=0;i<(int)count;i++) GateSymbolInfoTick(symbol,ticks[i]);
   return (int)count;
  }

int GateCopyTicksRange(string symbol, MqlTick &ticks[], uint flags, ulong lo, ulong hi)
  {
   if(ArraySize(ticks)!=501) return -1;
   if(lo==3) return 501;
   if(lo==4) return -1;
   if(lo==5) return 0;
   if(lo==6) Sleep(350);
   for(int i=0;i<2;i++)
     {
      GateSymbolInfoTick(symbol,ticks[i]);
      ticks[i].time_msc=(long)hi-1+i;
     }
   return 2;
  }
