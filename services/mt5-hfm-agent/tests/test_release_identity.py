import hashlib
import importlib.util
import marshal
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "services/mt5-hfm-agent"))
import mt5_control

spec = importlib.util.spec_from_file_location("verify_hfm", ROOT / "deploy/release/verify-hfm.py")
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class ReleaseIdentity(unittest.TestCase):
    def test_loaded_code_and_contract(self):
        code = mt5_control._record_observed_revisions.__code__
        state = ROOT / "isolated-state"
        record = dict(contract="hfm-observed-v1", release=ROOT.name, pid=101,
                      database=str(state / "observed-revisions.sqlite3"),
                      filename=code.co_filename,
                      writer=hashlib.sha256(marshal.dumps(code, 2)).hexdigest())
        verifier.verify(ROOT, state, 101, record)
        for field, bad in (("contract", "v0"), ("release", "old"), ("pid", 102),
                           ("database", "/run/cache"), ("writer", "0" * 64)):
            with self.subTest(field=field), self.assertRaises(RuntimeError):
                verifier.verify(ROOT, state, 101, {**record, field: bad})


if __name__ == "__main__":
    unittest.main()
