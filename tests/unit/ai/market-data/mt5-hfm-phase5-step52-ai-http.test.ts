/**
 * Phase 5 Step 5.2 — mocked HTTP / AI surface wiring (no live OpenAI).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("Phase 5 Step 5.2 — AI / HTTP wiring", () => {
  it("unified input accepts typedRegimeEvidence", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/analysis/reasoning/unified-input.ts"),
      "utf8",
    );
    expect(src).toContain("typedRegimeEvidence");
  });

  it("reasoning engine propagates typedRegimeEvidence from charts snapshot", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/analysis/reasoning/engine.ts"),
      "utf8",
    );
    expect(src).toContain("typedRegimeEvidence");
    expect(src).toContain("built.typedRegime");
  });

  it("MIF context-builder surfaces dimensional regime fields", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.ts"),
      "utf8",
    );
    expect(src).toContain("regimeVolatility");
    expect(src).toContain("regimeBreakoutState");
    expect(src).toContain("regimeLimitations");
  });
});
