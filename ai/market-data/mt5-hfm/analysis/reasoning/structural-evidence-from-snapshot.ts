/**
 * Production Charts path: snapshot series → Market Structure → A2 zones → A3 liquidity → typed evidence.
 * Used by the AI reasoning engine — not fabricated in tests.
 */
import type { HfmAnalysisMultiTfSnapshot } from "../types.js";
import { assessMifDataIntegrity } from "../../mif/quality/assess-data-integrity.js";
import { assessMifMarketStructure } from "../../mif/analysis/market-structure/assess-market-structure.js";
import { assessMifSupportResistance } from "../../mif/analysis/support-resistance/assess-support-resistance.js";
import { assessMifLiquidityReference } from "../../mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import { assessMifMarketRegime } from "../../mif/analysis/regime/assess-market-regime.js";
import {
  buildTypedStructuralEvidence,
  type MifTypedStructuralEvidence,
} from "../../mif/analysis/market-structure/typed-structural-evidence.js";
import {
  buildTypedSrEvidence,
  type MifTypedSrEvidence,
} from "../../mif/analysis/support-resistance/typed-sr-evidence.js";
import {
  buildTypedLiquidityEvidence,
  type MifTypedLiquidityEvidence,
} from "../../mif/analysis/liquidity-reference/typed-liquidity-evidence.js";
import {
  buildTypedRegimeEvidence,
  type MifTypedRegimeEvidence,
} from "../../mif/analysis/regime/typed-regime-evidence.js";
import { buildMifSeriesFromChartsSnapshot } from "../../mif/orchestration/series-from-snapshot.js";

const STRUCTURE_TF_PREFERENCE = ["H1", "H4", "M30", "M15", "M5"] as const;

export function buildTypedStructuralEvidenceFromChartsSnapshot(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  assessmentTimestamp?: string;
  pointInTimeMode?: "live" | "strict" | "retrospective";
}): {
  typed: MifTypedStructuralEvidence | null;
  typedSr: MifTypedSrEvidence | null;
  typedLiquidity: MifTypedLiquidityEvidence | null;
  typedRegime: MifTypedRegimeEvidence | null;
  timeframe: string | null;
  limitations: string[];
} {
  const limitations: string[] = [];
  const pack = STRUCTURE_TF_PREFERENCE.filter((tf) => {
    const ds = input.snapshot.timeframes?.[tf];
    return !!ds && ((ds.historical?.length ?? 0) > 0 || !!ds.current);
  });
  if (!pack.length) {
    return {
      typed: null,
      typedSr: null,
      typedLiquidity: null,
      typedRegime: null,
      timeframe: null,
      limitations: ["STRUCTURAL_SERIES_ABSENT"],
    };
  }

  const converted = buildMifSeriesFromChartsSnapshot({
    snapshot: input.snapshot,
    timeframePack: pack,
  });
  limitations.push(...converted.warnings);

  const preferred =
    pack.find((tf) => converted.series.some((s) => s.timeframe === tf && (s.candles?.length ?? 0) >= 20))
    ?? converted.series.find((s) => (s.candles?.length ?? 0) >= 10)?.timeframe
    ?? null;
  if (!preferred) {
    return {
      typed: null,
      typedSr: null,
      typedLiquidity: null,
      typedRegime: null,
      timeframe: null,
      limitations: [...limitations, "STRUCTURAL_SERIES_INSUFFICIENT"],
    };
  }

  const row = converted.series.find((s) => s.timeframe === preferred);
  const candles = row?.candles ?? [];
  if (candles.length < 10) {
    return {
      typed: null,
      typedSr: null,
      typedLiquidity: null,
      typedRegime: null,
      timeframe: preferred,
      limitations: [...limitations, "STRUCTURAL_SERIES_INSUFFICIENT"],
    };
  }

  const assessmentTimestamp =
    input.assessmentTimestamp
    ?? input.snapshot.capturedAt
    ?? new Date().toISOString();

  const integrity = assessMifDataIntegrity({
    candles: [...candles],
    providerSymbol: String(input.snapshot.symbol || "").toUpperCase(),
    timeframe: preferred,
    assessmentTimestamp,
  });
  const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
  const ms = assessMifMarketStructure({
    candles: [...candles],
    providerSymbol: String(input.snapshot.symbol || "").toUpperCase(),
    timeframe: preferred,
    quality,
    assessmentTimestamp,
    pointInTimeMode: input.pointInTimeMode ?? "live",
  });
  const typed = buildTypedStructuralEvidence(ms);

  let typedSr: MifTypedSrEvidence | null = null;
  try {
    const sr = assessMifSupportResistance({
      candles: [...candles],
      providerSymbol: String(input.snapshot.symbol || "").toUpperCase(),
      timeframe: preferred,
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp,
      requireAsOfApplicability: true,
    });
    typedSr = buildTypedSrEvidence(sr);
    if (!typedSr.analyticalEligible) {
      limitations.push("SR_ANALYTICAL_PRIMARY_ABSENT_OR_INELIGIBLE");
    }
  } catch {
    limitations.push("SR_TYPED_EVIDENCE_BUILD_FAILED");
    typedSr = null;
  }

  let typedLiquidity: MifTypedLiquidityEvidence | null = null;
  try {
    const lr = assessMifLiquidityReference({
      candles: [...candles],
      providerSymbol: String(input.snapshot.symbol || "").toUpperCase(),
      timeframe: preferred,
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp,
    });
    typedLiquidity = buildTypedLiquidityEvidence(lr);
    if (!typedLiquidity?.analyticalEligible) {
      limitations.push("LIQUIDITY_ELIGIBLE_SWEEP_ABSENT");
    }
    if (typedLiquidity) {
      limitations.push(...typedLiquidity.limitations);
    }
  } catch {
    limitations.push("LIQUIDITY_TYPED_EVIDENCE_BUILD_FAILED");
    typedLiquidity = null;
  }

  let typedRegime: MifTypedRegimeEvidence | null = null;
  try {
    const regime = assessMifMarketRegime({
      candles: [...candles],
      providerSymbol: String(input.snapshot.symbol || "").toUpperCase(),
      timeframe: preferred,
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp,
    });
    typedRegime = buildTypedRegimeEvidence(regime);
    if (!typedRegime) {
      limitations.push("REGIME_TYPED_EVIDENCE_ABSENT");
    } else if (typedRegime.structure === "UNKNOWN") {
      limitations.push("REGIME_STRUCTURE_UNKNOWN");
    }
    if (typedRegime) {
      limitations.push(...typedRegime.limitations.filter((l) =>
        l !== "analyticalRegimeInformationOnly"
        && l !== "doesNotApproveAiReasoning"
      ));
    }
  } catch {
    limitations.push("REGIME_TYPED_EVIDENCE_BUILD_FAILED");
    typedRegime = null;
  }

  if (!typedLiquidity) {
    limitations.push("TYPED_LIQUIDITY_ABSENT");
  }
  if (!typedRegime) {
    limitations.push("TYPED_REGIME_ABSENT");
  }

  return {
    typed: {
      ...typed,
      limitations: [...typed.limitations, ...limitations],
    },
    typedSr,
    typedLiquidity,
    typedRegime,
    timeframe: preferred,
    limitations: [...new Set(limitations)],
  };
}
