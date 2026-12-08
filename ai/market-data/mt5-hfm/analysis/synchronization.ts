/**
 * Multi-timeframe synchronization for HFM Analysis pack.
 */
import { HFM_ANALYSIS_DEFAULT_TF_PACK, HFM_ANALYSIS_PROVIDER } from "./constants.js";
import type {
  HfmAnalysisQualityIssue,
  HfmAnalysisQualityStatus,
  HfmAnalysisQuoteContext,
  HfmAnalysisSyncReport,
  HfmAnalysisTfDataset,
} from "./types.js";

function issue(
  code: string,
  message: string,
  severity: "error" | "warning",
  extra?: Partial<HfmAnalysisQualityIssue>,
): HfmAnalysisQualityIssue {
  return {
    code,
    message,
    severity,
    timestamp: new Date().toISOString(),
    ...extra,
  };
}

export function synchronizeAnalysisTimeframes(input: {
  symbol: string;
  datasets: Record<string, HfmAnalysisTfDataset>;
  quote: HfmAnalysisQuoteContext;
  requiredTimeframes?: readonly string[];
}): HfmAnalysisSyncReport {
  const required = input.requiredTimeframes ?? HFM_ANALYSIS_DEFAULT_TF_PACK;
  const errors: HfmAnalysisQualityIssue[] = [];
  const warnings: HfmAnalysisQualityIssue[] = [];
  const present: string[] = [];
  const missing: string[] = [];
  const latestCandleByTf: Record<string, number | null> = {};

  for (const tf of required) {
    const ds = input.datasets[tf];
    if (!ds) {
      missing.push(tf);
      errors.push(issue("SYNC_MISSING_TF", `missing ${tf}`, "error", {
        symbol: input.symbol,
        timeframe: tf,
      }));
      latestCandleByTf[tf] = null;
      continue;
    }
    present.push(tf);
    latestCandleByTf[tf] = ds.current?.timestamp ?? ds.newestTimestamp;
    if (ds.symbol.toUpperCase() !== input.symbol.toUpperCase()) {
      errors.push(issue("SYNC_SYMBOL_MISMATCH", `${tf} symbol ${ds.symbol}`, "error", {
        symbol: input.symbol,
        timeframe: tf,
      }));
    }
    if (ds.timeframe.toUpperCase() !== tf.toUpperCase()) {
      errors.push(issue("SYNC_TF_LABEL_MISMATCH", `dataset labeled ${ds.timeframe}`, "error", {
        symbol: input.symbol,
        timeframe: tf,
      }));
    }
    if (input.quote.symbol.toUpperCase() !== input.symbol.toUpperCase()) {
      errors.push(issue("SYNC_QUOTE_SYMBOL", "quote symbol mismatch", "error", {
        symbol: input.symbol,
        sourceField: "quote",
      }));
    }
  }

  // Per-timeframe expected eligible tip lag vs a common as-of reference.
  // Natural HTF openings (D1/W1) may lag by nearly one of their own periods — that is not a defect.
  // A fresh HTF tip must not conceal a genuinely stale LTF tip (e.g. fresh W1 + stale M1).
  const TF_SECONDS: Record<string, number> = {
    M1: 60,
    M3: 180,
    M5: 300,
    M15: 900,
    M30: 1800,
    H1: 3600,
    H2: 7200,
    H4: 14400,
    H6: 21600,
    H12: 43200,
    D1: 86400,
    W1: 604800,
  };
  /** Max allowed tip lag vs as-of: 3× own period (min 3m, max 2× period for W1 already covered). */
  const MAX_LAG_MULTIPLIER = 3;
  const quoteAsOf =
    typeof input.quote.brokerTimestamp === "number" && Number.isFinite(input.quote.brokerTimestamp)
      ? input.quote.brokerTimestamp
      : null;
  const tipValues = Object.values(latestCandleByTf).filter((t): t is number => t != null);
  const tipAsOf = tipValues.length ? Math.max(...tipValues) : null;
  // Prefer quote clock when present; otherwise freshest tip among required TFs.
  const asOf = quoteAsOf ?? tipAsOf;

  if (asOf != null) {
    for (const tf of present) {
      const tip = latestCandleByTf[tf];
      if (tip == null || !Number.isFinite(tip)) continue;
      if (tip > asOf + 60) {
        errors.push(
          issue("SYNC_FUTURE_TIP", `${tf} tip ${tip} is ahead of as-of ${asOf}`, "error", {
            symbol: input.symbol,
            timeframe: tf,
          }),
        );
        continue;
      }
      const tfSec = TF_SECONDS[String(tf).toUpperCase()] ?? null;
      if (tfSec == null || tfSec <= 0) continue;
      // Expected eligible closed watermark ≈ last closed open for this TF at as-of.
      const expectedOpenWatermark = asOf - (asOf % tfSec) - tfSec;
      const maxLagSec = Math.max(tfSec * MAX_LAG_MULTIPLIER, tfSec);
      const lagSec = asOf - tip;
      // Natural: tip may sit up to ~1 period behind watermark for HTF scheduling.
      // Stale: tip lags as-of by more than maxLagSec (capability-specific to this TF).
      if (lagSec > maxLagSec) {
        errors.push(
          issue(
            "SYNC_TF_STALE",
            `${tf} tip lag ${lagSec}s exceeds per-TF allowance ${maxLagSec}s (asOf=${asOf}, expectedWatermark≈${expectedOpenWatermark})`,
            "error",
            { symbol: input.symbol, timeframe: tf },
          ),
        );
      }
    }
  }

  // Overall tip spread is informational only — never the sole demotion signal when W1 is present.
  if (tipValues.length >= 2) {
    const min = Math.min(...tipValues);
    const max = Math.max(...tipValues);
    const spread = max - min;
    const largestPresentSec = Math.max(
      ...present.map((tf) => TF_SECONDS[String(tf).toUpperCase()] ?? 0),
      0,
    );
    if (largestPresentSec > 0 && spread > largestPresentSec) {
      warnings.push(
        issue(
          "SYNC_TIP_DIVERGENCE",
          `candle tip spread ${spread}s exceeds largest present TF duration ${largestPresentSec}s (informational; per-TF stale checks are authoritative)`,
          "warning",
          { symbol: input.symbol },
        ),
      );
    }
  }

  let status: HfmAnalysisQualityStatus = "VALID";
  if (missing.length) status = "INCOMPLETE";
  else if (errors.some((e) => e.code === "SYNC_TF_STALE")) status = "STALE";
  else if (errors.length) status = "INVALID";
  // Tip-divergence warning alone must not demote overall pack to DEGRADED.
  else if (warnings.some((w) => w.code !== "SYNC_TIP_DIVERGENCE")) status = "DEGRADED";

  return {
    status,
    symbol: input.symbol.toUpperCase(),
    timeframesPresent: present,
    timeframesMissing: missing,
    latestQuoteTimestamp: input.quote.brokerTimestamp,
    latestCandleByTf,
    warnings,
    errors,
  };
}

export function assertProviderExclusive(provider: string): boolean {
  return provider === HFM_ANALYSIS_PROVIDER;
}
