// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ulgen Bridge EA: sends this terminal's symbols, bars and ticks to Ulgen Bridge, a small
// program on the same computer, which passes them to the Ulgen chart in the browser.
// MQL5 sockets connect out only (no listening), so the EA is the client.
//
// Wire (one line per message):
//   EA -> bridge: JSON  {"t":"hello"...}, {"t":"symbols"...}, {"t":"rates"...}, {"t":"ticks"...}
//   bridge -> EA: text, fields split by TAB:
//     RATES <id> <symbol> <M1|M5|M15|M30|H1> <to: UTC seconds, 0 = now> <count>
//     WATCH <symbol> <symbol> ...
// Times sent are UTC (MT5 dates bars and ticks in the broker's server time).
#property copyright "Ulgen contributors"
#property version   "1.00"
#property description "Sends this terminal's symbols, bars and ticks to Ulgen Bridge on this computer."

input string BridgeHost = "127.0.0.1";
input int    BridgePort = 47615;

int      sock = INVALID_HANDLE;
string   inbuf = "";
datetime lastTry = 0;
datetime offsetAt = 0;
int      serverOffset = 0;          // seconds: server time - UTC
int      lastError = 0;             // the last connect failure printed
string   watched[];
long     lastMsc[];                 // newest tick sent per watched symbol (server ms)
bool     byLast[];                  // chart by Last (exchange instruments) instead of Bid

// Rate requests wait while the terminal downloads history.
struct Pending { long id; string sym; ENUM_TIMEFRAMES tf; long to; int count; uint deadline; };
Pending  pending[];

int OnInit()
  {
   EventSetMillisecondTimer(100);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Drop();
  }

void OnTick() {}

void OnTimer()
  {
   if(sock == INVALID_HANDLE)
     {
      if(TimeLocal() - lastTry < 2) return;
      lastTry = TimeLocal();
      Connect();
      return;
     }
   if(!SocketIsConnected(sock)) { Drop(); return; }
   if(TimeLocal() - offsetAt >= 60) UpdateOffset();
   ReadLines();
   ServeRates();
   SendTicks();
  }

void UpdateOffset()
  {
   offsetAt = TimeLocal();
   long diff = (long)(TimeTradeServer() - TimeGMT());
   serverOffset = (int)(MathRound(diff / 900.0) * 900);   // servers sit on whole quarter hours
  }

void Connect()
  {
   ResetLastError();
   sock = SocketCreate();
   if(sock == INVALID_HANDLE) { Print("Ulgen: SocketCreate failed ", GetLastError()); return; }
   ResetLastError();
   if(!SocketConnect(sock, BridgeHost, BridgePort, 1000))
     {
      int err = GetLastError();
      // Once per kind of failure: the EA retries every 2 s.
      if(err != lastError)
        {
         lastError = err;
         if(err == 4014) Print("Ulgen: add ", BridgeHost, " to Tools > Options > Expert Advisors > Allow WebRequest for listed URL (error 4014)");
         else Print("Ulgen: cannot reach Ulgen Bridge at ", BridgeHost, ":", BridgePort, " (error ", err, "). Is it running?");
        }
      SocketClose(sock);
      sock = INVALID_HANDLE;
      return;
     }
   inbuf = "";
   lastError = 0;
   ArrayResize(watched, 0); ArrayResize(lastMsc, 0); ArrayResize(byLast, 0); ArrayResize(pending, 0);
   UpdateOffset();
   Print("Ulgen: connected to the bridge");
   Send(StringFormat("{\"t\":\"hello\",\"v\":1,\"company\":\"%s\",\"server\":\"%s\",\"offset\":%d}",
                     Esc(AccountInfoString(ACCOUNT_COMPANY)), Esc(AccountInfoString(ACCOUNT_SERVER)), serverOffset));
   SendSymbols();
  }

void Drop()
  {
   if(sock != INVALID_HANDLE) SocketClose(sock);
   sock = INVALID_HANDLE;
  }

bool Send(string line)
  {
   if(sock == INVALID_HANDLE) return false;
   uchar buf[];
   int n = StringToCharArray(line + "\n", buf, 0, WHOLE_ARRAY, CP_UTF8) - 1;   // without the trailing zero
   int off = 0;
   while(off < n)
     {
      uchar part[];
      ArrayCopy(part, buf, 0, off, n - off);
      int sent = SocketSend(sock, part, n - off);
      if(sent <= 0) { Drop(); return false; }
      off += sent;
     }
   return true;
  }

string Esc(string s)
  {
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\n", " ");
   StringReplace(s, "\r", " ");
   StringReplace(s, "\t", " ");
   return s;
  }

void SendSymbols()
  {
   int total = SymbolsTotal(false);
   string rows = "";
   int inBatch = 0;
   for(int i = 0; i < total; i++)
     {
      string s = SymbolName(i, false);
      string row = StringFormat("{\"name\":\"%s\",\"desc\":\"%s\",\"path\":\"%s\",\"digits\":%d,\"base\":\"%s\",\"quote\":\"%s\",\"calc\":%d,\"last\":%s}",
                                Esc(s), Esc(SymbolInfoString(s, SYMBOL_DESCRIPTION)), Esc(SymbolInfoString(s, SYMBOL_PATH)),
                                (int)SymbolInfoInteger(s, SYMBOL_DIGITS), Esc(SymbolInfoString(s, SYMBOL_CURRENCY_BASE)),
                                Esc(SymbolInfoString(s, SYMBOL_CURRENCY_PROFIT)), (int)SymbolInfoInteger(s, SYMBOL_TRADE_CALC_MODE),
                                SymbolInfoInteger(s, SYMBOL_CHART_MODE) == SYMBOL_CHART_MODE_LAST ? "true" : "false");
      rows += (inBatch > 0 ? "," : "") + row;
      inBatch++;
      if(inBatch == 200 || i == total - 1)
        {
         Send(StringFormat("{\"t\":\"symbols\",\"total\":%d,\"rows\":[%s]}", total, rows));
         rows = "";
         inBatch = 0;
        }
     }
   if(total == 0) Send("{\"t\":\"symbols\",\"total\":0,\"rows\":[]}");
  }

void ReadLines()
  {
   uint len = SocketIsReadable(sock);
   if(len > 0)
     {
      uchar b[];
      int r = SocketRead(sock, b, len, 10);
      if(r < 0) { Drop(); return; }
      inbuf += CharArrayToString(b, 0, r, CP_UTF8);
     }
   int nl;
   while((nl = StringFind(inbuf, "\n")) >= 0)
     {
      string line = StringSubstr(inbuf, 0, nl);
      inbuf = StringSubstr(inbuf, nl + 1);
      StringReplace(line, "\r", "");
      if(StringLen(line) > 0) Command(line);
     }
  }

ENUM_TIMEFRAMES Tf(string s)
  {
   if(s == "M1") return PERIOD_M1;
   if(s == "M5") return PERIOD_M5;
   if(s == "M15") return PERIOD_M15;
   if(s == "M30") return PERIOD_M30;
   if(s == "H1") return PERIOD_H1;
   return PERIOD_CURRENT;
  }

void Command(string line)
  {
   string f[];
   int n = StringSplit(line, '\t', f);
   if(n >= 6 && f[0] == "RATES")
     {
      int k = ArraySize(pending);
      ArrayResize(pending, k + 1);
      pending[k].id = StringToInteger(f[1]);
      pending[k].sym = f[2];
      pending[k].tf = Tf(f[3]);
      pending[k].to = StringToInteger(f[4]);
      pending[k].count = (int)MathMin(MathMax(StringToInteger(f[5]), 1), 5000);
      pending[k].deadline = GetTickCount() + 8000;
      SymbolSelect(f[2], true);
     }
   else if(n >= 1 && f[0] == "WATCH")
     {
      string next[];
      ArrayResize(next, n - 1);
      for(int i = 1; i < n; i++) next[i - 1] = f[i];
      Watch(next);
     }
  }

void Watch(string &next[])
  {
   string w[]; long m[]; bool l[];
   int n = ArraySize(next);
   ArrayResize(w, n); ArrayResize(m, n); ArrayResize(l, n);
   for(int i = 0; i < n; i++)
     {
      w[i] = next[i];
      m[i] = -1;
      for(int j = 0; j < ArraySize(watched); j++) if(watched[j] == next[i]) m[i] = lastMsc[j];
      l[i] = SymbolInfoInteger(next[i], SYMBOL_CHART_MODE) == SYMBOL_CHART_MODE_LAST;
      if(m[i] < 0)
        {
         SymbolSelect(next[i], true);
         MqlTick t;
         m[i] = SymbolInfoTick(next[i], t) ? (long)t.time_msc : 0;
        }
     }
   ArrayCopy(watched, w); ArrayResize(watched, n);
   ArrayCopy(lastMsc, m); ArrayResize(lastMsc, n);
   ArrayCopy(byLast, l); ArrayResize(byLast, n);
  }

void ServeRates()
  {
   for(int k = ArraySize(pending) - 1; k >= 0; k--)
     {
      MqlRates r[];
      int got;
      if(pending[k].tf == PERIOD_CURRENT) got = 0;
      else if(pending[k].to <= 0) got = CopyRates(pending[k].sym, pending[k].tf, 0, pending[k].count, r);
      else got = CopyRates(pending[k].sym, pending[k].tf, (datetime)(pending[k].to + serverOffset - 1), pending[k].count, r);
      // The terminal may still be downloading: try again until the deadline.
      if(got <= 0 && pending[k].tf != PERIOD_CURRENT && GetTickCount() < pending[k].deadline) continue;
      int digits = (int)SymbolInfoInteger(pending[k].sym, SYMBOL_DIGITS);
      string rows = "";
      for(int i = 0; i < got; i++)
        {
         rows += StringFormat("%s[%I64d,%s,%s,%s,%s,%I64d,%I64d]", i > 0 ? "," : "", (long)r[i].time - serverOffset,
                              DoubleToString(r[i].open, digits), DoubleToString(r[i].high, digits),
                              DoubleToString(r[i].low, digits), DoubleToString(r[i].close, digits),
                              r[i].tick_volume, r[i].real_volume);
        }
      Send(StringFormat("{\"t\":\"rates\",\"id\":%I64d,\"rows\":[%s]}", pending[k].id, rows));
      ArrayRemove(pending, k, 1);
     }
  }

void SendTicks()
  {
   for(int i = 0; i < ArraySize(watched); i++)
     {
      MqlTick t[];
      int n = CopyTicks(watched[i], t, COPY_TICKS_ALL, (ulong)(lastMsc[i] + 1), 1000);
      if(n <= 0) continue;
      int digits = (int)SymbolInfoInteger(watched[i], SYMBOL_DIGITS);
      string rows = "";
      int sent = 0;
      for(int k = 0; k < n; k++)
        {
         lastMsc[i] = (long)t[k].time_msc;
         // Bars are built from Bid (or Last on exchange instruments): live ticks follow the same price.
         bool use = byLast[i] ? (t[k].flags & TICK_FLAG_LAST) != 0 : (t[k].flags & TICK_FLAG_BID) != 0;
         if(!use) continue;
         double price = byLast[i] ? t[k].last : t[k].bid;
         double vol = byLast[i] ? t[k].volume_real : 1;
         rows += StringFormat("%s[%I64d,%s,%s]", sent > 0 ? "," : "", (long)t[k].time_msc - (long)serverOffset * 1000,
                              DoubleToString(price, digits), DoubleToString(vol, 8));
         sent++;
        }
      if(sent > 0) Send(StringFormat("{\"t\":\"ticks\",\"s\":\"%s\",\"rows\":[%s]}", Esc(watched[i]), rows));
     }
  }
