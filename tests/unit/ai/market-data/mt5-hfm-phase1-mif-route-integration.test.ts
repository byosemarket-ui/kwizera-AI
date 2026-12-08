/**
 * Phase 1 Step 1.2 — MIF ai-reasoning route: deterministic dispatch / refuse / reuse.
 * Engine is mocked here for route-gate coverage; production-equivalent engine+provider
 * serialization lives in mt5-hfm-phase1-mif-engine-wire.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";

const store = {
  getRun: vi.fn(),
  getRankingRun: vi.fn(),
  listProbabilityAssessments: vi.fn(),
  getEvidenceIntelligence: vi.fn(),
  listAiMarketReasoning: vi.fn(),
  persistAiMarketReasoning: vi.fn(),
  getAiMarketReasoning: vi.fn(),
};

const runMifAiMarketReasoning = vi.fn();

vi.mock("../../../../ai/market-data/mt5-hfm/mif/production-integration/persistence/storage.js", () => ({
  getMifOpportunityStorage: () => store,
}));

vi.mock("../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js", () => ({
  runMifAiMarketReasoning: (...args: unknown[]) => runMifAiMarketReasoning(...args),
}));

import { handleMt5HfmMifApi } from "../../../../dev/server/mt5-hfm-mif-api.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { buildReasoningApplicabilityFingerprint } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/reuse-applicability.js";
import {
  MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
  MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
  MIF_AI_MARKET_REASONING_PROMPT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/contracts.js";

const ADMIN_TOKEN = "phase1-test-admin-token";

function mockReq(method: string, url: string, body?: unknown): IncomingMessage {
  const payload = body !== undefined ? JSON.stringify(body) : "";
  const req = Readable.from([payload]) as IncomingMessage & {
    method: string;
    url: string;
    headers: Record<string, string>;
    socket: { remoteAddress: string };
  };
  req.method = method;
  req.url = url;
  req.headers = {
    "content-type": "application/json",
    authorization: `Bearer ${ADMIN_TOKEN}`,
    "x-kwizera-admin-token": ADMIN_TOKEN,
  };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function mockRes(): ServerResponse & { statusCode: number; body: any } {
  return {
    statusCode: 200,
    body: null as any,
    setHeader() {},
    end() {},
    writeHead(code: number) {
      this.statusCode = code;
      return this;
    },
  } as any;
}

function sendJson(res: any, code: number, body: unknown) {
  res.statusCode = code;
  res.body = body;
}

/** Minimal production-shaped snapshot. Approval evidence is additive and explicit. */
function validSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    dataQualityStatus: "VALID",
    processingTimestamp: new Date().toISOString(),
    requestId: "run-1",
    primaryTimeframe: "H1",
    analysisStatus: "COMPLETED",
    mtfRelation: null,
    timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 64 }],
    candleLifecycle: "closed",
    evidenceRefs: [
      {
        evidenceId: "e1",
        family: "MARKET_STRUCTURE",
        presence: "PRESENT",
        qualityStatus: "VALID",
        candleState: "CLOSED",
        notes: "ok",
      },
    ],
    detection: {
      candidates: [
        {
          candidateId: "cand-1",
          strategyId: "s1",
          direction: "BUY",
          status: "ACTIVE",
          notes: [],
        },
      ],
    },
    ranking: null,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    // Explicit Phase 2 approval evidence (VALID alone is insufficient per Engine 4).
    approvedForAiReasoning: true,
    phase2Quality: {
      status: "VALID",
      approvedForAiReasoning: true,
      errors: [],
      warnings: [],
      policyNote: "explicit phase2 approval for openai",
    },
    ...overrides,
  };
}

function applicabilityFor(snapshot: ReturnType<typeof validSnapshot>, analysisRunId = "run-1") {
  const ctx = buildMifAiReasoningContext({ result: snapshot as any });
  return {
    providerId: "HFM_MT5" as const,
    analysisRunId,
    candidateId: null as string | null,
    contextIdentity: ctx.contextIdentity,
    dataQualityStatus: snapshot.dataQualityStatus as string,
    policyVersion: null as string | null,
    schemaVersion: MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
    promptVersion: MIF_AI_MARKET_REASONING_PROMPT_VERSION,
    contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
  };
}

async function postAi(body: Record<string, unknown>) {
  const req = mockReq("POST", "/api/forex/providers/mt5-hfm/mif/ai-reasoning", body);
  const res = mockRes();
  const url = new URL("http://local/api/forex/providers/mt5-hfm/mif/ai-reasoning");
  await handleMt5HfmMifApi(req, res, url, sendJson);
  return res;
}

describe("MIF ai-reasoning route integration (P01-F007)", () => {
  const prevMode = process.env.KWIZERA_ADMIN_AUTH_MODE;
  const prevToken = process.env.KWIZERA_ADMIN_API_TOKEN;
  const prevE4 = process.env.KWIZERA_E4_POLICY_ENFORCEMENT;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.KWIZERA_ADMIN_AUTH_MODE = "require-admin-token";
    process.env.KWIZERA_ADMIN_API_TOKEN = ADMIN_TOKEN;
    process.env.KWIZERA_E4_POLICY_ENFORCEMENT = "1";
    store.listAiMarketReasoning.mockResolvedValue({ items: [] });
    store.getRankingRun.mockResolvedValue(null);
    store.listProbabilityAssessments.mockResolvedValue({ items: [] });
    store.persistAiMarketReasoning.mockResolvedValue(undefined);
    runMifAiMarketReasoning.mockImplementation(async (input: { result: any }) => {
      const ctx = buildMifAiReasoningContext({ result: input.result });
      return {
        reasoningRunId: "rr-1",
        status: "SUCCESS",
        candidateId: null,
        contextIdentity: ctx.contextIdentity,
        doesNotApproveAiReasoning: true,
      };
    });
  });

  afterEach(() => {
    if (prevMode === undefined) delete process.env.KWIZERA_ADMIN_AUTH_MODE;
    else process.env.KWIZERA_ADMIN_AUTH_MODE = prevMode;
    if (prevToken === undefined) delete process.env.KWIZERA_ADMIN_API_TOKEN;
    else process.env.KWIZERA_ADMIN_API_TOKEN = prevToken;
    if (prevE4 === undefined) delete process.env.KWIZERA_E4_POLICY_ENFORCEMENT;
    else process.env.KWIZERA_E4_POLICY_ENFORCEMENT = prevE4;
  });

  it("rejects contradictory provider labels at the route", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot({ providerId: "HFM_MT5" }),
    });
    const res = await postAi({ analysisRunId: "run-1", providerId: "FXCM" });
    expect(res.body?.ok).toBe(false);
    expect(res.body?.error?.code).toBe("PROVIDER_CONFLICT");
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
  });

  it("rejects missing provider identity", async () => {
    const snap = validSnapshot();
    delete (snap as any).providerId;
    store.getRun.mockResolvedValue({ providerSymbol: "XAUUSD", resultSnapshot: snap });
    const res = await postAi({ analysisRunId: "run-1" });
    expect(res.body?.ok).toBe(false);
    expect(["PROVIDER_MISSING", "PROVIDER_CONFLICT"]).toContain(res.body?.error?.code);
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
  });

  it("eligible VALID + explicit Phase2 approval dispatches exactly once", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot(),
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    expect(runMifAiMarketReasoning).toHaveBeenCalledTimes(1);
    expect(store.persistAiMarketReasoning).toHaveBeenCalledTimes(1);
    expect(res.body?.ok).toBe(true);
    expect(res.body?.reused).toBe(false);
    const persisted = store.persistAiMarketReasoning.mock.calls[0]![0];
    expect(typeof persisted.applicabilityFingerprint).toBe("string");
    expect(persisted.applicabilityFingerprint.length).toBeGreaterThan(16);
    expect(typeof persisted.contextIdentity).toBe("string");
    expect(persisted.contextIdentity.length).toBeGreaterThan(16);
  });

  it("VALID without separate approval evidence must not dispatch", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot({
        approvedForAiReasoning: undefined,
        phase2Quality: undefined,
        dataQuality: undefined,
      }),
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
    expect(res.body?.ok === false || res.statusCode >= 400).toBe(true);
  });

  it("DEGRADED quality must not dispatch", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot({
        dataQualityStatus: "DEGRADED",
        approvedForAiReasoning: true,
        phase2Quality: { status: "VALID", approvedForAiReasoning: true },
      }),
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
    expect(res.body?.ok === false || res.statusCode >= 400).toBe(true);
  });

  it("explicit approvedForAiReasoning=false blocks under enforcement", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot({
        approvedForAiReasoning: false,
        phase2Quality: { status: "VALID", approvedForAiReasoning: false },
      }),
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
    expect(res.body?.ok === false || res.statusCode >= 400).toBe(true);
  });

  it("reuses archived reasoning only with matching production context fingerprint", async () => {
    const snap = validSnapshot();
    const required = applicabilityFor(snap);
    const fp = buildReasoningApplicabilityFingerprint(required);
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: snap,
    });
    store.listAiMarketReasoning.mockResolvedValue({
      items: [
        {
          reasoningRunId: "old",
          status: "SUCCESS",
          candidateId: null,
          contextIdentity: required.contextIdentity,
          applicabilityFingerprint: fp,
          dataQualityStatus: "VALID",
          promptVersion: MIF_AI_MARKET_REASONING_PROMPT_VERSION,
          contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
          schemaVersion: MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
        },
      ],
    });
    const res = await postAi({ analysisRunId: "run-1" });
    expect(res.body?.reused).toBe(true);
    expect(res.body?.ok).toBe(true);
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
  });

  it("does not reuse when evidence/context fingerprint drifts", async () => {
    const snap = validSnapshot({
      evidenceRefs: [
        {
          evidenceId: "e-changed",
          family: "MARKET_STRUCTURE",
          presence: "PRESENT",
          qualityStatus: "VALID",
          candleState: "CLOSED",
          notes: "changed",
        },
      ],
    });
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: snap,
    });
    store.listAiMarketReasoning.mockResolvedValue({
      items: [
        {
          reasoningRunId: "old",
          status: "SUCCESS",
          candidateId: null,
          applicabilityFingerprint: "deadbeef",
          contextIdentity: "stale-ctx",
        },
      ],
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    // Fresh path after failed reuse: with approval, should dispatch once.
    expect(res.body?.reused).not.toBe(true);
    expect(runMifAiMarketReasoning).toHaveBeenCalledTimes(1);
  });

  it("persisted fingerprint matches subsequent reuse", async () => {
    const snap = validSnapshot();
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: snap,
    });
    const first = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    expect(runMifAiMarketReasoning).toHaveBeenCalledTimes(1);
    const persisted = store.persistAiMarketReasoning.mock.calls[0]![0];
    expect(first.body?.reuseApplicabilityFingerprint).toBe(persisted.applicabilityFingerprint);

    runMifAiMarketReasoning.mockClear();
    store.listAiMarketReasoning.mockResolvedValue({ items: [persisted] });
    const second = await postAi({ analysisRunId: "run-1" });
    expect(second.body?.reused).toBe(true);
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
  });
});
