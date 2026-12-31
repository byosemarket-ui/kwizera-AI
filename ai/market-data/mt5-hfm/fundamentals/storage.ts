import { EconomicLedger } from "./economic-ledger.js";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { HFM_FUNDAMENTALS_RETENTION_DAYS } from "./contracts.js";
import type { HfmEconomicEvent, HfmFundamentalsPackage, HfmFundamentalsProviderState } from "./types.js";

function resolveStorageRoot(): string {
  const fromEnv = String(process.env.KWIZERA_STORAGE_ROOT ?? "").trim();
  if (fromEnv) return fromEnv;
  return path.join(process.cwd(), "data");
}

export function resolveHfmFundamentalsDir(storageRoot = resolveStorageRoot()): string {
  return path.join(storageRoot, "mt5-hfm", "fundamentals");
}

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function atomicWrite(filePath: string, data: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp.${randomUUID()}`;
  await fs.writeFile(tmp, data, "utf8");
  await fs.rename(tmp, filePath);
}

function safeId(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

export class HfmFundamentalsStorage {
  readonly root: string;
  readonly eventsDir: string;
  readonly revisionsDir: string;
  readonly indexesDir: string;
  readonly snapshotsDir: string;

  constructor(storageRoot = resolveStorageRoot()) {
    this.root = resolveHfmFundamentalsDir(storageRoot);
    this.eventsDir = path.join(this.root, "calendar", "events");
    this.revisionsDir = path.join(this.root, "calendar", "revisions");
    this.indexesDir = path.join(this.root, "calendar", "indexes");
    this.snapshotsDir = path.join(this.root, "snapshots");
  }

  get ledger() { return new EconomicLedger(path.join(this.root, "events-v2.sqlite3")); }

  readGeneration(asOfUtc:string) {
    return existsSync(path.join(this.root,"events-v2.sqlite3")) ? this.ledger.at(asOfUtc) : null;
  }

  async ensureReady(): Promise<void> {
    await ensureDir(this.eventsDir);
    await ensureDir(this.revisionsDir);
    await ensureDir(this.indexesDir);
    await ensureDir(this.snapshotsDir);
  }

  providerStatePath(): string {
    return path.join(this.root, "provider-state.json");
  }

  refreshLockPath(): string {
    return path.join(this.root, "refresh-lock.json");
  }

  eventPath(eventId: string): string {
    return path.join(this.eventsDir, `${safeId(eventId)}.json`);
  }

  snapshotPath(snapshotId: string): string {
    return path.join(this.snapshotsDir, `${safeId(snapshotId)}.json`);
  }

  async saveProviderState(state: HfmFundamentalsProviderState): Promise<void> {
    await this.ensureReady();
    await atomicWrite(this.providerStatePath(), `${JSON.stringify(state, null, 2)}\n`);
  }

  async loadProviderState(): Promise<HfmFundamentalsProviderState | null> {
    try {
      const raw = await fs.readFile(this.providerStatePath(), "utf8");
      return JSON.parse(raw) as HfmFundamentalsProviderState;
    } catch {
      return null;
    }
  }

  async saveEvent(event: HfmEconomicEvent): Promise<void> {
    await this.ensureReady();
    await atomicWrite(this.eventPath(event.eventId), `${JSON.stringify(event, null, 2)}\n`);
  }

  async saveEvents(events: HfmEconomicEvent[]): Promise<void> {
    await this.ensureReady();
    this.ledger.publish(events,null);
  }

  async loadEvent(eventId: string): Promise<HfmEconomicEvent | null> {
    const current=this.readGeneration(new Date().toISOString());
    if(current) return current.events.find(e=>e.eventId===eventId)??null;
    return this.legacyEvent(eventId);
  }
  private async legacyEvent(eventId:string) {
    try {
      const legacy = path.join(this.eventsDir, eventId.replace(/[^a-zA-Z0-9._:-]+/g, "_").slice(0,180)+".json");
      const raw = await fs.readFile(existsSync(this.eventPath(eventId))?this.eventPath(eventId):legacy, "utf8");
      return JSON.parse(raw) as HfmEconomicEvent;
    } catch {
      return null;
    }
  }

  async loadLatestEvents(): Promise<HfmEconomicEvent[]> {
    const current = this.readGeneration(new Date().toISOString());
    if(current) return current.events;
    try {
      const raw = await fs.readFile(path.join(this.indexesDir, "latest.json"), "utf8");
      const idx = JSON.parse(raw) as { eventIds?: string[] };
      const out: HfmEconomicEvent[] = [];
      if(!Array.isArray(idx.eventIds)||idx.eventIds.length>4096)return [];
      for (const id of idx.eventIds) {
        const e = await this.legacyEvent(id);
        if (e) out.push(e);
      }
      return out;
    } catch {
      return [];
    }
  }

  async saveSnapshotPackage(pkg: HfmFundamentalsPackage): Promise<void> {
    await this.ensureReady();
    await atomicWrite(this.snapshotPath(pkg.packageId), JSON.stringify(pkg));
    await atomicWrite(this.snapshotPath(pkg.snapshotId), `${JSON.stringify(pkg, null, 2)}\n`);
  }

  async loadSnapshotPackage(snapshotId: string): Promise<HfmFundamentalsPackage | null> {
    try {
      const legacy = path.join(this.snapshotsDir,snapshotId.replace(/[^a-zA-Z0-9._:-]+/g,"_").slice(0,180)+".json");
      const raw = await fs.readFile(existsSync(this.snapshotPath(snapshotId))?this.snapshotPath(snapshotId):legacy, "utf8");
      return JSON.parse(raw) as HfmFundamentalsPackage;
    } catch {
      return null;
    }
  }

  async tryAcquireRefreshLock(holder: string, ttlMs = 120_000): Promise<boolean> {
    await this.ensureReady();
    return this.ledger.acquire(holder,ttlMs);
  }

  async releaseRefreshLock(holder: string): Promise<void> {
    this.ledger.release(holder);
  }

  async pruneOlderThan(days = HFM_FUNDAMENTALS_RETENTION_DAYS): Promise<number> {
    await this.ensureReady();
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    let removed = 0;
    const files = await fs.readdir(this.eventsDir).catch(() => [] as string[]);
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      const fp = path.join(this.eventsDir, f);
      try {
        const st = await fs.stat(fp);
        if (st.mtimeMs < cutoff) {
          await fs.unlink(fp);
          removed += 1;
        }
      } catch {
        /* ignore */
      }
    }
    return removed;
  }
}

let singleton: HfmFundamentalsStorage | null = null;

export function getHfmFundamentalsStorage(): HfmFundamentalsStorage {
  if (!singleton) singleton = new HfmFundamentalsStorage();
  return singleton;
}

export function __resetHfmFundamentalsStorageForTests(): void {
  singleton = null;
}

export function hashFundamentalsPackageId(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24);
}
