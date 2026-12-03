/**
 * Phase 5D.6 — optional controlled MIF OD worker.
 * DISABLED by default. Bounded, non-overlapping, no broker interaction.
 * Enablement + settings persist under KWIZERA_STORAGE_ROOT and restore on Core boot.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type {
  MifOdGateAttribution,
  MifOdOutcomeCode,
  MifPhase2GateDecision,
} from "./od-outcome.js";
import { runMifHfmOpportunityPipelineLive } from "./run-pipeline.js";

export interface MifOdWorkerConfig {
  enabled: boolean;
  symbol: string;
  intervalMs: number;
  timeframes?: readonly string[];
  candleLimit?: number;
}

export type MifOdWorkerRecoveryStatus =
  | "IDLE"
  | "RESTORED"
  | "WAITING_DEPENDENCIES"
  | "FAILED"
  | "DISABLED"
  | "CORRUPT_CONFIG_RESET";

export interface MifOdWorkerStatus {
  enabled: boolean;
  running: boolean;
  symbol: string | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastRunId: string | null;
  /** Additive OD outcome code from last finished tick (API/worker only). */
  lastOdOutcomeCode: MifOdOutcomeCode | null;
  /**
   * Authoritative Phase 2 gate decision copied from the last completed OD result.
   * null when no completed result is available — never fabricated.
   */
  lastPhase2GateDecision: MifPhase2GateDecision | null;
  /**
   * Authoritative dual-gate attribution copied from the last completed OD result.
   * null when no completed result is available — never recomputed in the worker.
   */
  lastOdGateAttribution: MifOdGateAttribution | null;
  intervalMs: number;
  recoveryStatus: MifOdWorkerRecoveryStatus;
  persisted: boolean;
  placesOrders: false;
  mutatesBroker: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

interface PersistedOdWorkerState {
  version: 1;
  enabled: boolean;
  symbol: string;
  intervalMs: number;
  timeframes?: string[];
  candleLimit?: number;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastRunId: string | null;
  lastOdOutcomeCode?: MifOdOutcomeCode | null;
  /** Additive optional — older files omit; normalize to null. */
  lastPhase2GateDecision?: MifPhase2GateDecision | null;
  lastOdGateAttribution?: MifOdGateAttribution | null;
  recoveryStatus: MifOdWorkerRecoveryStatus;
  updatedAt: string;
}

/** Accept only the authoritative enum; invalid/missing → null (never DENIED). */
function normalizeStoredPhase2GateDecision(value: unknown): MifPhase2GateDecision | null {
  if (value === "ALLOWED" || value === "DENIED" || value === "NOT_EVALUATED") {
    return value;
  }
  return null;
}

/**
 * Validate persisted/copied attribution shape without recomputing gate decisions.
 * Malformed objects → null (never invent DENIED or simultaneousDenial).
 */
function normalizeStoredOdGateAttribution(value: unknown): MifOdGateAttribution | null {
  if (!value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  const phase2GateDecision = normalizeStoredPhase2GateDecision(o.phase2GateDecision);
  if (phase2GateDecision == null) return null;
  if (typeof o.e4PolicyDenied !== "boolean") return null;
  if (typeof o.simultaneousDenial !== "boolean") return null;
  if (o.primaryOutcomePrecedence !== "phase2_over_e4_when_both_denied") return null;
  return {
    phase2GateDecision,
    e4PolicyDenied: o.e4PolicyDenied,
    simultaneousDenial: o.simultaneousDenial,
    primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
  };
}

const DEFAULT_INTERVAL_MS = 15 * 60 * 1000; // 15m when enabled
const PERSIST_VERSION = 1 as const;
const DEPENDENCY_RETRY_MS = 15_000;
const DEPENDENCY_MAX_ATTEMPTS = 12;
/** After Core restore, run one bounded tick soon so recovery is observable. */
const RECOVERY_FIRST_TICK_MS = 15_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let dependencyTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let stopped = true;
let bootstrapped = false;
let persistQueue: Promise<void> = Promise.resolve();
let storageRootOverride: string | undefined;
type DependencyChecker = () => Promise<{ ok: boolean; reason: string | null }>;
type PipelineRunner = typeof runMifHfmOpportunityPipelineLive;
let dependencyChecker: DependencyChecker | null = null;
let pipelineRunner: PipelineRunner | null = null;
let cfg: MifOdWorkerConfig = {
  enabled: false,
  symbol: "XAUUSD",
  intervalMs: DEFAULT_INTERVAL_MS,
};
let status: MifOdWorkerStatus = {
  enabled: false,
  running: false,
  symbol: null,
  lastStartedAt: null,
  lastCompletedAt: null,
  lastStatus: null,
  lastError: null,
  lastRunId: null,
  lastOdOutcomeCode: null,
  lastPhase2GateDecision: null,
  lastOdGateAttribution: null,
  intervalMs: DEFAULT_INTERVAL_MS,
  recoveryStatus: "DISABLED",
  persisted: false,
  placesOrders: false,
  mutatesBroker: false,
  acceptsForExecution: false,
  analyticalConfidenceIsNotWinProbability: true,
};

function resolveStorageRoot(): string {
  if (storageRootOverride) return storageRootOverride;
  const fromEnv = String(process.env.KWIZERA_STORAGE_ROOT ?? "").trim();
  if (fromEnv) return fromEnv;
  return path.join(process.cwd(), "data");
}

export function resolveMifOdWorkerConfigPath(storageRoot = resolveStorageRoot()): string {
  return path.join(storageRoot, "mt5-hfm", "mif", "workers", "od-worker.json");
}

async function atomicWrite(filePath: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  await fs.writeFile(tmp, data, "utf8");
  try {
    await fs.rename(tmp, filePath);
  } catch {
    try {
      await fs.unlink(filePath);
    } catch {
      /* ignore */
    }
    await fs.rename(tmp, filePath);
  }
}

function toPersisted(): PersistedOdWorkerState {
  return {
    version: PERSIST_VERSION,
    enabled: cfg.enabled,
    symbol: cfg.symbol,
    intervalMs: cfg.intervalMs,
    timeframes: cfg.timeframes ? [...cfg.timeframes] : undefined,
    candleLimit: cfg.candleLimit,
    lastStartedAt: status.lastStartedAt,
    lastCompletedAt: status.lastCompletedAt,
    lastStatus: status.lastStatus,
    lastError: status.lastError,
    lastRunId: status.lastRunId,
    lastOdOutcomeCode: status.lastOdOutcomeCode,
    lastPhase2GateDecision: status.lastPhase2GateDecision,
    lastOdGateAttribution: status.lastOdGateAttribution,
    recoveryStatus: status.recoveryStatus,
    updatedAt: new Date().toISOString(),
  };
}

function queuePersist(): void {
  persistQueue = persistQueue
    .then(async () => {
      await atomicWrite(resolveMifOdWorkerConfigPath(), JSON.stringify(toPersisted(), null, 2));
      status.persisted = true;
    })
    .catch((err) => {
      console.error(
        "[KWIZERA] OD worker persist error:",
        err instanceof Error ? err.message : err,
      );
      status.persisted = false;
    });
}

async function flushPersist(): Promise<void> {
  queuePersist();
  await persistQueue;
}

function defaultPersisted(): PersistedOdWorkerState {
  return {
    version: PERSIST_VERSION,
    enabled: false,
    symbol: "XAUUSD",
    intervalMs: DEFAULT_INTERVAL_MS,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastStatus: null,
    lastError: null,
    lastRunId: null,
    lastOdOutcomeCode: null,
    lastPhase2GateDecision: null,
    lastOdGateAttribution: null,
    recoveryStatus: "DISABLED",
    updatedAt: new Date().toISOString(),
  };
}

function normalizePersisted(raw: unknown): PersistedOdWorkerState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const symbol = String(o.symbol || "").trim().toUpperCase();
  if (!symbol || !/^[A-Z0-9._/-]{3,32}$/.test(symbol)) return null;
  const intervalMs = Math.max(
    60_000,
    typeof o.intervalMs === "number" && Number.isFinite(o.intervalMs)
      ? Math.floor(o.intervalMs)
      : DEFAULT_INTERVAL_MS,
  );
  const timeframes = Array.isArray(o.timeframes)
    ? o.timeframes.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
    : undefined;
  const candleLimit =
    typeof o.candleLimit === "number" && Number.isFinite(o.candleLimit)
      ? Math.min(500, Math.max(20, Math.floor(o.candleLimit)))
      : undefined;
  return {
    version: PERSIST_VERSION,
    enabled: o.enabled === true,
    symbol,
    intervalMs,
    timeframes: timeframes?.length ? timeframes : undefined,
    candleLimit,
    lastStartedAt: typeof o.lastStartedAt === "string" ? o.lastStartedAt : null,
    lastCompletedAt: typeof o.lastCompletedAt === "string" ? o.lastCompletedAt : null,
    lastStatus: typeof o.lastStatus === "string" ? o.lastStatus : null,
    lastError: typeof o.lastError === "string" ? o.lastError : null,
    lastRunId: typeof o.lastRunId === "string" ? o.lastRunId : null,
    lastOdOutcomeCode:
      typeof o.lastOdOutcomeCode === "string" && o.lastOdOutcomeCode.trim()
        ? (o.lastOdOutcomeCode.trim() as MifOdOutcomeCode)
        : null,
    lastPhase2GateDecision: normalizeStoredPhase2GateDecision(o.lastPhase2GateDecision),
    lastOdGateAttribution: normalizeStoredOdGateAttribution(o.lastOdGateAttribution),
    recoveryStatus:
      o.recoveryStatus === "RESTORED"
      || o.recoveryStatus === "WAITING_DEPENDENCIES"
      || o.recoveryStatus === "FAILED"
      || o.recoveryStatus === "CORRUPT_CONFIG_RESET"
      || o.recoveryStatus === "IDLE"
        ? o.recoveryStatus
        : o.enabled === true
          ? "IDLE"
          : "DISABLED",
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : new Date().toISOString(),
  };
}

async function loadPersisted(): Promise<{
  state: PersistedOdWorkerState;
  corrupt: boolean;
}> {
  const filePath = resolveMifOdWorkerConfigPath();
  try {
    const raw = await fs.readFile(filePath, "utf8");
    try {
      const parsed = normalizePersisted(JSON.parse(raw));
      if (!parsed) {
        return { state: defaultPersisted(), corrupt: true };
      }
      return { state: parsed, corrupt: false };
    } catch {
      try {
        await fs.rename(filePath, `${filePath}.corrupt.${Date.now()}`);
      } catch {
        /* ignore */
      }
      return { state: defaultPersisted(), corrupt: true };
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return { state: defaultPersisted(), corrupt: false };
    return { state: defaultPersisted(), corrupt: true };
  }
}

function clearTimer(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function clearDependencyTimer(): void {
  if (dependencyTimer) {
    clearTimeout(dependencyTimer);
    dependencyTimer = null;
  }
}

async function defaultDependenciesHealthy(): Promise<{ ok: boolean; reason: string | null }> {
  try {
    const { callMt5HfmAgent } = await import("../../agent-client.js");
    const res = await callMt5HfmAgent("demo.connection_status", {}, { timeoutMs: 8_000 });
    if (!res.ok) {
      return { ok: false, reason: String(res.code ?? res.error ?? "AGENT_UNAVAILABLE") };
    }
    const result = (res.result ?? {}) as Record<string, unknown>;
    const authenticated = Boolean(result.authenticated);
    const running = Boolean(result.terminalRunning);
    if (!authenticated && !running) {
      return { ok: false, reason: "HFM_TERMINAL_NOT_READY" };
    }
    return { ok: true, reason: null };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

async function dependenciesHealthy(): Promise<{ ok: boolean; reason: string | null }> {
  if (dependencyChecker) return dependencyChecker();
  return defaultDependenciesHealthy();
}

async function tick(): Promise<void> {
  if (stopped || !cfg.enabled) return;
  if (inFlight) {
    schedule();
    return;
  }
  inFlight = true;
  status.running = true;
  status.lastStartedAt = new Date().toISOString();
  queuePersist();
  let nextDelayMs: number | undefined;
  try {
    const runPipeline = pipelineRunner ?? runMifHfmOpportunityPipelineLive;
    const result = await runPipeline({
      providerSymbol: cfg.symbol,
      timeframes: cfg.timeframes,
      candleLimit: cfg.candleLimit,
      persist: true,
      refresh: true,
    });
    // E4 refusals are not validation-of-symbol failures — surface them distinctly and
    // retry soon after Core restore so a first-tick race with feed readiness does not
    // stick as FAILED_VALIDATION until the next 15m interval.
    // Copy-through only — pipeline remains the sole attribution authority.
    const copiedPhase2 = normalizeStoredPhase2GateDecision(result.phase2GateDecision);
    const copiedAttribution = normalizeStoredOdGateAttribution(result.odGateAttribution);
    if (result.e4PolicyDenied) {
      status.lastStatus = "FAILED_E4_POLICY";
      status.lastOdOutcomeCode = result.odOutcomeCode ?? "REFUSED_E4_POLICY";
      status.lastPhase2GateDecision = copiedPhase2;
      status.lastOdGateAttribution = copiedAttribution;
      status.lastError =
        (Array.isArray(result.errors) && result.errors[0])
        || (Array.isArray(result.warnings) ? result.warnings.filter((w) => String(w).includes("E4")).join(",") : null)
        || "E4_POLICY_DENIED";
      status.lastRunId = result.persistence?.runId ?? result.requestId;
      status.lastCompletedAt = new Date().toISOString();
      status.recoveryStatus = "WAITING_DEPENDENCIES";
      nextDelayMs = DEPENDENCY_RETRY_MS;
    } else {
      status.lastStatus = result.analysisStatus;
      status.lastOdOutcomeCode = result.odOutcomeCode ?? null;
      status.lastPhase2GateDecision = copiedPhase2;
      status.lastOdGateAttribution = copiedAttribution;
      status.lastRunId = result.persistence?.runId ?? result.requestId;
      const quality = result.dataQualityStatus;
      const empty = (result.candidateCount ?? 0) === 0;
      // Analytical refusal, not a worker crash: keep the schedule and record why
      // candidates were withheld when step-1 integrity is below VALID/WARNING.
      if (
        empty
        && (quality === "DEGRADED" || quality === "BLOCKED" || quality === "MISSING")
      ) {
        const explained = result.dataQualityDiagnostics?.explanation;
        status.lastError =
          (typeof explained === "string" && explained.trim())
            ? explained
            : `dataQualityStatus=${quality}; analysisStatus=${result.analysisStatus}; candidateCount=0`;
      } else {
        status.lastError = null;
      }
      status.lastCompletedAt = new Date().toISOString();
      status.recoveryStatus = "IDLE";
    }
  } catch (err) {
    status.lastError = err instanceof Error ? err.message : String(err);
    status.lastStatus = "FAILED";
    status.lastOdOutcomeCode = "WORKER_FAILED";
    // Clear prior-cycle attribution — do not leave it attached to a failed tick.
    status.lastPhase2GateDecision = null;
    status.lastOdGateAttribution = null;
    status.lastCompletedAt = new Date().toISOString();
    status.recoveryStatus = "FAILED";
  } finally {
    inFlight = false;
    status.running = false;
    queuePersist();
    schedule(nextDelayMs);
  }
}

function schedule(delayMs?: number): void {
  if (stopped || !cfg.enabled) return;
  clearTimer();
  const wait =
    typeof delayMs === "number" && Number.isFinite(delayMs)
      ? Math.max(1_000, Math.floor(delayMs))
      : Math.max(60_000, cfg.intervalMs);
  timer = setTimeout(() => {
    void tick();
  }, wait);
}

function applyConfigFromPersisted(state: PersistedOdWorkerState): void {
  cfg = {
    enabled: state.enabled,
    symbol: state.symbol,
    intervalMs: state.intervalMs,
    timeframes: state.timeframes,
    candleLimit: state.candleLimit,
  };
  status = {
    ...status,
    enabled: state.enabled,
    symbol: state.enabled ? state.symbol : status.symbol,
    intervalMs: state.intervalMs,
    lastStartedAt: state.lastStartedAt,
    lastCompletedAt: state.lastCompletedAt,
    lastStatus: state.lastStatus,
    lastError: state.lastError,
    lastRunId: state.lastRunId,
    lastOdOutcomeCode: state.lastOdOutcomeCode ?? null,
    lastPhase2GateDecision: state.lastPhase2GateDecision ?? null,
    lastOdGateAttribution: state.lastOdGateAttribution ?? null,
    recoveryStatus: state.recoveryStatus,
    persisted: true,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

async function startAfterDependencies(attempt = 0, fromBootstrap = false): Promise<void> {
  if (stopped || !cfg.enabled) return;
  const health = await dependenciesHealthy();
  if (!health.ok) {
    status.recoveryStatus = "WAITING_DEPENDENCIES";
    status.lastError = health.reason;
    queuePersist();
    if (attempt >= DEPENDENCY_MAX_ATTEMPTS) {
      status.recoveryStatus = "FAILED";
      status.lastError = `Dependencies not healthy after ${attempt} attempts: ${health.reason}`;
      queuePersist();
      // Keep retrying slowly so a late HFM recovery still brings the worker up.
      clearDependencyTimer();
      dependencyTimer = setTimeout(() => {
        void startAfterDependencies(0, fromBootstrap);
      }, DEPENDENCY_RETRY_MS * 4);
      return;
    }
    clearDependencyTimer();
    dependencyTimer = setTimeout(() => {
      void startAfterDependencies(attempt + 1, fromBootstrap);
    }, DEPENDENCY_RETRY_MS);
    return;
  }
  clearDependencyTimer();
  stopped = false;
  status.recoveryStatus = fromBootstrap ? "RESTORED" : "IDLE";
  status.lastError = null;
  queuePersist();
  // Idempotent: clear any prior schedule before arming one timer.
  // Bootstrap uses a short first-tick delay so restart recovery is observable
  // without an agent stampede; later ticks use the configured interval.
  clearTimer();
  schedule(fromBootstrap ? RECOVERY_FIRST_TICK_MS : undefined);
}

export function getMifOdWorkerStatus(): MifOdWorkerStatus {
  return { ...status };
}

/** Enable only when explicitly configured. Disabled by default. Idempotent. */
export async function enableMifOdWorker(
  input: Partial<MifOdWorkerConfig> & { symbol: string },
): Promise<MifOdWorkerStatus> {
  const nextSymbol = String(input.symbol).trim().toUpperCase();
  const nextInterval = Math.max(60_000, input.intervalMs ?? cfg.intervalMs ?? DEFAULT_INTERVAL_MS);
  const already =
    cfg.enabled
    && !stopped
    && cfg.symbol === nextSymbol
    && cfg.intervalMs === nextInterval
    && (timer != null || inFlight || status.recoveryStatus === "WAITING_DEPENDENCIES");

  cfg = {
    enabled: true,
    symbol: nextSymbol,
    intervalMs: nextInterval,
    timeframes: input.timeframes ?? cfg.timeframes,
    candleLimit: input.candleLimit ?? cfg.candleLimit,
  };
  stopped = false;
  status = {
    ...status,
    enabled: true,
    symbol: cfg.symbol,
    intervalMs: cfg.intervalMs,
    recoveryStatus: already ? status.recoveryStatus : "IDLE",
    lastError: already ? status.lastError : null,
  };
  await flushPersist();
  if (!already) {
    await startAfterDependencies(0, false);
  }
  return getMifOdWorkerStatus();
}

export async function disableMifOdWorker(): Promise<MifOdWorkerStatus> {
  stopped = true;
  cfg = { ...cfg, enabled: false };
  clearTimer();
  clearDependencyTimer();
  status = {
    ...status,
    enabled: false,
    running: false,
    recoveryStatus: "DISABLED",
  };
  await flushPersist();
  return getMifOdWorkerStatus();
}

/**
 * Restore durable OD worker configuration after Core startup.
 * Idempotent: subsequent calls are no-ops once bootstrapped.
 */
export async function bootstrapMifOdWorker(opts?: {
  storageRoot?: string;
}): Promise<MifOdWorkerStatus> {
  if (opts?.storageRoot) storageRootOverride = opts.storageRoot;
  if (bootstrapped) return getMifOdWorkerStatus();
  bootstrapped = true;

  const { state, corrupt } = await loadPersisted();
  if (corrupt) {
    applyConfigFromPersisted({
      ...defaultPersisted(),
      recoveryStatus: "CORRUPT_CONFIG_RESET",
    });
    stopped = true;
    await flushPersist();
    return getMifOdWorkerStatus();
  }

  applyConfigFromPersisted(state);
  if (!state.enabled) {
    stopped = true;
    status.recoveryStatus = "DISABLED";
    await flushPersist();
    return getMifOdWorkerStatus();
  }

  stopped = false;
  status.recoveryStatus = "WAITING_DEPENDENCIES";
  await flushPersist();
  await startAfterDependencies(0, true);
  return getMifOdWorkerStatus();
}

export function __resetMifOdWorkerForTests(): void {
  clearTimer();
  clearDependencyTimer();
  inFlight = false;
  stopped = true;
  bootstrapped = false;
  persistQueue = Promise.resolve();
  storageRootOverride = undefined;
  dependencyChecker = null;
  pipelineRunner = null;
  cfg = {
    enabled: false,
    symbol: "XAUUSD",
    intervalMs: DEFAULT_INTERVAL_MS,
  };
  status = {
    enabled: false,
    running: false,
    symbol: null,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastStatus: null,
    lastError: null,
    lastRunId: null,
    lastOdOutcomeCode: null,
    lastPhase2GateDecision: null,
    lastOdGateAttribution: null,
    intervalMs: DEFAULT_INTERVAL_MS,
    recoveryStatus: "DISABLED",
    persisted: false,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

export function __setMifOdWorkerStorageRootForTests(root: string | undefined): void {
  storageRootOverride = root;
}

export function __setMifOdWorkerDepsForTests(
  deps: {
    dependenciesHealthy?: DependencyChecker;
    runPipeline?: PipelineRunner;
  } | null,
): void {
  dependencyChecker = deps?.dependenciesHealthy ?? null;
  pipelineRunner = deps?.runPipeline ?? null;
}

/** Test-only: run one worker tick immediately (no broker side effects when pipeline is mocked). */
export async function __tickMifOdWorkerForTests(): Promise<MifOdWorkerStatus> {
  await tick();
  // Await durable write so persistence assertions are not racy with queuePersist.
  await persistQueue;
  return getMifOdWorkerStatus();
}
