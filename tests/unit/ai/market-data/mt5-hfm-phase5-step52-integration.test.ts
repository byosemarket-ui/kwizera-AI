/**
 * Phase 5 Step 5.2 — pipeline wiring requireCanonicalGraph + typed regime evidence.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildTypedRegimeEvidence,
  MIF_TYPED_REGIME_EVIDENCE_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/regime/typed-regime-evidence";

describe("Phase 5 Step 5.2 — integration wiring", () => {
  it("pipeline passes marketStructure + requireCanonicalGraph into A4", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.ts"),
      "utf8",
    );
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?requireCanonicalGraph:\s*true/);
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?marketStructure/);
    expect(src).toContain("UNKNOWN_FRESHNESS");
    expect(src).toContain("resolveComparableClose");
  });

  it("API passes marketStructure + requireCanonicalGraph into A4", () => {
    const src = readFileSync(
      path.join(process.cwd(), "dev/server/mt5-hfm-mif-api.ts"),
      "utf8",
    );
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?requireCanonicalGraph:\s*true/);
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?marketStructure/);
  });

  it("Charts snapshot builder wires typed regime evidence", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.ts"),
      "utf8",
    );
    expect(src).toContain("buildTypedRegimeEvidence");
    expect(src).toContain("assessMifMarketRegime");
    expect(src).toContain("typedRegime");
  });

  it("typed regime evidence null-safe builder", () => {
    expect(buildTypedRegimeEvidence(null)).toBeNull();
    expect(MIF_TYPED_REGIME_EVIDENCE_VERSION).toBe("1.1.0");
  });
});
