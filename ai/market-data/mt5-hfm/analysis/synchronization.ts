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

  // Natural higher-TF openings (esp. D1/W1) differ from M1/M5 tips — that alone is not a sync defect.
  // Only warn when tip spread exceeds the largest required timeframe's nominal duration.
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
  const tips = Object.values(latestCandleByTf).filter((t): t is number => t != null);
  if (tips.length >= 2) {
    const min = Math.min(...tips);
    const max = Math.max(...tips);
    const spread = max - min;
    const largestTfSec = Math.max(
      ...required.map((tf) => TF_SECONDS[String(tf).toUpperCase()] ?? 0),
      3600 * 6,
    );
    if (spread > largestTfSec) {
      warnings.push(
        issue(
          "SYNC_TIP_DIVERGENCE",
          `candle tip spread ${spread}s exceeds largest required TF duration ${largestTfSec}s`,
          "warning",
          { symbol: input.symbol },
        ),
      );
    }
  }

  let status: HfmAnalysisQualityStatus = "VALID";
  if (missing.length) status = "INCOMPLETE";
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
