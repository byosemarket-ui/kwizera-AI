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

  it("F-005/F-006: NOT_EVALUATED + E4 denied copies attribution without inventing Phase 2 denial", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "FAILED_VALIDATION",
          e4PolicyDenied: true,
          odOutcomeCode: "REFUSED_E4_POLICY",
          phase2GateDecision: "NOT_EVALUATED",
          odGateAttribution: {
            phase2GateDecision: "NOT_EVALUATED",
            e4PolicyDenied: true,
            simultaneousDenial: false,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          errors: ["Engine 4E denied"],
          warnings: ["E4_POLICY_DENIED"],
          requestId: "req-e4-ne",
          persistence: { persisted: false, runId: null, candidateIds: [], created: false },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastOdOutcomeCode).toBe("REFUSED_E4_POLICY");
    expect(after.lastPhase2GateDecision).toBe("NOT_EVALUATED");
    expect(after.lastOdGateAttribution).toEqual({
      phase2GateDecision: "NOT_EVALUATED",
      e4PolicyDenied: true,
      simultaneousDenial: false,
      primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
    });
  });

  it("F-005/F-006: ALLOWED + E4 denied keeps Phase 2 ALLOWED", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "FAILED_VALIDATION",
          e4PolicyDenied: true,
          odOutcomeCode: "REFUSED_E4_POLICY",
          phase2GateDecision: "ALLOWED",
          odGateAttribution: {
            phase2GateDecision: "ALLOWED",
            e4PolicyDenied: true,
            simultaneousDenial: false,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          errors: ["denied"],
          warnings: ["E4_POLICY_DENIED"],
          requestId: "req-e4-allowed",
          persistence: { persisted: false, runId: null, candidateIds: [], created: false },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastOdOutcomeCode).toBe("REFUSED_E4_POLICY");
    expect(after.lastPhase2GateDecision).toBe("ALLOWED");
    expect(after.lastOdGateAttribution?.e4PolicyDenied).toBe(true);
    expect(after.lastOdGateAttribution?.simultaneousDenial).toBe(false);
  });

  it("F-005/F-006: DENIED + E4 allowed → REFUSED_PHASE2 with e4 false", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "FAILED_VALIDATION",
          e4PolicyDenied: false,
          odOutcomeCode: "REFUSED_PHASE2",
          phase2GateDecision: "DENIED",
          odGateAttribution: {
            phase2GateDecision: "DENIED",
            e4PolicyDenied: false,
            simultaneousDenial: false,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          errors: [],
          warnings: [],
          requestId: "req-p2",
          dataQualityStatus: "BLOCKED",
          candidateCount: 0,
          persistence: { persisted: false, runId: null, candidateIds: [], created: false },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastOdOutcomeCode).toBe("REFUSED_PHASE2");
    expect(after.lastPhase2GateDecision).toBe("DENIED");
    expect(after.lastOdGateAttribution?.e4PolicyDenied).toBe(false);
    expect(after.lastOdGateAttribution?.simultaneousDenial).toBe(false);
  });

  it("F-005/F-006: DENIED + E4 denied preserves simultaneousDenial", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "FAILED_VALIDATION",
          e4PolicyDenied: true,
          odOutcomeCode: "REFUSED_PHASE2",
          phase2GateDecision: "DENIED",
          odGateAttribution: {
            phase2GateDecision: "DENIED",
            e4PolicyDenied: true,
            simultaneousDenial: true,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          errors: ["denied"],
          warnings: ["E4_POLICY_DENIED"],
          requestId: "req-both",
          persistence: { persisted: false, runId: null, candidateIds: [], created: false },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastOdOutcomeCode).toBe("REFUSED_PHASE2");
    expect(after.lastPhase2GateDecision).toBe("DENIED");
    expect(after.lastOdGateAttribution?.e4PolicyDenied).toBe(true);
    expect(after.lastOdGateAttribution?.simultaneousDenial).toBe(true);
  });

  it("F-005/F-006: no completed tick keeps attribution null", async () => {
    const enabled = await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    expect(enabled.lastPhase2GateDecision).toBeNull();
    expect(enabled.lastOdGateAttribution).toBeNull();
    expect(enabled.lastOdOutcomeCode).toBeNull();
    expect(enabled.placesOrders).toBe(false);
    expect(enabled.acceptsForExecution).toBe(false);
    expect(enabled.analyticalConfidenceIsNotWinProbability).toBe(true);
  });

  it("F-005/F-006: persists attribution and restores exact values after bootstrap", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "OK_EMPTY_CANDIDATES",
          e4PolicyDenied: false,
          odOutcomeCode: "EMPTY_QUALITY_WARNING",
          phase2GateDecision: "NOT_EVALUATED",
          odGateAttribution: {
            phase2GateDecision: "NOT_EVALUATED",
            e4PolicyDenied: false,
            simultaneousDenial: false,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          dataQualityStatus: "WARNING",
          candidateCount: 0,
          errors: [],
          warnings: [],
          requestId: "req-warn",
          persistence: { persisted: true, runId: "run-warn", candidateIds: [], created: true },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastOdOutcomeCode).toBe("EMPTY_QUALITY_WARNING");
    expect(after.lastPhase2GateDecision).toBe("NOT_EVALUATED");
    expect(after.lastRunId).toBe("run-warn");

    const filePath = resolveMifOdWorkerConfigPath(tmp);
    const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;
    expect(raw.lastOdOutcomeCode).toBe("EMPTY_QUALITY_WARNING");
    expect(raw.lastPhase2GateDecision).toBe("NOT_EVALUATED");
    expect(raw.lastOdGateAttribution).toEqual({
      phase2GateDecision: "NOT_EVALUATED",
      e4PolicyDenied: false,
      simultaneousDenial: false,
      primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
    });

    __resetMifOdWorkerForTests();
    __setMifOdWorkerStorageRootForTests(tmp);
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
    });
    const restored = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(restored.lastOdOutcomeCode).toBe("EMPTY_QUALITY_WARNING");
    expect(restored.lastPhase2GateDecision).toBe("NOT_EVALUATED");
    expect(restored.lastOdGateAttribution).toEqual({
      phase2GateDecision: "NOT_EVALUATED",
      e4PolicyDenied: false,
      simultaneousDenial: false,
      primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
    });
    expect(restored.lastRunId).toBe("run-warn");
  });

  it("F-005/F-006: older persisted files without attribution restore as null", async () => {
    const filePath = resolveMifOdWorkerConfigPath(tmp);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        enabled: false,
        symbol: "XAUUSD",
        intervalMs: 120_000,
        lastStartedAt: null,
        lastCompletedAt: "2026-12-02T00:00:00.000Z",
        lastStatus: "OK_EMPTY_CANDIDATES",
        lastError: null,
        lastRunId: "legacy-run",
        lastOdOutcomeCode: "EMPTY_NO_SETUP",
        recoveryStatus: "DISABLED",
        updatedAt: "2026-12-02T00:00:00.000Z",
      }),
      "utf8",
    );
    const boot = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(boot.lastOdOutcomeCode).toBe("EMPTY_NO_SETUP");
    expect(boot.lastPhase2GateDecision).toBeNull();
    expect(boot.lastOdGateAttribution).toBeNull();
    expect(boot.lastRunId).toBe("legacy-run");
  });

  it("F-005/F-006: invalid persisted Phase 2 / attribution normalize to null (never DENIED)", async () => {
    const filePath = resolveMifOdWorkerConfigPath(tmp);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(
      filePath,
      JSON.stringify({
        version: 1,
        enabled: false,
        symbol: "XAUUSD",
        intervalMs: 120_000,
        lastStartedAt: null,
        lastCompletedAt: null,
        lastStatus: null,
        lastError: null,
        lastRunId: null,
        lastOdOutcomeCode: "EMPTY_NO_SETUP",
        lastPhase2GateDecision: "PHASE_2_TEXT_INFERENCE",
        lastOdGateAttribution: {
          phase2GateDecision: "DENIED",
          e4PolicyDenied: "yes",
          simultaneousDenial: 1,
          primaryOutcomePrecedence: "invented",
        },
        recoveryStatus: "DISABLED",
        updatedAt: "2026-12-02T00:00:00.000Z",
      }),
      "utf8",
    );
    const boot = await bootstrapMifOdWorker({ storageRoot: tmp });
    expect(boot.lastPhase2GateDecision).toBeNull();
    expect(boot.lastOdGateAttribution).toBeNull();
    expect(boot.lastPhase2GateDecision).not.toBe("DENIED");
  });

  it("F-005/F-006: worker exception clears attribution and sets WORKER_FAILED", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () =>
        ({
          analysisStatus: "OK_EMPTY_CANDIDATES",
          e4PolicyDenied: false,
          odOutcomeCode: "EMPTY_NO_SETUP",
          phase2GateDecision: "ALLOWED",
          odGateAttribution: {
            phase2GateDecision: "ALLOWED",
            e4PolicyDenied: false,
            simultaneousDenial: false,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          dataQualityStatus: "VALID",
          candidateCount: 0,
          errors: [],
          warnings: [],
          requestId: "req-ok",
          persistence: { persisted: true, runId: "run-ok", candidateIds: [], created: true },
        }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const ok = await __tickMifOdWorkerForTests();
    expect(ok.lastPhase2GateDecision).toBe("ALLOWED");
    expect(ok.lastOdGateAttribution).not.toBeNull();

    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () => {
        throw new Error("pipeline boom");
      },
    });
    const failed = await __tickMifOdWorkerForTests();
    expect(failed.lastOdOutcomeCode).toBe("WORKER_FAILED");
    expect(failed.lastPhase2GateDecision).toBeNull();
    expect(failed.lastOdGateAttribution).toBeNull();
    expect(failed.lastStatus).toBe("FAILED");
  });

  it("F-005/F-006: getMifOdWorkerStatus is read-only and does not invoke pipeline", async () => {
    let pipelineCalls = 0;
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () => {
        pipelineCalls += 1;
        return {
          analysisStatus: "OK_EMPTY_CANDIDATES",
          e4PolicyDenied: false,
          odOutcomeCode: "EMPTY_NO_SETUP",
          phase2GateDecision: "NOT_EVALUATED",
          odGateAttribution: {
            phase2GateDecision: "NOT_EVALUATED",
            e4PolicyDenied: false,
            simultaneousDenial: false,
            primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
          },
          dataQualityStatus: "VALID",
          candidateCount: 0,
          errors: [],
          warnings: [],
          requestId: "req-ro",
          persistence: { persisted: false, runId: null, candidateIds: [], created: false },
        } as never;
      },
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const before = getMifOdWorkerStatus();
    expect(before.lastPhase2GateDecision).toBeNull();
    expect(pipelineCalls).toBe(0);
    const again = getMifOdWorkerStatus();
    expect(again.enabled).toBe(true);
    expect(again.placesOrders).toBe(false);
    expect(again.acceptsForExecution).toBe(false);
    expect(again.analyticalConfidenceIsNotWinProbability).toBe(true);
    expect(pipelineCalls).toBe(0);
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
