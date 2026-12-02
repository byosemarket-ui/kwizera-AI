/**
 * Phase 04 — optional HFM MT5 opportunity lifecycle monitor worker.
 * DISABLED by default. Bounded, non-overlapping, no OD / OpenAI / broker.
 *
 * Activation requires explicit admin enable. Prefer run-once for verification
 * on constrained VPS before enabling continuous polling.
 * Enablement + settings persist under KWIZERA_STORAGE_ROOT and restore on Core boot.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { runHfmLifecycleMonitorCycle } from "./lifecycle-monitor-cycle.js";

export interface HfmLifecycleMonitorWorkerConfig {
  enabled: boolean;
  symbol: string;
  intervalMs: number;
  timeframe?: string;
  candleLimit?: number;
  batchLimit?: number;
  maxAgeBars?: number;
}

export type HfmLifecycleMonitorRecoveryStatus =
  | "IDLE"
  | "RESTORED"
  | "WAITING_DEPENDENCIES"
  | "FAILED"
  | "DISABLED"
  | "CORRUPT_CONFIG_RESET";

export interface HfmLifecycleMonitorWorkerStatus {
  enabled: boolean;
  running: boolean;
  symbol: string | null;
  timeframe: string | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastEvidenceHealth: string | null;
  lastTransitionsApplied: number | null;
  lastCandidatesObserved: number | null;
  intervalMs: number;
  recoveryStatus: HfmLifecycleMonitorRecoveryStatus;
  persisted: boolean;
  placesOrders: false;
  mutatesBroker: false;
  acceptsForExecution: false;
  callsOpenAi: false;
  runsOpportunityDetection: false;
  activationPolicy: "DISABLED_BY_DEFAULT_EXPLICIT_ENABLE_REQUIRED";
}

interface PersistedLifecycleMonitorState {
  version: 1;
  enabled: boolean;
  symbol: string;
  intervalMs: number;
  timeframe: string;
  candleLimit?: number;
  batchLimit?: number;
  maxAgeBars?: number;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastEvidenceHealth: string | null;
  lastTransitionsApplied: number | null;
  lastCandidatesObserved: number | null;
  recoveryStatus: HfmLifecycleMonitorRecoveryStatus;
  updatedAt: string;
}

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000; // 5m when enabled
const PERSIST_VERSION = 1 as const;
const DEPENDENCY_RETRY_MS = 15_000;
const DEPENDENCY_MAX_ATTEMPTS = 12;
/** After Core restore, run one bounded cycle soon so recovery is observable. */
const RECOVERY_FIRST_TICK_MS = 15_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let dependencyTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let stopped = true;
let bootstrapped = false;
let persistQueue: Promise<void> = Promise.resolve();
let storageRootOverride: string | undefined;
let cfg: HfmLifecycleMonitorWorkerConfig = {
  enabled: false,
  symbol: "XAUUSD",
  intervalMs: DEFAULT_INTERVAL_MS,
  timeframe: "H1",
};
let status: HfmLifecycleMonitorWorkerStatus = {
  enabled: false,
  running: false,
  symbol: null,
  timeframe: null,
  lastStartedAt: null,
  lastCompletedAt: null,
  lastStatus: null,
  lastError: null,
  lastEvidenceHealth: null,
  lastTransitionsApplied: null,
  lastCandidatesObserved: null,
  intervalMs: DEFAULT_INTERVAL_MS,
  recoveryStatus: "DISABLED",
  persisted: false,
  placesOrders: false,
  mutatesBroker: false,
  acceptsForExecution: false,
  callsOpenAi: false,
  runsOpportunityDetection: false,
  activationPolicy: "DISABLED_BY_DEFAULT_EXPLICIT_ENABLE_REQUIRED",
};

type DependencyChecker = () => Promise<{ ok: boolean; reason: string | null }>;
let dependencyChecker: DependencyChecker | null = null;

function resolveStorageRoot(): string {
  if (storageRootOverride) return storageRootOverride;
  const fromEnv = String(process.env.KWIZERA_STORAGE_ROOT ?? "").trim();
  if (fromEnv) return fromEnv;
  return path.join(process.cwd(), "data");
}

export function resolveHfmLifecycleMonitorConfigPath(storageRoot = resolveStorageRoot()): string {
  return path.join(storageRoot, "mt5-hfm", "mif", "workers", "lifecycle-monitor.json");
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

function toPersisted(): PersistedLifecycleMonitorState {
  return {
    version: PERSIST_VERSION,
    enabled: cfg.enabled,
    symbol: cfg.symbol,
    intervalMs: cfg.intervalMs,
    timeframe: cfg.timeframe || "H1",
    candleLimit: cfg.candleLimit,
    batchLimit: cfg.batchLimit,
    maxAgeBars: cfg.maxAgeBars,
    lastStartedAt: status.lastStartedAt,
    lastCompletedAt: status.lastCompletedAt,
    lastStatus: status.lastStatus,
    lastError: status.lastError,
    lastEvidenceHealth: status.lastEvidenceHealth,
    lastTransitionsApplied: status.lastTransitionsApplied,
    lastCandidatesObserved: status.lastCandidatesObserved,
    recoveryStatus: status.recoveryStatus,
    updatedAt: new Date().toISOString(),
  };
}

function queuePersist(): void {
  persistQueue = persistQueue
    .then(async () => {
      await atomicWrite(resolveHfmLifecycleMonitorConfigPath(), JSON.stringify(toPersisted(), null, 2));
      status.persisted = true;
    })
    .catch((err) => {
      console.error(
        "[KWIZERA] Lifecycle monitor persist error:",
        err instanceof Error ? err.message : err,
      );
      status.persisted = false;
    });
}

async function flushPersist(): Promise<void> {
  queuePersist();
  await persistQueue;
}

function defaultPersisted(): PersistedLifecycleMonitorState {
  return {
    version: PERSIST_VERSION,
    enabled: false,
    symbol: "XAUUSD",
    intervalMs: DEFAULT_INTERVAL_MS,
    timeframe: "H1",
    lastStartedAt: null,
    lastCompletedAt: null,
    lastStatus: null,
    lastError: null,
    lastEvidenceHealth: null,
    lastTransitionsApplied: null,
    lastCandidatesObserved: null,
    recoveryStatus: "DISABLED",
    updatedAt: new Date().toISOString(),
  };
}

function normalizePersisted(raw: unknown): PersistedLifecycleMonitorState | null {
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
  const timeframe = String(o.timeframe || "H1").trim().toUpperCase() || "H1";
  return {
    version: PERSIST_VERSION,
    enabled: o.enabled === true,
    symbol,
    intervalMs,
    timeframe,
    candleLimit:
      typeof o.candleLimit === "number" && Number.isFinite(o.candleLimit)
        ? Math.min(500, Math.max(20, Math.floor(o.candleLimit)))
        : undefined,
    batchLimit:
      typeof o.batchLimit === "number" && Number.isFinite(o.batchLimit)
        ? Math.max(1, Math.floor(o.batchLimit))
        : undefined,
    maxAgeBars:
      typeof o.maxAgeBars === "number" && Number.isFinite(o.maxAgeBars)
        ? Math.max(1, Math.floor(o.maxAgeBars))
        : undefined,
    lastStartedAt: typeof o.lastStartedAt === "string" ? o.lastStartedAt : null,
    lastCompletedAt: typeof o.lastCompletedAt === "string" ? o.lastCompletedAt : null,
    lastStatus: typeof o.lastStatus === "string" ? o.lastStatus : null,
    lastError: typeof o.lastError === "string" ? o.lastError : null,
    lastEvidenceHealth: typeof o.lastEvidenceHealth === "string" ? o.lastEvidenceHealth : null,
    lastTransitionsApplied:
      typeof o.lastTransitionsApplied === "number" && Number.isFinite(o.lastTransitionsApplied)
        ? Math.floor(o.lastTransitionsApplied)
        : null,
    lastCandidatesObserved:
      typeof o.lastCandidatesObserved === "number" && Number.isFinite(o.lastCandidatesObserved)
        ? Math.floor(o.lastCandidatesObserved)
        : null,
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
  state: PersistedLifecycleMonitorState;
  corrupt: boolean;
}> {
  const filePath = resolveHfmLifecycleMonitorConfigPath();
  try {
    const raw = await fs.readFile(filePath, "utf8");
    try {
      const parsed = normalizePersisted(JSON.parse(raw));
      if (!parsed) return { state: defaultPersisted(), corrupt: true };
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
  try {
    const result = await runHfmLifecycleMonitorCycle({
      providerSymbol: cfg.symbol,
      timeframe: cfg.timeframe,
      candleLimit: cfg.candleLimit,
      batchLimit: cfg.batchLimit,
      maxAgeBars: cfg.maxAgeBars,
    });
    status.lastStatus = result.ok ? "OK" : "DEGRADED";
    status.lastEvidenceHealth = result.evidenceHealth;
    status.lastTransitionsApplied = result.transitionsApplied;
    status.lastCandidatesObserved = result.candidatesObserved;
    status.lastError = result.diagnostics.length ? result.diagnostics.join(";") : null;
    status.lastCompletedAt = new Date().toISOString();
    status.recoveryStatus = "IDLE";
  } catch (err) {
    status.lastError = err instanceof Error ? err.message : String(err);
    status.lastStatus = "FAILED";
    status.lastCompletedAt = new Date().toISOString();
    status.recoveryStatus = "FAILED";
  } finally {
    inFlight = false;
    status.running = false;
    queuePersist();
    schedule();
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

function applyConfigFromPersisted(state: PersistedLifecycleMonitorState): void {
  cfg = {
    enabled: state.enabled,
    symbol: state.symbol,
    intervalMs: state.intervalMs,
    timeframe: state.timeframe,
    candleLimit: state.candleLimit,
    batchLimit: state.batchLimit,
    maxAgeBars: state.maxAgeBars,
  };
  status = {
    ...status,
    enabled: state.enabled,
    symbol: state.enabled ? state.symbol : status.symbol,
    timeframe: state.enabled ? state.timeframe : status.timeframe,
    intervalMs: state.intervalMs,
    lastStartedAt: state.lastStartedAt,
    lastCompletedAt: state.lastCompletedAt,
    lastStatus: state.lastStatus,
    lastError: state.lastError,
    lastEvidenceHealth: state.lastEvidenceHealth,
    lastTransitionsApplied: state.lastTransitionsApplied,
    lastCandidatesObserved: state.lastCandidatesObserved,
    recoveryStatus: state.recoveryStatus,
    persisted: true,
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
  // Bootstrap uses a short first-tick delay so restart recovery is observable.
  clearTimer();
  schedule(fromBootstrap ? RECOVERY_FIRST_TICK_MS : undefined);
}

export function getHfmLifecycleMonitorWorkerStatus(): HfmLifecycleMonitorWorkerStatus {
  return { ...status };
}

/** Enable only when explicitly configured. Disabled by default. Idempotent. */
export async function enableHfmLifecycleMonitorWorker(
  input: Partial<HfmLifecycleMonitorWorkerConfig> & { symbol: string },
): Promise<HfmLifecycleMonitorWorkerStatus> {
  const nextSymbol = String(input.symbol).trim().toUpperCase();
  const nextInterval = Math.max(60_000, input.intervalMs ?? cfg.intervalMs ?? DEFAULT_INTERVAL_MS);
  const nextTf = String(input.timeframe || cfg.timeframe || "H1").trim().toUpperCase();
  const already =
    cfg.enabled
    && !stopped
    && cfg.symbol === nextSymbol
    && cfg.intervalMs === nextInterval
    && (cfg.timeframe || "H1") === nextTf
    && (timer != null || inFlight || status.recoveryStatus === "WAITING_DEPENDENCIES");

  cfg = {
    enabled: true,
    symbol: nextSymbol,
    intervalMs: nextInterval,
    timeframe: nextTf,
    candleLimit: input.candleLimit ?? cfg.candleLimit,
    batchLimit: input.batchLimit ?? cfg.batchLimit,
    maxAgeBars: input.maxAgeBars ?? cfg.maxAgeBars,
  };
  stopped = false;
  status = {
    ...status,
    enabled: true,
    symbol: cfg.symbol,
    timeframe: cfg.timeframe ?? "H1",
    intervalMs: cfg.intervalMs,
    recoveryStatus: already ? status.recoveryStatus : "IDLE",
    lastError: already ? status.lastError : null,
  };
  await flushPersist();
  if (!already) {
    await startAfterDependencies(0, false);
  }
  return getHfmLifecycleMonitorWorkerStatus();
}

export async function disableHfmLifecycleMonitorWorker(): Promise<HfmLifecycleMonitorWorkerStatus> {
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
  return getHfmLifecycleMonitorWorkerStatus();
}

/** One-shot monitor cycle without enabling the persistent worker. */
export async function runHfmLifecycleMonitorOnce(
  input: Partial<HfmLifecycleMonitorWorkerConfig> & { symbol: string },
): Promise<{
  worker: HfmLifecycleMonitorWorkerStatus;
  cycle: Awaited<ReturnType<typeof runHfmLifecycleMonitorCycle>>;
}> {
  const cycle = await runHfmLifecycleMonitorCycle({
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    candleLimit: input.candleLimit,
    batchLimit: input.batchLimit,
    maxAgeBars: input.maxAgeBars,
  });
  status = {
    ...status,
    lastStartedAt: cycle.startedAt,
    lastCompletedAt: cycle.completedAt,
    lastStatus: cycle.ok ? "OK_ONCE" : "DEGRADED_ONCE",
    lastError: cycle.diagnostics.length ? cycle.diagnostics.join(";") : null,
    lastEvidenceHealth: cycle.evidenceHealth,
    lastTransitionsApplied: cycle.transitionsApplied,
    lastCandidatesObserved: cycle.candidatesObserved,
    symbol: cycle.providerSymbol,
    timeframe: cycle.timeframe,
  };
  queuePersist();
  return { worker: getHfmLifecycleMonitorWorkerStatus(), cycle };
}

/**
 * Restore durable lifecycle monitor configuration after Core startup.
 * Idempotent: subsequent calls are no-ops once bootstrapped.
 */
export async function bootstrapHfmLifecycleMonitorWorker(opts?: {
  storageRoot?: string;
}): Promise<HfmLifecycleMonitorWorkerStatus> {
  if (opts?.storageRoot) storageRootOverride = opts.storageRoot;
  if (bootstrapped) return getHfmLifecycleMonitorWorkerStatus();
  bootstrapped = true;

  const { state, corrupt } = await loadPersisted();
  if (corrupt) {
    applyConfigFromPersisted({
      ...defaultPersisted(),
      recoveryStatus: "CORRUPT_CONFIG_RESET",
    });
    stopped = true;
    await flushPersist();
    return getHfmLifecycleMonitorWorkerStatus();
  }

  applyConfigFromPersisted(state);
  if (!state.enabled) {
    stopped = true;
    status.recoveryStatus = "DISABLED";
    await flushPersist();
    return getHfmLifecycleMonitorWorkerStatus();
  }

  stopped = false;
  status.recoveryStatus = "WAITING_DEPENDENCIES";
  await flushPersist();
  await startAfterDependencies(0, true);
  return getHfmLifecycleMonitorWorkerStatus();
}

export function __resetHfmLifecycleMonitorWorkerForTests(): void {
  clearTimer();
  clearDependencyTimer();
  inFlight = false;
  stopped = true;
  bootstrapped = false;
  persistQueue = Promise.resolve();
  storageRootOverride = undefined;
  dependencyChecker = null;
  cfg = {
    enabled: false,
    symbol: "XAUUSD",
    intervalMs: DEFAULT_INTERVAL_MS,
    timeframe: "H1",
  };
  status = {
    enabled: false,
    running: false,
    symbol: null,
    timeframe: null,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastStatus: null,
    lastError: null,
    lastEvidenceHealth: null,
    lastTransitionsApplied: null,
    lastCandidatesObserved: null,
    intervalMs: DEFAULT_INTERVAL_MS,
    recoveryStatus: "DISABLED",
    persisted: false,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    callsOpenAi: false,
    runsOpportunityDetection: false,
    activationPolicy: "DISABLED_BY_DEFAULT_EXPLICIT_ENABLE_REQUIRED",
  };
}

export function __setHfmLifecycleMonitorStorageRootForTests(root: string | undefined): void {
  storageRootOverride = root;
}

export function __setHfmLifecycleMonitorDepsForTests(
  deps: { dependenciesHealthy?: DependencyChecker } | null,
): void {
  dependencyChecker = deps?.dependenciesHealthy ?? null;
}
