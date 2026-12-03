import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readAgent(): string {
  return readFileSync(resolve("services/mt5-hfm-agent/agent.py"), "utf8");
}

describe("HFM Agent health + disconnect contract (Step 2)", () => {
  it("does not hardcode health status=ok without terminalRunning gate", () => {
    const src = readAgent();
    expect(src).toContain("def build_health_result()");
    expect(src).toContain('status = "disconnected"');
    expect(src).toContain('status = "degraded"');
    // Regression: old handler always returned status ok regardless of terminal.
    expect(src).not.toMatch(
      /if method == "health":\s*\n\s*result = \{\s*\n\s*"status": "ok"/,
    );
    expect(src).toContain("result = build_health_result()");
  });

  it("treats client disconnect as warning, not connection_error", () => {
    const src = readAgent();
    expect(src).toContain("BrokenPipeError");
    expect(src).toContain("client_disconnected during respond");
    expect(src).toContain("client_disconnected during request");
  });

  it("keeps orders disabled on health payload", () => {
    const src = readAgent();
    expect(src).toMatch(/"ordersEnabled": False/);
  });
});
