"""Phase 1 raw integrity checks for mt5_control candle normalization (isolated)."""
from __future__ import annotations

import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# Stub heavy runtime deps so import stays isolated in CI.
if "mt5_mcp" not in sys.modules:
    sys.modules["mt5_mcp"] = types.ModuleType("mt5_mcp")
if "candle_cache_sync" not in sys.modules:
    stub = types.ModuleType("candle_cache_sync")
    stub.merge_candle_maps = lambda *a, **k: {}  # type: ignore[attr-defined]
    stub.should_accept_incoming_snapshot = lambda *a, **k: True  # type: ignore[attr-defined]
    stub.snapshot_is_well_formed = lambda *a, **k: True  # type: ignore[attr-defined]
    sys.modules["candle_cache_sync"] = stub

from mt5_control import _finite_number, _normalize_mql_candle_bars  # noqa: E402


def test_reject_nan_high() -> None:
    bars, diag = _normalize_mql_candle_bars(
        [{"time": 100, "open": 1.0, "high": float("nan"), "low": 0.9, "close": 1.0}],
        limit=10,
    )
    assert bars == []
    assert diag["rejected"] >= 1
    assert diag["nanOrInfRejected"] >= 1


def test_reject_infinity() -> None:
    bars, diag = _normalize_mql_candle_bars(
        [{"time": 100, "open": 1.0, "high": float("inf"), "low": 0.9, "close": 1.0}],
        limit=10,
    )
    assert bars == []
    assert diag["nanOrInfRejected"] >= 1


def test_accept_valid_zero_range() -> None:
    bars, diag = _normalize_mql_candle_bars(
        [{"time": 100, "open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0, "tickVolume": 0}],
        limit=10,
    )
    assert len(bars) == 1
    assert bars[0]["open"] == 1.0


def test_reject_inverted_hl() -> None:
    bars, diag = _normalize_mql_candle_bars(
        [{"time": 100, "open": 1.0, "high": 0.5, "low": 1.5, "close": 1.0}],
        limit=10,
    )
    assert bars == []
    assert diag["rejected"] >= 1


def test_exact_duplicate_diagnostics() -> None:
    row = {"time": 100, "open": 1.0, "high": 1.1, "low": 0.9, "close": 1.0, "tickVolume": 1}
    bars, diag = _normalize_mql_candle_bars([row, dict(row)], limit=10)
    assert len(bars) == 1
    assert diag["exactDuplicateCount"] >= 1


def test_finite_number_helper() -> None:
    assert _finite_number("1.5") == 1.5
    assert _finite_number(float("nan")) is None
    assert _finite_number(float("inf")) is None
    assert _finite_number(None) is None


if __name__ == "__main__":
    test_reject_nan_high()
    test_reject_infinity()
    test_accept_valid_zero_range()
    test_reject_inverted_hl()
    test_exact_duplicate_diagnostics()
    test_finite_number_helper()
    print("PHASE1_PYTHON_RAW_INTEGRITY_OK")
