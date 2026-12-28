import { describe, expect, it } from "vitest";
import {
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { independentOracle, SPEC, type Primitive } from "./fixtures/p13-independent-oracle";
import { csv, save } from "./fixtures/p13-targeted-helpers";

function equivalent(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-12;
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => equivalent(v, b[i]));
  }
  const ak = Object.keys(a), bk = Object.keys(b);
  return ak.length === bk.length && ak.every((k) => equivalent((a as any)[k], (b as any)[k]));
}

describe("P13 targeted independent 2187-case oracle export", () => {
  it("exports and verifies every primitive combination", () => {
    const policy = resolveDeepTechnicalIntelligencePolicy();
    for (const s of SPEC) expect((policy as any)[s.policyKey]).toBe(s.hundredths / 100);
    expect(policy.confluenceStrongMin).toBe(0.55);
    expect(policy.confluenceModerateMin).toBe(0.28);
    const values: Primitive[] = ["BULLISH", "BEARISH", "NEUTRAL"];
    const rows: Record<string, unknown>[] = [];
    const grades: Record<string, number> = { CONFLICTING: 0, STRONG: 0, MODERATE: 0, WEAK: 0, INSUFFICIENT_DATA: 0 };
    const agreements: Record<string, number> = {};
    for (let n = 0; n < 2187; n++) {
      let rest = n;
      const dirs: Primitive[] = [];
      for (let i = 0; i < 7; i++) {
        dirs.push(values[rest % 3]!);
        rest = Math.floor(rest / 3);
      }
      const e = independentOracle(dirs);
      const input: Record<string, unknown> = { policy };
      SPEC.forEach((s, i) => {
        input[`${s.key}Direction`] = dirs[i];
        input[`${s.key}Ids`] = [`controlled:${s.key}`];
      });
      const a = computeDeepTechnicalConfluence(input as never);
      const cov = a.coverage!;
      const actual = {
        countedVotes: a.families.filter((f) => f.counted).map((f) => ({
          family: f.family, direction: f.direction, weight: f.weight, group: f.inputDependencyGroup,
        })),
        bullishTotal: cov?.bullishWeight ?? null,
        bearishTotal: cov?.bearishWeight ?? null,
        supportingCount: cov?.supportingCount ?? null,
        opposingCount: cov?.opposingCount ?? null,
        supportingWeight: cov?.supportingWeight ?? null,
        opposingWeight: cov?.opposingWeight ?? null,
        denominator: cov?.countedIndependentWeight ?? null,
        signedScore: a.directionalScore,
        coverage: cov?.configuredCoverage ?? null,
        conflict: cov?.limitationReasons.includes("OPPOSING_COUNTED_EVIDENCE") ?? null,
        agreement: cov?.agreementClassification ?? null,
        grade: a.grade,
      };
      const pass = Object.entries(actual).every(([k, v]) => equivalent((e as any)[k], v))
        && equivalent(a.families.map((f) => f.inputDependencyGroup), e.dependencyGroups)
        && equivalent(a.bullishContribution, e.bullishTotal)
        && equivalent(a.bearishContribution, e.bearishTotal);
      grades[a.grade] = (grades[a.grade] ?? 0) + 1;
      agreements[String(actual.agreement)] = (agreements[String(actual.agreement)] ?? 0) + 1;
      rows.push({
        caseIndex: n,
        primitiveDirections: Object.fromEntries(SPEC.map((s, i) => [s.family, dirs[i]])),
        eligibility: e.eligibility,
        dependencyGroups: e.dependencyGroups,
        expectedCountedVotes: e.countedVotes,
        actualCountedVotes: actual.countedVotes,
        expectedBullishTotal: e.bullishTotal,
        actualBullishTotal: actual.bullishTotal,
        expectedBearishTotal: e.bearishTotal,
        actualBearishTotal: actual.bearishTotal,
        expectedSupportingCount: e.supportingCount,
        actualSupportingCount: actual.supportingCount,
        expectedOpposingCount: e.opposingCount,
        actualOpposingCount: actual.opposingCount,
        expectedSupportingWeight: e.supportingWeight,
        actualSupportingWeight: actual.supportingWeight,
        expectedOpposingWeight: e.opposingWeight,
        actualOpposingWeight: actual.opposingWeight,
        expectedDenominator: e.denominator,
        actualDenominator: actual.denominator,
        expectedSignedScore: e.signedScore,
        actualSignedScore: actual.signedScore,
        scoreResidual: e.signedScore == null || actual.signedScore == null ? null : actual.signedScore - e.signedScore,
        expectedCoverage: e.coverage,
        actualCoverage: actual.coverage,
        expectedConflict: e.conflict,
        actualConflict: actual.conflict,
        expectedAgreement: e.agreement,
        actualAgreement: actual.agreement,
        expectedGrade: e.grade,
        actualGrade: a.grade,
        publicationState: cov?.supportReference ? `SUPPORTED:${cov.supportReference}` : cov?.agreementClassification === "CONFLICT" ? "WITHHELD:MIXED" : "INSUFFICIENT_DATA",
        assertion: pass ? "PASS" : "FAIL",
      });
    }
    const failures = rows.filter((r) => r.assertion !== "PASS");
    save("oracle-2187.json", {
      evidenceClass: "CONTROLLED_PRIMITIVE_MATHEMATICAL_ORACLE",
      note: "Direct confluence receives all seven primitive families, including levels, as in the Step 13.1 baseline. The assembled DTI assessment treats levels as context.",
      rowCount: rows.length,
      failures: failures.length,
      grades,
      agreements,
      rows,
    });
    save("oracle-2187.csv", csv(rows));
    expect(rows).toHaveLength(2187);
    expect(failures.slice(0, 3)).toEqual([]);
    expect(grades).toEqual({ CONFLICTING: 1932, STRONG: 254, MODERATE: 0, WEAK: 0, INSUFFICIENT_DATA: 1 });
  });
});
