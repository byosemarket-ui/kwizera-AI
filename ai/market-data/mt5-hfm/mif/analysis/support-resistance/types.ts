import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import type { MifProviderId, MifSafetyFlags } from "../../canonical/types.js";
import type {
  MifCanonicalGraphRef,
  MifStructureDerivationMode,
} from "../market-structure/swing-graph.js";
import type {
  MIF_SUPPORT_RESISTANCE_CONTRACT_ID,
  MIF_SUPPORT_RESISTANCE_CONTRACT_VERSION,
} from "./contracts.js";

export type MifSupportResistanceStatus =
  | "VALID"
  | "WARNING"
  | "DEGRADED"
  | "BLOCKED"
  | "INSUFFICIENT_DATA";

export interface MifBoundaryLevel {
  boundaryId: string;
  kind: "SUPPORT" | "RESISTANCE" | "PIVOT";
  low: number;
  high: number;
  mid: number;
  sourceSwingIds: readonly string[];
  /** Legacy compatibility count (may equal rawOverlapCount under causal mode). */
  touchCount: number;
  lifecycle: "ACTIVE" | "BROKEN" | "STALE" | "INVALIDATED" | "UNKNOWN";
  lastTouchOpenTimeSec: number | null;
  /** Additive causal fields (1.2.0). */
  logicalZoneId?: string | null;
  zoneRevisionId?: string | null;
  rawOverlapCount?: number | null;
  contactEpisodeCount?: number | null;
  uniqueAnchorCount?: number | null;
  zoneUsableTimeSec?: number | null;
  availabilityStatus?: "KNOWN" | "UNKNOWN" | null;
  lifecycleCoverageComplete?: boolean | null;
  firstBreakOpenTimeSec?: number | null;
  formationIndex?: number | null;
  analyticalEligible?: boolean;
}

export interface MifSupportResistanceAssessment extends MifSafetyFlags {
  contractId: typeof MIF_SUPPORT_RESISTANCE_CONTRACT_ID;
  contractVersion: typeof MIF_SUPPORT_RESISTANCE_CONTRACT_VERSION;
  scope: "phase5d6-support-resistance";
  assessmentId: string;
  inputIdentity: string;
  providerId: MifProviderId;
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policyId: string;
  policyVersion: string;
  engineId: string;
  engineVersion: string;
  assessmentTimestamp: string;
  status: MifSupportResistanceStatus;
  boundaries: readonly MifBoundaryLevel[];
  /**
   * Legacy primary — version-aware:
   * under 1.2.0 equals analyticalPrimaryBoundary when present, else null
   * (display fallback is never silently promoted into this field).
   */
  primaryBoundary: MifBoundaryLevel | null;
  /** Eligible ACTIVE + availability-known analytical primary (nullable). */
  analyticalPrimaryBoundary: MifBoundaryLevel | null;
  /** Explicit historical/display fallback (may be BROKEN/STALE/UNKNOWN). */
  displayPrimaryBoundary: MifBoundaryLevel | null;
  /** MS-002 — how swing inputs were obtained. Null on fail-closed empty paths. */
  derivationMode: MifStructureDerivationMode | null;
  /** MS-002 — provenance when derivationMode=CANONICAL_GRAPH. */
  canonicalGraphRef: MifCanonicalGraphRef | null;
  qualityRef: {
    sourceKind: string | null;
    status: string;
    inputIdentity: string | null;
    assessmentId: string | null;
  };
  diagnosticsSummary: string;
  doesNotApproveAiReasoning: true;
  analyticalBoundaryInformationOnly: true;
}
