/**
 * R2-UI-1 — Charts HFM status-pane distinctions (fixtures only).
 */
import { describe, it, expect } from "vitest";
import {
  applyHfmAgentAuthUpdate,
  classifyHfmAgentAuthEvent,
  HFM_AGENT_AUTH_HOLD_MS,
  labelCandleFeed,
  labelMarketDataReadiness,
  labelMt5AgentAuth,
  labelQuoteFeed,
  resolveDisplayedQuoteFeed,
  labelTerminalProcess,
  statusToneClass,
} from "../../../desktop/forex/hfm-dashboard/hfm-status-display";
import { mapHfmProviderUiStatus } from "../../../desktop/forex/hfm-dashboard/market-watch/provider-status";

describe("R2-UI-1 status labels", () => {
  it("1. terminal offline while quote feed is live", () => {
    const term = labelTerminalProcess(false);
    const quote = labelQuoteFeed("LIVE");
    const ready = labelMarketDataReadiness({
      sseStatus: "connected",
      connectionState: "connected",
      freshness: "LIVE",
    });
    expect(term.text).toBe("Offline");
    expect(term.tone).toBe("bad");
    expect(quote.text).toBe("LIVE");
    expect(quote.tone).toBe("ok");
    expect(ready.text).toBe("Quote feed ready");
    expect(ready.tone).toBe("ok");
    // Provider badge follows feed, not terminal alone.
    expect(
      mapHfmProviderUiStatus({
        sseStatus: "connected",
        connectionState: "connected",
        freshness: "LIVE",
        terminalRunning: false,
        authenticated: null,
      }),
    ).toBe("CONNECTED");
    // Auth must not paint Unauthenticated solely because terminal is down.
    const auth = labelMt5AgentAuth(null, false);
    expect(auth.text).not.toMatch(/Unauthenticated/i);
    expect(auth.tone).toBe("warn");
  });

  it("2. terminal authenticated while quotes are stale", () => {
    expect(labelTerminalProcess(true).text).toBe("Online");
    expect(labelMt5AgentAuth(true, true).text).toBe("Authenticated");
    expect(labelQuoteFeed("STALE").text).toBe("STALE");
    expect(labelQuoteFeed("STALE").tone).toBe("warn");
    expect(
      labelMarketDataReadiness({
        sseStatus: "connected",
        connectionState: "degraded",
        freshness: "STALE",
      }).text,
    ).toBe("Degraded");
    expect(
      mapHfmProviderUiStatus({
        sseStatus: "connected",
        connectionState: "degraded",
        freshness: "STALE",
        terminalRunning: true,
        authenticated: true,
      }),
    ).toBe("DEGRADED");
  });

  it("3. quotes live while candles are missing", () => {
    expect(labelQuoteFeed("LIVE").tone).toBe("ok");
    const candle = labelCandleFeed({ candleBarCount: 0, quoteFeed: "LIVE" });
    expect(candle.text).toMatch(/Missing/i);
    expect(candle.tone).toBe("warn");
    expect(
      labelMarketDataReadiness({
        sseStatus: "connected",
        connectionState: "connected",
        freshness: "LIVE",
      }).tone,
    ).toBe("ok");
  });

  it("4. all data feeds healthy", () => {
    expect(labelTerminalProcess(true).tone).toBe("ok");
    expect(labelMt5AgentAuth(true, true).tone).toBe("ok");
    expect(labelQuoteFeed("LIVE").tone).toBe("ok");
    expect(
      labelCandleFeed({ candleBarCount: 120, quoteFeed: "LIVE" }).text,
    ).toContain("120");
    expect(
      labelMarketDataReadiness({
        sseStatus: "connected",
        connectionState: "connected",
        freshness: "LIVE",
      }).tone,
    ).toBe("ok");
    expect(
      mapHfmProviderUiStatus({
        sseStatus: "connected",
        connectionState: "connected",
        freshness: "LIVE",
        terminalRunning: true,
        authenticated: true,
      }),
    ).toBe("CONNECTED");
  });

  it("5. probe unavailable or timed out (null terminal/auth)", () => {
    expect(labelTerminalProcess(null).text).toBe("Unknown");
    expect(labelTerminalProcess(null).tone).toBe("warn");
    const auth = labelMt5AgentAuth(null, null);
    expect(auth.text).toMatch(/Auth unknown/i);
    expect(auth.text).not.toMatch(/Unauthenticated/i);
    expect(
      mapHfmProviderUiStatus({
        sseStatus: "idle",
        connectionState: "waiting",
        freshness: "WAITING_FOR_DATA",
        terminalRunning: null,
        authenticated: null,
      }),
    ).toBe("WAITING");
  });

  it("6. mixed provider status without false overall readiness", () => {
    // Terminal down + feed disconnected → not ready.
    expect(
      mapHfmProviderUiStatus({
        sseStatus: "connected",
        connectionState: "disconnected",
        freshness: "DISCONNECTED",
        terminalRunning: false,
        authenticated: false,
      }),
    ).toBe("DISCONNECTED");
    // Auth required is distinct.
    expect(
      mapHfmProviderUiStatus({
        sseStatus: "auth_required",
        connectionState: "waiting",
        freshness: "WAITING_FOR_DATA",
        terminalRunning: true,
        authenticated: false,
      }),
    ).toBe("AUTH_REQUIRED");
    // Explicit not authenticated only when terminal confirmed up.
    expect(labelMt5AgentAuth(false, true).text).toBe("Not authenticated");
    expect(labelMt5AgentAuth(false, false).text).not.toMatch(/Unauthenticated/i);
    expect(statusToneClass("ok")).toBe("hfm-ok");
    expect(statusToneClass("bad")).toBe("hfm-bad");
  });

  it("shows LIVE when quote rows are live even if the hub envelope is still waiting", () => {
    expect(resolveDisplayedQuoteFeed({
      envelopeFreshness: "WAITING_FOR_DATA",
      quoteStatuses: ["LIVE", "LIVE"],
    })).toBe("LIVE");
    expect(labelQuoteFeed("LIVE").text).toBe("LIVE");
  });

  it("keeps WAITING_FOR_DATA when no quote row has arrived", () => {
    expect(resolveDisplayedQuoteFeed({
      envelopeFreshness: "WAITING_FOR_DATA",
      quoteStatuses: [],
    })).toBe("WAITING_FOR_DATA");
  });

  it("does not paint a disconnected transport as live", () => {
    expect(resolveDisplayedQuoteFeed({
      envelopeFreshness: "DISCONNECTED",
      quoteStatuses: ["LIVE"],
    })).toBe("DISCONNECTED");
  });

  it("keeps agent auth off the browser admin token and the SSE reconnect", () => {
    expect(labelMt5AgentAuth(null, true, "auth_required").text).toBe("Auth unknown");
    expect(labelMt5AgentAuth(null, true, "auth_required").text).not.toBe("Not authenticated");
    expect(labelMt5AgentAuth(null, true, "reconnecting").text).toBe("Reconnecting");
    expect(labelMt5AgentAuth(null, true, "connecting").tone).toBe("warn");
    // A confirmed session stays authenticated while the browser socket reconnects.
    expect(labelMt5AgentAuth(true, true, "reconnecting").text).toBe("Authenticated");
    // A confirmed logout stays a logout during reconnect.
    expect(labelMt5AgentAuth(false, true, "reconnecting").text).toBe("Not authenticated");
  });

  it("holds a confirmed session across an unconfirmed snapshot gap, then goes unknown", () => {
    const t0 = 1_000_000;
    const held = applyHfmAgentAuthUpdate({
      previous: true,
      confirmedAtMs: t0,
      incoming: null,
      observation: "unconfirmed",
      nowMs: t0 + 1_000,
    });
    expect(held.authenticated).toBe(true);
    expect(labelMt5AgentAuth(held.authenticated, true, "connected").text).toBe("Authenticated");

    const expired = applyHfmAgentAuthUpdate({
      previous: true,
      confirmedAtMs: t0,
      incoming: false,
      observation: "unconfirmed",
      nowMs: t0 + HFM_AGENT_AUTH_HOLD_MS,
    });
    expect(expired.authenticated).toBeNull();
    expect(labelMt5AgentAuth(expired.authenticated, true, "connected").text).toBe("Auth unknown");
    expect(labelMt5AgentAuth(expired.authenticated, true, "connected").text).not.toBe("Not authenticated");
  });

  it("accepts a confirmed logout and ignores quote/heartbeat frames that omit auth", () => {
    const loggedOut = applyHfmAgentAuthUpdate({
      previous: true,
      confirmedAtMs: 10,
      incoming: false,
      observation: "confirmed",
      nowMs: 20,
    });
    expect(loggedOut.authenticated).toBe(false);
    const omitted = applyHfmAgentAuthUpdate({
      previous: false,
      confirmedAtMs: loggedOut.confirmedAtMs,
      incoming: undefined,
      observation: "omitted",
      nowMs: 30,
    });
    expect(omitted.authenticated).toBe(false);
    expect(classifyHfmAgentAuthEvent({ freshness: "LIVE" }).observation).toBe("omitted");
    expect(classifyHfmAgentAuthEvent({
      authenticated: false,
      authObservation: "unconfirmed",
    }).observation).toBe("unconfirmed");
    expect(classifyHfmAgentAuthEvent({
      authenticated: false,
      authObservation: "confirmed",
    })).toEqual({ incoming: false, observation: "confirmed" });
  });
});
