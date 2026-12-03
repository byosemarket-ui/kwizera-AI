import { describe, expect, it, beforeEach, afterEach } from "vitest";
import type { ServerResponse } from "node:http";
import { EventEmitter } from "node:events";
import { buildEnvelope } from "../../../../ai/market-data/mt5-hfm/event-contract";
import {
  __publishMt5HfmSseForTests,
  hfmSseEventRequiresCandleOptIn,
  stopMt5HfmRealtimeHubForTests,
  subscribeMt5HfmSse,
} from "../../../../ai/market-data/mt5-hfm/realtime-hub";

class MockSseResponse extends EventEmitter {
  headers: Record<string, string> = {};
  statusCode = 0;
  chunks: string[] = [];
  ended = false;

  writeHead(code: number, headers: Record<string, string>): this {
    this.statusCode = code;
    this.headers = { ...headers };
    return this;
  }

  write(chunk: string | Buffer): boolean {
    this.chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    return true;
  }

  end(): this {
    this.ended = true;
    return this;
  }
}

function eventsOf(res: MockSseResponse): string[] {
  const text = res.chunks.join("");
  return [...text.matchAll(/^event:\s*(.+)$/gm)].map((m) => m[1]!.trim());
}

describe("HFM SSE candle opt-in filter", () => {
  beforeEach(() => {
    stopMt5HfmRealtimeHubForTests();
  });

  afterEach(() => {
    stopMt5HfmRealtimeHubForTests();
  });

  it("treats candles / candle_update / candle_finalized as opt-in", () => {
    expect(hfmSseEventRequiresCandleOptIn("candles")).toBe(true);
    expect(hfmSseEventRequiresCandleOptIn("candle_update")).toBe(true);
    expect(hfmSseEventRequiresCandleOptIn("candle_finalized")).toBe(true);
    expect(hfmSseEventRequiresCandleOptIn("quote")).toBe(false);
    expect(hfmSseEventRequiresCandleOptIn("heartbeat")).toBe(false);
  });

  it("does not fan out candle_update to subscribers without candles=1", () => {
    const without = new MockSseResponse();
    const withCandles = new MockSseResponse();

    const a = subscribeMt5HfmSse(without as unknown as ServerResponse, {
      symbols: ["EURUSD"],
      includeCandles: false,
    });
    const b = subscribeMt5HfmSse(withCandles as unknown as ServerResponse, {
      symbols: ["EURUSD"],
      includeCandles: true,
    });
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);

    // Clear connection hello/snapshot noise before publishing the probe event.
    without.chunks = [];
    withCandles.chunks = [];

    const envelope = buildEnvelope(
      "candle_update",
      {
        symbol: "EURUSD",
        timeframe: "M1",
        subtype: "candle.updated",
      },
      {
        eventId: "candle-optin-test",
        seq: 1,
        serverReceivedAt: "2026-12-03T20:00:00Z",
        freshness: "LIVE",
        provenance: "hub",
      },
    );
    __publishMt5HfmSseForTests("candle_update", envelope, "EURUSD");

    expect(eventsOf(without)).toEqual([]);
    expect(eventsOf(withCandles)).toEqual(["candle_update"]);
  });
});
