/** Actual OD HTTP route forwarded to the actual persisted pipeline, using isolated temporary storage. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleMt5HfmMifApi } from "../../../../dev/server/mt5-hfm-mif-api.js";
import { runMifHfmOpportunityPipelineFromSeriesPersisted } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import { MifOpportunityStorage, __setMifOpportunityStorageForTests } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/persistence/storage.js";
import * as worker from "../../../../ai/market-data/mt5-hfm/mif/production-integration/worker.js";
import { AT, candles, save } from "./fixtures/p13-targeted-helpers";

const live = vi.hoisted(() => vi.fn());
vi.mock("../../../../ai/market-data/mt5-hfm/mif/index.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/mif/index.js")>(),
  runMifHfmOpportunityPipelineLive: live,
}));

const token = "p13-isolated-od-test-only";
let tmp: string;
let store: MifOpportunityStorage;
const evidence: Record<string, unknown>[] = [];

function snapshot(dir = tmp, base = tmp): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) Object.assign(out, snapshot(p, base));
    else out[path.relative(base, p).replace(/\\/g, "/")] = createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  }
  return out;
}

async function pipeline(input: any, requestId = input.requestId ?? "p13-od-scheduled") {
  return runMifHfmOpportunityPipelineFromSeriesPersisted({
    requestId,
    providerId: "HFM_MT5",
    providerSymbol: "EURUSD",
    primaryTimeframe: "H1",
    timeframes: ["H1"],
    series: [{ timeframe: "H1", bars: [], candles: candles(80, false), freshness: "HISTORICAL" }],
    assessmentTimestamp: AT,
    maxCandleAgeSec: null,
  } as never, { persist: input.persist === true });
}

async function post(raw: string | object, authenticated = true, requestId = "p13-od") {
  const url = new URL("http://localhost/api/forex/providers/mt5-hfm/mif/opportunity-detection");
  const body = typeof raw === "string" ? raw : JSON.stringify({ symbol: "EURUSD", requestId, timeframes: ["H1"], ...raw });
  const req = Object.assign(Readable.from([Buffer.from(body)]), {
    method: "POST",
    headers: authenticated ? { "x-kwizera-admin-token": token } : {},
    socket: { remoteAddress: "127.0.0.1" },
    url: url.pathname,
  });
  const send = vi.fn();
  await handleMt5HfmMifApi(req as never, {} as never, url, send);
  const call = send.mock.calls[0]!;
  return { status: call[1] as number, body: call[2] as any };
}

async function record(name: string, action: () => Promise<any>) {
  const before = snapshot();
  const result = await action();
  const after = snapshot();
  evidence.push({
    evidenceClass: "ISOLATED_CONTROLLED_ROUTE_AND_STORAGE",
    name,
    status: result?.status ?? null,
    persisted: result?.body?.persisted ?? result?.body?.persistence?.persisted ?? result?.persistence?.persisted ?? null,
    error: result?.body?.error ?? null,
    storeUnchanged: JSON.stringify(before) === JSON.stringify(after),
    before,
    after,
    forwardedPersist: live.mock.calls.length ? live.mock.calls[live.mock.calls.length - 1]![0]?.persist ?? null : null,
    routeCalls: live.mock.calls.length,
  });
  save("od-persistence-controls.json", evidence);
  return { result, before, after };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p13-targeted-od-"));
  vi.stubEnv("KWIZERA_STORAGE_ROOT", tmp);
  vi.stubEnv("KWIZERA_ADMIN_AUTH_MODE", "require-admin-token");
  vi.stubEnv("KWIZERA_ADMIN_API_TOKEN", token);
  store = new MifOpportunityStorage(tmp);
  __setMifOpportunityStorageForTests(store);
  live.mockReset();
  live.mockImplementation((input: any) => pipeline(input));
});

afterEach(async () => {
  await worker.disableMifOdWorker().catch(() => undefined);
  worker.__resetMifOdWorkerForTests();
  __setMifOpportunityStorageForTests(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("P13-F021 isolated OD route persistence controls", () => {
  it("keeps explicit false and omitted persistence read-only", async () => {
    for (const [name, body] of [["explicit-false", { persist: false }], ["omitted", {}]] as const) {
      const r = await record(name, () => post(body, true, `p13-${name}`));
      expect(r.result.status).toBe(200);
      expect(r.result.body.persisted).toBe(false);
      expect(r.result.body.placesOrders).toBe(false);
      expect(r.after).toEqual(r.before);
      expect(await store.getRun(`p13-${name}`)).toBeNull();
      expect(live).toHaveBeenLastCalledWith(expect.objectContaining({ persist: false }));
    }
  });

  it("rejects unauthorized and malformed requests before running analysis", async () => {
    const unauthorized = await record("unauthorized-true", () => post({ persist: true }, false));
    expect(unauthorized.result.status).toBe(403);
    for (const [name, body] of [
      ["string-persist", { persist: "true" }],
      ["null-persist", { persist: null }],
      ["number-persist", { persist: 1 }],
      ["malformed-json", "{"],
      ["missing-symbol", { symbol: "", persist: true }],
      ["wrong-provider", { providerId: "OTHER", persist: true }],
    ] as const) {
      const r = await record(name, () => post(body));
      expect(r.result.status, name).toBe(400);
      expect(r.after).toEqual(r.before);
    }
    expect(live).not.toHaveBeenCalled();
    expect(snapshot()).toEqual({});
  });

  it("allows authorized explicit persistence and does not duplicate a retry", async () => {
    const first = await record("authorized-true", () => post({ persist: true }, true, "p13-write"));
    expect(first.result.status).toBe(200);
    expect(first.result.body.persistence?.persisted).toBe(true);
    expect(await store.getRun("p13-write")).not.toBeNull();
    const retry = await record("authorized-retry", () => post({ persist: true }, true, "p13-write"));
    expect(retry.result.status).toBe(200);
    expect(retry.result.body.persistence?.created).toBe(false);
    expect(Object.keys(first.after).length).toBeGreaterThan(0);
    expect(retry.after).toEqual(first.after);
    const runFiles = Object.keys(snapshot()).filter((f) => f.includes("p13-write") && /runs?\//.test(f));
    expect(runFiles.length).toBeLessThanOrEqual(1);
    const readOnly = await record("false-after-write", () => post({ persist: false }, true, "p13-read"));
    expect(readOnly.after).toEqual(readOnly.before);
    const omitted = await record("omitted-after-write", () => post({}, true, "p13-write"));
    expect(omitted.result.body.persisted).toBe(false);
    expect(omitted.after).toEqual(omitted.before);
    const unauthorized = await record("unauthorized-after-write", () => post({ persist: true }, false, "p13-write"));
    expect(unauthorized.result.status).toBe(403);
    expect(unauthorized.after).toEqual(unauthorized.before);
  });

  it("reports a storage failure and succeeds on a later retry", async () => {
    const spy = vi.spyOn(store, "persistAnalysisResult").mockRejectedValueOnce(new Error("controlled storage failure"));
    const failed = await record("failure", () => post({ persist: true }, true, "p13-recover"));
    expect(failed.result.body.persistence?.persisted).toBe(false);
    expect(failed.result.body.warnings).toContain("persistence_failed:controlled storage failure");
    expect(await store.getRun("p13-recover")).toBeNull();
    spy.mockRestore();
    const recovered = await record("failure-recovery", () => post({ persist: true }, true, "p13-recover"));
    expect(recovered.result.body.persistence?.persisted).toBe(true);
    expect(await store.getRun("p13-recover")).not.toBeNull();
    const again = await record("failure-recovery-repeat", () => post({ persist: true }, true, "p13-recover"));
    expect(again.result.body.persistence?.created).toBe(false);
    expect(again.after).toEqual(recovered.after);
  });

  it("accepts the existing admin writer persistence request in isolated storage", async () => {
    const source = fs.readFileSync(path.resolve("desktop/forex-admin/ForexAdminMt5HfmMifPage.tsx"), "utf8");
    const action = source.slice(source.indexOf("async function runDetection()"));
    const call = action.match(/forexProvidersApi\.mt5HfmMifOpportunityDetection\(\{([\s\S]*?)\}\)/);
    expect(call).not.toBeNull();
    const body = call![1]!;
    expect(body).toMatch(/persist:\s*true/);
    const timeframes = JSON.parse(body.match(/timeframes:\s*(\[[^\]]*\])/)![1]!);
    const primaryTimeframe = body.match(/primaryTimeframe:\s*"([^"]+)"/)![1]!;
    const candleLimit = Number(body.match(/candleLimit:\s*(\d+)/)![1]);
    const r = await record("admin-writer-contract", () => post({
      symbol: "EURUSD", timeframes, primaryTimeframe, persist: true, candleLimit,
    }, true, "p13-admin-writer"));
    expect(r.result.status).toBe(200);
    expect(r.result.body.persistence?.persisted).toBe(true);
    expect(await store.getRun("p13-admin-writer")).not.toBeNull();
    expect(live).toHaveBeenLastCalledWith(expect.objectContaining({ persist: true, primaryTimeframe: "H1" }));
  });

  it("retains explicit persistence for the isolated scheduled writer", async () => {
    worker.__resetMifOdWorkerForTests();
    worker.__setMifOdWorkerStorageRootForTests(tmp);
    const calls: any[] = [];
    worker.__setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async (input: any) => {
        calls.push({ persist: input.persist, providerSymbol: input.providerSymbol });
        return pipeline(input, "p13-scheduled");
      },
    } as never);
    await worker.enableMifOdWorker({ symbol: "EURUSD", timeframes: ["H1"], intervalMs: 60_000 });
    await worker.__tickMifOdWorkerForTests();
    await worker.disableMifOdWorker();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.persist === true)).toBe(true);
    expect(await store.getRun("p13-scheduled")).not.toBeNull();
    evidence.push({ name: "scheduled-writer", evidenceClass: "ISOLATED_CONTROLLED_WORKER", calls, persisted: true });
    save("od-persistence-controls.json", evidence);
  });
});
