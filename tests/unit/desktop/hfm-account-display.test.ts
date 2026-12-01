import { describe, expect, it } from "vitest";
import { formatHfmAccountLogin, formatHfmMarginLevel } from "../../../desktop/forex/hfm-dashboard/format";

describe("HFM account display", () => {
  it("prefers the masked hint and never returns the full login", () => {
    expect(formatHfmAccountLogin({ loginHint: "••••3799", loginExact: "49903799" })).toBe("••••3799");
    expect(formatHfmAccountLogin({ loginExact: "49903799" })).toBe("••••3799");
    expect(formatHfmAccountLogin({ loginExact: "49903799" })).not.toContain("4990");
    expect(formatHfmAccountLogin({ loginHint: "49903799" })).toBe("••••3799");
    expect(formatHfmAccountLogin({ loginHint: "acct 49903799", loginExact: "49903799" })).toBe("••••3799");
    expect(formatHfmAccountLogin(null)).toBeNull();
  });

  it("does not present MT5 margin level 0 with no used margin as 0%", () => {
    expect(formatHfmMarginLevel({ marginLevel: 0, usedMargin: 0 })).toBeNull();
    expect(formatHfmMarginLevel({ marginLevel: 0, usedMargin: null })).toBeNull();
    expect(formatHfmMarginLevel({ marginLevel: 0, usedMargin: 50 })).toBe("0.00%");
    expect(formatHfmMarginLevel({ marginLevel: 245.5, usedMargin: 50 })).toBe("245.50%");
    expect(formatHfmMarginLevel({ marginLevel: null, usedMargin: 0 })).toBeNull();
  });
});
