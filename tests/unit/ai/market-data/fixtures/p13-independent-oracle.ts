/**
 * Independent specification of the approved DTI confluence mathematics.
 * Integer hundredths avoid floating-point accumulation in expected values.
 * This module does not import or call the implementation under test.
 */
export type Primitive = "BULLISH" | "BEARISH" | "NEUTRAL";
export const SPEC = [
  { family: "MARKET_STRUCTURE", key: "structure", policyKey: "weightStructure", hundredths: 22, group: "structure_family" },
  { family: "REGIME_TREND", key: "regime", policyKey: "weightRegime", hundredths: 16, group: "regime_family" },
  { family: "MTF_ALIGNMENT", key: "mtf", policyKey: "weightMtf", hundredths: 20, group: "mtf_family" },
  { family: "SUPPORT_RESISTANCE_LIQUIDITY", key: "levels", policyKey: "weightLevels", hundredths: 12, group: "levels_family" },
  { family: "PATTERNS_FIB_HARMONIC", key: "patterns", policyKey: "weightPatterns", hundredths: 10, group: "pattern_family" },
  { family: "MOMENTUM", key: "momentum", policyKey: "weightMomentum", hundredths: 10, group: "momentum_family" },
  { family: "BUYER_SELLER_PRESSURE", key: "pressure", policyKey: "weightPressure", hundredths: 10, group: "candle_body_proxy" },
] as const;

export function independentOracle(dirs: readonly Primitive[]) {
  const votes = SPEC.flatMap((s, i) => dirs[i] === "NEUTRAL" ? [] : [{
    family: s.family, direction: dirs[i]!, weight: s.hundredths / 100, group: s.group,
  }]);
  let bull = 0, bear = 0, bullCount = 0, bearCount = 0;
  SPEC.forEach((s, i) => {
    if (dirs[i] === "BULLISH") { bull += s.hundredths; bullCount++; }
    if (dirs[i] === "BEARISH") { bear += s.hundredths; bearCount++; }
  });
  const total = bull + bear;
  const conflict = bullCount > 0 && bearCount > 0;
  const reference = total === 0 || conflict ? null : bullCount > 0 ? "BULLISH" : "BEARISH";
  const score = total === 0 ? null : (bull - bear) / total;
  let grade = "INSUFFICIENT_DATA";
  if (score != null) {
    if (conflict) grade = "CONFLICTING";
    else if (Math.abs(score) >= 0.55) grade = "STRONG";
    else if (Math.abs(score) >= 0.28) grade = "MODERATE";
    else if (Math.abs(score) > 0.05) grade = "WEAK";
    else grade = "NONE";
  }
  return {
    eligibility: dirs.map((d) => d !== "NEUTRAL"),
    dependencyGroups: SPEC.map((s) => s.group),
    countedVotes: votes,
    bullishTotal: bull / 100,
    bearishTotal: bear / 100,
    bullishCount: bullCount,
    bearishCount: bearCount,
    supportingCount: reference == null ? null : reference === "BULLISH" ? bullCount : bearCount,
    opposingCount: reference == null ? null : reference === "BULLISH" ? bearCount : bullCount,
    supportingWeight: reference == null ? null : (reference === "BULLISH" ? bull : bear) / 100,
    opposingWeight: reference == null ? null : (reference === "BULLISH" ? bear : bull) / 100,
    denominator: total / 100,
    signedScore: score,
    coverage: total / 100,
    conflict,
    agreement: total === 0 ? "INSUFFICIENT_DATA" : conflict ? "CONFLICT" : votes.length === 1 ? "SINGLE_SOURCE" : "AGREEMENT",
    grade,
    reference,
  };
}
