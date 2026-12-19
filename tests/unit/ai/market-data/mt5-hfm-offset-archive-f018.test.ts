/**
 * P11-F018 — closed-session clock drift must not poison the durable UTC offset archive.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deriveHfmBrokerUtcOffset,
  getHfmTrustedBrokerUtcOffset,
  resetHfmTrustedBrokerUtcOffsetForTests,
} from "../../../../ai/market-data/mt5-hfm/quote-timestamp";
import {
  noteHfmCandleOffsetObservation,
  resetHfmCandleOffsetHistoryForTests,
  selectOffsetForBrokerCandle,
  normalizeHfmCandleOpenTime,
} from "../../../../ai/market-data/mt5-hfm/candle-timestamp";
import {
  getHfmOffsetArchiveObservations,
  loadHfmOffsetArchive,
  lookupHfmOffsetArchiveForBrokerCandle,
  noteHfmOffsetArchiveObservation,
  resetHfmOffsetArchiveForTests,
  setHfmOffsetArchivePathForTests,
} from "../../../../ai/market-data/mt5-hfm/offset-archive";
import { validateHfmRawQuote } from "../../../../ai/market-data/mt5-hfm/quote-validation";
import type { HfmCatalogInstrument } from "../../../../ai/market-data/mt5-hfm/catalog-types";
import type { HfmSessionSummary } from "../../../../ai/market-data/mt5-hfm/catalog-types";

const openGmt = 1_797_516_504;
const openBroker = openGmt + 7200;
const closeBroker = 1_797_638_399;

let tmpDir: string;

beforeEach(async () => {
  resetHfmCandleOffsetHistoryForTests();
  resetHfmTrustedBrokerUtcOffsetForTests();
  resetHfmOffsetArchiveForTests();
  tmpDir = mkdtempSync(join(tmpdir(), "hfm-f018-"));
  setHfmOffsetArchivePathForTests(join(tmpDir, "broker-utc-offset.json"));
  await loadHfmOffsetArchive();
});

afterEach(() => {
  resetHfmOffsetArchiveForTests();
  try {
    rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe("P11-F018 closed-session offset archive", () => {
  it("does not replace the trusted open offset when TimeCurrent stalls before the 1h freeze lag", () => {
    const open = deriveHfmBrokerUtcOffset({
      brokerTime: openBroker,
      gmtTime: openGmt,
      brokerClockFrozen: false,
      marketSessionState: "MARKET_OPEN",
    });
    expect(open.brokerUtcOffsetSec).toBe(7200);
    expect(open.trust).toBe("LIVE_OPEN_SESSION");

    // 15 minutes after close: broker frozen, GMT advanced, gmt−broker still negative.
    const stalled = deriveHfmBrokerUtcOffset({
      brokerTime: closeBroker,
      gmtTime: closeBroker - 6313,
      brokerClockFrozen: false,
      marketSessionState: "MARKET_OPEN",
    });
    expect(stalled.brokerUtcOffsetSec).toBe(7200);
    expect(stalled.trust).toBe("TRUSTED_HISTORICAL");
    expect(stalled.measuredDeltaSec).toBe(6313);
    expect(getHfmTrustedBrokerUtcOffset()?.offsetSec).toBe(7200);
  });

  it("does not archive trading-break drift or poison lookup", () => {
    noteHfmCandleOffsetObservation({
      offsetSec: 7200,
      measuredDeltaSec: 7200,
      observedAtGmtSec: openGmt,
      observedAtBrokerSec: openBroker,
      status: "NORMALIZED",
      sessionContext: "MARKET_OPEN",
    });
    noteHfmCandleOffsetObservation({
      offsetSec: 7200,
      measuredDeltaSec: 7200,
      observedAtGmtSec: closeBroker - 7200,
      observedAtBrokerSec: closeBroker,
      status: "NORMALIZED",
      sessionContext: "MARKET_OPEN",
    });
    noteHfmCandleOffsetObservation({
      offsetSec: 6300,
      measuredDeltaSec: 6313,
      observedAtGmtSec: closeBroker - 6313,
      observedAtBrokerSec: closeBroker,
      status: "NORMALIZED",
      sessionContext: "TRADING_BREAK",
      reason: "OFFSET_NOT_QUARTER_HOUR_ALIGNED",
    });
    noteHfmCandleOffsetObservation({
      offsetSec: -28047,
      measuredDeltaSec: -28824,
      observedAtGmtSec: closeBroker + 28824,
      observedAtBrokerSec: closeBroker,
      status: "NORMALIZED",
      sessionContext: "MARKET_CLOSED",
      reason: "TRUSTED_OFFSET_FROM_OPEN_SESSION_WHILE_CLOSED",
    });

    const eras = getHfmOffsetArchiveObservations();
    expect(eras).toHaveLength(1);
    expect(eras[0]!.offsetSec).toBe(7200);
    expect(getHfmTrustedBrokerUtcOffset()?.offsetSec).toBe(7200);

    const candle = openBroker + 3600;
    const hit = lookupHfmOffsetArchiveForBrokerCandle(candle);
    expect(hit?.offsetSec).toBe(7200);
    expect(selectOffsetForBrokerCandle(candle)?.offsetSec).toBe(7200);
    const normalized = normalizeHfmCandleOpenTime({
      brokerOpenTime: candle,
      preferLiveOffset: false,
    });
    expect(normalized.openTimeUtc).toBe(candle - 7200);
  });

  it("recovers historical lookup from an already polluted archive without inventing an offset", async () => {
    const path = join(tmpDir, "broker-utc-offset.json");
    writeFileSync(
      path,
      JSON.stringify({
        schemaVersion: 1,
        provider: "HFM_MT5",
        updatedAt: "2026-12-19T08:00:33.665Z",
        observations: [
          {
            offsetSec: 7200,
            measuredDeltaSec: 6313,
            firstObservedAtBrokerSec: openBroker,
            firstObservedAtGmtSec: openGmt,
            observedAtBrokerSec: closeBroker,
            observedAtGmtSec: closeBroker - 6313,
            status: "NORMALIZED",
            source: "open_session_observation",
            sessionContext: "TRADING_BREAK",
            reason: "OFFSET_NOT_QUARTER_HOUR_ALIGNED",
          },
          {
            offsetSec: 6300,
            measuredDeltaSec: 5410,
            firstObservedAtBrokerSec: closeBroker,
            firstObservedAtGmtSec: closeBroker - 5410,
            observedAtBrokerSec: closeBroker,
            observedAtGmtSec: closeBroker - 5410,
            status: "NORMALIZED",
            source: "open_session_observation",
            sessionContext: "TRADING_BREAK",
            reason: "OFFSET_NOT_QUARTER_HOUR_ALIGNED",
          },
          {
            offsetSec: -28047,
            measuredDeltaSec: -28824,
            firstObservedAtBrokerSec: closeBroker,
            firstObservedAtGmtSec: closeBroker + 28824,
            observedAtBrokerSec: closeBroker,
            observedAtGmtSec: closeBroker + 28824,
            status: "NORMALIZED",
            source: "open_session_observation",
            sessionContext: "MARKET_CLOSED",
            reason: "TRUSTED_OFFSET_FROM_OPEN_SESSION_WHILE_CLOSED",
          },
        ],
      }),
      "utf8",
    );
    resetHfmOffsetArchiveForTests();
    setHfmOffsetArchivePathForTests(path);
    const loaded = await loadHfmOffsetArchive();
    expect(loaded.loaded).toBe(3);
    const candle = openBroker + 1800;
    expect(lookupHfmOffsetArchiveForBrokerCandle(candle)?.offsetSec).toBe(7200);
    expect(
      normalizeHfmCandleOpenTime({ brokerOpenTime: candle, preferLiveOffset: false }).openTimeUtc,
    ).toBe(candle - 7200);
  });

  it("still fail-closes a genuine DST conflict after the broker clock advances", () => {
    noteHfmOffsetArchiveObservation({
      offsetSec: 7200,
      observedAtGmtSec: 1_700_000_000,
      observedAtBrokerSec: 1_700_007_200,
      status: "NORMALIZED",
    });
    noteHfmOffsetArchiveObservation({
      offsetSec: 10800,
      observedAtGmtSec: 1_700_050_000,
      observedAtBrokerSec: 1_700_060_800,
      status: "NORMALIZED",
    });
    expect(lookupHfmOffsetArchiveForBrokerCandle(1_700_000_000)).toBeNull();
  });

  it("quote validation during an early weekend stall keeps the open-session offset", () => {
    const openDay = { tradeWindows: [{ fromSec: 0, toSec: 24 * 3600 }] };
    const sessions: HfmSessionSummary = {
      days: {
        "0": openDay,
        "1": openDay,
        "2": openDay,
        "3": openDay,
        "4": openDay,
        "5": openDay,
        "6": openDay,
      },
    } as HfmSessionSummary;
    const catalog = new Map<string, HfmCatalogInstrument>([
      [
        "EURUSD",
        {
          symbol: "EURUSD",
          digits: 5,
          point: 0.00001,
          tickSize: 0.00001,
          catalogVersion: "t",
          sessions,
        } as HfmCatalogInstrument,
      ],
    ]);
    const open = validateHfmRawQuote(
      { symbol: "EURUSD", bid: 1.1, ask: 1.1001, tickTime: openBroker },
      {
        receivedAt: "2026-12-18T16:00:00.000Z",
        server: "HFMarketsGlobal-Demo",
        sequence: 1,
        catalogBySymbol: catalog,
        requireCatalogMatch: true,
        brokerTime: openBroker,
        gmtTime: openGmt,
        terminalRunning: true,
      },
    );
    expect(open.quote.brokerUtcOffsetSec).toBe(7200);

    const close = validateHfmRawQuote(
      { symbol: "EURUSD", bid: 1.1, ask: 1.1001, tickTime: closeBroker },
      {
        receivedAt: "2026-12-18T21:59:59.000Z",
        server: "HFMarketsGlobal-Demo",
        sequence: 2,
        catalogBySymbol: catalog,
        requireCatalogMatch: true,
        brokerTime: closeBroker,
        gmtTime: closeBroker - 7200,
        terminalRunning: true,
      },
    );
    expect(close.quote.brokerUtcOffsetSec).toBe(7200);

    const stalled = validateHfmRawQuote(
      { symbol: "EURUSD", bid: 1.1, ask: 1.1001, tickTime: closeBroker },
      {
        receivedAt: "2026-12-18T22:15:00.000Z",
        server: "HFMarketsGlobal-Demo",
        sequence: 3,
        catalogBySymbol: catalog,
        requireCatalogMatch: true,
        brokerTime: closeBroker,
        gmtTime: closeBroker - 6313,
        terminalRunning: true,
      },
    );
    expect(stalled.quote.brokerClockFrozen).toBe(false);
    expect(stalled.quote.brokerUtcOffsetSec).toBe(7200);
    expect(stalled.quote.brokerUtcOffsetSec).not.toBe(6313);
    expect(getHfmOffsetArchiveObservations().map((row) => row.offsetSec)).toEqual([7200]);
  });
});
