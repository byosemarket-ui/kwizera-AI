import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { handleMt5HfmMifApi } from "../../../../dev/server/mt5-hfm-mif-api.js";

const live = vi.hoisted(() => vi.fn());
vi.mock("../../../../ai/market-data/mt5-hfm/mif/index.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/mif/index.js")>(),
  runMifHfmOpportunityPipelineLive: live,
}));

const token = "od-route-test-only";
afterEach(() => { vi.unstubAllEnvs(); });

async function post(options: object, authenticated = true) {
  const url = new URL("http://localhost/api/forex/providers/mt5-hfm/mif/opportunity-detection");
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({
    symbol: "EURUSD", requestId: "client-1", timeframes: ["H1"], ...options,
  }))]), { method: "POST", headers: authenticated ? { "x-kwizera-admin-token": token } : {},
    socket: { remoteAddress: "127.0.0.1" }, url: url.pathname });
  const send = vi.fn();
  await handleMt5HfmMifApi(req as never, {} as never, url, send);
  return send.mock.calls[0]!;
}

it("routes OD verification without persistence and retains the actual gate and trace", async () => {
  vi.stubEnv("KWIZERA_ADMIN_AUTH_MODE", "require-admin-token");
  vi.stubEnv("KWIZERA_ADMIN_API_TOKEN", token);
  expect((await post({ persist: false }, false))[1]).toBe(403);
  expect(live).not.toHaveBeenCalled();
  const wire = { decision: "ALLOW", enforcementActive: true };
  live.mockResolvedValue({
    requestId: "client-1", providerSymbol: "EURUSD", primaryTimeframe: "H1",
    analysisStatus: "OK_EMPTY_CANDIDATES", dataQualityStatus: "VALID",
    candidateCount: 0, persistence: null, e4Policy: wire, analysisTrace: { assessmentId: "od:1" },
  });
  const [, status, body] = await post({ persist: false });
  expect(live).toHaveBeenCalledWith(expect.objectContaining({ persist: false, requestId: "client-1" }));
  expect(status).toBe(200);
  expect(body).toMatchObject({
    persisted: false, requestId: "client-1", traceId: expect.any(String),
    analysisTrace: { assessmentId: "od:1" }, e4Policy: wire,
    placesOrders: false, acceptsForExecution: false, mutatesBroker: false,
  });
  expect(body.traceId).not.toBe(body.requestId);
  expect((await post({ persist: "false" }))[1]).toBe(400);
  expect(live).toHaveBeenCalledTimes(1);
  await post({});
  expect(live).toHaveBeenLastCalledWith(expect.objectContaining({ persist: false }));
  await post({ persist: true });
  expect(live).toHaveBeenLastCalledWith(expect.objectContaining({ persist: true }));
});
