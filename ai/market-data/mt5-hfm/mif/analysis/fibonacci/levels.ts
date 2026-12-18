/**
 * Phase 5C Step 1A — pure Fibonacci level mathematics.
 * Mathematical reference levels only — no trade direction inference.
 */

export type FibOrientation = "BULLISH" | "BEARISH";

/**
 * Bullish impulse LOW L → HIGH H:
 *   retracement r: H - (H - L) * r
 *   extension e:   L + (H - L) * e
 * Bearish impulse HIGH H → LOW L:
 *   retracement r: L + (H - L) * r
 *   extension e:   H - (H - L) * e
 */
export function computeFibRetracementPrice(
  orientation: FibOrientation,
  low: number,
  high: number,
  ratio: number,
): number {
  if (orientation !== "BULLISH" && orientation !== "BEARISH") throw new RangeError("orientation");
  if (!Number.isFinite(low) || !Number.isFinite(high) || low === high || !Number.isFinite(high-low))
    throw new RangeError("invalid Fibonacci range");
  validateVector([ratio], false);
  const L = Math.min(low, high);
  const H = Math.max(low, high);
  const range = H - L;
  if (orientation === "BULLISH") {
    return finite(H - range * ratio);
  }
  return finite(L + range * ratio);
}

export function computeFibExtensionPrice(
  orientation: FibOrientation,
  low: number,
  high: number,
  ratio: number,
): number {
  if (orientation !== "BULLISH" && orientation !== "BEARISH") throw new RangeError("orientation");
  if (!Number.isFinite(low) || !Number.isFinite(high) || low === high || !Number.isFinite(high-low))
    throw new RangeError("invalid Fibonacci range");
  validateVector([ratio], true);
  const L = Math.min(low, high);
  const H = Math.max(low, high);
  const range = H - L;
  if (orientation === "BULLISH") {
    return finite(L + range * ratio);
  }
  return finite(H - range * ratio);
}

export function computeFibLevels(input: {
  orientation: FibOrientation;
  low: number;
  high: number;
  retracementRatios: readonly number[];
  extensionRatios: readonly number[];
}): {
  retracements: Array<{ ratio: number; price: number }>;
  extensions: Array<{ ratio: number; price: number }>;
} {
  const { orientation, low, high, retracementRatios, extensionRatios } = input;
  validateVector(retracementRatios, false);
  validateVector(extensionRatios, true);
  return {
    retracements: retracementRatios.map((ratio) => ({
      ratio,
      price: computeFibRetracementPrice(orientation, low, high, ratio),
    })),
    extensions: extensionRatios.map((ratio) => ({
      ratio,
      price: computeFibExtensionPrice(orientation, low, high, ratio),
    })),
  };
}

/** Bound public projection work per family, independent of the five default ratios. */
export const MAX_FIB_RATIOS = 32;
function validateVector(values: readonly number[], extension: boolean) {
  if (!Array.isArray(values) || !values.length || values.length > MAX_FIB_RATIOS)
    throw new RangeError("invalid ratio vector length");
  let previous = extension ? 1 : 0;
  for (const value of values) {
    if (!Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER || value <= previous || (!extension && value >= 1))
      throw new RangeError("invalid or unordered Fibonacci ratio");
    previous = value;
  }
}

function finite(value: number) {
  if (!Number.isFinite(value)) throw new RangeError("unrepresentable Fibonacci price");
  return value;
}

// Classify the exact decimal interpolation of the serialized anchors and ratio.
// Floating point output stays untouched. Reject scales where adjacent ticks alias.
function decimal(value: number): [bigint, bigint] {
  const [mantissa, exponent] = String(value).split("e");
  const scale = (mantissa!.split(".")[1]?.length ?? 0) - Number(exponent ?? 0);
  return [BigInt(mantissa!.replace(".", "")) * 10n ** BigInt(Math.max(0,-scale)),
    10n ** BigInt(Math.max(0,scale))];
}
export function fibAligned(start: number, end: number, ratio: number, step: number): boolean | null {
  if (![start,end,ratio,step].every(Number.isFinite) || step <= 0 ||
      Math.max(Math.abs(start),Math.abs(end),Math.abs(start+(end-start)*ratio))*Number.EPSILON >= step)
    return null;
  const [a,x] = decimal(start), [b,y] = decimal(end), [r,z] = decimal(ratio), [t,w] = decimal(step);
  return ((a*y*(z-r)+b*x*r)*w) % (x*y*z*t) === 0n;
}
