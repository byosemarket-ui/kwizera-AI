"""Isolated checks of the Expert activation transaction and its rollback."""
import importlib.util, json, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("activate", ROOT / "services/mt5-hfm-lifecycle/bin/activate-readonly-expert.py")
act = importlib.util.module_from_spec(spec)
spec.loader.exec_module(act)


class FakeTerminal:
    def __init__(self, root, mode="ok"):
        self.root, self.mode, self.up, self.seq, self.calls = root, mode, True, 0, []

    def preflight(self):
        self.calls.append("preflight")
        if self.mode == "locked":
            raise RuntimeError("vault locked")

    def publish(self):
        new = (self.root / "experts/KwizeraReadonlySnapshot.ex5").read_bytes() == b"new"
        if new and self.mode == "silent":
            return
        self.seq += 1
        doc = {"expertVersion": "1.40", "seq": self.seq}
        if new and self.mode != "stale":
            inst = f"i{self.seq}" if self.mode == "compete" else "i1"
            doc = {"expertVersion": "1.50", "seq": self.seq, "transport": {"buildId": "b1", "instanceId": inst}}
            state = "PARTIAL" if self.mode == "partial" else "COMPLETE"
            (self.root / "common/kwizera_readonly_candles.json").write_text(
                json.dumps({"transport": {"instanceId": inst, "completeness": state}}))
        (self.root / "common/kwizera_readonly_snapshot.json").write_text(json.dumps(doc))

    def pids(self):
        if self.up:
            self.publish()
        return ["1"] if self.up else []

    def pause(self): self.calls.append("pause")
    def resume(self): self.calls.append("resume")
    def stop(self): self.calls.append("stop"); self.up = False
    def start(self): self.calls.append("start"); self.up, self.seq = True, 0
    def consumer_accepts(self): return True


class Activation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root = r = Path(tmp.name)
        for d in ("experts", "common", "cand"):
            (r / d).mkdir()
        (r / "experts/KwizeraReadonlySnapshot.mq5").write_text("old")
        (r / "experts/KwizeraReadonlySnapshot.ex5").write_bytes(b"old")
        self.mq5, self.ex5 = r / "cand/a.mq5", r / "cand/a.ex5"
        self.mq5.write_text('#define KWIZERA_EXPERT_VERSION "1.50"\n#define KWIZERA_BUILD_ID       "b1"\n')
        self.ex5.write_bytes(b"new")

    def run_tx(self, mode="ok", ex5_sha=None):
        self.term = FakeTerminal(self.root, mode)
        self.term.publish()
        self.tx = act.Transaction(self.term, self.root / "experts", self.root / "common", self.root / "bak",
                                  timeout=0.3, poll=0.001, log=lambda *_: None)
        return self.tx.activate(self.mq5, self.ex5, act.sha(self.mq5), ex5_sha or act.sha(self.ex5), "b1")

    def installed(self):
        return (self.root / "experts/KwizeraReadonlySnapshot.ex5").read_bytes()

    def test_activate_then_manual_rollback(self):
        result = self.run_tx()
        self.assertEqual((result["status"], self.installed()), ("ACTIVATED", b"new"))
        self.assertEqual(self.term.calls, ["preflight", "pause", "stop", "start", "resume"])
        self.assertEqual(self.tx.restore(result["backup"])["expertVersion"], "1.40")
        self.assertEqual(self.installed(), b"old")

    def test_failures_roll_back(self):
        for mode in ("silent", "stale", "compete", "partial"):
            with self.subTest(mode=mode):
                result = self.run_tx(mode)
                self.assertEqual((result["status"], self.installed(), result["loaded"]["expertVersion"]),
                                 ("ROLLED_BACK", b"old", "1.40"))
                self.assertEqual(self.term.calls[-1], "resume")
                Path(result["backup"]).rename(result["backup"] + mode)

    def test_refusals_leave_terminal_running(self):
        with self.assertRaises(RuntimeError):
            self.run_tx(ex5_sha="0" * 64)
        self.assertEqual(self.term.calls, [])
        with self.assertRaises(RuntimeError):
            self.run_tx("locked")
        self.assertEqual(self.term.calls, ["preflight"])
        self.assertEqual(self.installed(), b"old")


if __name__ == "__main__":
    unittest.main(verbosity=2)
