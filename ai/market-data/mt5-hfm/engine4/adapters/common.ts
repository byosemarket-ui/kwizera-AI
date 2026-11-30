/**
 * Engine 4 — Phase 4B.5 shared adapter helpers (pure).
 */
import { E4_ADAPTER_VERSION, E4_SAFETY } from "../contracts.js";
import { createE4QualityResult, E4QualityContractError } from "../create-quality-result.js";
import type {
  E4AdapterFailure,
  E4AdapterSuccess,
  E4CompletenessFacet,
  E4DataKind,
  E4FreshnessFacet,
  E4IntegrityFacet,
  E4QualityFinding,
  E4QualityResultInput,
  E4RecoveryState,
} from "../types.js";

export { E4_ADAPTER_VERSION };

export function adapterFail(
  adapterId: string,
  errors: Array<{ path: string; message: string }>,
): E4AdapterFailure {
  return { ok: false, adapterId, errors };
}

export function requireIdentity(
  adapterId: string,
  input: { symbol?: string | null; sourceId?: string | null },
): E4AdapterFailure | null {
  const errors: Array<{ path: string; message: string }> = [];
  if (!String(input.symbol ?? "").trim()) {
    errors.push({ path: "symbol", message: "symbol required (fail-closed)" });
  }
  if (!String(input.sourceId ?? "").trim()) {
    errors.push({ path: "sourceId", message: "sourceId required (fail-closed)" });
  }
  return errors.length ? adapterFail(adapterId, errors) : null;
}

export function defaultFreshness(
  over: Partial<E4FreshnessFacet> = {},
): E4FreshnessFacet {
  return {
    snapshotAgeSec: null,
    tickAgeSec: null,
    receiptAgeSec: null,
    tipAgeSec: null,
    quoteFreshnessStatus: null,
    marketSessionState: null,
    feedAvailability: "UNKNOWN",
    feedProcessStates: [],
    ...over,
  };
}

export function defaultIntegrity(
  over: Partial<E4IntegrityFacet> = {},
): E4IntegrityFacet {
  return {
    ohlcValid: null,
    duplicatesDetected: false,
    conflictingRevision: false,
    utcProvenanceTrusted: null,
    sourceIdPreserved: true,
    c7Verdict: null,
    ...over,
  };
}

export function finalizeAdapter<TLegacy extends Record<string, unknown>>(args: {
  adapterId: string;
  dataKind: E4DataKind;
  symbol: string;
  timeframe?: string | null;
  sourceId: string;
  evaluatedAtMs?: number;
  findings: E4QualityFinding[];
  freshness: E4FreshnessFacet;
  completeness?: E4CompletenessFacet | null;
  integrity: E4IntegrityFacet;
  lineage: E4QualityResultInput["lineage"];
  recoveryState?: E4RecoveryState;
  legacy: TLegacy;
  engineVersionTag?: "engine1" | "engine2" | "engine3";
}): E4AdapterSuccess<TLegacy> | E4AdapterFailure {
  try {
    const evaluatedAgainstVersions: E4QualityResultInput["lineage"]["evaluatedAgainstVersions"] = {
      ...(args.lineage.evaluatedAgainstVersions ?? {}),
      engine4RuleVersion: args.lineage.evaluatedAgainstVersions?.engine4RuleVersion,
    };
    if (args.engineVersionTag) {
      evaluatedAgainstVersions[args.engineVersionTag] = E4_ADAPTER_VERSION;
    }

    const result = createE4QualityResult({
      dataKind: args.dataKind,
      symbol: args.symbol,
      timeframe: args.timeframe ?? null,
      sourceId: args.sourceId,
      evaluatedAtMs: args.evaluatedAtMs,
      findings: args.findings,
      freshness: args.freshness,
      completeness: args.completeness ?? null,
      integrity: args.integrity,
      lineage: {
        ...args.lineage,
        sourceId: args.lineage.sourceId || args.sourceId,
        evaluatedAgainstVersions,
      },
      recoveryState: args.recoveryState ?? "NONE",
    });

    // Safety invariants must always hold on adapter output.
    if (
      result.placesOrders !== E4_SAFETY.placesOrders ||
      result.acceptsForExecution !== E4_SAFETY.acceptsForExecution ||
      result.analyticalConfidenceIsNotWinProbability !==
        E4_SAFETY.analyticalConfidenceIsNotWinProbability
    ) {
      return adapterFail(args.adapterId, [
        { path: "safety", message: "safety invariants violated" },
      ]);
    }

    return {
      ok: true,
      adapterId: args.adapterId,
      adapterVersion: E4_ADAPTER_VERSION,
      result,
      legacy: args.legacy,
    };
  } catch (err) {
    if (err instanceof E4QualityContractError) {
      return adapterFail(args.adapterId, err.issues);
    }
    return adapterFail(args.adapterId, [
      {
        path: "create",
        message: err instanceof Error ? err.message : String(err),
      },
    ]);
  }
}

/** Deep-ish JSON clone for mutation tests; adapters themselves must not mutate. */
export function snapshotJson(value: unknown): string {
  return JSON.stringify(value);
}
