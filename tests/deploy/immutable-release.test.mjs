import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "kwizera-release-test-"));
const tools = fileURLToPath(new URL("../../deploy/release/", import.meta.url));
const sha = "1".repeat(40);
const tree = "2".repeat(40);
const files = ["package-lock.json", "dist/dev/server/index.js", "dist/dev/server/production-gateway.js", "dev/ui/desktop/index.html"];
const manifest = path.join(base, "release-manifest.json");
const run = (tool, ...args) => spawnSync(process.execPath, [path.join(tools, tool), ...args], { encoding: "utf8" });
before(() => {
  fs.mkdirSync(path.join(base, "attempts"));
  for (const file of files) {
    const full = path.join(base, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, "fixture");
  }
});
after(() => fs.rmSync(base, { recursive: true }));

test("requires a fresh candidate and verifies every built artifact digest", () => {
  const create = () => run("release-manifest.mjs", "create", base, sha, tree, "100", "1");
  const verify = (target = sha) => run("release-manifest.mjs", "verify", base, target, tree);
  assert.notEqual(run("release-manifest.mjs", "create", base, "bad", tree, "100", "1").status, 0);
  fs.unlinkSync(path.join(base, files[1]));
  assert.notEqual(create().status, 0);
  fs.writeFileSync(path.join(base, files[1]), "fixture");
  assert.equal(create().status, 0);
  assert.notEqual(create().status, 0);
  assert.equal(verify().status, 0);
  assert.notEqual(verify(tree).status, 0);
  fs.appendFileSync(path.join(base, files[2]), "changed");
  assert.notEqual(verify().status, 0);
  fs.writeFileSync(manifest, "{truncated");
  assert.notEqual(verify().status, 0);
});

test("failed attempts preserve last verified state and malformed requests cannot replace it", () => {
  const write = (...args) => run("release-record.mjs", base, ...args);
  assert.equal(write("100-1", sha, "ACTIVE_VERIFIED", "certification", sha, "a".repeat(64)).status, 0);
  const last = path.join(base, "last-verified.json");
  const verified = fs.readFileSync(last, "utf8");
  assert.equal(write("101-1", tree, "FAILED", "build").status, 0);
  assert.equal(fs.readFileSync(last, "utf8"), verified);
  assert.equal(JSON.parse(fs.readFileSync(path.join(base, "current-attempt.json"), "utf8")).stage, "build");
  assert.notEqual(write("../bad", tree, "ACTIVE_VERIFIED", "build").status, 0);
  assert.equal(fs.readFileSync(last, "utf8"), verified);
  assert.equal(fs.readdirSync(path.join(base, "attempts")).filter((file) => !file.endsWith("-latest.json")).length, 2);
});

test("interrupted temporary record files do not replace last verified state", () => {
  const write = (...args) => run("release-record.mjs", base, ...args);
  assert.equal(write("200-1", sha, "ACTIVE_VERIFIED", "certification", sha, "c".repeat(64)).status, 0);
  const last = path.join(base, "last-verified.json");
  const verified = fs.readFileSync(last, "utf8");
  const orphan = path.join(base, "last-verified.json." + "deadbeef" + ".tmp");
  fs.writeFileSync(orphan, "{\"status\":\"ACTIVE_VERIFIED\",\"corrupted\":true}\n");
  assert.equal(write("201-1", tree, "FAILED", "readiness").status, 0);
  assert.equal(fs.readFileSync(last, "utf8"), verified);
  assert.equal(fs.existsSync(orphan), true);
  assert.notEqual(fs.readFileSync(last, "utf8").includes("corrupted"), true);
});
