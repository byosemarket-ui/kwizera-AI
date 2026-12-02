/**
 * Torn MQL snapshot reads must not be published as an agent logout.
 */
import { describe, expect, it } from "vitest";
import { resolveHfmStreamAuth } from "../../../../ai/market-data/mt5-hfm/stream-auth";

describe("resolveHfmStreamAuth", () => {
  it("confirms a readable MQL snapshot", () => {
    expect(resolveHfmStreamAuth({
      source: "mql5_readonly_snapshot",
      authenticated: true,
      quotes: [{ symbol: "EURUSD", status: "LIVE" }],
    })).toEqual({ authenticated: true, observation: "confirmed" });
    expect(resolveHfmStreamAuth({
      source: "mql5_readonly_snapshot",
      authenticated: false,
      authObservation: "confirmed",
    })).toEqual({ authenticated: false, observation: "confirmed" });
  });

  it("does not turn a torn snapshot journal fallback into authenticated false", () => {
    const resolved = resolveHfmStreamAuth({
      source: "unavailable",
      authenticated: false,
      mqlError: "MQL_SNAPSHOT_BAD_JSON",
      quotes: [],
      terminalRunning: true,
    });
    expect(resolved).toEqual({ authenticated: null, observation: "unconfirmed" });
    expect(resolved.authenticated).not.toBe(false);
  });

  it("keeps journal-proved auth when the snapshot file was unreadable", () => {
    expect(resolveHfmStreamAuth({
      source: "journal_fallback",
      authenticated: true,
      mqlError: "MQL_SNAPSHOT_BAD_JSON",
      authObservation: "confirmed",
      quotes: [],
    })).toEqual({ authenticated: true, observation: "confirmed" });
  });

  it("honors an explicit auth failure", () => {
    expect(resolveHfmStreamAuth({
      source: "journal_fallback",
      authenticated: false,
      authError: "AUTH_FAILED",
      mqlError: "MQL_SNAPSHOT_MISSING",
    })).toEqual({ authenticated: false, observation: "confirmed" });
  });

  it("treats a legacy journal fallback false as unconfirmed", () => {
    expect(resolveHfmStreamAuth({
      source: "journal_fallback",
      authenticated: false,
      mqlError: "MQL_SNAPSHOT_STALE",
      quotes: [],
    })).toEqual({ authenticated: null, observation: "unconfirmed" });
  });

  it("treats a missing snapshot as unconfirmed", () => {
    expect(resolveHfmStreamAuth(null)).toEqual({ authenticated: null, observation: "unconfirmed" });
    expect(resolveHfmStreamAuth({
      ok: false,
      authenticated: false,
    })).toEqual({ authenticated: null, observation: "unconfirmed" });
  });
});
