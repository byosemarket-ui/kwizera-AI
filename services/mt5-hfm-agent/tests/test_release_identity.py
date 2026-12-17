import importlib.util
from pathlib import Path
import sys
import json
import os
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "services/mt5-hfm-agent"))
import mt5_control

spec = importlib.util.spec_from_file_location("verify_hfm", ROOT / "deploy/release/verify-hfm.py")
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class ReleaseIdentity(unittest.TestCase):
    def test_isolated_agent_restart_and_recovery(self):
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder)
            env = dict(os.environ, KWIZERA_HFM_REVISION_DIR=folder,
                       KWIZERA_MT5_HFM_RUN_DIR=folder)
            command = [sys.executable, "-B", "-E", "-c",
                       "import agent,sys; agent.serve(sys.argv[1], 'fixture', set())",
                       str(state / "fixture.sock")]

            def launch():
                return subprocess.Popen(command, cwd=ROOT / "services/mt5-hfm-agent",
                                        env=env, stderr=subprocess.PIPE)

            def healthy():
                proc = launch()
                try:
                    for _ in range(100):
                        self.assertIsNone(proc.poll())
                        if (state / "running.json").is_file():
                            record = json.loads((state / "running.json").read_text())
                            if record["pid"] == proc.pid:
                                verifier.verify(ROOT, state, proc.pid, record)
                                return record
                        time.sleep(.05)
                    self.fail("agent identity was never published")
                finally:
                    proc.terminate()
                    proc.communicate(timeout=10)

            first = healthy()
            env["KWIZERA_HFM_REVISION_DIR"] = str(state / "running.json")
            broken = launch()
            broken.communicate(timeout=10)
            self.assertNotEqual(broken.returncode, 0)
            with self.assertRaises(RuntimeError):
                verifier.verify(ROOT, state, broken.pid, first)
            env["KWIZERA_HFM_REVISION_DIR"] = folder
            recovered = healthy()
            self.assertEqual(first["writer"], recovered["writer"])
            self.assertNotEqual(first["pid"], recovered["pid"])

    def test_loaded_code_and_contract(self):
        code = mt5_control._record_observed_revisions.__code__
        state = ROOT / "isolated-state"
        record = dict(contract="hfm-observed-v1", release=ROOT.name, pid=101,
                      database=str(state / "observed-revisions.sqlite3"),
                      filename=code.co_filename,
                      writer=mt5_control.writer_digest(code))
        verifier.verify(ROOT, state, 101, record)
        for field, bad in (("contract", "v0"), ("release", "old"), ("pid", 102),
                           ("database", "/run/cache"), ("writer", "0" * 64)):
            with self.subTest(field=field), self.assertRaises(RuntimeError):
                verifier.verify(ROOT, state, 101, {**record, field: bad})


if __name__ == "__main__":
    unittest.main()
