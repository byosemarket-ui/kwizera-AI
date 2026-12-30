"""Python admission, without contacting MT5 or writing a request file."""
import unittest
from unittest.mock import patch
import mt5_control as mc


class TickDomain(unittest.TestCase):
    def test_refusal_before_file_access(self):
        with patch.object(mc, "_common_file_dirs", side_effect=AssertionError("unexpected file access")):
            for left, right in [(None, 0), (True, 1), (0, 1), (1, 0), (-1, 0),
                                ("", 0), ("1e3", 1000), (1.1, 2), (2, 1),
                                (1, 60002), (1, 2**63), (10**14, 10**14)]:
                for limit in (1, 500):
                    with self.subTest(left=left, right=right, limit=limit):
                        with self.assertRaisesRegex(ValueError, "INVALID_TICK_RANGE"):
                            mc.ticks("EURUSD", limit=limit, from_ms=left, to_ms=right)

    def test_supported_requests(self):
        with patch.object(mc, "_common_file_dirs", return_value=[]), patch.object(
                mc, "_write_request_file", return_value=None) as send:
            for start, end in [(0, 0), (1, 1), (1, 60001), ("123", "124")]:
                mc.ticks("EURUSD", from_ms=start, to_ms=end)
                self.assertTrue(send.call_args.args[1].endswith(f"|{start}|{end}\n"))
