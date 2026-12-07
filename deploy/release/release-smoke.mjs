import fs from "node:fs";

const [sha, manifestDigest, mode = "verify", baselineFile] = process.argv.slice(2);
const token = process.env.KWIZERA_ADMIN_API_TOKEN;
if (!token) throw Error("Missing admin credential for release verification");
const baseUrl = process.env.KWIZERA_RELEASE_SMOKE_BASE || "http://127.0.0.1:5173";
const hfm = "/api/forex/providers/mt5-hfm";
const trading = "/api/forex/automated-trading";
async function read(route, html = false) {
  const response = await fetch(baseUrl + route, {
    headers: { "x-kwizera-admin-token": token }, redirect: "error",
    signal: AbortSignal.timeout(Number(process.env.KWIZERA_RELEASE_SMOKE_TIMEOUT_MS || 8000)),
  });
  if (!response.ok) throw Error(route + " HTTP " + response.status);
  return html ? response.text() : response.json();
}
function assert(condition, label) {
  if (!condition) throw Error("Release smoke: " + label);
}
const health = await read("/api/health");
assert(health.ok === true && health.runtimeReady === true && health.status === "healthy", "gateway/Core readiness");
if (mode === "verify") {
  for (const identity of [health.gatewayRelease, health.coreRelease]) {
    assert(identity?.sha === sha && identity?.manifestDigest === manifestDigest &&
      Number.isInteger(identity?.pid), "boot release identity");
  }
  assert(health.gatewayRelease.pid !== health.coreRelease.pid, "distinct Gateway and Core");
  assert(health.e4PolicyEnforcement === true, "boot E4");
}
const [master, broker, status, quote, od, dti, worker, auto, lifecycle] = await Promise.all([
  read(trading + "/system-master/status"), read(trading + "/broker-engine/status"),
  read(trading + "/status"), read(hfm + "/quotes/status"),
  read(hfm + "/mif/opportunity-detection/status"), read(hfm + "/mif/deep-technical-intelligence/capability"),
  read(hfm + "/mif/worker/status"), read(hfm + "/analysis/auto-analysis"), read(hfm + "/mif/lifecycle-monitor/status"),
]);
function values(object, key) {
  if (!object || typeof object !== "object") return [];
  return Object.entries(object).flatMap(([name, value]) => name === key ? [value] : values(value, key));
}
for (const body of [master, broker, quote, od, dti, worker, auto, lifecycle]) {
  assert(body.ok === true && body.placesOrders === false && body.acceptsForExecution === false, "read-only status flags");
}
assert(master.systemMaster?.masterEnabled === false, "System Master");
assert(values(broker, "executionMasterEnabled").includes(false) && !values(broker, "executionMasterEnabled").includes(true), "Execution Master");
assert(values(status, "emergencyEntryLock").includes(true) && !values(status, "emergencyEntryLock").includes(false), "emergency entry lock");
assert(values(broker, "brokerExecution").includes("DISABLED"), "broker execution");
assert(quote.provider === "HFM_MT5" && quote.terminalRunning === true, "HFM terminal and quote provider");
// Capture only needs proven HFM connectivity; activation verify still requires LIVE or marketClosed.
if (mode === "capture") {
  assert(quote.feedFreshness === "LIVE" || quote.feedFreshness === "STALE" || quote.marketClosed === true,
    "HFM quote connectivity during capture");
} else {
  assert(quote.feedFreshness === "LIVE" || quote.marketClosed === true, "HFM quote freshness or confirmed market closure");
}
assert(od.providerId === "HFM_MT5" && dti.providerId === "HFM_MT5", "HFM analytical provider");
const workerState = [worker, auto, lifecycle].map((body) => values(body, "enabled"));
if (baselineFile) {
  if (mode === "capture") fs.writeFileSync(baselineFile, JSON.stringify(workerState), { flag: "wx", mode: 0o600 });
  else assert(JSON.stringify(workerState) === fs.readFileSync(baselineFile, "utf8"), "worker configuration changed");
}
for (const route of ["/", "/desktop/", "/forex", "/forex/automated-trading/hfm/charts"]) {
  const html = await read(route, true);
  assert(/KWIZERA AI STUDIO/i.test(html) && !/Dev Dashboard/i.test(html), route);
}
console.log(JSON.stringify({ mode, sha: mode === "verify" ? sha : null, ready: true,
  gatewayPid: health.gatewayRelease?.pid, corePid: health.coreRelease?.pid, feedFreshness: quote.feedFreshness }));
