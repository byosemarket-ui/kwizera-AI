/**
 * P13-F014 / P13-F019 / P13-F029 — supporting and opposing evidence are relative
 * to the declared conclusion. Controlled fixtures; not live market observations.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessMifDeepTechnicalIntelligence } from "../../../../ai/market-data/mt5-hfm/mif/index";
import type { HfmDeepTechnicalTimeframeBundle } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/types";
import { AT, mtf, save, structureBundle, withMomentum, type Dir } from "./fixtures/p13-targeted-helpers";

const archived = JSON.parse(readFileSync(new URL("./fixtures/p13-f029-eurusd-bearish.json", import.meta.url), "utf8"));
const updown = (d: Dir) => d === "BULLISH" ? "UP" : "DOWN";
const results: Record<string, unknown>[] = [];

function assess(bundles: HfmDeepTechnicalTimeframeBundle[], relationships: any = null, extra: Record<string, unknown> = {}) {
  return assessMifDeepTechnicalIntelligence({
    providerSymbol: "EURUSD",
    primaryTimeframe: "H1",
    timeframeBundles: bundles,
    mtfRelationships: relationships,
    assessmentTimestamp: AT,
    ...extra,
  } as never);
}

function record(name: string, a: ReturnType<typeof assess>) {
  results.push({
    name,
    providerSymbol: a.providerSymbol,
    primaryTimeframe: a.primaryTimeframe,
    evaluationScope: a.evaluationScope,
    assessmentId: a.assessmentId,
    analyticalDirection: a.analyticalDirection,
    directionalConclusion: a.directionalConclusion,
    score: a.confluence.directionalScore,
    grade: a.confluence.grade,
    evidenceQuality: a.evidenceQuality,
    coverage: a.confluence.coverage ?? null,
    supportingEvidence: a.supportingEvidence,
    contradictingEvidence: a.contradictingEvidence,
    omittedEvidence: a.omittedEvidence ?? [],
    families: a.confluence.families,
    withholdingReasons: a.withholdingReasons ?? [],
    marketFreshness: (a as any).marketFreshness ?? null,
  });
  save("bearish-support-cases.json", results);
}

function expectDirectional(a: ReturnType<typeof assess>, direction: Dir, count: number, weight: number) {
  const c = a.confluence.coverage!;
  expect(a.analyticalDirection).toBe(direction);
  expect(a.directionalConclusion).toBe("SUPPORTED");
  expect(a.confluence.directionalScore).toBe(direction === "BULLISH" ? 1 : -1);
  expect(c).toBeDefined();
  expect(c.supportingCount).toBe(count);
  expect(c.opposingCount).toBe(0);
  expect(c.supportingWeight).toBeCloseTo(weight, 12);
  expect(c.opposingWeight).toBeCloseTo(0, 12);
  expect(c.countedIndependentWeight).toBeCloseTo(weight, 12);
  expect(a.supportingEvidence).toHaveLength(count);
  expect(a.contradictingEvidence).toEqual([]);
  for (const row of a.supportingEvidence) expect(row.split(":")[1]).toBe(direction);
  expect(a.placesOrders).toBe(false);
  expect(a.acceptsForExecution).toBe(false);
}

describe("P13-F029 conclusion-relative supporting and opposing evidence", () => {
  it("1 replays the archived EURUSD bearish single-source decision fields", () => {
    expect(archived.original.supportingCount).toBe(0);
    expect(archived.original.opposingCount).toBe(1);
    const a = assess([{ timeframe: "H1" }], structuredClone(archived.mtf), { assessmentTimestamp: archived.assessedAt });
    record("archived-EURUSD-bearish", a);
    expect(a.confluence.families.filter((f) => f.counted).map((f) => [f.family, f.direction, f.weight]))
      .toEqual([["MTF_ALIGNMENT", "BEARISH", 0.20]]);
    expect(a.supportingEvidence).toEqual(["MTF_ALIGNMENT:BEARISH:mtf_family"]);
    expectDirectional(a, "BEARISH", 1, 0.20);
    expect(a.agreementState).toBe("SINGLE_SOURCE");
    expect(a.evidenceQuality).toBe("LOW");
  });

  it("2 mirrors the archived case as bullish single-source evidence", () => {
    const m = structuredClone(archived.mtf);
    m.directional.higherDirection = "UP";
    m.directional.lowerDirection = "UP";
    m.higherSummary.consensusDirection = "UP";
    m.lowerSummary.consensusDirection = "UP";
    const a = assess([{ timeframe: "H1" }], m);
    record("mirrored-EURUSD-bullish", a);
    expectDirectional(a, "BULLISH", 1, 0.20);
  });

  it.each(["BEARISH", "BULLISH"] as Dir[])("3-4 %s structure-only", (d) => {
    const a = assess([structureBundle(d === "BULLISH")]);
    record(`${d}-structure-only`, a);
    expectDirectional(a, d, 1, 0.22);
  });

  it.each(["BEARISH", "BULLISH"] as Dir[])("5-6 %s MTF-only", (d) => {
    const a = assess([{ timeframe: "H1" }], mtf(updown(d), "UNKNOWN", updown(d)));
    record(`${d}-mtf-only`, a);
    expectDirectional(a, d, 1, 0.20);
  });

  it.each(["BEARISH", "BULLISH"] as Dir[])("7-8 multiple agreeing %s sources", (d) => {
    const b = withMomentum(structureBundle(d === "BULLISH"), updown(d));
    const a = assess([b], mtf(updown(d), updown(d), updown(d)));
    record(`${d}-multiple`, a);
    expectDirectional(a, d, 3, 0.52);
  });
});
