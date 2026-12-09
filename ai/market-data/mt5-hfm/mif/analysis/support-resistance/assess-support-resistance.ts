/**
 * Phase 5D.6 / MP4 Phase 3 Step 3.2 — Support/Resistance from confirmed structure zones.
 * MS-002: prefers canonical Market Structure swing graph; no silent redetect
 * when a graph is required or supplied invalid.
 * P03: causal zones, analytical vs display primary, exact revision mapping.
 */
import { createHash } from "node:crypto";
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import { buildStructureZones } from "../../../../../forex-structure/zones.js";
import type { StructureRuleParams, StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import { mifCandlesToStructureCandles } from "../adapter/mif-to-structure-candle.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import {
  MIF_STRUCTURE_CONFIRMED_ANCHOR_STATUSES,
  resolveStructureConfirmedAnchorGate,
} from "../quality/structure-confirmed-anchors.js";
import type { MifMarketStructureAssessment } from "../market-structure/types.js";
import {
  graphSwingsToStructureSwings,
  validateCanonicalSwingGraphForConsumer,
  type MifCanonicalGraphRef,
  type MifStructureDerivationMode,
} from "../market-structure/swing-graph.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import {
  MIF_SUPPORT_RESISTANCE_CONTRACT_ID,
  MIF_SUPPORT_RESISTANCE_CONTRACT_VERSION,
  MIF_SUPPORT_RESISTANCE_ENGINE_ID,
  MIF_SUPPORT_RESISTANCE_ENGINE_VERSION,
  MIF_SUPPORT_RESISTANCE_POLICY_ID,
  MIF_SUPPORT_RESISTANCE_POLICY_VERSION,
} from "./contracts.js";
import type {
  MifBoundaryLevel,
  MifSupportResistanceAssessment,
  MifSupportResistanceStatus,
} from "./types.js";

export interface AssessMifSupportResistanceInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  /** Optional prior structure assessment — referenced, not mutated. */
  marketStructure?: MifMarketStructureAssessment | null;
  /**
   * MS-002 production flag: require a valid canonicalSwingGraph from marketStructure.
   * When true, missing/invalid graph fails closed (no silent redetect).
   */
  requireCanonicalGraph?: boolean;
  structureParams?: Partial<StructureRuleParams>;
  assessmentTimestamp?: string;
  assessmentId?: string;
  /** When true (default for requireCanonicalGraph), enforce consumer as-of applicability. */
  requireAsOfApplicability?: boolean;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

function mapZoneToBoundary(z: ReturnType<typeof buildStructureZones>[number]): MifBoundaryLevel {
  const lifecycle =
    z.status === "BROKEN"
      ? "BROKEN"
      : z.status === "STALE"
        ? "STALE"
        : z.status === "UNKNOWN"
          ? "UNKNOWN"
          : "ACTIVE";
  const analyticalEligible =
    lifecycle === "ACTIVE"
    && (z.availabilityStatus == null || z.availabilityStatus === "KNOWN")
    && z.lifecycleCoverageComplete !== false;
  return {
    boundaryId: z.id,
    kind: z.kind,
    low: z.low,
    high: z.high,
    mid: z.mid,
    sourceSwingIds: z.sourceSwingIds,
    touchCount: z.touchCount,
    lifecycle,
    lastTouchOpenTimeSec: null, // filled by caller with candle times
    logicalZoneId: z.logicalZoneId ?? null,
    zoneRevisionId: z.zoneRevisionId ?? null,
    rawOverlapCount: z.rawOverlapCount ?? z.touchCount,
    contactEpisodeCount: z.contactEpisodeCount ?? null,
    uniqueAnchorCount: z.uniqueAnchorCount ?? z.sourceSwingIds.length,
    zoneUsableTimeSec: z.zoneUsableTimeSec ?? null,
    availabilityStatus: z.availabilityStatus ?? null,
    lifecycleCoverageComplete: z.lifecycleCoverageComplete ?? null,
    firstBreakOpenTimeSec: z.firstBreakOpenTimeSec ?? null,
    formationIndex: z.formationIndex ?? null,
    analyticalEligible,
  };
}

export function assessMifSupportResistance(
  input: AssessMifSupportResistanceInput,
): MifSupportResistanceAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const assessmentTimestamp = input.assessmentTimestamp ?? new Date().toISOString();
  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  const instrument = input.instrument ?? null;
  const asOfMs = Date.parse(assessmentTimestamp);
  const consumerAsOfSec = Number.isFinite(asOfMs) ? Math.floor(asOfMs / 1000) : null;

  const gate = evaluateMifAnalyticalQualityGate({
    quality: input.quality as MifQualityGateSource | null,
    allowedStatusesForConfirmedAnchors: MIF_STRUCTURE_CONFIRMED_ANCHOR_STATUSES,
  });
  const qualityRef = {
    sourceKind: gate.sourceKind,
    status: gate.qualityStatus,
    inputIdentity: gate.qualityInputIdentity,
    assessmentId: gate.qualityAssessmentId,
  };

  const empty = (
    status: MifSupportResistanceStatus,
    reason: string,
    derivationMode: MifStructureDerivationMode | null = null,
    canonicalGraphRef: MifCanonicalGraphRef | null = null,
  ): MifSupportResistanceAssessment => {
    const id = idHash({ providerSymbol, timeframe, status, reason });
    return {
      contractId: MIF_SUPPORT_RESISTANCE_CONTRACT_ID,
      contractVersion: MIF_SUPPORT_RESISTANCE_CONTRACT_VERSION,
      scope: "phase5d6-support-resistance",
      assessmentId: input.assessmentId ?? `sr:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: MIF_SUPPORT_RESISTANCE_POLICY_ID,
      policyVersion: MIF_SUPPORT_RESISTANCE_POLICY_VERSION,
      engineId: MIF_SUPPORT_RESISTANCE_ENGINE_ID,
      engineVersion: MIF_SUPPORT_RESISTANCE_ENGINE_VERSION,
      assessmentTimestamp,
      status,
      boundaries: [],
      primaryBoundary: null,
      analyticalPrimaryBoundary: null,
      displayPrimaryBoundary: null,
      derivationMode,
      canonicalGraphRef,
      qualityRef,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalBoundaryInformationOnly: true,
    };
  };

  if (!providerSymbol || !timeframe) return empty("BLOCKED", "identity required");
  const anchorGate = resolveStructureConfirmedAnchorGate(gate);
  if (anchorGate.kind === "fail_closed") {
    return empty(anchorGate.status, anchorGate.reason);
  }
  if (anchorGate.kind === "withhold_confirmed") {
    return empty(anchorGate.status, anchorGate.reason);
  }

  const adapted = mifCandlesToStructureCandles({
    candles: input.candles,
    providerSymbol,
    timeframe,
  });
  if (adapted.blocking || !adapted.ok) {
    return empty("INSUFFICIENT_DATA", adapted.issues[0]?.message ?? "adapter blocked");
  }

  const suppliedGraph = input.marketStructure?.canonicalSwingGraph ?? null;
  const requireGraph = input.requireCanonicalGraph === true;
  let derivationMode: MifStructureDerivationMode;
  let canonicalGraphRef: MifCanonicalGraphRef | null = null;
  let structureSwings: StructureSwing[];

  if (suppliedGraph || requireGraph) {
    // P02-DEP-REV: bind each adapted closed candle to the exact admitted source index
    // retained by the adapter. Never lexicographically "prefer" among ambiguous siblings.
    const adaptedClosed = adapted.structureCandles.slice(0, adapted.closedCount);
    const consumedClosed: Array<MifCanonicalCandle | null> = adaptedClosed.map((c) => {
      const srcIndex = c.sourceInputIndex;
      if (typeof srcIndex === "number" && Number.isInteger(srcIndex) && srcIndex >= 0) {
        const src = input.candles[srcIndex];
        if (!src) return null;
        if (
          src.openTimeSec !== c.time
          || src.open !== c.open
          || src.high !== c.high
          || src.low !== c.low
          || src.close !== c.close
          || String(src.candleState || "").toUpperCase() !== "CLOSED"
        ) {
          return null;
        }
        const expectedKey = c.sourceRevision
          ?? computeObservationRevisionKey({
            time: c.time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            candleState: "CLOSED",
            availableAt: c.availableAt,
            availableAtUtcSec: c.availableAtUtcSec,
            timestampNormalizationStatus: c.timestampNormalizationStatus,
            brokerUtcOffsetSec: c.brokerUtcOffsetSec,
            openTimeUtc: c.openTimeUtc,
            timebase: c.timebase,
          });
        const actualKey = computeObservationRevisionKey({
          time: src.openTimeSec,
          open: src.open,
          high: src.high,
          low: src.low,
          close: src.close,
          candleState: src.candleState,
          availableAt: src.availableAt,
          availableAtUtcSec: (src as { availableAtUtcSec?: number | null }).availableAtUtcSec,
          timestampNormalizationStatus:
            (src as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus,
          brokerUtcOffsetSec: (src as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec,
          openTimeUtc: (src as { openTimeUtc?: number | null }).openTimeUtc,
          timebase: src.timebase,
        });
        if (!expectedKey || !actualKey || expectedKey !== actualKey) {
          return null;
        }
        return {
          ...src,
          openTimeSec: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          candleState: "CLOSED" as const,
          isClosed: true,
          closed: true,
        } as MifCanonicalCandle;
      }
      // Fallback without retained index: unique exact CLOSED revision match only.
      const matches = input.candles.filter(
        (x) =>
          x.openTimeSec === c.time
          && x.open === c.open
          && x.high === c.high
          && x.low === c.low
          && x.close === c.close
          && String(x.candleState || "").toUpperCase() === "CLOSED",
      );
      if (matches.length !== 1) {
        return null;
      }
      return {
        ...matches[0]!,
        openTimeSec: c.time,
        candleState: "CLOSED" as const,
        isClosed: true,
        closed: true,
      } as MifCanonicalCandle;
    });
    if (consumedClosed.some((c) => c == null)) {
      return empty(
        "BLOCKED",
        "EXACT_REVISION_MAPPING_AMBIGUOUS_OR_MISSING_SOURCE_ROW",
      );
    }

    const requireAsOf =
      input.requireAsOfApplicability ?? requireGraph;
    if (requireAsOf && (consumerAsOfSec == null || !Number.isFinite(consumerAsOfSec))) {
      return empty("BLOCKED", "REQUIRED_ASOF_CUTOFF_INVALID");
    }
    // Also reject lifecycle candles whose close/availability exceed the required cutoff.
    if (requireAsOf && consumerAsOfSec != null) {
      for (const row of consumedClosed) {
        if (!row) continue;
        const close =
          typeof row.closeTimeSec === "number" && Number.isFinite(row.closeTimeSec)
            ? row.closeTimeSec
            : null;
        if (close != null && close > consumerAsOfSec) {
          return empty("BLOCKED", "LIFECYCLE_OBSERVATION_AFTER_ASOF_CUTOFF");
        }
        const availUtc = (row as { availableAtUtcSec?: number | null }).availableAtUtcSec;
        if (typeof availUtc === "number" && Number.isFinite(availUtc) && availUtc > consumerAsOfSec) {
          return empty("BLOCKED", "LIFECYCLE_AVAILABILITY_AFTER_ASOF_CUTOFF");
        }
      }
    }
    const validated = validateCanonicalSwingGraphForConsumer({
      graph: suppliedGraph,
      providerSymbol,
      timeframe,
      closedCount: adapted.closedCount,
      candles: consumedClosed as MifCanonicalCandle[],
      structureParams: params,
      qualityInputIdentity: gate.qualityInputIdentity,
      requireQualityEligible: true,
      requireTrustedSemantic: true,
      consumerAsOfSec,
      requireAsOfApplicability: requireAsOf,
    });
    if (!validated.ok) {
      return empty("BLOCKED", validated.reason);
    }
    structureSwings = graphSwingsToStructureSwings(validated.graph.swings);
    derivationMode = "CANONICAL_GRAPH";
    canonicalGraphRef = {
      graphIdentity: validated.graph.graphIdentity,
      assessmentId: input.marketStructure?.assessmentId ?? "",
    };
  } else {
    structureSwings = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
    );
    derivationMode = "RECOMPUTED_FALLBACK";
    canonicalGraphRef = null;
  }

  const zones = buildStructureZones(
    adapted.structureCandles,
    adapted.closedCount,
    structureSwings,
    params,
    {
      mode: "causal",
      identityContext: {
        providerId: MIF_PROVIDER_ID,
        providerSymbol,
        timeframe,
        clusteringRuleId: `greedy-mean-tol=${params.zoneToleranceRel}`,
      },
    },
  );

  if (zones.length === 0) {
    return empty(
      "INSUFFICIENT_DATA",
      "fewer than 2 confirmed swings for zone clustering",
      derivationMode,
      canonicalGraphRef,
    );
  }

  const boundaries: MifBoundaryLevel[] = zones.map((z) => {
    const b = mapZoneToBoundary(z);
    b.lastTouchOpenTimeSec =
      z.lastTouchIndex >= 0 && adapted.structureCandles[z.lastTouchIndex]
        ? adapted.structureCandles[z.lastTouchIndex]!.time
        : null;
    return b;
  });

  const analyticalPool = boundaries.filter((b) => b.analyticalEligible === true);
  const analyticalPrimaryBoundary =
    [...analyticalPool].sort((a, b) => {
      const ao = a.rawOverlapCount ?? a.touchCount;
      const bo = b.rawOverlapCount ?? b.touchCount;
      if (bo !== ao) return bo - ao;
      return a.mid - b.mid;
    })[0] ?? null;

  const displayPrimaryBoundary =
    analyticalPrimaryBoundary
    ?? boundaries[0]
    ?? null;

  // Legacy primaryBoundary: never silently promote display-only inactive to analytical primary.
  const primaryBoundary = analyticalPrimaryBoundary;

  let status: MifSupportResistanceStatus = "VALID";
  if (gate.qualityStatus === "WARNING") status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (!analyticalPrimaryBoundary) status = "WARNING";

  const id = idHash({
    contractId: MIF_SUPPORT_RESISTANCE_CONTRACT_ID,
    contractVersion: MIF_SUPPORT_RESISTANCE_CONTRACT_VERSION,
    providerSymbol,
    timeframe,
    boundaryIds: boundaries.map((b) => b.boundaryId),
    zoneRevisionIds: boundaries.map((b) => b.zoneRevisionId ?? null),
    lifecycles: boundaries.map((b) => b.lifecycle),
    usableTimes: boundaries.map((b) => b.zoneUsableTimeSec ?? null),
    coverage: boundaries.map((b) => b.lifecycleCoverageComplete ?? null),
    structureRef: input.marketStructure?.assessmentId ?? null,
    derivationMode,
    graphIdentity: canonicalGraphRef?.graphIdentity ?? null,
    analyticalPrimary: analyticalPrimaryBoundary?.boundaryId ?? null,
    analyticalZoneRevision: analyticalPrimaryBoundary?.zoneRevisionId ?? null,
    consumerAsOfSec,
    qualityInputIdentity: gate.qualityInputIdentity,
  });

  return {
    contractId: MIF_SUPPORT_RESISTANCE_CONTRACT_ID,
    contractVersion: MIF_SUPPORT_RESISTANCE_CONTRACT_VERSION,
    scope: "phase5d6-support-resistance",
    assessmentId: input.assessmentId ?? `sr:${id.slice(0, 16)}`,
    inputIdentity: id,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    policyId: MIF_SUPPORT_RESISTANCE_POLICY_ID,
    policyVersion: MIF_SUPPORT_RESISTANCE_POLICY_VERSION,
    engineId: MIF_SUPPORT_RESISTANCE_ENGINE_ID,
    engineVersion: MIF_SUPPORT_RESISTANCE_ENGINE_VERSION,
    assessmentTimestamp,
    status,
    boundaries,
    primaryBoundary,
    analyticalPrimaryBoundary,
    displayPrimaryBoundary,
    derivationMode,
    canonicalGraphRef,
    qualityRef,
    diagnosticsSummary:
      `boundaries=${boundaries.length}; analytical=${analyticalPrimaryBoundary?.boundaryId ?? "null"}; `
      + `display=${displayPrimaryBoundary?.boundaryId ?? "null"}; derivation=${derivationMode}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalBoundaryInformationOnly: true,
  };
}
