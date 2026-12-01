/**
 * Engine 4E — ranking must be skippable before pipeline execution.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Engine 4E skipRanking pre-pipeline", () => {
  it("pipeline opts declare skipRanking and honor it before rankOpportunityCandidates", () => {
    const src = readFileSync(
      resolve("ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.ts"),
      "utf8",
    );
    expect(src).toMatch(/skipRanking\?: boolean/);
    expect(src).toMatch(/if \(opts\?\.skipRanking === true\)/);
    expect(src).toMatch(/ranking_skipped:e4_policy_or_caller/);
    const skipIdx = src.indexOf("if (opts?.skipRanking === true)");
    const rankIdx = src.indexOf("rankOpportunityCandidates({");
    expect(skipIdx).toBeGreaterThan(0);
    expect(rankIdx).toBeGreaterThan(skipIdx);
  });

  it("Charts orchestration passes skipRanking when ranking is denied", () => {
    const src = readFileSync(
      resolve("ai/market-data/mt5-hfm/mif/orchestration/run-orchestration.ts"),
      "utf8",
    );
    expect(src).toMatch(/skipRanking:\s*!rankingAllowed/);
  });
});
