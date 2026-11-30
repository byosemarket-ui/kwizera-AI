/**
 * Engine 4E — attach additive e4Policy wire from quality + consumer.
 * Observational when enforcement flag is OFF (enforcementActive=false).
 */
import { requireE4Capability } from "../enforce/require-capability.js";
import type { E4PolicyWire } from "../enforce/types.js";
import type { E4Capability, E4ConsumerId, E4QualityResult } from "../types.js";
import { isE4QualityWireEnabled } from "./flag.js";

export function attachE4PolicyWire(input: {
  quality: E4QualityResult | null | undefined;
  consumer: E4ConsumerId | string;
  /** Display-safe capability for wire evaluation (does not authorize new work by itself). */
  capability?: E4Capability | string;
  expectedSymbol?: string | null;
  expectedSourceId?: string | null;
  expectedTimeframe?: string | null;
  expectedQuoteVersionId?: string | null;
  expectedSnapshotHash?: string | null;
  mifNativeStatus?: string | null;
  wireEnabled?: boolean;
}): E4PolicyWire | null {
  // Policy wire follows the same kill-switch as quality wire for REST/SSE attachment.
  if (!(input.wireEnabled ?? isE4QualityWireEnabled())) return null;

  const outcome = requireE4Capability({
    quality: input.quality,
    consumer: input.consumer,
    capability: input.capability ?? "charts_intelligence_display_existing",
    expectedSymbol: input.expectedSymbol,
    expectedSourceId: input.expectedSourceId,
    expectedTimeframe: input.expectedTimeframe,
    expectedQuoteVersionId: input.expectedQuoteVersionId,
    expectedSnapshotHash: input.expectedSnapshotHash,
    mifNativeStatus: input.mifNativeStatus,
  });
  return outcome.wire;
}
