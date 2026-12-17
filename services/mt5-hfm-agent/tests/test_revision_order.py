import os
import sqlite3
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import mt5_control as agent


class RevisionOrdering(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        directory = Path(root.name)
        for override in (patch.object(agent, "HISTORY_CACHE_DIR", directory / "cache"),
                         patch.dict(os.environ, KWIZERA_HFM_REVISION_DIR=str(directory / "state"))):
            override.start()
            self.addCleanup(override.stop)

    def observe(self, stamp, close=10):
        bar = dict(time=1700000000, open=10, high=12, low=9, close=close)
        agent._record_observed_revisions("XAUUSD", "H1", [bar], "periodic_snapshot", stamp)
        return bar["materialRevisionId"]

    def test_watermark_and_atomicity(self):
        original = self.observe(100)
        self.assertEqual(self.observe(120, 10.0), original)
        for stamp in (None, 110, 120):
            with self.assertRaisesRegex(ValueError, "ORDER_UNKNOWN"):
                self.observe(stamp, 11)
        revised = self.observe(130, 11)
        self.assertNotEqual(original, revised)
        result = agent._observed_history_at("XAUUSD", "H1", 4000000000, 10, 0)
        self.assertEqual(result["candles"][0]["materialRevisionId"], revised)
        self.assertIsNotNone(result["earliestObservationUtcSec"])
        self.assertEqual(agent._revision_path().parent.name, "state")

    def test_duplicate_writers(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(len(set(pool.map(self.observe, range(1, 17)))), 1)
        with sqlite3.connect(agent._revision_path()) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM revisions").fetchone(), (1,))
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone(), ("ok",))


if __name__ == "__main__":
    unittest.main()
