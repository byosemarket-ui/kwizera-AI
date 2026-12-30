"""VPS-only gate that executes the compiled producer inside an isolated MT5 terminal.

Generic CI cannot run MetaTrader. This gate compiles the exact producer source with
controlled market-data substitutes, runs it in an offline lab terminal that has no
broker account, and checks the published files with the real Python consumer.

Usage (root on the VPS):
  python3 run_gate.py --lab /var/tmp/lab --out /var/tmp/gate-evidence [--user kwizera-build]

The lab must contain <lab>/prefix (a Wine prefix owned by --user) with
drive_c/lab/{terminal64.exe,MetaEditor64.exe,MQL5/Include,Bases/Default}.
"""
import argparse, hashlib, json, os, pwd, re, shutil, subprocess, sys, tempfile, threading, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
AGENT = HERE.parents[1]
SOURCE = HERE.parent / "KwizeraReadonlySnapshot.mq5"
SUBSTITUTE = ("SymbolSelect", "SymbolInfoTick", "TimeCurrent", "TerminalInfoInteger", "AccountInfoString",
              "AccountInfoInteger", "SeriesInfoInteger", "CopyRates", "FileMove", "CopyTicks", "CopyTicksRange")


def build_source(text):
    for name in SUBSTITUTE:
        text, n = re.subn(rf"\b{name}\(", f"Gate{name}(", text)
        assert n, name
    for name in ("Init", "Deinit", "Timer", "Tick"):
        text, n = re.subn(rf"\bOn{name}\(", f"Producer{name}(", text)
        assert n == 1, name
    text = re.sub(r"^input int ", "int ", text, flags=re.M)
    anchor = "#include <Trade/AccountInfo.mqh>\n"
    assert anchor in text
    text = text.replace(anchor, anchor + (HERE / "gate_stubs.mqh").read_text())
    return text + "\n" + (HERE / "gate_driver.mqh").read_text()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lab", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--user", default="kwizera-build")
    ap.add_argument("--wine", default="/opt/wine-staging/bin")
    ap.add_argument("--quota", default="70%")
    args = ap.parse_args()
    lab, out = Path(args.lab).resolve(), Path(args.out).resolve()
    prefix, term = lab / "prefix", lab / "prefix/drive_c/lab"
    if str(prefix).startswith("/home/mt5") or (term / "Config/accounts.dat").exists():
        raise SystemExit("refusing to run against a production or credentialed terminal")
    out.mkdir(parents=True, exist_ok=True)
    account = pwd.getpwnam(args.user)
    common = prefix / f"drive_c/users/{args.user}/AppData/Roaming/MetaQuotes/Terminal/Common/Files"

    def own(path):
        os.chown(path, account.pw_uid, account.pw_gid)

    def put(path, text):
        tmp = path.with_name(path.name + ".gate")
        tmp.write_bytes(text.encode())
        own(tmp)
        tmp.replace(path)

    def wine(command, limit, quota):
        env = (f"export HOME={lab} WINEPREFIX={prefix} WINEARCH=win64 WINEDEBUG=-all "
               f"PATH={args.wine}:/usr/bin:/bin 'WINEDLLOVERRIDES=mscoree,mshtml='; ")
        return ["systemd-run", "--quiet", "--wait", "--pipe", "--collect", f"--uid={args.user}",
                "-p", "PrivateNetwork=yes", "-p", "MemoryMax=1200M", "-p", f"CPUQuota={quota}",
                "-p", f"RuntimeMaxSec={limit}", "-p", "Nice=5", "/bin/bash", "-c",
                env + f"xvfb-run -a -s '-screen 0 1280x800x24' bash -c '{command}'"]

    raw = SOURCE.read_bytes()
    build = prefix / "drive_c/gatebuild"
    shutil.rmtree(build, ignore_errors=True)
    build.mkdir()
    own(build)
    put(build / "KwizeraGate.mq5", build_source(raw.decode().replace("\r\n", "\n")))
    put(build / "c.bat", "@echo off\r\ncd /d C:\\gatebuild\r\nC:\\lab\\MetaEditor64.exe /portable "
        "/compile:KwizeraGate.mq5 /include:C:\\lab\\MQL5 /log\r\n")
    subprocess.run(wine(f"cd {build}; wine cmd /c c.bat; wineserver -w", 300, "100%"),
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    log = (build / "KwizeraGate.log").read_bytes().decode("utf-16", "replace")
    (out / "gate-compile.log").write_text(log)
    if "Result: 0 errors" not in log:
        print(log)
        return 2
    target = term / "MQL5/Experts/KwizeraGate.ex5"
    shutil.copy(build / "KwizeraGate.ex5", target)
    own(target)
    common.mkdir(parents=True, exist_ok=True)
    for f in common.iterdir():
        f.unlink()
    put(term / "gate.ini", "[Common]\r\nNewsEnable=0\r\n[Experts]\r\nAllowLiveTrading=0\r\nEnabled=1\r\n"
        "[StartUp]\r\nExpert=KwizeraGate\r\nSymbol=EURUSD\r\nPeriod=H1\r\n")

    work = Path(tempfile.mkdtemp(prefix="kwizera-gate-"))
    os.environ.update(WINEPREFIX=str(work / "none"), KWIZERA_MT5_HFM_RUN_DIR=str(work / "run"),
                      KWIZERA_HFM_REVISION_DIR=str(work / "rev"))
    sys.path.insert(0, str(AGENT))
    import mt5_control as mc
    quotes, candles = common / "kwizera_readonly_snapshot.json", common / "kwizera_readonly_candles.json"
    mc.SNAPSHOT_COMMON, mc.CANDLES_COMMON = quotes, candles
    mc.CATALOG_COMMON_DIR = common
    mc.connection_status = lambda: {"terminalRunning": True, "terminalConnected": True}

    terminal = subprocess.Popen(wine(f"cd {term}; wine ./terminal64.exe /portable /config:gate.ini; wineserver -k",
                                     1000, args.quota), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    results, counter = [], [0]
    reads = {"ok": 0, "torn": 0, "stop": False}

    def hammer():
        while not reads["stop"]:
            for path in (quotes, candles):
                try:
                    json.loads(path.read_bytes())
                    reads["ok"] += 1
                except FileNotFoundError:
                    pass
                except ValueError:
                    reads["torn"] += 1
            time.sleep(0.1)

    def events():
        path = common / "gate_events.log"
        return path.read_text(errors="replace").splitlines() if path.exists() else []

    def parsed(since=0):
        rows = []
        for line in events()[since:]:
            if line.startswith("event "):
                rows.append(dict(p.split("=", 1) for p in line.split()[1:] if "=" in p))
        return rows

    def wait(predicate, limit, what):
        end = time.time() + limit
        while time.time() < end:
            if terminal.poll() is not None:
                raise AssertionError(f"terminal exited while waiting for {what}")
            try:
                value = predicate()
            except (FileNotFoundError, KeyError):
                value = None
            if value:
                return value
            time.sleep(0.25)
        raise AssertionError(f"timeout waiting for {what}")

    def ctl(command):
        counter[0] += 1
        put(common / "gate_control.txt", f"c{counter[0]} {command}")
        wait(lambda: f"applied c{counter[0]}" in events(), 30, command)

    def doc(path):
        return json.loads(path.read_bytes())

    def env(path):
        return doc(path)["transport"]

    def next_generation(limit=60):
        before = env(candles)["generationId"] if candles.exists() else None
        return wait(lambda: (lambda d: d if d["transport"]["generationId"] != before else None)(doc(candles)),
                    limit, "next candle generation")

    def next_quote(limit=15):
        before = env(quotes)["generationId"]
        return wait(lambda: (lambda d: d if d["transport"]["generationId"] != before else None)(doc(quotes)),
                    limit, "next quote")

    def gaps(rows):
        times = [int(r["t"]) for r in rows if r["quote"] == "true"]
        return [(b - a) / 1000 for a, b in zip(times, times[1:])]

    def keep(name, path):
        shutil.copy(path, out / name)

    def case(cid, title, fn):
        started = time.time()
        try:
            detail, ok = fn(), True
        except Exception as exc:  # recorded as a failed case
            detail, ok = f"{type(exc).__name__}: {exc}", False
        results.append({"id": cid, "title": title, "passed": ok, "seconds": round(time.time() - started, 1),
                        "detail": detail})
        print(("PASS " if ok else "FAIL ") + cid, title, json.dumps(detail), flush=True)

    def check(cond, msg):
        if not cond:
            raise AssertionError(msg)

    def cadence(rows, limit=5.0):
        g = gaps(rows)
        check(g and max(g) <= limit, f"quote gaps {g}")
        return {"quotes": len(g) + 1, "maxGapSec": max(g), "maxEventMs": max(int(r["ms"]) for r in rows),
                "maxCopiesPerEvent": max(int(r["copies"]) for r in rows)}

    try:
        wait(lambda: any(e.startswith("init true") for e in events()), 180, "producer init")
        reader = threading.Thread(target=hammer, daemon=True)
        reader.start()

        def startup():
            d = wait(lambda: doc(candles), 60, "first generation")
            snap = mc.stream_snapshot()
            check(snap["freshness"] == "LIVE" and len(snap["quotes"]) == 9, snap.get("mqlError"))
            check(snap["candleCacheSync"].get("completeness") == "COMPLETE", snap["candleCacheSync"])
            bars = mc.candles("XAUUSD", "W1", 64)
            check(bars["count"] == 64 and bars["generationId"] == d["transport"]["generationId"], bars)
            keep("startup-quotes.json", quotes); keep("startup-candles.json", candles)
            return {"generationId": d["transport"]["generationId"], "bytes": candles.stat().st_size,
                    "generationMs": d["transport"]["generationMs"]}
        case("G01", "startup publishes validated quotes and a complete generation", startup)

        def steady():
            mark = len(events())
            gens, ages, seen = [], [], env(candles)["generationId"]
            end = time.time() + 60
            while len(gens) < 3:
                check(time.time() < end, "timeout waiting for three generations")
                sync = mc._sync_periodic_candle_dump_cache()
                check(sync.get("candleFreshness") == "LIVE", sync)
                ages.append(sync["candleAgeSec"])
                if sync["generationId"] != seen:
                    seen = sync["generationId"]
                    gens.append(env(candles))
                time.sleep(0.25)
            c = cadence(parsed(mark))
            check(c["maxCopiesPerEvent"] <= 54, c)
            check(max(ages) <= 12, f"candle age {max(ages)}")
            check(all(g["completeness"] == "COMPLETE" and g["recordCount"] == 6912 for g in gens), "incomplete")
            ctl("every=5")
            check("period ms=6000" in events(), "legacy period not capped")
            ctl("every=2")
            return {**c, "candleSamples": len(ages), "maxCandleAgeSec": round(max(ages), 2),
                    "generations": [{k: g[k] for k in ("generationMs", "slices", "maxSliceMs", "serializeMs")} for g in gens]}
        case("G02", "three full generations at the default cadence keep candles LIVE", steady)

        def contend():
            ctl("contend=1")
            check("contend rc=1" in events() or any(e.startswith("contend rc=") and e != "contend rc=0" for e in events()), "second writer admitted")
            return [e for e in events() if e.startswith("contend")]
        case("G03", "a competing writer is refused", contend)

        def slow():
            ctl("delay=40 every=1 now=1")
            next_generation()
            mark = len(events())
            gens = [next_generation()["transport"] for _ in range(2)]
            c = cadence(parsed(mark))
            check(c["maxCopiesPerEvent"] <= 8, c)
            ctl("delay=0")
            return {**c, "generations": [{k: g[k] for k in ("generationMs", "slices", "maxSliceMs")} for g in gens]}
        case("G04", "slow CopyRates stays sliced and quotes keep cadence", slow)

        def large():
            ctl("bars=500 now=1")
            next_generation()
            mark = len(events())
            d = next_generation()
            check(d["transport"]["requestedBars"] == 80 and d["transport"]["recordCount"] == 8640, d["transport"]["recordCount"])
            sync = mc._sync_periodic_candle_dump_cache()
            check(sync.get("completeness") == "COMPLETE", sync)
            size = candles.stat().st_size
            ctl("bars=64")
            return {"bytes": size, "maxEventMs": max(int(r["ms"]) for r in parsed(mark))}
        case("G05", "maximum supported history depth", large)

        def no_history():
            ctl("interval=2 history=0 synced=0 now=1")
            wait(lambda: parsed()[-1]["active"] == "true", 15, "active generation")
            before = env(candles)["generationId"]
            mark = len(events())
            time.sleep(4.5)
            c = cadence(parsed(mark))
            check(c["maxCopiesPerEvent"] == 0, "CopyRates called on unsynchronized history")
            wait(lambda: any(r["state"] == "NO_HISTORY_AVAILABLE" for r in parsed(mark)), 20, "abandon")
            check(env(candles)["generationId"] == before, "empty generation replaced the previous one")
            ctl("interval=3")
            ctl("history=1 synced=1")
            next_generation()
            return c
        case("G06", "unavailable history defers, then keeps the previous generation", no_history)

        def delayed_sync():
            ctl("synced=0 now=1")
            wait(lambda: parsed()[-1]["active"] == "true", 15, "active generation")
            time.sleep(2)
            ctl("synced=1")
            g = next_generation()["transport"]
            check(g["completeness"] == "COMPLETE" and g["deferrals"] > 0, g["deferrals"])
            return {"deferrals": g["deferrals"], "generationMs": g["generationMs"]}
        case("G07", "delayed synchronization completes after deferral", delayed_sync)

        def short():
            ctl("available=20 now=1")
            d = wait(lambda: (lambda x: x if x["transport"]["completeness"] == "PARTIAL" else None)(doc(candles)), 30, "partial")
            sync = mc._sync_periodic_candle_dump_cache()
            check(sync.get("completeness") == "PARTIAL", sync)
            keep("partial-candles.json", candles)
            ctl("available=1000")
            return {"recordCount": d["transport"]["recordCount"], "error": d["transport"]["error"]}
        case("G08", "short history is labelled PARTIAL", short)

        def interrupted():
            ctl("delay=30 now=1")
            wait(lambda: parsed()[-1]["active"] == "true", 15, "active generation")
            before = env(candles)["generationId"]
            mark = len(events())
            ctl("connected=0")
            wait(lambda: any(r["state"] == "TERMINAL_DISCONNECTED" for r in parsed(mark)), 15, "abort")
            q = wait(lambda: (lambda x: x if not x["transport"]["terminalConnected"] else None)(doc(quotes)), 10, "disconnected quote")
            snap = mc.stream_snapshot()
            check(snap["freshness"] == "STALE", snap["freshness"])
            check(env(candles)["generationId"] == before, "interrupted generation was published")
            ctl("connected=1 delay=0")
            next_generation()
            return {"error": q["transport"]["error"], "consumer": snap["freshness"]}
        case("G09", "disconnection abandons the generation and recovery follows", interrupted)

        def overrun():
            ctl("delay=30 now=1")
            wait(lambda: parsed()[-1]["active"] == "true", 15, "active generation")
            mark = len(events())
            ctl("overrun=1")
            wait(lambda: any(r["state"] == "GENERATION_TIMEOUT" for r in parsed(mark)), 15, "timeout abort")
            ctl("delay=0")
            next_generation()
            return "GENERATION_TIMEOUT"
        case("G10", "overlong generation is abandoned", overrun)

        def failed_publish():
            mc.stream_snapshot()
            ctl("failmove=1")
            before = env(quotes)["seq"]
            wait(lambda: int(parsed()[-1]["failures"]) >= 2, 15, "failures")
            check(env(quotes)["seq"] == before, "file changed during failed publication")
            check(not list(common.glob("kwizera_readonly_*.tmp")), "temporary file left behind")
            ctl("failmove=0")
            q = next_quote()["transport"]
            check(q["lastPublishError"] == "REPLACE_FAILED", q["lastPublishError"])
            return {"publishFailures": q["publishFailures"]}
        case("G11", "failed replacement keeps the previous file and recovers", failed_publish)

        def oversize():
            ctl("oversize=1")
            check("oversize published=false" in events() and not (common / "gate_oversize.json").exists(), "published")
            return "refused"
        case("G12", "producer refuses an oversized payload", oversize)

        def frozen():
            ctl("freeze=1")
            a, b = next_quote(), next_quote()
            check(a["brokerTime"] == b["brokerTime"] and a["quotes"] == b["quotes"], "frozen quote changed")
            check(b["gmtTime"] > a["gmtTime"], "heartbeat did not advance")
            check(a["transport"]["brokerUnchangedSince"] == b["transport"]["brokerUnchangedSince"], "progress refreshed")
            ctl("freeze=20000")
            next_quote()
            closed = mc.stream_snapshot()["freshness"]
            check(closed == "MARKET_CLOSED", closed)
            ctl("freeze=0")
            next_quote(); next_quote()
            snap = mc.stream_snapshot()
            check(snap["freshness"] == "LIVE" and snap["brokerProgress"]["state"] == "ADVANCING", snap["brokerProgress"])
            return {"closed": closed, "reopened": snap["freshness"]}
        case("G13", "frozen, closed and reopened broker clock", frozen)

        def ondemand():
            r = mc._ondemand_copyrates("EURUSD", "H1", 300)
            check(r["available"] and r["count"] == 300 and r["expertVersion"] == "1.51", r.get("unavailableReason"))
            return {"count": r["count"]}
        case("G14", "on-demand history through the substituted producer", ondemand)

        def restart():
            mc.stream_snapshot()
            old = env(quotes)
            (common / "kwizera_readonly_candles.json.tmp").write_text("{partial")
            ctl("restart=1")
            check(not (common / "kwizera_readonly_candles.json.tmp").exists() or env(quotes)["instanceId"] != old["instanceId"], "restart")
            new = env(quotes)
            check(new["instanceId"] != old["instanceId"] and new["seq"] < old["seq"], "sequence not reset")
            snap = mc.stream_snapshot()
            check(snap["transport"]["instanceId"] == new["instanceId"] and snap["transport"]["rejected"] is None, snap["transport"])
            wait(lambda: env(candles)["instanceId"] == new["instanceId"], 30, "generation after restart")
            sync = mc._sync_periodic_candle_dump_cache()
            check(sync.get("updated"), sync)
            return {"oldSeq": old["seq"], "newSeq": new["seq"], "cache": sync["reason"]}
        case("G15", "producer restart resets sequence and clears leftovers", restart)

        def concurrent():
            check(reads["torn"] == 0 and reads["ok"] > 100, reads)
            return {"reads": reads["ok"], "torn": reads["torn"]}
        case("G16", "concurrent readers never observe partial JSON", concurrent)

        def tick_pages():
            data = []
            for left, right, count, error in [
                ("0", "0", 500, None), ("100", "110", 1, None),
                ("100", "30100", 2, None), ("100", "60100", 2, None),
                ("100", "60101", 1, "INVALID_TICK_RANGE"),
                ("101", "100", 1, "INVALID_TICK_RANGE"),
                ("100", "100", 1, None),
                ("", "100", 1, "INVALID_TICK_RANGE"), ("100", "", 1, "INVALID_TICK_RANGE"),
                ("-1", "100", 1, "INVALID_TICK_RANGE"), ("1x", "100", 1, "INVALID_TICK_RANGE"),
                ("1", "9223372036854775808", 1, "INVALID_TICK_RANGE"),
                ("1", "9000000000000", 1, "INVALID_TICK_RANGE"),
                ("1", "9000000000000", 500, "INVALID_TICK_RANGE"),
                ("3", "30", 1, "TICK_RANGE_TOO_DENSE"),
                ("4", "30", 1, "COPYTICKS_FAILED"), ("5", "30", 1, "COPYTICKS_EMPTY"),
                ("6", "30", 500, None),
            ]:
                rid = "page" + str(len(data))
                put(common / "kwizera_ticks.request", f"{rid}|EURUSD|{count}|{left}|{right}\n")
                r = wait(lambda: (lambda d: d if d["requestId"] == rid else None)(
                    doc(common / "kwizera_ticks.response.json")), 8, rid)
                check(r["error"] == error and r["available"] == (error is None), (rid, r["error"]))
                check(r["count"] == len(r["ticks"]) <= count, rid)
                if error is None and left != "0":
                    check(r["ticks"][-1]["timeMsc"] == int(right), "newest suffix")
                data.append([left, right, count, r["count"], r["error"]])
            return data
        case("G17", "bounded tick pages and malformed endpoint refusal", tick_pages)

        def saturation():
            mark = len(events())
            pending, completed = {}, {"history": [], "ticks": []}
            start = time.monotonic()
            while time.monotonic() - start < 32:
                for kind, line in [("history", "EURUSD|H1|64|0"), ("ticks", "EURUSD|1|6|30")]:
                    now = time.monotonic()
                    if kind in pending:
                        rid, sent = pending[kind]
                        response = common / f"kwizera_{kind}.response.json"
                        if not response.exists() or doc(response)["requestId"] != rid:
                            continue
                        completed[kind].append(round(now - sent, 3))
                    rid = "load" + str(time.monotonic_ns())
                    put(common / f"kwizera_{kind}.request", f"{rid}|{line}\n")
                    pending[kind] = rid, now
                time.sleep(.05)
            rows = parsed(mark)
            detail = cadence(rows)
            detail["latencySec"] = completed
            detail["generations"] = sum(r["gen"] != "-" for r in rows)
            check(detail["generations"] >= 3 and all(len(v) >= 6 for v in completed.values()), detail)
            check(all(max(v) < 8 for v in completed.values()), detail)
            check(next_generation()["transport"]["requestedBars"] == 64, "recovery depth")
            return detail
        case("G18", "both acquisition slots busy while periodic generations advance", saturation)


        def demand_modes():
            result = {}
            for label, kinds in [
                ("history", ["history"]), ("ticks", ["ticks"]),
                ("alternating", ["history", "ticks"]), ("watch", ["history"]),
                ("failed", ["ticks"]), ("burst", ["history", "ticks"]),
            ]:
                start = time.monotonic()
                mark = len(events())
                samples = []
                while time.monotonic() - start < 14:
                    kind = kinds[len(samples) % len(kinds)]
                    if label == "watch":
                        put(common / "kwizera_quote_watch.request", "EURUSD\n")
                    rid = str(time.monotonic_ns())
                    line = ("EURUSD|M5|64|0" if kind == "history" else
                            "EURUSD|1|4|100" if label == "failed" else "EURUSD|10|0|0")
                    t = time.monotonic()
                    if label == "burst":
                        for i in range(5):
                            put(common / f"kwizera_{kind}.request", f"old{i}|{line}\n")
                    put(common / f"kwizera_{kind}.request", f"{rid}|{line}\n")
                    r = wait(lambda: (lambda d: d if d["requestId"] == rid else None)(
                        doc(common / f"kwizera_{kind}.response.json")), 8, rid)
                    check(bool(r["available"]) == (label != "failed"), label)
                    samples.append(round(time.monotonic() - t, 3))
                rows = parsed(mark)
                result[label] = cadence(rows)
                result[label]["responses"] = samples
                result[label]["generations"] = sum(r["gen"] != "-" for r in rows)
                check(result[label]["generations"] > 0, label)
            return result
        case("G19", "single-slot, alternating, watch, failure and burst progress", demand_modes)

    except AssertionError as exc:
        results.append({"id": "G00", "title": "gate execution", "passed": False, "detail": str(exc)})
        print("FAIL G00", exc)
    finally:
        reads["stop"] = True
        if terminal.poll() is None:
            put(common / "gate_control.txt", "end stop=1")
            try:
                terminal.wait(90)
            except subprocess.TimeoutExpired:
                terminal.kill()
        if (common / "gate_events.log").exists():
            shutil.copy(common / "gate_events.log", out / "gate_events.log")
        shutil.rmtree(work, ignore_errors=True)
        target.unlink(missing_ok=True)
    passed = bool(results) and all(r["passed"] for r in results)
    (out / "gate-result.json").write_text(json.dumps({
        "sourceSha256": hashlib.sha256(raw).hexdigest(), "cpuQuota": args.quota,
        "classification": "CONTROLLED_COMPILED_MQL_IN_ISOLATED_TERMINAL", "passed": passed, "cases": results}, indent=1))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
