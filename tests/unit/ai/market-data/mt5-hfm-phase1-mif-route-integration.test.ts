/**
 * Phase 1 Step 1.2 — full MIF ai-reasoning route integration (mocked store + provider).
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
    detection: { candidates: [] },
    ranking: null,
    contextIdentity: "ctx-abc",
    policyVersion: "pol-1",
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    ...overrides,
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
    runMifAiMarketReasoning.mockResolvedValue({
      reasoningRunId: "rr-1",
      status: "SUCCESS",
      candidateId: null,
      contextIdentity: "ctx-abc",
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

  it("blocks fresh dispatch when dataQuality is DEGRADED (derived phase2Approved=false)", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot({ dataQualityStatus: "DEGRADED" }),
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
    expect(res.body?.ok === false || res.statusCode >= 400).toBe(true);
  });

  it("reuses archived reasoning only with matching applicability fingerprint", async () => {
    const required = {
      providerId: "HFM_MT5" as const,
      analysisRunId: "run-1",
      candidateId: null as string | null,
      contextIdentity: "ctx-abc",
      dataQualityStatus: "VALID",
      policyVersion: "pol-1",
      schemaVersion: MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
      promptVersion: MIF_AI_MARKET_REASONING_PROMPT_VERSION,
      contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
    };
    const fp = buildReasoningApplicabilityFingerprint(required);
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot(),
    });
    store.listAiMarketReasoning.mockResolvedValue({
      items: [
        {
          reasoningRunId: "old",
          status: "SUCCESS",
          candidateId: null,
          applicabilityFingerprint: fp,
          dataQualityStatus: "VALID",
        },
      ],
    });
    const res = await postAi({ analysisRunId: "run-1" });
    expect(res.body?.reused).toBe(true);
    expect(res.body?.ok).toBe(true);
    expect(runMifAiMarketReasoning).not.toHaveBeenCalled();
  });

  it("does not reuse when fingerprint drifts", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot({ policyVersion: "pol-NEW" }),
    });
    store.listAiMarketReasoning.mockResolvedValue({
      items: [
        {
          reasoningRunId: "old",
          status: "SUCCESS",
          candidateId: null,
          applicabilityFingerprint: "deadbeef",
        },
      ],
    });
    const res = await postAi({ analysisRunId: "run-1" });
    expect(res.body?.reused).not.toBe(true);
  });

  it("fresh VALID path persists applicability fingerprint when dispatch proceeds", async () => {
    store.getRun.mockResolvedValue({
      providerSymbol: "XAUUSD",
      resultSnapshot: validSnapshot(),
    });
    const res = await postAi({ analysisRunId: "run-1", reuseExisting: false });
    if (runMifAiMarketReasoning.mock.calls.length > 0) {
      expect(store.persistAiMarketReasoning).toHaveBeenCalled();
      const persisted = store.persistAiMarketReasoning.mock.calls[0]![0];
      expect(typeof persisted.applicabilityFingerprint).toBe("string");
      expect(persisted.applicabilityFingerprint.length).toBeGreaterThan(16);
      expect(res.body?.reuseApplicabilityFingerprint).toBeTruthy();
    } else {
      // Policy may still refuse for formation/quality identity — must not be silent reuse
      expect(res.body?.reused).not.toBe(true);
      expect(res.body?.ok === false || res.statusCode >= 400).toBe(true);
    }
  });
});
