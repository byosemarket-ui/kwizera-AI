import type { DatabaseSync } from "node:sqlite";
import { digest, material, utc, validClock, selectEconomicEvents } from "./authority.js";
import type { HfmEconomicEvent as Event, HfmFundamentalsProviderState as State } from "./types.js";

// Separate file and transactions. Never upgrade the candle database or import unversioned snapshots.
export class EconomicLedger {
  constructor(private readonly file: string) {}

  private transaction<T>(write: boolean, fn: (db:DatabaseSync)=>T):T {
    const db = new (process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite")).DatabaseSync(this.file);
    try {
      db.exec("PRAGMA busy_timeout=1000; PRAGMA foreign_keys=ON; PRAGMA max_page_count=65536;");
      db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
      const version = db.prepare("PRAGMA user_version").get()?.user_version;
      if (version !== 0 && version !== 1) throw Error("UNSUPPORTED_ECONOMIC_SCHEMA");
      if (write) db.exec(`
        CREATE TABLE IF NOT EXISTS lease (id INTEGER PRIMARY KEY, owner TEXT, expiry INTEGER);
        CREATE TABLE IF NOT EXISTS observations (event TEXT, revision TEXT, seen INTEGER, body TEXT, PRIMARY KEY(event,revision));
        CREATE INDEX IF NOT EXISTS by_time ON observations(event,seen);
        CREATE TABLE IF NOT EXISTS generations (id INTEGER PRIMARY KEY, seen INTEGER, membership TEXT, state TEXT);
        CREATE INDEX IF NOT EXISTS generations_time ON generations(seen);
        CREATE TABLE IF NOT EXISTS occurrences (event TEXT, revision TEXT, seen INTEGER, PRIMARY KEY(event,revision,seen));
        CREATE INDEX IF NOT EXISTS occurrence_time ON occurrences(event,seen);`);
      // Additive occurrence history. Schema version stays 1 so a predecessor reader can still open the file.
      if (write) db.exec("INSERT OR IGNORE INTO occurrences(event,revision,seen) SELECT event,revision,seen FROM observations");
      if (write && version === 0) db.exec("PRAGMA user_version=1");
      const result=fn(db);
      db.exec("COMMIT");
      return result;
    } finally { db.close(); }
  }

  acquire(owner:string,ttl:number) {
    return this.transaction(true,db=>db.prepare(`INSERT INTO lease VALUES(1,?,?)
      ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expiry=excluded.expiry WHERE lease.expiry<=?`)
      .run(owner,Date.now()+ttl,Date.now()).changes===1);
  }
  release(owner:string) {
    this.transaction(true,db=>db.prepare("DELETE FROM lease WHERE owner=?").run(owner));
  }

  publish(events:Event[],state:State|null,owner?:string) {
    if (!events.length || events.length>4096) throw Error("INVALID_GENERATION_SIZE");
    this.transaction(true,db=>{
      const lock=db.prepare("SELECT owner FROM lease WHERE expiry>?").get(Date.now());
      if (lock?.owner!==owner) throw Error("STALE_WRITER");
      const insert=db.prepare("INSERT OR IGNORE INTO observations VALUES (?,?,?,?)");
      const occur=db.prepare("INSERT OR IGNORE INTO occurrences VALUES (?,?,?)");
      const ids = new Set<string>();
      let seen=0;
      for (const event of events) {
        if (!validClock(event)||utc(event.retrievedAtUtc)>Date.now()||event.providerId!=="SHOWMYTRADES") throw Error("INVALID_EVENT");
        const revision=material(event);
        const observed=utc(event.retrievedAtUtc);
        // First material body and first-seen clock stay immutable. A later repeat is a new occurrence only.
        insert.run(event.eventId,revision,observed,JSON.stringify(event));
        occur.run(event.eventId,revision,observed);
        seen=Math.max(seen,observed);
        ids.add(event.eventId);
      }
      const membership=JSON.stringify([...ids].sort());
      const last=db.prepare("SELECT seen,membership,state FROM generations ORDER BY id DESC LIMIT 1").get();
      if (last && Number(last.seen)>seen) throw Error("CLOCK_REGRESSION");
      const meta=JSON.stringify(state);
      if (last?.membership!==membership || last?.state!==meta || Number(last?.seen)!==seen)
        db.prepare("INSERT INTO generations(seen,membership,state) VALUES (?,?,?)").run(seen,membership,meta);
    });
  }

  at(asOfUtc:string) {
    const cutoff=utc(asOfUtc);
    if (!Number.isFinite(cutoff)||cutoff>Date.now()) return null;
    return this.transaction(false,db=>{
      const g=db.prepare("SELECT * FROM generations WHERE seen<=? ORDER BY seen DESC,id DESC LIMIT 1").get(cutoff);
      if (!g) return null;
      const occurrenceTable=db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='occurrences'").get();
      const occurrenceCount=occurrenceTable?Number(db.prepare("SELECT COUNT(*) AS n FROM occurrences").get()?.n??0):0;
      const observationCount=Number(db.prepare("SELECT COUNT(*) AS n FROM observations").get()?.n??0);
      const useOccurrences=Boolean(occurrenceTable) && (occurrenceCount>0 || observationCount===0);
      const rows=useOccurrences
        ? db.prepare(`SELECT o.revision AS revision, o.body AS body, MIN(c.seen) AS firstSeen, MAX(c.seen) AS lastSeen
            FROM occurrences c JOIN observations o ON o.event=c.event AND o.revision=c.revision
            WHERE c.event IN (SELECT value FROM json_each(?)) AND c.seen<=?
            GROUP BY o.event, o.revision LIMIT 16385`).all(g.membership!,cutoff)
        : db.prepare(`SELECT revision, body, seen AS firstSeen, seen AS lastSeen FROM observations
            WHERE event IN (SELECT value FROM json_each(?)) AND seen<=? LIMIT 16385`).all(g.membership!,cutoff);
      if (rows.length>16384) throw Error("ECONOMIC_HISTORY_LIMIT");
      const events=rows.map(row=>{
        const e:Event=JSON.parse(String(row.body));
        if(material(e)!==row.revision) throw Error("ECONOMIC_HISTORY_CORRUPT");
        const firstSeen=new Date(Number(row.firstSeen)).toISOString();
        const lastSeen=new Date(Number(row.lastSeen)).toISOString();
        return {...e, revisionId:String(row.revision), firstSeenAtUtc:e.firstSeenAtUtc ?? firstSeen, retrievedAtUtc:lastSeen};
      });
      const state:State|null=JSON.parse(String(g.state));
      return {events:selectEconomicEvents(events,asOfUtc),state,generation:digest([g.seen,g.membership,g.state])};
    });
  }
}
