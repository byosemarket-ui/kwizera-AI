import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const linux = process.platform === "linux";
const tools = fileURLToPath(new URL("../../deploy/release/", import.meta.url));
const transaction = path.join(tools, "release-transaction");
const skip = !linux ? { skip: "release transaction fixtures require Linux" } : {};

function shaOf(content) {
  return createHash("sha256").update(content).digest("hex");
}

function write(file, content, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode });
}

function latest(state, id) {
  const file = path.join(state, "attempts", id + "-latest.json");
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function pointer(root) {
  const current = path.join(root, "current");
  if (!fs.existsSync(current)) return null;
  return fs.realpathSync(current);
}

function authorize(state, sha, run, attempt) {
  write(path.join(state, "attempts", `${run}-${attempt}-authorized`), sha + "\n", 0o600);
}

function prepareRepo(repoDir, files) {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["-C", repoDir, "init", "-b", "main"], { stdio: "ignore" });
  execFileSync("git", ["-C", repoDir, "config", "user.email", "fixture@example.com"], { stdio: "ignore" });
  execFileSync("git", ["-C", repoDir, "config", "user.name", "fixture"], { stdio: "ignore" });
  for (const [name, body] of Object.entries(files)) {
    write(path.join(repoDir, name), body);
  }
  execFileSync("git", ["-C", repoDir, "add", "."], { stdio: "ignore" });
  execFileSync("git", ["-C", repoDir, "commit", "-m", "fixture"], { stdio: "ignore" });
  return execFileSync("git", ["-C", repoDir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function installTrusted(trusted) {
  for (const name of fs.readdirSync(tools)) {
    const source = path.join(tools, name);
    if (!fs.statSync(source).isFile()) continue;
    fs.copyFileSync(source, path.join(trusted, name));
    if (["release-transaction", "start-release", "receive", "kwizera-release-deploy"].includes(name)) {
      fs.chmodSync(path.join(trusted, name), 0o755);
    }
  }
  // Prefer the transaction under test from the worktree copy already placed in trusted.
  fs.copyFileSync(transaction, path.join(trusted, "release-transaction"));
  fs.chmodSync(path.join(trusted, "release-transaction"), 0o755);
}

function makeBins(bin, ctl) {
  write(path.join(bin, "systemctl"), [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `ctl=${JSON.stringify(ctl)}`,
    'cmd=${1:-}',
    'case "$cmd" in',
    "  show)",
    '    prop=${4:-}',
    '    case "$prop" in',
    '      FragmentPath) cat "$ctl/fragment" ;;',
    '      User) cat "$ctl/user" ;;',
    '      MainPID) cat "$ctl/pid" ;;',
    '      NRestarts) cat "$ctl/restarts" ;;',
    "      ActiveState) echo active ;;",
    "      *) exit 1 ;;",
    "    esac",
    "    ;;",
    '  is-active) test "$(cat "$ctl/active")" = active ;;',
    "  restart)",
    '    echo $(( $(cat "$ctl/restarts") + 1 )) > "$ctl/restarts"',
    '    echo $$ > "$ctl/pid"',
    '    echo active > "$ctl/active"',
    "    ;;",
    "  daemon-reload) : ;;",
    "  *) exit 1 ;;",
    "esac",
    "",
  ].join("\n"), 0o755);
  write(path.join(bin, "npm"), [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'if [[ ${1:-} == --version || ${1:-} == -v ]]; then echo 9.2.0; exit 0; fi',
    'fail=${KWIZERA_FIXTURE_NPM_FAIL:-}',
    'args="$*"',
    'if [[ $fail == ci && "$args" == *" ci "* ]]; then echo deps-fail >&2; exit 1; fi',
    'if [[ $fail == build && "$args" == *"build:production"* ]]; then echo build-fail >&2; exit 1; fi',
    'if [[ $fail == verify && "$args" == *"verify:studio-ui"* ]]; then echo verify-fail >&2; exit 1; fi',
    'prefix=""; prev=""',
    'for arg in "$@"; do',
    '  if [[ $prev == --prefix ]]; then prefix=$arg; fi',
    "  prev=$arg",
    "done",
    '[[ -n $prefix ]] || exit 0',
    'if [[ "$args" == *" ci "* ]]; then mkdir -p "$prefix/node_modules"; exit 0; fi',
    'if [[ "$args" == *"build:production"* ]]; then',
    '  mkdir -p "$prefix/dist/dev/server" "$prefix/dev/ui/desktop"',
    '  printf "gateway\\n" > "$prefix/dist/dev/server/production-gateway.js"',
    '  printf "core\\n" > "$prefix/dist/dev/server/index.js"',
    `  printf '%s\\n' '<html>KWIZERA AI STUDIO</html>' > "$prefix/dev/ui/desktop/index.html"`,
    "  exit 0",
    "fi",
    'if [[ "$args" == *"verify:studio-ui"* ]]; then test -f "$prefix/dev/ui/desktop/index.html"; exit 0; fi',
    "exit 0",
    "",
  ].join("\n"), 0o755);
}

function makeSmoke(file, ctl) {
  write(file, `import fs from "node:fs";
const [sha, digest, mode = "verify", baseline] = process.argv.slice(2);
const fail = process.env.KWIZERA_FIXTURE_SMOKE_FAIL || "";
const ctl = ${JSON.stringify(ctl).replace(/\\/g, "\\\\")};
if (fail === "identity") throw new Error("gateway identity mismatch");
if (fail === "ready") throw new Error("readiness timeout");
if (fail === "hfm") throw new Error("HFM safety mismatch");
if (fail === "activation" && mode === "verify" && sha) throw new Error("candidate activation failure");
const pid = Number(fs.readFileSync(ctl + "/pid", "utf8").trim());
const worker = [[true],[true],[true]];
if (baseline) {
  if (mode === "capture") fs.writeFileSync(baseline, JSON.stringify(worker), { flag: "wx", mode: 0o600 });
  else if (JSON.stringify(worker) !== fs.readFileSync(baseline, "utf8")) throw new Error("worker drift");
}
console.log(JSON.stringify({ mode, sha: mode === "verify" ? sha : null, ready: true, gatewayPid: pid, corePid: pid + 1, feedFreshness: "LIVE", digest }));
`);
}

function createWorld(label) {
  // Keep fixtures on the workspace filesystem so CI runners with noexec /tmp can execute stubs.
  const rootTmp = path.join(process.cwd(), ".tmp-release-fixtures");
  fs.mkdirSync(rootTmp, { recursive: true });
  const base = fs.mkdtempSync(path.join(rootTmp, `kwizera-tx-${label}-`));
  const root = path.join(base, "releases-root");
  const state = path.join(base, "state");
  const trusted = path.join(base, "trusted");
  const legacy = path.join(base, "legacy");
  const bin = path.join(base, "bin");
  const ctl = path.join(base, "ctl");
  const work = path.join(base, "work");
  const dropin = path.join(base, "dropin");
  const smoke = path.join(base, "fixture-smoke.mjs");
  for (const dir of [root, state, trusted, legacy, bin, ctl, work, dropin,
    path.join(root, "releases"), path.join(root, "staging"), path.join(state, "attempts")]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  write(path.join(state, ".fixture-mode"), "1\n");
  write(path.join(ctl, "fragment"), path.join(base, "fixture.service") + "\n");
  write(path.join(ctl, "user"), "kwizera\n");
  write(path.join(ctl, "pid"), "4242\n");
  write(path.join(ctl, "restarts"), "0\n");
  write(path.join(ctl, "active"), "active\n");
  write(path.join(legacy, ".env"), "KWIZERA_ADMIN_API_TOKEN=fixture-token\n");
  for (const file of [
    "dist/dev/server/production-gateway.js",
    "dist/dev/server/index.js",
    "dev/ui/desktop/index.html",
  ]) {
    write(path.join(legacy, file), "legacy-" + file + "\n");
  }
  const digests = [
    "dist/dev/server/production-gateway.js",
    "dist/dev/server/index.js",
    "dev/ui/desktop/index.html",
  ].map((file) => `${shaOf(fs.readFileSync(path.join(legacy, file)))}  ${file}`).join("\n") + "\n";
  write(path.join(state, "legacy-artifacts.sha256"), digests);
  installTrusted(trusted);
  makeBins(bin, ctl);
  makeSmoke(smoke, ctl);
  const sourceFiles = {
    "package-lock.json": "{ \"lockfileVersion\": 3, \"packages\": {} }\n",
    "package.json": "{ \"name\": \"fixture\", \"scripts\": { \"build:production\": \"node -e \\\"process.exit(0)\\\"\", \"verify:studio-ui\": \"node -e \\\"process.exit(0)\\\"\" } }\n",
    "README.md": "fixture\n",
  };
  const sha = prepareRepo(work, sourceFiles);
  const bare = path.join(root, "source.git");
  execFileSync("git", ["clone", "--bare", work, bare], { stdio: "ignore" });
  execFileSync("git", ["-C", bare, "update-ref", "refs/remotes/origin/main", sha], { stdio: "ignore" });
  // Seed current pointer at legacy for first-cutover style recovery.
  fs.symlinkSync(legacy, path.join(root, "current"));
  return { base, root, state, trusted, legacy, bin, ctl, smoke, dropin, sha, fragment: path.join(base, "fixture.service") };
}

function runTx(world, sha, run, attempt, env = {}) {
  authorize(world.state, sha, run, attempt);
  return spawnSync("bash", [path.join(world.trusted, "release-transaction"), sha, String(run), String(attempt)], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: world.bin + path.delimiter + process.env.PATH,
      KWIZERA_RELEASE_FIXTURE: "1",
      KWIZERA_RELEASE_FIXTURE_PATH: world.bin,
      KWIZERA_RELEASE_ROOT: world.root,
      KWIZERA_RELEASE_STATE: world.state,
      KWIZERA_RELEASE_TRUSTED: world.trusted,
      KWIZERA_RELEASE_LEGACY: world.legacy,
      KWIZERA_RELEASE_SERVICE: "kwizera-fixture.service",
      KWIZERA_RELEASE_FRAGMENT: world.fragment,
      KWIZERA_RELEASE_USER: "kwizera",
      KWIZERA_RELEASE_SMOKE: world.smoke,
      KWIZERA_RELEASE_SERVICES: "active\nactive\nactive\nactive",
      KWIZERA_RELEASE_DROPIN_DIR: world.dropin,
      KWIZERA_RELEASE_READY_SECONDS: "2",
      KWIZERA_RELEASE_READY_POLL: "0",
      KWIZERA_RELEASE_STABILITY_SECONDS: "0",
      KWIZERA_RELEASE_LOCK_WAIT: "2",
      ...env,
    },
  });
}

const worlds = [];
before(() => {
  if (!linux) return;
  // Ensure node/npm versions match transaction preflight when available.
});
after(() => {
  for (const world of worlds) {
    try { fs.rmSync(world.base, { recursive: true, force: true }); } catch {}
  }
});

test("dependency installation failure leaves active pointer untouched", skip, () => {
  const world = createWorld("deps");
  worlds.push(world);
  const beforePtr = pointer(world.root);
  const result = runTx(world, world.sha, 9001, 1, { KWIZERA_FIXTURE_NPM_FAIL: "ci" });
  assert.notEqual(result.status, 0, result.stderr + result.stdout);
  assert.equal(pointer(world.root), beforePtr);
  const row = latest(world.state, "9001-1");
  assert.equal(row.status, "FAILED");
  assert.equal(row.stage, "dependencies");
  assert.notEqual(row.status, "ACTIVE_VERIFIED");
});

test("server build failure does not restart or promote", skip, () => {
  const world = createWorld("build");
  worlds.push(world);
  const beforePtr = pointer(world.root);
  const restarts = fs.readFileSync(path.join(world.ctl, "restarts"), "utf8");
  const result = runTx(world, world.sha, 9002, 1, { KWIZERA_FIXTURE_NPM_FAIL: "build" });
  assert.notEqual(result.status, 0);
  assert.equal(pointer(world.root), beforePtr);
  assert.equal(fs.readFileSync(path.join(world.ctl, "restarts"), "utf8"), restarts);
  assert.equal(latest(world.state, "9002-1").stage, "build");
});

test("studio verification failure prevents activation", skip, () => {
  const world = createWorld("verify");
  worlds.push(world);
  const beforePtr = pointer(world.root);
  const result = runTx(world, world.sha, 9003, 1, { KWIZERA_FIXTURE_NPM_FAIL: "verify" });
  assert.notEqual(result.status, 0);
  assert.equal(pointer(world.root), beforePtr);
  assert.equal(latest(world.state, "9003-1").stage, "static-verification");
});

test("invalid authorization receipt is rejected before work", skip, () => {
  const world = createWorld("auth");
  worlds.push(world);
  const beforePtr = pointer(world.root);
  // Wrong receipt contents.
  write(path.join(world.state, "attempts", "9004-1-authorized"), "f".repeat(40) + "\n", 0o600);
  const result = spawnSync("bash", [path.join(world.trusted, "release-transaction"), world.sha, "9004", "1"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: world.bin + path.delimiter + process.env.PATH,
      KWIZERA_RELEASE_FIXTURE: "1",
      KWIZERA_RELEASE_FIXTURE_PATH: world.bin,
      KWIZERA_RELEASE_ROOT: world.root,
      KWIZERA_RELEASE_STATE: world.state,
      KWIZERA_RELEASE_TRUSTED: world.trusted,
      KWIZERA_RELEASE_LEGACY: world.legacy,
      KWIZERA_RELEASE_SERVICE: "kwizera-fixture.service",
      KWIZERA_RELEASE_FRAGMENT: world.fragment,
      KWIZERA_RELEASE_SMOKE: world.smoke,
      KWIZERA_RELEASE_SERVICES: "active\nactive\nactive\nactive",
      KWIZERA_RELEASE_DROPIN_DIR: world.dropin,
      KWIZERA_RELEASE_READY_SECONDS: "2",
      KWIZERA_RELEASE_READY_POLL: "0",
      KWIZERA_RELEASE_STABILITY_SECONDS: "0",
    },
  });
  assert.notEqual(result.status, 0);
  assert.equal(pointer(world.root), beforePtr);
});

test("replayed authorization receipt is rejected", skip, () => {
  const world = createWorld("replay");
  worlds.push(world);
  authorize(world.state, world.sha, 9005, 1);
  fs.linkSync(
    path.join(world.state, "attempts", "9005-1-authorized"),
    path.join(world.state, "attempts", "9005-1-authorized-consumed"),
  );
  const result = spawnSync("bash", [path.join(world.trusted, "release-transaction"), world.sha, "9005", "1"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: world.bin + path.delimiter + process.env.PATH,
      KWIZERA_RELEASE_FIXTURE: "1",
      KWIZERA_RELEASE_FIXTURE_PATH: world.bin,
      KWIZERA_RELEASE_ROOT: world.root,
      KWIZERA_RELEASE_STATE: world.state,
      KWIZERA_RELEASE_TRUSTED: world.trusted,
      KWIZERA_RELEASE_LEGACY: world.legacy,
      KWIZERA_RELEASE_SERVICE: "kwizera-fixture.service",
      KWIZERA_RELEASE_FRAGMENT: world.fragment,
      KWIZERA_RELEASE_SMOKE: world.smoke,
      KWIZERA_RELEASE_SERVICES: "active\nactive\nactive\nactive",
      KWIZERA_RELEASE_DROPIN_DIR: world.dropin,
      KWIZERA_RELEASE_STABILITY_SECONDS: "0",
      KWIZERA_RELEASE_READY_SECONDS: "2",
      KWIZERA_RELEASE_READY_POLL: "0",
    },
  });
  assert.notEqual(result.status, 0);
});

test("superseded tip before build records SUPERSEDED without promotion", skip, () => {
  const world = createWorld("super");
  worlds.push(world);
  const beforePtr = pointer(world.root);
  write(path.join(world.base, "work", "extra.txt"), "newer\n");
  execFileSync("git", ["-C", path.join(world.base, "work"), "add", "extra.txt"], { stdio: "ignore" });
  execFileSync("git", ["-C", path.join(world.base, "work"), "commit", "-m", "newer"], { stdio: "ignore" });
  const newer = execFileSync("git", ["-C", path.join(world.base, "work"), "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  execFileSync("git", ["-C", path.join(world.root, "source.git"), "fetch", path.join(world.base, "work"), "+refs/heads/main:refs/remotes/origin/main"], { stdio: "ignore" });
  assert.equal(execFileSync("git", ["-C", path.join(world.root, "source.git"), "rev-parse", "refs/remotes/origin/main"], { encoding: "utf8" }).trim(), newer);
  const result = runTx(world, world.sha, 9006, 1);
  assert.equal(result.status, 75, result.stderr + result.stdout);
  assert.equal(pointer(world.root), beforePtr);
  assert.equal(latest(world.state, "9006-1").status, "SUPERSEDED");
});

test("successful fixture activation certifies and can no-op on repeat", skip, () => {
  const world = createWorld("ok");
  worlds.push(world);
  const first = runTx(world, world.sha, 9100, 1);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.equal(pointer(world.root), path.join(world.root, "releases", world.sha));
  assert.equal(latest(world.state, "9100-1").status, "ACTIVE_VERIFIED");
  const second = runTx(world, world.sha, 9101, 1);
  assert.equal(second.status, 0, second.stderr + second.stdout);
  assert.equal(latest(world.state, "9101-1").status, "NO_OP_VERIFIED");
});

test("activation identity mismatch rolls back to legacy predecessor without rebuild", skip, () => {
  const world = createWorld("rollback");
  worlds.push(world);
  const beforeRestarts = Number(fs.readFileSync(path.join(world.ctl, "restarts"), "utf8"));
  const result = runTx(world, world.sha, 9200, 1, { KWIZERA_FIXTURE_SMOKE_FAIL: "activation" });
  assert.notEqual(result.status, 0, result.stderr + result.stdout);
  assert.equal(pointer(world.root), world.legacy);
  const row = latest(world.state, "9200-1");
  assert.ok(["ROLLED_BACK", "RECOVERY_FAILED"].includes(row.status), JSON.stringify(row));
  assert.notEqual(row.status, "ACTIVE_VERIFIED");
  assert.ok(fs.existsSync(path.join(world.root, "releases", world.sha)), "candidate artifacts must be retained");
  assert.ok(Number(fs.readFileSync(path.join(world.ctl, "restarts"), "utf8")) > beforeRestarts);
});

test("HFM safety mismatch cannot certify ACTIVE_VERIFIED", skip, () => {
  const world = createWorld("hfm");
  worlds.push(world);
  const result = runTx(world, world.sha, 9201, 1, { KWIZERA_FIXTURE_SMOKE_FAIL: "hfm" });
  // Failure can occur at capture or after activation depending on when smoke is invoked.
  assert.notEqual(result.status, 0);
  const row = latest(world.state, "9201-1");
  assert.notEqual(row?.status, "ACTIVE_VERIFIED");
});

test("competing lock is rejected", skip, () => {
  const world = createWorld("lock");
  worlds.push(world);
  const holder = spawn("bash", ["-c", `exec 9>>"${world.state}/activation.lock"; flock 9; sleep 20`], {
    detached: true,
    stdio: "ignore",
  });
  holder.unref();
  spawnSync("bash", ["-c", "sleep 0.5"]);
  const result = runTx(world, world.sha, 9300, 1);
  assert.equal(result.status, 75, result.stderr + result.stdout);
  try { process.kill(-holder.pid, "SIGTERM"); } catch {}
});

test("failed attempts preserve last verified record", skip, () => {
  const world = createWorld("record");
  worlds.push(world);
  const ok = runTx(world, world.sha, 9400, 1);
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  const verified = fs.readFileSync(path.join(world.state, "last-verified.json"), "utf8");
  const helper = spawnSync(process.execPath, [
    path.join(world.trusted, "release-record.mjs"), world.state, "9402-1", world.sha, "FAILED", "build",
  ], { encoding: "utf8" });
  assert.equal(helper.status, 0, helper.stderr);
  assert.equal(fs.readFileSync(path.join(world.state, "last-verified.json"), "utf8"), verified);
  assert.equal(JSON.parse(fs.readFileSync(path.join(world.state, "current-attempt.json"), "utf8")).status, "FAILED");
});

test("fixture mode refuses production paths", skip, () => {
  const world = createWorld("prodguard");
  worlds.push(world);
  const result = spawnSync("bash", [path.join(world.trusted, "release-transaction"), world.sha, "9500", "1"], {
    encoding: "utf8",
    env: {
      ...process.env,
      KWIZERA_RELEASE_FIXTURE: "1",
      KWIZERA_RELEASE_FIXTURE_PATH: world.bin,
      KWIZERA_RELEASE_ROOT: "/opt/kwizera-releases",
      KWIZERA_RELEASE_STATE: world.state,
      KWIZERA_RELEASE_TRUSTED: world.trusted,
      KWIZERA_RELEASE_LEGACY: world.legacy,
      KWIZERA_RELEASE_SERVICE: "kwizera-fixture.service",
    },
  });
  assert.equal(result.status, 64);
});

for (const fault of ["none", "activation", "stale-writer", "contract", "lost-after-health"]) {
  test("HFM release certification and recovery with " + fault, skip, () => {
    const world = createWorld("producer-" + fault);
    worlds.push(world);
    write(path.join(world.state, ".fixture-producer"), "1\n");
    const helper = path.join(world.trusted, "fixture-producer");
    write(helper, [
      "#!/usr/bin/env bash",
      "set -eu",
      'state="$KWIZERA_RELEASE_STATE"',
      'if [[ $1 == start ]]; then',
      '  if [[ $2 != "$KWIZERA_RELEASE_LEGACY" && $FAULT == activation ]]; then exit 1; fi',
      '  echo "$2" > "$state/producer"',
      '  exit 0',
      'fi',
      'test "$(cat "$state/producer")" = "$2"',
      'if [[ $2 == "$KWIZERA_RELEASE_LEGACY" ]]; then exit 0; fi',
      'case "$FAULT" in',
      '  stale-writer|contract) exit 1 ;;',
      '  lost-after-health) test ! -e "$state/checked"; touch "$state/checked" ;;',
      'esac',
    ].join("\n") + "\n");
    fs.chmodSync(helper, 0o755);
    const result = runTx(world, world.sha, 9600, 1, { FAULT: fault });
    const active = fs.realpathSync(path.join(world.root, "current"));
    assert.equal(fs.readFileSync(path.join(world.state, "producer"), "utf8").trim(), active);
    if (fault === "none") {
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(latest(world.state, "9600-1").status, "ACTIVE_VERIFIED");
    } else {
      assert.notEqual(result.status, 0);
      assert.equal(active, world.legacy);
      assert.equal(latest(world.state, "9600-1").status, "ROLLED_BACK");
      assert.equal(fs.existsSync(path.join(world.state, "last-verified.json")), false);
    }
  });
}

test("same-candidate retry requires the loaded HFM writer without activation", skip, () => {
  const world = createWorld("producer-retry");
  worlds.push(world);
  write(path.join(world.state, ".fixture-producer"), "1\n");
  write(path.join(world.trusted, "fixture-producer"), [
    "#!/usr/bin/env bash",
    "set -eu",
    'state="$KWIZERA_RELEASE_STATE"',
    'echo "$1" >> "$state/hfm-calls"',
    'if [[ $1 == start ]]; then echo "$2" > "$state/loaded"; exit 0; fi',
    'test "$1" = verify',
    'test "$(cat "$state/loaded")" = "$2"',
    'test "$(cat "$state/contract")" = hfm-observed-v1',
  ].join("\n") + "\n", 0o755);
  const state = name => path.join(world.state, name);
  write(state("contract"), "hfm-observed-v1");
  const first = runTx(world, world.sha, 9700, 1);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  const release = pointer(world.root);
  const previous = fs.readFileSync(state("last-verified.json"), "utf8");
  const restarts = () => fs.readFileSync(path.join(world.ctl, "restarts"), "utf8");
  const count = restarts();
  for (const [attempt, loaded, contract] of [
    [2, "stale", "hfm-observed-v1"],
    [3, release, "incompatible"],
    [4, null, "hfm-observed-v1"],
    [5, release, "hfm-observed-v1"],
  ]) {
    if (loaded === null) fs.unlinkSync(state("loaded"));
    else write(state("loaded"), loaded);
    write(state("contract"), contract);
    write(state("hfm-calls"), "");
    const retry = runTx(world, world.sha, 9700, attempt);
    const row = latest(world.state, "9700-" + attempt);
    if (attempt < 5) {
      assert.notEqual(retry.status, 0, "invalid HFM identity reached " + row.status);
      assert.equal(row.status, "FAILED");
      assert.equal(fs.readFileSync(state("last-verified.json"), "utf8"), previous);
    } else {
      assert.equal(retry.status, 0, retry.stderr + retry.stdout);
      assert.equal(row.status, "NO_OP_VERIFIED");
    }
    assert.equal(fs.readFileSync(state("hfm-calls"), "utf8"), "verify\n");
    assert.equal(restarts(), count);
    assert.equal(pointer(world.root), release);
    assert.ok(!fs.existsSync(path.join(world.root, "staging", "9700-" + attempt)));
  }
});
