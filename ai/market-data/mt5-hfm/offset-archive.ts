/**
 * Engine 3 remediation — durable bounded broker UTC offset observation archive.
 *
 * Stores timestamped open-session offset observations so historical candles can
 * resolve UTC only when an observation covers their broker-open time.
 * Never invents offsets. Never rewrites older evidence with newer conflicting eras.
 */
import { promises as fs, readFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { HfmTimestampNormalizationStatus } from "./quote-timestamp.js";
import {
  HFM_TRUSTED_OFFSET_MAX_AGE_SEC,
  HFM_TRUSTED_OFFSET_REPLACE_DELTA_SEC,
  HFM_OFFSET_QUARTER_HOUR_SEC,
  HFM_MAX_TRUSTED_BROKER_UTC_OFFSET_SEC,
} from "./quote-timestamp.js";

export const HFM_OFFSET_ARCHIVE_SCHEMA_VERSION = 1 as const;

/**
 * Max retained *offset eras* (not hourly heartbeats).
 * Same-offset heartbeats compact into one era; only offset transitions
 * (and distinct eras) consume a new slot. 512 eras ≫ expected DST/server changes.
 */
export const HFM_OFFSET_ARCHIVE_MAX_OBS = 512;

/**
 * @deprecated Heartbeats no longer append slots. Kept for test/compat imports.
 * Same-offset observations always compact into the open era.
 */
export const HFM_OFFSET_ARCHIVE_HEARTBEAT_SEC = 3600;

export interface HfmOffsetArchiveObservation {
  offsetSec: number;
  /** Raw measured broker−GMT delta when distinct from trusted offset (e.g. 7199). */
  measuredDeltaSec: number | null;
  /**
   * First confirmation of this continuous same-offset era (broker domain).
   * Preserved across heartbeats so era start / DST boundary is not lost.
   */
  firstObservedAtBrokerSec: number;
  /** First confirmation GMT seconds. */
  firstObservedAtGmtSec: number;
  /** Last-seen confirmation of this era (broker domain). Updated in place by heartbeats. */
  observedAtBrokerSec: number;
  /** Last-seen confirmation GMT seconds. */
  observedAtGmtSec: number;
  status: HfmTimestampNormalizationStatus;
  source: "open_session_observation" | "archive_backfill";
  brokerIdentity: string | null;
  sessionContext: string | null;
  reason: string | null;
}

export interface HfmOffsetArchiveDocument {
  schemaVersion: typeof HFM_OFFSET_ARCHIVE_SCHEMA_VERSION;
  provider: "HFM_MT5";
  updatedAt: string;
  observations: HfmOffsetArchiveObservation[];
}

export interface HfmOffsetArchiveLookupResult {
  offsetSec: number;
  status: HfmTimestampNormalizationStatus;
  reason: string;
  trust: "TRUSTED_HISTORICAL";
  observedAtGmtSec: number;
  observedAtBrokerSec: number;
  measuredDeltaSec: number | null;
}

function resolveStorageRoot(): string {
  const fromEnv = String(process.env.KWIZERA_STORAGE_ROOT ?? "").trim();
  if (fromEnv) return fromEnv;
  return path.join(process.cwd(), "data");
}

export function resolveHfmOffsetArchivePath(storageRoot = resolveStorageRoot()): string {
  return path.join(storageRoot, "mt5-hfm", "offset-archive", "broker-utc-offset.json");
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function atomicWrite(filePath: string, data: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const handle = await fs.open(tmp, "w");
  try {
    await handle.writeFile(data, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  // Never unlink the previous good archive on a transient rename failure.
  try {
    await fs.rename(tmp, filePath);
  } catch (error) {
    await fs.unlink(tmp).catch(() => {});
    throw error;
  }
}

function quarantineCorrupt(filePath: string, reason: string): void {
  try {
    const dir = path.join(path.dirname(filePath), "_corrupt");
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    renameSync(filePath, path.join(dir, `broker-utc-offset.${stamp}.json`));
    writeFileSync(
      path.join(dir, `broker-utc-offset.${stamp}.reason.txt`),
      reason,
      "utf8",
    );
  } catch {
    /* best-effort */
  }
}

let memoryArchive: HfmOffsetArchiveObservation[] = [];
let archiveLoaded = false;
let archivePathOverride: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

export function resetHfmOffsetArchiveForTests(): void {
  memoryArchive = [];
  archiveLoaded = true;
  dirty = false;
  archivePathOverride = null;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

/** Test helper — point archive at a temp file and force reload. */
export function setHfmOffsetArchivePathForTests(filePath: string | null): void {
  archivePathOverride = filePath;
  archiveLoaded = false;
  memoryArchive = [];
  dirty = false;
}

export function getHfmOffsetArchiveObservations(): HfmOffsetArchiveObservation[] {
  return memoryArchive.map((o) => ({ ...o }));
}

function sortObs(list: HfmOffsetArchiveObservation[]): HfmOffsetArchiveObservation[] {
  return [...list].sort((a, b) => a.observedAtBrokerSec - b.observedAtBrokerSec);
}

function validateObservation(raw: unknown): HfmOffsetArchiveObservation | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.offsetSec !== "number" || !Number.isFinite(o.offsetSec)) return null;
  if (typeof o.observedAtGmtSec !== "number" || !Number.isFinite(o.observedAtGmtSec)) return null;
  if (typeof o.observedAtBrokerSec !== "number" || !Number.isFinite(o.observedAtBrokerSec)) {
    return null;
  }
  if (o.status !== "NORMALIZED" && o.status !== "PARTIAL" && o.status !== "UNAVAILABLE" && o.status !== "UNRELIABLE") {
    return null;
  }
  const observedAtGmtSec = Math.trunc(o.observedAtGmtSec as number);
  const observedAtBrokerSec = Math.trunc(o.observedAtBrokerSec as number);
  const firstBroker =
    typeof o.firstObservedAtBrokerSec === "number" && Number.isFinite(o.firstObservedAtBrokerSec)
      ? Math.trunc(o.firstObservedAtBrokerSec)
      : observedAtBrokerSec;
  const firstGmt =
    typeof o.firstObservedAtGmtSec === "number" && Number.isFinite(o.firstObservedAtGmtSec)
      ? Math.trunc(o.firstObservedAtGmtSec)
      : observedAtGmtSec;
  return {
    offsetSec: Math.trunc(o.offsetSec),
    measuredDeltaSec:
      typeof o.measuredDeltaSec === "number" && Number.isFinite(o.measuredDeltaSec)
        ? Math.trunc(o.measuredDeltaSec)
        : null,
    firstObservedAtBrokerSec: Math.min(firstBroker, observedAtBrokerSec),
    firstObservedAtGmtSec: Math.min(firstGmt, observedAtGmtSec),
    observedAtGmtSec,
    observedAtBrokerSec,
    status: o.status,
    source:
      o.source === "archive_backfill" ? "archive_backfill" : "open_session_observation",
    brokerIdentity: typeof o.brokerIdentity === "string" ? o.brokerIdentity : null,
    sessionContext: typeof o.sessionContext === "string" ? o.sessionContext : null,
    reason: typeof o.reason === "string" ? o.reason : null,
  };
}

/** Collapse consecutive same-offset records into era spans (schema migration / safety). */
export function compactHfmOffsetArchiveEras(
  list: HfmOffsetArchiveObservation[],
): HfmOffsetArchiveObservation[] {
  const sorted = sortObs(list);
  if (!sorted.length) return [];
  const out: HfmOffsetArchiveObservation[] = [];
  for (const row of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      Math.abs(last.offsetSec - row.offsetSec) < HFM_TRUSTED_OFFSET_REPLACE_DELTA_SEC
    ) {
      out[out.length - 1] = {
        ...last,
        firstObservedAtBrokerSec: Math.min(
          last.firstObservedAtBrokerSec,
          row.firstObservedAtBrokerSec,
          row.observedAtBrokerSec,
        ),
        firstObservedAtGmtSec: Math.min(
          last.firstObservedAtGmtSec,
          row.firstObservedAtGmtSec,
          row.observedAtGmtSec,
        ),
        observedAtBrokerSec: Math.max(last.observedAtBrokerSec, row.observedAtBrokerSec),
        observedAtGmtSec: Math.max(last.observedAtGmtSec, row.observedAtGmtSec),
        measuredDeltaSec: row.measuredDeltaSec ?? last.measuredDeltaSec,
        status: row.status === "NORMALIZED" || last.status === "NORMALIZED" ? "NORMALIZED" : row.status,
        reason: row.reason ?? last.reason,
        brokerIdentity: row.brokerIdentity ?? last.brokerIdentity,
        sessionContext: row.sessionContext ?? last.sessionContext,
      };
    } else {
      out.push({ ...row });
    }
  }
  return out.slice(-HFM_OFFSET_ARCHIVE_MAX_OBS);
}

// One synchronous initialization boundary for both entry points. A delayed
// async read must never replace observations recorded during startup.
function bootstrapArchive(filePath: string, quarantine: boolean): "ready" | "missing" | "unreadable" | "corrupt" {
  if (archiveLoaded) return "ready";
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable";
  }
  let doc: HfmOffsetArchiveDocument;
  try {
    doc = JSON.parse(raw);
  } catch {
    if (quarantine) quarantineCorrupt(filePath, "INVALID_JSON");
    return "corrupt";
  }
  if (!doc || doc.provider !== "HFM_MT5" || doc.schemaVersion !== HFM_OFFSET_ARCHIVE_SCHEMA_VERSION
      || !Array.isArray(doc.observations)) return "corrupt";
  const cleaned: HfmOffsetArchiveObservation[] = [];
  for (const row of doc.observations) {
    const observation = validateObservation(row);
    if (!observation) return "corrupt";
    cleaned.push(observation);
  }
  memoryArchive = compactHfmOffsetArchiveEras([...cleaned, ...memoryArchive]);
  archiveLoaded = memoryArchive.length > 0;
  return "ready";
}

export async function loadHfmOffsetArchive() {
  const filePath = archivePathOverride ?? resolveHfmOffsetArchivePath();
  const state = bootstrapArchive(filePath, true);
  return { loaded: memoryArchive.length, path: filePath, corrupt: state === "corrupt" };
}

let pendingWrite = Promise.resolve();
let generation = 0;

function schedulePersist(): void {
  generation++;
  dirty = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistHfmOffsetArchive();
  }, 250);
}

export function persistHfmOffsetArchive(): Promise<{ ok: boolean; path: string }> {
  const result = pendingWrite.then(flushArchive);
  pendingWrite = result.then(() => {}, () => {});
  return result;
}

async function flushArchive() {
  const filePath = archivePathOverride ?? resolveHfmOffsetArchivePath();
  const state = bootstrapArchive(filePath, false);
  if (state === "unreadable" || state === "corrupt") return { ok: false, path: filePath };
  const version = generation;
  if (!dirty) {
    return { ok: true, path: filePath };
  }
  const doc: HfmOffsetArchiveDocument = {
    schemaVersion: HFM_OFFSET_ARCHIVE_SCHEMA_VERSION,
    provider: "HFM_MT5",
    updatedAt: new Date().toISOString(),
    observations: compactHfmOffsetArchiveEras(memoryArchive),
  };
  try {
    await atomicWrite(filePath, `${JSON.stringify(doc)}\n`);
    dirty = version !== generation;
    archiveLoaded = true;
    return { ok: true, path: filePath };
  } catch {
    return { ok: false, path: filePath };
  }
}

/**
 * Record an offset observation as a durable *era*.
 *
 * Same-offset heartbeats compact into the open era (first-seen preserved,
 * last-seen updated) and never consume an additional slot — so hourly
 * confirmations cannot evict older DST/offset eras from the 512-era budget.
 * Distinct offsets append a new era. Older eras are never rewritten in place.
 */
export function noteHfmOffsetArchiveObservation(input: {
  offsetSec: number;
  measuredDeltaSec?: number | null;
  observedAtGmtSec: number;
  observedAtBrokerSec: number;
  status: HfmTimestampNormalizationStatus;
  brokerIdentity?: string | null;
  sessionContext?: string | null;
  reason?: string | null;
  source?: HfmOffsetArchiveObservation["source"];
}): HfmOffsetArchiveObservation | null {
  if (
    input.status !== "NORMALIZED" &&
    input.status !== "PARTIAL"
  ) {
    return null;
  }
  if (!Number.isFinite(input.offsetSec) || !Number.isFinite(input.observedAtBrokerSec)) {
    return null;
  }
  // P11-F018: never persist a non-timezone sample as a new historical era.
  if (input.status !== "NORMALIZED" || !isHfmAuthoritativeOffsetSec(input.offsetSec)) {
    return null;
  }

  ensureHfmOffsetArchiveLoadedSync();
  const brokerSec = Math.trunc(input.observedAtBrokerSec);
  const gmtSec = Math.trunc(input.observedAtGmtSec);
  const next: HfmOffsetArchiveObservation = {
    offsetSec: Math.trunc(input.offsetSec),
    measuredDeltaSec:
      input.measuredDeltaSec != null && Number.isFinite(input.measuredDeltaSec)
        ? Math.trunc(input.measuredDeltaSec)
        : null,
    firstObservedAtBrokerSec: brokerSec,
    firstObservedAtGmtSec: gmtSec,
    observedAtGmtSec: gmtSec,
    observedAtBrokerSec: brokerSec,
    status: input.status,
    source: input.source ?? "open_session_observation",
    brokerIdentity: input.brokerIdentity ?? null,
    sessionContext: input.sessionContext ?? null,
    reason: input.reason ?? null,
  };

  const last = memoryArchive[memoryArchive.length - 1];
  if (last) {
    // Exact duplicate confirmation — no-op.
    if (
      last.observedAtBrokerSec === next.observedAtBrokerSec &&
      last.offsetSec === next.offsetSec
    ) {
      return { ...last };
    }
    // Broker clock did not advance: a changed offset is closed-session drift, not DST.
    if (
      next.observedAtBrokerSec <= last.observedAtBrokerSec &&
      Math.abs(last.offsetSec - next.offsetSec) >= HFM_TRUSTED_OFFSET_REPLACE_DELTA_SEC
    ) {
      return { ...last };
    }
    // Same offset era: compact heartbeat into existing record (no new slot).
    if (Math.abs(last.offsetSec - next.offsetSec) < HFM_TRUSTED_OFFSET_REPLACE_DELTA_SEC) {
      memoryArchive[memoryArchive.length - 1] = {
        ...last,
        firstObservedAtBrokerSec: Math.min(last.firstObservedAtBrokerSec, next.observedAtBrokerSec),
        firstObservedAtGmtSec: Math.min(last.firstObservedAtGmtSec, next.observedAtGmtSec),
        observedAtGmtSec: Math.max(last.observedAtGmtSec, next.observedAtGmtSec),
        observedAtBrokerSec: Math.max(last.observedAtBrokerSec, next.observedAtBrokerSec),
        measuredDeltaSec: next.measuredDeltaSec ?? last.measuredDeltaSec,
        status: next.status === "NORMALIZED" ? "NORMALIZED" : last.status,
        reason: next.reason ?? last.reason,
        brokerIdentity: next.brokerIdentity ?? last.brokerIdentity,
        sessionContext: next.sessionContext ?? last.sessionContext,
      };
      schedulePersist();
      return { ...memoryArchive[memoryArchive.length - 1]! };
    }
  }

  // Offset transition / new era — preserve prior eras for DST boundary detection.
  memoryArchive.push(next);
  memoryArchive = compactHfmOffsetArchiveEras(memoryArchive);
  schedulePersist();
  return { ...next };
}

function nearQuarterHour(offsetSec: number): boolean {
  const rem = Math.abs(offsetSec % HFM_OFFSET_QUARTER_HOUR_SEC);
  return rem <= 1 || Math.abs(rem - HFM_OFFSET_QUARTER_HOUR_SEC) <= 1;
}

/** Quarter-hour timezone offsets within the ±14h trust bound. */
export function isHfmAuthoritativeOffsetSec(offsetSec: number): boolean {
  return (
    Number.isFinite(offsetSec) &&
    Math.abs(offsetSec) <= HFM_MAX_TRUSTED_BROKER_UTC_OFFSET_SEC &&
    nearQuarterHour(offsetSec)
  );
}

/**
 * Historical authority eras. Drops non-timezone offsets and closed-clock drift
 * eras whose broker confirmation time did not advance past the previous era.
 * A later era with an advanced broker clock remains, so genuine DST conflicts
 * still fail closed.
 */
export function authoritativeHfmOffsetArchiveObservations(
  list: HfmOffsetArchiveObservation[],
): HfmOffsetArchiveObservation[] {
  const sorted = sortObs(list);
  const kept: HfmOffsetArchiveObservation[] = [];
  for (const row of sorted) {
    if (!isHfmAuthoritativeOffsetSec(row.offsetSec)) continue;
    const prev = kept[kept.length - 1];
    if (
      prev &&
      row.firstObservedAtBrokerSec <= prev.observedAtBrokerSec &&
      Math.abs(row.offsetSec - prev.offsetSec) >= HFM_TRUSTED_OFFSET_REPLACE_DELTA_SEC
    ) {
      continue;
    }
    kept.push(row);
  }
  return kept;
}

/**
 * Lookup historically applicable offset for a broker-domain candle open.
 * Returns null when no covering observation exists or covering observations conflict
 * (DST spring-forward / fall-back ambiguity).
 */
export function lookupHfmOffsetArchiveForBrokerCandle(
  brokerOpenTime: number,
  opts?: { maxAgeSec?: number },
): HfmOffsetArchiveLookupResult | null {
  if (!Number.isFinite(brokerOpenTime) || brokerOpenTime <= 0) return null;
  const maxAge = opts?.maxAgeSec ?? HFM_TRUSTED_OFFSET_MAX_AGE_SEC;
  const grace = 3600;

  const covering = authoritativeHfmOffsetArchiveObservations(memoryArchive).filter((o) => {
    const first = o.firstObservedAtBrokerSec;
    const last = o.observedAtBrokerSec;
    // Candle falls inside the confirmed era span (inclusive, with grace).
    if (brokerOpenTime >= first - grace && brokerOpenTime <= last + grace) return true;
    // Legacy: observation may cover candles up to maxAge before first confirmation.
    if (brokerOpenTime > last + grace) return false;
    const ageFromFirst = first - brokerOpenTime;
    return ageFromFirst >= 0 && ageFromFirst <= maxAge;
  });
  if (!covering.length) return null;

  // Prefer the earliest-ending covering era (closest after/at candle open).
  covering.sort((a, b) => a.observedAtBrokerSec - b.observedAtBrokerSec);
  const chosen = covering[0]!;

  const conflict = covering.some(
    (o) => Math.abs(o.offsetSec - chosen.offsetSec) >= HFM_TRUSTED_OFFSET_REPLACE_DELTA_SEC,
  );
  if (conflict) return null;

  const status: HfmTimestampNormalizationStatus =
    chosen.status === "NORMALIZED" && nearQuarterHour(chosen.offsetSec)
      ? "NORMALIZED"
      : chosen.status === "UNRELIABLE"
        ? "UNRELIABLE"
        : "PARTIAL";

  return {
    offsetSec: chosen.offsetSec,
    status,
    reason:
      status === "NORMALIZED"
        ? "TRUSTED_ARCHIVE_OFFSET_OBSERVATION"
        : "TRUSTED_ARCHIVE_OFFSET_PARTIAL",
    trust: "TRUSTED_HISTORICAL",
    observedAtGmtSec: chosen.observedAtGmtSec,
    observedAtBrokerSec: chosen.observedAtBrokerSec,
    measuredDeltaSec: chosen.measuredDeltaSec,
  };
}

/** Coverage summary for diagnostics — earliest/latest observation broker times. */
export function getHfmOffsetArchiveCoverage(): {
  count: number;
  earliestBrokerSec: number | null;
  latestBrokerSec: number | null;
  distinctOffsets: number[];
} {
  if (!memoryArchive.length) {
    return { count: 0, earliestBrokerSec: null, latestBrokerSec: null, distinctOffsets: [] };
  }
  const offsets = [...new Set(memoryArchive.map((o) => o.offsetSec))].sort((a, b) => a - b);
  return {
    count: memoryArchive.length,
    earliestBrokerSec: memoryArchive[0]!.observedAtBrokerSec,
    latestBrokerSec: memoryArchive[memoryArchive.length - 1]!.observedAtBrokerSec,
    distinctOffsets: offsets,
  };
}

/** Retrospective clock evidence only. Revision knowledge is checked separately. */
export function ensureHfmOffsetArchiveLoadedSync(): void {
  if (!archiveLoaded) bootstrapArchive(archivePathOverride ?? resolveHfmOffsetArchivePath(), false);
}
