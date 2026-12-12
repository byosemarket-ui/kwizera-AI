import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { resolveTimeframeDurationSec } from "../../canonical/candle.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import type { MifBuyerSellerPressureAssessment } from "./types.js";
import * as contract from "./contracts.js";

export interface PressureCurrentContext {
  feedStatus: string | null;
  seriesFreshness: string | null;
  intendedRevision: string | null;
}

export function supportedPressureProducer(a: MifBuyerSellerPressureAssessment): boolean {
  return a.providerId === MIF_PROVIDER_ID
    && a.engineId === contract.MIF_BUYER_SELLER_PRESSURE_ENGINE_ID
    && a.engineVersion === contract.MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION
    && a.contractId === contract.MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID
    && a.contractVersion === contract.MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION;
}

export function pressureFreshAt(context: PressureCurrentContext, candle: MifCanonicalCandle,
  revision: string | null, cutoff: number | null): boolean {
  const step = resolveTimeframeDurationSec(candle.timeframe);
  const open = (candle as MifCanonicalCandle & { openTimeUtc?: number }).openTimeUtc;
  return context.feedStatus === "LIVE" && (context.seriesFreshness === "LIVE" || context.seriesFreshness === "FRESH")
    && revision != null && context.intendedRevision === revision
    && step != null && cutoff != null && typeof open === "number" && open <= cutoff
    && cutoff - open <= 3 * step; // HFM synchronization policy: at most three own periods.
}

export function currentPressureVote(a: MifBuyerSellerPressureAssessment | null | undefined,
  symbol: string, tf: string, cutoff: number): boolean {
  return !!a && supportedPressureProducer(a) && a.providerSymbol === symbol && a.timeframe === tf
    && a.consumerAsOfSec === cutoff && a.currentFresh === true && a.confirmedEligible === true
    && a.measurablePressure === true && !a.provisional && (a.status === "VALID" || a.status === "WARNING")
    && !!a.sourceObservationRevisionKey && a.sourceObservationRevisionKey === a.lastConfirmedClosedRevisionKey;
}
