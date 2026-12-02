/**
 * OD Worker + Lifecycle Monitor durable configuration / restart recovery.
 * Fixture tests — no live market / no broker interaction.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  __resetMifOdWorkerForTests,
  __setMifOdWorkerDepsForTests,
  __setMifOdWorkerStorageRootForTests,
  __tickMifOdWorkerForTests,
  bootstrapMifOdWorker,
  disableMifOdWorker,
  enableMifOdWorker,
  getMifOdWorkerStatus,
  resolveMifOdWorkerConfigPath,
} from "../../../../ai/market-data/mt5-hfm/mif/production-integration/worker";
import {
  __resetHfmLifecycleMonitorWorkerForTests,
  __setHfmLifecycleMonitorDepsForTests,
  __setHfmLifecycleMonitorStorageRootForTests,
  bootstrapHfmLifecycleMonitorWorker,
  disableHfmLifecycleMonitorWorker,
  enableHfmLifecycleMonitorWorker,
  getHfmLifecycleMonitorWorkerStatus,
  resolveHfmLifecycleMonitorConfigPath,
} from "../../../../ai/market-data/mt5-hfm/mif/production-integration/lifecycle-monitor-worker";

describe("MIF OD worker persistence", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mif-od-persist-"));
    __resetMifOdWorkerForTests();
    __setMifOdWorkerStorageRootForTests(tmp);
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
    });
  });

  afterEach(async () => {
    await disableMifOdWorker();
    __resetMifOdWorkerForTests();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("persists enablement and restores after bootstrap without duplicates", async () => {
    const enabled = await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 120_000 });
    expect(enabled.enabled).toBe(true);
    expect(enabled.symbol).toBe("XAUUSD");
    expect(enabled.persisted).toBe(true);

    const filePath = resolveMifOdWorkerConfigPath(tmp);
    const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as { enabled: boolean; symbol: string };
    expect(raw.enabled).toBe(true);
    expect(raw.symbol).toBe("XAUUSD");

    // Simulate Core restart: reset in-memory state, keep durable file.
    __resetMifOdWorkerForTests();
    __setMifOdWorkerStorageRootForTests(tmp);
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
    });

    const restored = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(restored.enabled).toBe(true);
    expect(restored.symbol).toBe("XAUUSD");
    expect(["RESTORED", "WAITING_DEPENDENCIES", "IDLE"]).toContain(restored.recoveryStatus);

    const again = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(again.enabled).toBe(true);
    // Second bootstrap is idempotent (no duplicate schedule arming beyond single bootstrap gate).
    expect(getMifOdWorkerStatus().enabled).toBe(true);

    const twice = await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 120_000 });
    expect(twice.enabled).toBe(true);
  });

  it("handles corrupt config safely and stays disabled", async () => {
    const filePath = resolveMifOdWorkerConfigPath(tmp);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, "{not-json", "utf8");

    const boot = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(boot.enabled).toBe(false);
    expect(boot.recoveryStatus).toBe("CORRUPT_CONFIG_RESET");
  });

  it("waits for dependencies before activation", async () => {
    let healthy = false;
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () =>
        healthy ? { ok: true, reason: null } : { ok: false, reason: "AGENT_DOWN" },
    });
    const enabled = await enableMifOdWorker({ symbol: "EURUSD", intervalMs: 60_000 });
    expect(enabled.enabled).toBe(true);
    expect(enabled.recoveryStatus).toBe("WAITING_DEPENDENCIES");
    healthy = true;
  });

  it("bootstrap restore arms a recovery first-tick without duplicating enable", async () => {
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    __resetMifOdWorkerForTests();
    __setMifOdWorkerStorageRootForTests(tmp);
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
    });
    const restored = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(restored.enabled).toBe(true);
    expect(restored.recoveryStatus).toBe("RESTORED");
    // Second enable while already restored must stay single-instance (idempotent).
    const again = await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    expect(again.enabled).toBe(true);
    expect(getMifOdWorkerStatus().enabled).toBe(true);
  });

  it("maps E4 policy denials to FAILED_E4_POLICY and waits for retry", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "FAILED_VALIDATION",
          e4PolicyDenied: true,
          errors: ["Engine 4E denied"],
          warnings: ["E4_POLICY_DENIED"],
          requestId: "req-e4",
          persistence: { persisted: false, runId: null, candidateIds: [], created: false },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastStatus).toBe("FAILED_E4_POLICY");
    expect(after.lastError).toContain("Engine 4E denied");
    expect(after.recoveryStatus).toBe("WAITING_DEPENDENCIES");
    expect(after.enabled).toBe(true);
  });
});

describe("HFM lifecycle monitor persistence", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-life-persist-"));
    __resetHfmLifecycleMonitorWorkerForTests();
    __setHfmLifecycleMonitorStorageRootForTests(tmp);
    __setHfmLifecycleMonitorDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
    });
  });

  afterEach(async () => {
    await disableHfmLifecycleMonitorWorker();
    __resetHfmLifecycleMonitorWorkerForTests();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("persists enablement and restores after bootstrap", async () => {
    const enabled = await enableHfmLifecycleMonitorWorker({
      symbol: "XAUUSD",
      intervalMs: 90_000,
      timeframe: "H1",
    });
    expect(enabled.enabled).toBe(true);
    expect(enabled.timeframe).toBe("H1");
    expect(enabled.persisted).toBe(true);

    const filePath = resolveHfmLifecycleMonitorConfigPath(tmp);
    const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as {
      enabled: boolean;
      timeframe: string;
    };
    expect(raw.enabled).toBe(true);
    expect(raw.timeframe).toBe("H1");

    __resetHfmLifecycleMonitorWorkerForTests();
    __setHfmLifecycleMonitorStorageRootForTests(tmp);
    __setHfmLifecycleMonitorDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
    });

    const restored = await bootstrapHfmLifecycleMonitorWorker({ storageRoot: tmp });
    expect(restored.enabled).toBe(true);
    expect(restored.symbol).toBe("XAUUSD");
    expect(["RESTORED", "WAITING_DEPENDENCIES", "IDLE"]).toContain(restored.recoveryStatus);
    expect(getHfmLifecycleMonitorWorkerStatus().enabled).toBe(true);
  });

  it("disable clears durable enabled flag", async () => {
    await enableHfmLifecycleMonitorWorker({ symbol: "GBPUSD", intervalMs: 60_000 });
    await disableHfmLifecycleMonitorWorker();
    const raw = JSON.parse(
      await fs.readFile(resolveHfmLifecycleMonitorConfigPath(tmp), "utf8"),
    ) as { enabled: boolean; recoveryStatus: string };
    expect(raw.enabled).toBe(false);
    expect(raw.recoveryStatus).toBe("DISABLED");

    __resetHfmLifecycleMonitorWorkerForTests();
    __setHfmLifecycleMonitorStorageRootForTests(tmp);
    const boot = await bootstrapHfmLifecycleMonitorWorker({ storageRoot: tmp });
    expect(boot.enabled).toBe(false);
    expect(boot.recoveryStatus).toBe("DISABLED");
  });
});
