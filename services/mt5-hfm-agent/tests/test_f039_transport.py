"""P13-F039 consumer contract and failure/recovery matrix (isolated fixtures).

Set F039_MATRIX_OUT to write one JSON record per case.
"""
import hashlib, json, os, re, sqlite3, sys, tempfile, threading, unittest
from pathlib import Path
from unittest.mock import patch

AGENT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AGENT))
import mt5_control as mc

SOURCE = (AGENT / "mql5/KwizeraReadonlySnapshot.mq5").read_text(encoding="utf-8")
T0 = 1_798_000_000
OFFSET = 7200
RECORDS = []


def seal(doc):
    body = json.dumps(doc, separators=(",", ":")).encode()[:-1]
    return body + b',"integrity":{"algorithm":"sha256","payloadBytes":%d,"sha256":"%s"}}' % (
        len(body), hashlib.sha256(body).hexdigest().encode())


def envelope(kind, instance, started, seq, at, server="HFMarketsGlobal-Demo"):
    return dict(contract=mc.TRANSPORT_CONTRACT, kind=kind, producer=mc.TRANSPORT_PRODUCER, producerVersion="1.50",
                buildId="fixture", compiledAt=T0, terminalBuild=6410, instanceId=instance, instanceStartedAt=started,
                generationId=f"{instance}-{kind[0]}{seq}", provider="HFM_MT5", brokerServer=server, seq=seq,
                observedAt=at, publishedAt=at, generationComplete=True, completeness="COMPLETE", error=None)


def quote_doc(seq, at, broker=None, instance="i1", started=T0 - 100, unchanged=None, connected=True, bid=1.1):
    broker = at + OFFSET if broker is None else broker
    quotes = [dict(symbol=s, bid=bid, ask=bid + .0002, last=0.0, spread=.0002, tickTime=broker,
                   tickTimeMs=broker * 1000, provider="HFM_MT5", environment="demo") for s in mc.CONTRACT_SYMBOLS]
    env = envelope("quotes", instance, started, seq, at)
    env.update(heartbeatAt=at, intervalSec=3, terminalConnected=connected, newestTickTimeMs=broker * 1000,
               brokerAdvanceObserved=True, brokerUnchangedSince=at if unchanged is None else unchanged,
               provenance="SymbolInfoTick", recordCount=len(quotes))
    return dict(source="mql5_readonly_snapshot", schemaVersion=2, seq=seq, brokerTime=broker, gmtTime=at,
                retrievedAt=mc._mql_time(at),
                account=dict(loginExact="10000001", server="HFMarketsGlobal-Demo", demoAccount=True),
                quotes=quotes, expertVersion="1.50", candlesIncluded=False, candles={}, transport=env)


def candle_doc(gen, at, bars=2, instance="i1", started=T0 - 100, close=10.0, missing=(), spread_sec=0, pad=None):
    candles, series, records = {}, [], 0
    for i, s in enumerate(mc.CONTRACT_SYMBOLS):
        for tf in mc.CONTRACT_TIMEFRAMES:
            item = dict(symbol=s, timeframe=tf, requested=bars)
            if (s, tf) in missing:
                series.append(dict(item, count=0, state="UNAVAILABLE", error="COPYRATES_EMPTY"))
                continue
            seen = at + (spread_sec if i else 0)
            rows = [dict(time=T0 + OFFSET - 60 * (bars - k), open=10.0, high=12.0, low=9.0, close=close,
                         tickVolume=5, realVolume=0, spread=1) for k in range(bars)]
            if pad:
                rows[0]["pad"] = "x" * pad
            candles.setdefault(s, {})[tf] = rows
            records += bars
            series.append(dict(item, count=bars, state="COMPLETE", error=None, synchronized=True,
                               brokerTime=seen + OFFSET, observedAt=seen, firstBarTime=rows[0]["time"],
                               lastBarTime=rows[-1]["time"]))
    env = envelope("candles", instance, started, gen * 5, at)
    env.update(generation=gen, publishedAt=at + spread_sec, provenance="CopyRates", requestedBars=bars,
               expectedSeries=108, seriesCount=108 - len(missing), recordCount=records, series=series,
               completeness="PARTIAL" if missing else "COMPLETE")
    return dict(source="mql5_readonly_candles", provider="HFM_MT5", environment="demo", schemaVersion=1,
                seq=gen * 5, brokerTime=at + OFFSET, gmtTime=at, retrievedAt=mc._mql_time(at),
                expertVersion="1.50", candles=candles, transport=env)


def legacy(doc):
    doc = {k: v for k, v in doc.items() if k != "transport"}
    doc["expertVersion"] = "1.40"
    return json.dumps(doc).encode()


class Matrix(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = self.root = Path(tmp.name)
        self.now = float(T0)
        self.running = True
        self.q, self.c = root / "kwizera_readonly_snapshot.json", root / "kwizera_readonly_candles.json"
        overrides = dict(SNAPSHOT_COMMON=self.q, SNAPSHOT_LOCAL=root / "none/q", CANDLES_COMMON=self.c,
                         CANDLES_LOCAL=root / "none/c", RUN_DIR=root / "run", CANDLES_CACHE=root / "run/candles-cache.json",
                         HISTORY_CACHE_DIR=root / "run/history", CATALOG_COMMON_DIR=root, CATALOG_LOCAL_DIR=root / "none",
                         LOG_DIR=root / "logs",
                         connection_status=lambda: {"terminalRunning": self.running, "terminalConnected": self.running},
                         _ondemand_copyrates=lambda *a, **k: {"available": False, "unavailableReason": "FIXTURE_ONDEMAND"})
        for name, value in overrides.items():
            p = patch.object(mc, name, value); p.start(); self.addCleanup(p.stop)
        for p in (patch.dict(os.environ, KWIZERA_HFM_REVISION_DIR=str(root / "rev")),
                  patch.object(mc.time, "time", lambda: self.now),
                  patch.object(mc.time, "time_ns", lambda: int(self.now * 1e9) + self.tick()),
                  patch.object(mc.time, "sleep", lambda s: None)):
            p.start(); self.addCleanup(p.stop)
        self.n = 0
        mc._reset_transport_state()
        self.addCleanup(mc._reset_transport_state)

    def tick(self):
        self.n += 1
        return self.n

    def put(self, path, payload, mtime=None):
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_bytes(payload if isinstance(payload, bytes) else seal(payload))
        stamp = self.now if mtime is None else mtime
        os.utime(tmp, (stamp, stamp))
        tmp.replace(path)

    def snap(self):
        return mc.stream_snapshot()

    def sync(self):
        return mc._sync_periodic_candle_dump_cache()

    def bars(self, symbol="EURUSD", tf="M1"):
        with patch.object(mc, "_load_candle_sources", lambda wait_for_cycle_sec=0, f=mc._load_candle_sources: f()):
            return mc.candles(symbol, tf, 100)

    def note(self, given, expected, actual, wanted):
        RECORDS.append(dict(case=self._testMethodName[5:8].upper(), test=self.id(), input=given,
                            expected=expected, actual=actual, passed=actual == wanted))
        self.assertEqual(actual, wanted)

    def rejected(self, doc):
        self.put(self.q, doc)
        return mc._read_mql_snapshot().get("error")

    def rejected_c(self, doc):
        self.put(self.c, doc)
        return self.sync()["reason"]

    # 1-3 flow
    def test_c01_continuous_flow(self):
        seen = []
        for i in range(1, 21):
            self.now = T0 + 3 * i
            self.put(self.q, quote_doc(i, int(self.now)))
            s = self.snap(); seen.append((s["seq"], s["freshness"], s["brokerProgress"]["state"]))
        self.note("20 advancing quotes", "all LIVE and ADVANCING", sorted({x[1:] for x in seen}), [("LIVE", "ADVANCING")])

    def test_c02_repeated_generations(self):
        out = []
        for g in range(1, 4):
            self.now = T0 + 15 * g
            self.put(self.c, candle_doc(g, int(self.now)))
            out.append(self.sync()["updated"])
        self.note("3 generations", "each accepted", out, [True] * 3)

    def test_c03_large_generation(self):
        self.put(self.c, candle_doc(1, T0, bars=80))
        r = self.sync()
        self.note("108 x 80 bars", "accepted", [r["updated"], self.c.stat().st_size < mc.CANDLE_MAX_BYTES], [True, True])

    # 4-12 transport faults
    def test_c04_near_limit_quote(self):
        d = quote_doc(1, T0); d["note"] = "x" * 20000  # payloadBytes already has its final digit count
        d["note"] += "x" * (mc.CONTRACT_QUOTE_MAX_BYTES - len(seal(d)))
        self.put(self.q, d)
        self.note("quote at 65536 bytes", "accepted", [self.q.stat().st_size, self.snap()["freshness"]], [65536, "LIVE"])

    def test_c05_oversized_quote(self):
        d = quote_doc(1, T0); d["note"] = "x" * 70000
        self.note("oversized contract and legacy quotes", "rejected",
                  [self.rejected(d), self.rejected(b" " * 512_001)], ["MQL_SNAPSHOT_TOO_LARGE"] * 2)

    def test_c06_near_limit_candles(self):
        d = candle_doc(1, T0); d["note"] = ""
        d["note"] = "x" * (mc.CANDLE_MAX_BYTES - len(seal(d)) - 10)
        self.put(self.c, d)
        self.note("candles 10 bytes under 1.5 MB", "accepted", self.sync()["updated"], True)

    def test_c07_oversized_candles(self):
        self.note("1.5 MB + 1", "rejected", self.rejected_c(b" " * 1_500_001), "CANDLES_TOO_LARGE")

    def test_c08_partial_write(self):
        self.put(self.q, quote_doc(1, T0)); self.snap()
        self.q.with_name(self.q.name + ".tmp").write_bytes(seal(quote_doc(2, T0))[:300])
        self.note("half-written temporary file", "reader sees previous complete file", self.snap()["seq"], 1)

    def test_c09_truncated(self):
        raw = seal(quote_doc(1, T0))
        self.note("truncated quote and candles", "rejected",
                  [self.rejected(raw[:-1]), self.rejected_c(seal(candle_doc(1, T0))[:-40])],
                  ["MQL_SNAPSHOT_BAD_JSON", "DUMP_UNREADABLE"])

    def test_c10_malformed(self):
        tampered = seal(quote_doc(1, T0)).replace(b'"bid":1.1', b'"bid":1.2', 1)
        self.note("garbage, array, tampered body", "rejected",
                  [self.rejected(b"{nope"), self.rejected(b"[]"), self.rejected(tampered)],
                  ["MQL_SNAPSHOT_BAD_JSON", "MQL_SNAPSHOT_BAD_JSON", "INTEGRITY_MISMATCH"])

    def test_c11_missing(self):
        s = self.snap()
        self.note("no files", "waiting, no candles", [s["mqlError"], s["freshness"], s["candleCacheSync"]["reason"]],
                  ["MQL_SNAPSHOT_MISSING", "WAITING_FOR_DATA", "NO_DUMP"])

    def test_c12_empty(self):
        self.note("empty files", "rejected", [self.rejected(b""), self.rejected_c(b"")],
                  ["MQL_SNAPSHOT_BAD_JSON", "DUMP_UNREADABLE"])

    # 13-22 ordering and freshness
    def test_c13_duplicate(self):
        self.put(self.q, quote_doc(5, T0)); self.put(self.c, candle_doc(1, T0)); self.snap()
        self.now = T0 + 20
        self.put(self.q, quote_doc(5, T0)); self.put(self.c, candle_doc(1, T0))
        s = self.snap()
        self.put(self.q, quote_doc(5, T0, bid=1.3))
        self.note("republished identical and conflicting duplicates", "original age kept; conflict refused",
                  [s["ageSec"], s["freshness"], s["candleCacheSync"]["reason"], self.snap()["transport"]["rejected"]],
                  [20.0, "STALE", "UNCHANGED_GENERATION", "SEQUENCE_CONFLICT"])

    def test_c14_out_of_order(self):
        self.put(self.q, quote_doc(5, T0)); self.put(self.c, candle_doc(3, T0)); self.snap()
        self.put(self.q, quote_doc(4, T0)); self.put(self.c, candle_doc(2, T0))
        s = self.snap()
        self.note("lower sequence", "newer state retained",
                  [s["seq"], s["transport"]["rejected"], s["candleCacheSync"]["rejected"]],
                  [5, "SEQUENCE_OUT_OF_ORDER", "SEQUENCE_OUT_OF_ORDER"])

    def test_c15_identical_quote(self):
        self.put(self.q, quote_doc(1, T0)); self.snap()
        self.now = T0 + 3
        self.put(self.q, quote_doc(2, T0 + 3, broker=T0 + OFFSET, unchanged=T0))
        s = self.snap()
        self.note("same tick in a new publication", "tick time unchanged",
                  [s["quotes"][0]["tickTime"], s["brokerProgress"]["unchangedSec"]], [T0 + OFFSET, 3.0])

    def test_c16_frozen_broker(self):
        self.now = T0 + 300
        self.put(self.q, quote_doc(9, T0 + 300, broker=T0 + OFFSET, unchanged=T0))
        s = self.snap()
        self.note("broker clock frozen 300 s", "STALLED progress", [s["brokerTime"], s["brokerProgress"]["state"]],
                  [T0 + OFFSET, "STALLED"])

    def test_c17_local_time_advances(self):
        self.put(self.q, quote_doc(1, T0)); self.snap()
        out = []
        for dt in (10, 16, 181):
            self.now = T0 + dt; out.append(self.snap()["freshness"])
        self.note("no new publication", "LIVE, STALE, DISCONNECTED", out, ["LIVE", "STALE", "DISCONNECTED"])

    def test_c18_delayed(self):
        self.now = T0 + 40
        self.put(self.q, quote_doc(9, T0 + 40, broker=T0 + OFFSET, unchanged=T0))
        self.note("broker clock unchanged 40 s", "DELAYED progress", self.snap()["brokerProgress"]["state"], "DELAYED")

    def test_c19_closed(self):
        self.put(self.q, quote_doc(1, T0, broker=T0 - 20000))
        s = self.snap()
        self.note("weekend clocks", "MARKET_CLOSED", [s["freshness"], s["marketClosed"], s["brokerProgress"]["state"]],
                  ["MARKET_CLOSED", True, "MARKET_CLOSED"])

    def test_c20_early_break(self):
        self.now = T0 + 1200
        self.put(self.q, quote_doc(9, T0 + 1200, broker=T0 + OFFSET, unchanged=T0))
        s = self.snap()
        self.note("20 min into a UTC+2 close", "stall exposed, no invented closure",
                  [s["marketClosed"], s["brokerProgress"]["state"]], [False, "STALLED"])

    def test_c21_reopen(self):
        self.put(self.q, quote_doc(1, T0, broker=T0 - 20000)); a = self.snap()["freshness"]
        self.now = T0 + 3; self.put(self.q, quote_doc(2, T0 + 3))
        self.note("closed then advancing", "MARKET_CLOSED to LIVE", [a, self.snap()["freshness"]], ["MARKET_CLOSED", "LIVE"])

    def test_c22_resume(self):
        self.put(self.q, quote_doc(1, T0, connected=False)); a = self.snap()["freshness"]
        self.now = T0 + 3; self.put(self.q, quote_doc(2, T0 + 3)); s = self.snap()
        self.note("broker link lost then restored", "STALE to LIVE", [a, s["freshness"], s["brokerProgress"]["state"]],
                  ["STALE", "LIVE", "ADVANCING"])

    # 23-36 lifecycle
    def test_c23_startup(self):
        d = quote_doc(1, T0); d["transport"]["brokerAdvanceObserved"] = False
        self.put(self.q, d); s = self.snap()
        self.note("first publication, no candles", "progress unconfirmed",
                  [s["brokerProgress"]["state"], s["candleCacheSync"]["reason"]], ["UNCONFIRMED", "NO_DUMP"])

    def test_c24_terminal_restart(self):
        self.put(self.q, quote_doc(50, T0)); self.snap()
        self.running = False; down = self.snap()["freshness"]
        self.running = True; self.now = T0 + 40
        self.put(self.q, quote_doc(1, T0 + 40, instance="i2", started=T0 + 40))
        s = self.snap()
        self.note("terminal down then new instance", "DISCONNECTED then LIVE", [down, s["freshness"], s["seq"]],
                  ["DISCONNECTED", "LIVE", 1])

    def test_c25_expert_restart(self):
        self.put(self.c, candle_doc(9, T0)); self.sync()
        self.now = T0 + 5
        self.put(self.c, candle_doc(1, T0 + 5, instance="i2", started=T0 + 5))
        self.note("new instance generation 1", "accepted as restart", self.sync()["reason"], "ACCEPT_GENERATION_RESTART")

    def test_c26_reader_restart(self):
        self.put(self.c, candle_doc(4, T0)); self.sync()
        mc._reset_transport_state(); same = self.sync()["reason"]
        mc._reset_transport_state(); self.put(self.c, candle_doc(3, T0 - 15))
        self.note("cold reader over persisted cache", "duplicate ignored, older refused", [same, self.sync()["reason"]],
                  ["UNCHANGED_GENERATION", "SEQUENCE_OUT_OF_ORDER"])

    def test_c27_no_history(self):
        self.put(self.q, quote_doc(1, T0))
        r = self.bars()
        self.note("quotes only", "candles unavailable", [r["available"], r["count"]], [False, 0])

    def test_c28_delayed_sync(self):
        self.put(self.c, candle_doc(1, T0, missing={("XAUUSD", "H1")}))
        a = [self.sync()["completeness"], self.bars("XAUUSD", "H1")["available"]]
        self.now = T0 + 15; self.put(self.c, candle_doc(2, T0 + 15))
        self.note("series missing then present", "withheld then served",
                  a + [self.sync()["completeness"], self.bars("XAUUSD", "H1")["available"]], ["PARTIAL", False, "COMPLETE", True])

    def test_c29_spread_generation(self):
        self.now = T0 + 8
        self.put(self.c, candle_doc(1, T0, spread_sec=6))
        a, b = self.bars("EURUSD"), self.bars("XAUUSD")
        self.note("series sampled 6 s apart", "per-series clocks and ages",
                  [a["gmtTime"], b["gmtTime"], b["brokerTime"], a["ageSec"], b["ageSec"]],
                  [T0, T0 + 6, T0 + 6 + OFFSET, 8.0, 2.0])

    def test_c30_bounds_in_source(self):
        self.note("producer limits", "limits match consumer",
                  [f"KWIZERA_CANDLE_MAX     {mc.CANDLE_MAX_BYTES}" in SOURCE, f"KWIZERA_QUOTE_MAX      {mc.CONTRACT_QUOTE_MAX_BYTES}" in SOURCE,
                   f"KWIZERA_MAX_BARS       {mc.CONTRACT_MAX_BARS}" in SOURCE], [True] * 3)

    def test_c31_concurrent(self):
        docs = [(seal(quote_doc(i, T0)), seal(candle_doc(i, T0))) for i in range(1, 16)]
        self.put(self.q, docs[0][0]); self.put(self.c, docs[0][1])

        def writer():
            for q, c in docs[1:]:
                self.put(self.q, q); self.put(self.c, c)
        t = threading.Thread(target=writer); t.start()
        bad = 0
        while t.is_alive():
            bad += "error" in mc._read_mql_snapshot()
            bad += bool(mc._read_candle_dump(self.c, max_age_sec=60).get("error"))
        t.join()
        self.note("writer thread replacing files", "no failed reads", [bad, mc._read_mql_snapshot()["seq"]], [0, 15])

    def test_c32_collision(self):
        self.put(self.q, quote_doc(1, T0)); self.put(self.c, candle_doc(1, T0))
        with patch.object(mc, "_read_bounded", side_effect=PermissionError):
            a = [mc._read_mql_snapshot()["error"], self.sync()["reason"]]
        self.note("access denied once", "transient error then recovery", a + [self.snap()["freshness"]],
                  ["MQL_SNAPSHOT_BAD_JSON:PermissionError", "DUMP_UNREADABLE", "LIVE"])

    def test_c33_failed_publication(self):
        self.put(self.c, candle_doc(1, T0)); self.sync()
        self.now = T0 + 15; self.put(self.c, candle_doc(2, T0 + 15))
        with patch.object(Path, "replace", side_effect=OSError):
            failed = self.sync()["reason"]
        kept = json.loads(mc.CANDLES_CACHE.read_text())["generation"]["generation"]
        self.note("cache replacement fails", "old cache kept, retry succeeds", [failed, kept, self.sync()["updated"]],
                  ["IO_OSError", 1, True])

    def test_c34_interrupted(self):
        self.put(self.q, quote_doc(1, T0)); self.snap()
        self.now = T0 + 30; self.put(self.q, seal(quote_doc(2, T0 + 30))[:500])
        s = self.snap()
        self.note("torn file after a good one", "last verified with original age",
                  [s["seq"], s["ageSec"], s["freshness"], s["transport"]["reusedLastVerified"]], [1, 30.0, "STALE", True])

    def test_c35_incomplete_generation(self):
        self.put(self.c, candle_doc(1, T0)); self.sync()
        self.now = T0 + 15
        d = candle_doc(2, T0 + 15); d["transport"]["generationComplete"] = False
        self.put(self.c, d); a = self.sync()
        e = candle_doc(2, T0 + 15); del e["candles"]["EURUSD"]["M1"]
        self.put(self.c, e); b = self.sync()["rejected"]
        self.put(self.c, candle_doc(3, T0 + 15))
        self.note("incomplete generations then a good one", "refused then recovered",
                  [a["rejected"], a["candleAgeSec"], b, self.sync()["updated"]],
                  ["GENERATION_INCOMPLETE", 15.0, "RECORD_COUNT_MISMATCH", True])

    def test_c36_sequence_reset(self):
        self.put(self.q, quote_doc(90, T0)); self.snap()
        self.now = T0 + 4; self.put(self.q, quote_doc(1, T0 + 4, instance="i2", started=T0 + 4))
        a = self.snap()["seq"]
        self.put(self.q, quote_doc(91, T0))
        self.note("reset by new instance, then old instance replay", "reset accepted, replay refused",
                  [a, self.snap()["transport"]["rejected"]], [1, "STALE_INSTANCE"])

    # 37-45 identity and compatibility
    def test_c37_server(self):
        d = quote_doc(1, T0); d["transport"]["brokerServer"] = d["account"]["server"] = "HFMarketsGlobal-Live1"
        c = candle_doc(1, T0); c["transport"]["brokerServer"] = "Other-Demo"
        self.note("non-allowlisted servers", "rejected", [self.rejected(d), self.rejected_c(c)], ["SERVER_REJECTED"] * 2)

    def test_c38_symbol(self):
        d = quote_doc(1, T0); d["quotes"][1]["symbol"] = "EURUSD"
        c = candle_doc(1, T0); c["candles"]["BTCUSD"] = c["candles"].pop("EURUSD")
        self.note("duplicate and foreign symbols", "rejected", [self.rejected(d), self.rejected_c(c)], ["SYMBOL_REJECTED"] * 2)

    def test_c39_timeframe(self):
        c = candle_doc(1, T0); c["candles"]["EURUSD"]["M7"] = c["candles"]["EURUSD"].pop("M1")
        self.note("unknown timeframe", "rejected", self.rejected_c(c), "TIMEFRAME_REJECTED")

    def test_c40_schema(self):
        a = quote_doc(1, T0); a["schemaVersion"] = 3
        b = quote_doc(1, T0); b["transport"]["contract"] = "hfm-snapshot-transport-v9"
        c = json.dumps({k: v for k, v in quote_doc(1, T0).items() if k != "transport"}).encode()
        self.note("unknown schema, contract, stripped envelope", "rejected",
                  [self.rejected(a), self.rejected(b), self.rejected(c)],
                  ["SCHEMA_UNSUPPORTED", "TRANSPORT_UNSUPPORTED", "TRANSPORT_MISSING"])

    def test_c41_legacy_reader(self):
        q, c = json.loads(seal(quote_doc(1, T0))), json.loads(seal(candle_doc(1, T0)))
        self.note("v1.40 reader field set", "all legacy fields present",
                  [all(k in q for k in ("seq", "brokerTime", "gmtTime", "account", "quotes", "candles", "schemaVersion")),
                   all(k in c for k in ("seq", "brokerTime", "gmtTime", "retrievedAt", "candles")),
                   mc.snapshot_is_well_formed(c["candles"])], [True] * 3)

    def test_c42_new_pair(self):
        self.put(self.q, quote_doc(1, T0)); self.put(self.c, candle_doc(1, T0)); s = self.snap()
        self.note("contract producer and consumer", "contract active",
                  [s["transport"]["contract"], s["candleCacheSync"]["reason"], self.bars()["generationCompleteness"]],
                  [mc.TRANSPORT_CONTRACT, "ACCEPT_BOOTSTRAP_SEQ", "COMPLETE"])

    def test_c43_prior_producer(self):
        self.put(self.q, legacy(quote_doc(700, T0))); self.put(self.c, legacy(candle_doc(100, T0)))
        s = self.snap(); r = self.bars()
        self.now = T0 + 30; self.put(self.c, candle_doc(1, T0 + 30, instance="i2", started=T0 + 30))
        self.note("v1.40 files then upgrade", "legacy served, upgrade accepted",
                  [s["freshness"], "transport" in s, r["available"], self.sync()["reason"]],
                  ["LIVE", False, True, "ACCEPT_GENERATION_UPGRADE"])

    def test_c44_rollback(self):
        self.put(self.q, quote_doc(20, T0)); self.put(self.c, candle_doc(4, T0)); self.snap()
        self.now = T0 + 60
        self.put(self.q, legacy(quote_doc(1, T0 + 60))); self.put(self.c, legacy(candle_doc(1, T0 + 60)))
        s = self.snap()
        self.note("rollback to v1.40", "legacy path resumes",
                  [s["seq"], "transport" in s, s["candleCacheSync"]["reason"], "generationId" in self.bars()],
                  [1, False, "ACCEPT_SEQ_RESET_NEWER_OBS", False])

    def test_c45_source(self):
        a = quote_doc(1, T0); a["source"] = "other"
        b = quote_doc(1, T0); b["transport"]["producer"] = "Other"
        c = candle_doc(1, T0); c["transport"]["provider"] = "FXCM"
        self.note("wrong source, producer, provider", "rejected",
                  [self.rejected(a), self.rejected(b), self.rejected_c(c)], ["SOURCE_MISMATCH"] * 3)

    # 46-50 independence and history
    def test_c46_fresh_mtime(self):
        self.now = T0 + 60; self.put(self.q, quote_doc(1, T0))
        s = self.snap()
        self.note("60 s old observation, new mtime", "STALE", [s["freshness"], s["ageSec"], s["transport"]["fileAgeSec"]],
                  ["STALE", 60.0, 0.0])

    def test_c47_stale_candles(self):
        self.now = T0 + 60; self.put(self.q, quote_doc(1, T0 + 60)); self.put(self.c, candle_doc(1, T0))
        s = self.snap()
        self.note("fresh quotes, old candles", "independent states",
                  [s["freshness"], s["candleCacheSync"]["candleFreshness"], self.bars()["freshness"]], ["LIVE", "STALE", "STALE"])

    def test_c48_stale_quotes(self):
        self.now = T0 + 60; self.put(self.q, quote_doc(1, T0)); self.put(self.c, candle_doc(1, T0 + 60))
        self.note("old quotes, fresh candles", "independent states",
                  [self.snap()["freshness"], self.bars()["freshness"]], ["STALE", "LIVE"])

    def test_c49_transition_clocks(self):
        self.put(self.q, quote_doc(1, T0, broker=T0 - 9000)); self.snap()
        self.now = T0 + 3; self.put(self.q, quote_doc(2, T0 + 3)); s = self.snap()
        self.note("transition clocks", "pair passed through unchanged",
                  [s["brokerTime"] - s["gmtTime"], s["marketClosed"]], [OFFSET, False])

    def test_c50_history(self):
        self.put(self.c, candle_doc(1, T0)); first = self.bars()["candles"][0]["materialRevisionId"]
        self.now = T0 + 15; self.put(self.c, candle_doc(2, T0 + 15)); same = self.bars()["candles"][0]["materialRevisionId"]
        self.now = T0 + 30; self.put(self.c, candle_doc(3, T0 + 30, close=11.0)); new = self.bars()["candles"][0]["materialRevisionId"]
        old = mc.candles("EURUSD", "M1", 10, as_of_utc_sec=T0 + 20)["candles"][0]["close"]
        late = mc.candles("EURUSD", "M1", 10, as_of_utc_sec=T0 + 40)["candles"][0]["close"]
        with sqlite3.connect(mc._revision_path()) as db:
            rows = db.execute("SELECT COUNT(*) FROM revisions").fetchone()[0]
        self.note("same then revised material", "one revision each; cutoff replay",
                  [first == same, new != first, old, late, rows], [True, True, 10.0, 11.0, 4])


class SourceContract(unittest.TestCase):
    def test_read_only(self):
        code = re.sub(r"//.*", "", SOURCE)
        self.assertIsNone(re.search(r"\b(OrderSend|OrderSendAsync|PositionClose|WebRequest)\s*\(|\bCTrade\b|#import", code))

    def test_identity(self):
        self.assertIn(f'#define KWIZERA_EXPERT_VERSION "{mc.EXPERT_SOURCE_VERSION}"', SOURCE)
        self.assertIn(f'#property version   "{mc.EXPERT_SOURCE_VERSION}"', SOURCE)
        self.assertIn(f'"{mc.TRANSPORT_CONTRACT}"', SOURCE)

    def test_universe(self):
        self.assertEqual(tuple(re.findall(r'RegisterTimeframe\(PERIOD_\w+, "(\w+)"\)', SOURCE)), mc.CONTRACT_TIMEFRAMES)
        listed = re.search(r"g_candleSymbols\[KWIZERA_SYMBOLS\] = \{([^}]*)\}", SOURCE).group(1)
        self.assertEqual(tuple(re.findall(r'"(\w+)"', listed)), mc.CONTRACT_SYMBOLS)
        self.assertRegex(SOURCE, r"input int CandleBars = 64;")

    def test_bounded_scheduling(self):
        body = SOURCE[SOURCE.index("void WriteSnapshot()"):SOURCE.index("bool PublishQuotesIfDue()")]
        self.assertNotIn("CopyRates", body)
        self.assertIn("GetTickCount64() - now >= KWIZERA_SLICE_MS", SOURCE)
        self.assertIn("FILE_COMMON|FILE_REWRITE", SOURCE)
        self.assertNotRegex(SOURCE, r'FileOpen\("kwizera_readonly_(snapshot|candles)\.json"')

    def test_candle_cadence_fits_live_limit(self):
        num = lambda pattern: int(re.search(pattern, SOURCE).group(1))
        tick = num(r"#define KWIZERA_TICK_MS\s+(\d+)") / 1000
        per_slice = num(r"#define KWIZERA_SLICE_SERIES\s+(\d+)")
        cap = num(r"#define KWIZERA_CANDLE_PERIOD_MAX_MS\s+(\d+)") / 1000
        period = num(r"input int CandleEveryN = (\d+);") * num(r"input int SnapshotIntervalSec = (\d+);")
        self.assertLessEqual(period, cap)
        self.assertIn("if(period > KWIZERA_CANDLE_PERIOD_MAX_MS)", SOURCE)
        # Oldest served age: one period, the next generation's slices and publication,
        # one second of clock truncation and three seconds of headroom.
        oldest = cap + -(-108 // per_slice) * tick + 1 + 3
        self.assertEqual(mc._freshness_from_age(oldest), "LIVE")


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=2).result
    if os.environ.get("F039_MATRIX_OUT"):
        Path(os.environ["F039_MATRIX_OUT"]).write_text(json.dumps(RECORDS, indent=1))
    sys.exit(0 if result.wasSuccessful() else 1)
