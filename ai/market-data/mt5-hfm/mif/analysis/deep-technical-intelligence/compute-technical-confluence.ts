/**
 * Phase 06 §12 — cross-family technical confluence with double-count guards.
 * Grades are analytical labels — NOT win / event / calibrated probability.
 */
import type { MifDeepTechnicalIntelligencePolicy } from "./types.js";
import type {
  HfmDeepTechnicalTrendDirection,
  HfmTechnicalConfluenceAssessment,
  HfmTechnicalConfluenceCoverage,
  HfmTechnicalConfluenceFamilyVote,
  HfmTechnicalConfluenceGrade,
} from "./types.js";

function signFor(dir: HfmDeepTechnicalTrendDirection): number {
  if (dir === "BULLISH") return 1;
  if (dir === "BEARISH") return -1;
  return 0;
}

function pushVote(
  votes: HfmTechnicalConfluenceFamilyVote[],
  usedGroups: Set<string>,
  input: {
    family: string;
    direction: HfmDeepTechnicalTrendDirection;
    weight: number;
    group: string;
    sourceAssessmentIds: string[];
    forceSkip?: string | null;
  },
): void {
  if (input.forceSkip) {
    votes.push({
      family: input.family,
      direction: input.direction,
      weight: input.weight,
      contribution: 0,
      inputDependencyGroup: input.group,
      counted: false,
      skipReason: input.forceSkip,
      sourceAssessmentIds: input.sourceAssessmentIds,
    });
    return;
  }
  if (input.direction === "UNKNOWN" || input.direction === "MIXED" || input.direction === "NEUTRAL") {
    votes.push({
      family: input.family,
      direction: input.direction,
      weight: input.weight,
      contribution: 0,
      inputDependencyGroup: input.group,
      counted: false,
      skipReason: `non_directional_${input.direction}`,
      sourceAssessmentIds: input.sourceAssessmentIds,
    });
    return;
  }
  if (usedGroups.has(input.group)) {
    votes.push({
      family: input.family,
      direction: input.direction,
      weight: input.weight,
      contribution: 0,
      inputDependencyGroup: input.group,
      counted: false,
      skipReason: "double_count_guard_group_already_used",
      sourceAssessmentIds: input.sourceAssessmentIds,
    });
    return;
  }
  usedGroups.add(input.group);
  const contribution = signFor(input.direction) * input.weight;
  votes.push({
    family: input.family,
    direction: input.direction,
    weight: input.weight,
    contribution,
    inputDependencyGroup: input.group,
    counted: true,
    skipReason: null,
    sourceAssessmentIds: input.sourceAssessmentIds,
  });
}

export function computeDeepTechnicalConfluence(input: {
  policy: MifDeepTechnicalIntelligencePolicy;
  structureDirection: HfmDeepTechnicalTrendDirection;
  structureIds: string[];
  regimeDirection: HfmDeepTechnicalTrendDirection;
  regimeIds: string[];
  mtfDirection: HfmDeepTechnicalTrendDirection;
  mtfIds: string[];
  levelsDirection: HfmDeepTechnicalTrendDirection;
  levelsIds: string[];
  patternsDirection: HfmDeepTechnicalTrendDirection;
  patternsIds: string[];
  momentumDirection: HfmDeepTechnicalTrendDirection;
  momentumIds: string[];
  pressureDirection: HfmDeepTechnicalTrendDirection;
  pressureIds: string[];
  /**
   * Low-level guard. The caller asserts that the same candle-body evidence is already
   * counted. DTI never sets this from mere displacement presence (P13-F035).
   */
  pressureSharesCandleBodyGroup?: boolean;
  displacementCountedInCandleBody?: boolean;
  /** P13-F035: exclusion established by the pressure independence evaluation. */
  pressureExclusion?: string | null;
  /** Regime direction that only restates the counted structure direction is context, not a second vote. */
  regimeSharesStructureDirection?: boolean;
}): HfmTechnicalConfluenceAssessment {
  const votes: HfmTechnicalConfluenceFamilyVote[] = [];
  const used = new Set<string>();
  const p = input.policy;

  pushVote(votes, used, {
    family: "MARKET_STRUCTURE",
    direction: input.structureDirection,
    weight: p.weightStructure,
    group: "structure_family",
    sourceAssessmentIds: input.structureIds,
  });
  pushVote(votes, used, {
    family: "REGIME_TREND",
    direction: input.regimeDirection,
    weight: p.weightRegime,
    group: "regime_family",
    sourceAssessmentIds: input.regimeIds,
    forceSkip: input.regimeSharesStructureDirection ? "shared_structure_direction" : null,
  });
  pushVote(votes, used, {
    family: "MTF_ALIGNMENT",
    direction: input.mtfDirection,
    weight: p.weightMtf,
    group: "mtf_family",
    sourceAssessmentIds: input.mtfIds,
  });
  // Levels reuse structure swings — same structure_family would block; use levels_view group
  // but skip if structure already voted same tip and levels are derived from same swings.
  pushVote(votes, used, {
    family: "SUPPORT_RESISTANCE_LIQUIDITY",
    direction: input.levelsDirection,
    weight: p.weightLevels,
    group: "levels_family",
    sourceAssessmentIds: input.levelsIds,
  });
  pushVote(votes, used, {
    family: "PATTERNS_FIB_HARMONIC",
    direction: input.patternsDirection,
    weight: p.weightPatterns,
    group: "pattern_family",
    sourceAssessmentIds: input.patternsIds,
  });
  pushVote(votes, used, {
    family: "MOMENTUM",
    direction: input.momentumDirection,
    weight: p.weightMomentum,
    group: "momentum_family",
    sourceAssessmentIds: input.momentumIds,
  });

  const pressureSkip = input.pressureExclusion ? input.pressureExclusion :
    input.pressureSharesCandleBodyGroup && input.displacementCountedInCandleBody
      ? "shared_candle_body_inputs_with_displacement"
      : null;
  // Pressure always in candle_body_proxy group — if something else claimed it, skip.
  pushVote(votes, used, {
    family: "BUYER_SELLER_PRESSURE",
    direction: input.pressureDirection,
    weight: p.weightPressure,
    group: "candle_body_proxy",
    sourceAssessmentIds: input.pressureIds,
    forceSkip: pressureSkip,
  });

  const invalidWeight = votes.some((v) => !Number.isFinite(v.weight) || v.weight <= 0);
  const counted = votes.filter((v) => v.counted);
  const configuredWeight = [
    p.weightStructure, p.weightRegime, p.weightMtf, p.weightLevels,
    p.weightPatterns, p.weightMomentum, p.weightPressure,
  ].reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0);
  const coverageBase = (countedVotes: typeof counted, scorePresent: boolean): HfmTechnicalConfluenceCoverage => {
    const groups = new Set(countedVotes.map((v) => v.inputDependencyGroup));
    const bullish = countedVotes.filter((v) => v.contribution > 0);
    const bearish = countedVotes.filter((v) => v.contribution < 0);
    const conflict = bullish.length > 0 && bearish.length > 0;
    // Only a unanimous directional conclusion establishes a support reference.
    const supportReference: "BULLISH" | "BEARISH" | null = !scorePresent || conflict
      ? null
      : bullish.length > 0
        ? "BULLISH"
        : bearish.length > 0
          ? "BEARISH"
          : null;
    const supporting = supportReference === "BULLISH" ? bullish : supportReference === "BEARISH" ? bearish : [];
    const opposing = supportReference === "BULLISH" ? bearish : supportReference === "BEARISH" ? bullish : [];
    const bullishWeight = bullish.reduce((a, v) => a + v.weight, 0);
    const bearishWeight = bearish.reduce((a, v) => a + v.weight, 0);
    const countedWeight = countedVotes.reduce((a, v) => a + v.weight, 0);
    const duplicateExclusionCount = votes.filter((v) => v.skipReason === "double_count_guard_group_already_used" || v.skipReason === "counted_candle_body_duplicate").length;
    const limitations: string[] = [];
    if (groups.size === 1) limitations.push("SINGLE_INDEPENDENT_SOURCE");
    if (groups.size === 0) limitations.push("NO_INDEPENDENT_DIRECTIONAL_SOURCE");
    if (conflict) limitations.push("OPPOSING_COUNTED_EVIDENCE");
    limitations.push("CONFIGURED_DENOMINATOR_RETAINS_UNCOUNTED_FAMILIES");
    if (votes.some((v) => v.sourceAssessmentIds.length === 0)) {
      limitations.push("MISSING_REQUIRED_FAMILIES_RETAINED_IN_CONFIGURED_DENOMINATOR");
    }
    const agreement = !scorePresent || groups.size === 0
      ? "INSUFFICIENT_DATA"
      : conflict
        ? "CONFLICT"
        : groups.size === 1
          ? "SINGLE_SOURCE"
          : "AGREEMENT";
    return {
      configuredFamilyCount: 7,
      applicableFamilyCount: votes.filter((v) => v.sourceAssessmentIds.length > 0).length,
      availableFamilyCount: votes.filter((v) => v.sourceAssessmentIds.length > 0).length,
      eligibleFamilyCount: countedVotes.length,
      independentDependencyGroupCount: groups.size,
      countedFamilyCount: countedVotes.length,
      supportSemantics: "CONCLUSION_RELATIVE_V1",
      supportReference,
      bullishCount: bullish.length,
      bearishCount: bearish.length,
      bullishWeight,
      bearishWeight,
      supportingCount: supportReference ? supporting.length : null,
      opposingCount: supportReference ? opposing.length : null,
      omittedCount: votes.length - countedVotes.length,
      duplicateExclusionCount,
      configuredWeight,
      availableWeight: votes.filter((v) => v.sourceAssessmentIds.length > 0).reduce((a, v) => a + v.weight, 0),
      countedIndependentWeight: countedWeight,
      supportingWeight: supportReference ? supporting.reduce((a, v) => a + v.weight, 0) : null,
      opposingWeight: supportReference ? opposing.reduce((a, v) => a + v.weight, 0) : null,
      coverageDenominator: configuredWeight,
      configuredCoverage: configuredWeight > 0 ? countedWeight / configuredWeight : null,
      applicableCoverage: (() => {
        const applicableWeight = votes
          .filter((v) => v.sourceAssessmentIds.length > 0)
          .reduce((a, v) => a + v.weight, 0);
        return applicableWeight > 0 ? countedWeight / applicableWeight : null;
      })(),
      limitationReasons: limitations,
      agreementClassification: agreement,
      fullIndependentConfluence: groups.size >= 2 && !conflict,
    };
  };

  if (invalidWeight || counted.length === 0) {
    return {
      grade: "INSUFFICIENT_DATA",
      directionalScore: null,
      bullishContribution: 0,
      bearishContribution: 0,
      families: votes,
      sharedInputDependencies: [
        "structure_family↔levels_family (shared swings)",
        "candle_body_proxy (pressure↔displacement↔candlestick)",
        "pattern_family (chart↔harmonic↔unified fib hit)",
      ],
      explanation: invalidWeight ? "invalid family weight rejected" : "no countable directional family votes",
      isWinProbability: false,
      isEventProbability: false,
      isCalibratedProbability: false,
      analyticalReferenceOnly: true,
      coverage: coverageBase([], false),
      singleSourceLimitation: false,
      gradeReachability: "WEAK and MODERATE remain unreachable when every counted vote shares one sign, because the retained normalized score is then ±1.",
    };
  }

  const weightSum = counted.reduce((a, v) => a + v.weight, 0);
  const raw = counted.reduce((a, v) => a + v.contribution, 0);
  if (!Number.isFinite(weightSum) || weightSum <= 0 || !Number.isFinite(raw)) {
    return {
      grade: "INSUFFICIENT_DATA",
      directionalScore: null,
      bullishContribution: 0,
      bearishContribution: 0,
      families: votes,
      sharedInputDependencies: [
        "structure_family↔levels_family (shared swings)",
        "candle_body_proxy (pressure↔displacement↔candlestick)",
        "pattern_family (chart↔harmonic↔unified fib hit)",
      ],
      explanation: "non-finite or non-positive confluence denominator rejected",
      isWinProbability: false,
      isEventProbability: false,
      isCalibratedProbability: false,
      analyticalReferenceOnly: true,
      coverage: coverageBase([], false),
      singleSourceLimitation: false,
      gradeReachability: "WEAK and MODERATE remain unreachable when every counted vote shares one sign, because the retained normalized score is then ±1.",
    };
  }
  const directionalScore = raw / weightSum;
  if (!Number.isFinite(directionalScore) || directionalScore < -1 || directionalScore > 1) {
    return {
      grade: "INSUFFICIENT_DATA",
      directionalScore: null,
      bullishContribution: 0,
      bearishContribution: 0,
      families: votes,
      sharedInputDependencies: [],
      explanation: "non-finite or out-of-range directional score rejected",
      isWinProbability: false,
      isEventProbability: false,
      isCalibratedProbability: false,
      analyticalReferenceOnly: true,
      coverage: coverageBase([], false),
      singleSourceLimitation: false,
    };
  }
  const bullishContribution = counted
    .filter((v) => v.contribution > 0)
    .reduce((a, v) => a + v.contribution, 0);
  const bearishContribution = counted
    .filter((v) => v.contribution < 0)
    .reduce((a, v) => a + Math.abs(v.contribution), 0);

  const dirs = new Set(counted.map((v) => v.direction));
  const hasConflict = dirs.has("BULLISH") && dirs.has("BEARISH");

  let grade: HfmTechnicalConfluenceGrade = "NONE";
  if (hasConflict && Math.abs(directionalScore) < p.confluenceModerateMin) {
    grade = "CONFLICTING";
  } else if (Math.abs(directionalScore) >= p.confluenceStrongMin && !hasConflict) {
    grade = "STRONG";
  } else if (Math.abs(directionalScore) >= p.confluenceModerateMin) {
    grade = hasConflict ? "CONFLICTING" : "MODERATE";
  } else if (Math.abs(directionalScore) > 0.05) {
    grade = "WEAK";
  } else {
    grade = "NONE";
  }

  return {
    grade,
    directionalScore,
    bullishContribution,
    bearishContribution,
    families: votes,
    sharedInputDependencies: [
      "structure_family↔levels_family (shared swings)",
      "candle_body_proxy (pressure↔displacement↔candlestick)",
      "pattern_family (chart↔harmonic↔unified fib hit)",
    ],
    explanation:
      `grade=${grade}; score=${directionalScore.toFixed(3)}; `
      + `bull=${bullishContribution.toFixed(3)} bear=${bearishContribution.toFixed(3)}; `
      + `counted=${counted.length}/${votes.length}; analytical reference only — not a trade probability`,
    isWinProbability: false,
    isEventProbability: false,
    isCalibratedProbability: false,
    analyticalReferenceOnly: true,
    coverage: coverageBase(counted, true),
    singleSourceLimitation: new Set(counted.map((v) => v.inputDependencyGroup)).size === 1,
    gradeReachability: "WEAK and MODERATE remain unreachable when every counted vote shares one sign, because the retained normalized score is then ±1.",
  };
}
