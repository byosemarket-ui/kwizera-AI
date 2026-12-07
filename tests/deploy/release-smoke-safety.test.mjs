import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

const smoke = fileURLToPath(new URL("../../deploy/release/release-smoke.mjs", import.meta.url));
const sha = "a".repeat(40);
const digest = "b".repeat(64);
const fixtureRoot = path.join(process.cwd(), ".tmp-release-fixtures");
fs.mkdirSync(fixtureRoot, { recursive: true });
const fixtureDir = fs.mkdtempSync(path.join(fixtureRoot, "kwizera-smoke-"));
const stateFile = path.join(fixtureDir, "state.json");
const serverScript = path.join(fixtureDir, "mock-server.mjs");

fs.writeFileSync(serverScript, `
import http from "node:http";
import fs from "node:fs";
const stateFile = process.argv[2];
const readyFile = process.argv[3];
function current() { return JSON.parse(fs.readFileSync(stateFile, "utf8")); }
const server = http.createServer((req, res) => {
  const url = req.url || "/";
  const body = current();
  const send = (payload, type = "application/json") => {
    const text = typeof payload === "string" ? payload : JSON.stringify(payload);
    res.writeHead(200, { "content-type": type });
    res.end(text);
  };
  if (url === "/api/health") return send(body.health);
  if (url.endsWith("/system-master/status")) return send(body.master);
  if (url.endsWith("/broker-engine/status")) return send(body.broker);
  if (url === "/api/forex/automated-trading/status") return send(body.status);
  if (url.endsWith("/quotes/status")) return send(body.quote);
  if (url.endsWith("/opportunity-detection/status")) return send(body.od);
  if (url.endsWith("/deep-technical-intelligence/capability")) return send(body.dti);
  if (url.endsWith("/worker/status")) return send(body.worker);
  if (url.endsWith("/auto-analysis")) return send(body.auto);
  if (url.endsWith("/lifecycle-monitor/status")) return send(body.lifecycle);
  return send(body.html, "text/html");
});
server.listen(0, "127.0.0.1", () => {
  fs.writeFileSync(readyFile, String(server.address().port));
});
`);

function payload(overrides = {}) {
  const base = {
    health: {
      ok: true, runtimeReady: true, status: "healthy", e4PolicyEnforcement: true,
      gatewayRelease: { sha, manifestDigest: digest, pid: 101 },
      coreRelease: { sha, manifestDigest: digest, pid: 202 },
    },
    master: { ok: true, placesOrders: false, acceptsForExecution: false, systemMaster: { masterEnabled: false } },
    broker: { ok: true, placesOrders: false, acceptsForExecution: false, brokerExecution: "DISABLED", executionMasterEnabled: false },
    status: { ok: true, placesOrders: false, acceptsForExecution: false, emergencyEntryLock: true },
    quote: { ok: true, placesOrders: false, acceptsForExecution: false, provider: "HFM_MT5", terminalRunning: true, feedFreshness: "LIVE" },
    od: { ok: true, placesOrders: false, acceptsForExecution: false, providerId: "HFM_MT5" },
    dti: { ok: true, placesOrders: false, acceptsForExecution: false, providerId: "HFM_MT5" },
    worker: { ok: true, placesOrders: false, acceptsForExecution: false, enabled: true },
    auto: { ok: true, placesOrders: false, acceptsForExecution: false, enabled: true },
    lifecycle: { ok: true, placesOrders: false, acceptsForExecution: false, enabled: true },
    html: "<html>KWIZERA AI STUDIO</html>",
  };
  return {
    ...base, ...overrides,
    health: { ...base.health, ...(overrides.health || {}) },
    master: { ...base.master, ...(overrides.master || {}) },
    broker: { ...base.broker, ...(overrides.broker || {}) },
    status: { ...base.status, ...(overrides.status || {}) },
    quote: { ...base.quote, ...(overrides.quote || {}) },
    od: { ...base.od, ...(overrides.od || {}) },
    dti: { ...base.dti, ...(overrides.dti || {}) },
  };
}

let serverProc;
let port;
const readyFile = path.join(fixtureDir, "ready.port");

before(async () => {
  fs.writeFileSync(stateFile, JSON.stringify(payload()));
  serverProc = spawn(process.execPath, [serverScript, stateFile, readyFile], {
    stdio: "ignore", detached: false,
  });
  const deadline = Date.now() + 10000;
  while (!fs.existsSync(readyFile)) {
    if (Date.now() > deadline) throw new Error("mock server failed to start");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  port = Number(fs.readFileSync(readyFile, "utf8"));
  await new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => { socket.end(); resolve(); });
    socket.on("error", reject);
  });
});

after(() => {
  if (serverProc && !serverProc.killed) serverProc.kill("SIGTERM");
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});

function setState(overrides) {
  fs.writeFileSync(stateFile, JSON.stringify(payload(overrides)));
}

function run() {
  return spawnSync(process.execPath, [smoke, sha, digest, "verify"], {
    encoding: "utf8",
    env: {
      ...process.env,
      KWIZERA_ADMIN_API_TOKEN: "fixture-token",
      KWIZERA_RELEASE_SMOKE_BASE: `http://127.0.0.1:${port}`,
      KWIZERA_RELEASE_SMOKE_TIMEOUT_MS: "5000",
    },
  });
}

test("authenticated smoke accepts LIVE quotes and safe trading controls", () => {
  setState({});
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"ready":true/);
});

test("market-closed quotes are accepted when freshness is not LIVE", () => {
  setState({ quote: { feedFreshness: "STALE", marketClosed: true } });
  assert.equal(run().status, 0);
});

test("unexpected stale quotes without marketClosed are rejected on verify", () => {
  setState({ quote: { feedFreshness: "STALE", marketClosed: false } });
  assert.notEqual(run().status, 0);
});

test("capture mode accepts STALE quotes when the HFM terminal is running", () => {
  setState({ quote: { feedFreshness: "STALE", marketClosed: false } });
  const baseline = path.join(fixtureDir, "workers.json");
  const result = spawnSync(process.execPath, [smoke, "", "", "capture", baseline], {
    encoding: "utf8",
    env: {
      ...process.env,
      KWIZERA_ADMIN_API_TOKEN: "fixture-token",
      KWIZERA_RELEASE_SMOKE_BASE: `http://127.0.0.1:${port}`,
      KWIZERA_RELEASE_SMOKE_TIMEOUT_MS: "5000",
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(baseline), true);
});

for (const [label, overrides] of [
  ["incorrect provider identity", { quote: { provider: "FXCM" } }],
  ["E4 mismatch", { health: { e4PolicyEnforcement: false } }],
  ["System Master mismatch", { master: { systemMaster: { masterEnabled: true } } }],
  ["Execution Master mismatch", { broker: { executionMasterEnabled: true } }],
  ["Emergency lock mismatch", { status: { emergencyEntryLock: false } }],
  ["Broker execution mismatch", { broker: { brokerExecution: "ENABLED" } }],
  ["placesOrders mismatch", { master: { placesOrders: true } }],
  ["acceptsForExecution mismatch", { broker: { acceptsForExecution: true } }],
  ["gateway identity mismatch", { health: { gatewayRelease: { sha: "c".repeat(40), manifestDigest: digest, pid: 101 } } }],
  ["core identity mismatch", { health: { coreRelease: { sha, manifestDigest: "d".repeat(64), pid: 202 } } }],
]) {
  test(label + " is rejected", () => {
    setState(overrides);
    assert.notEqual(run().status, 0, label);
  });
}

test("fixture smoke module path resolves", () => {
  assert.equal(path.basename(smoke), "release-smoke.mjs");
});
