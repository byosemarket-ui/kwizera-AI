import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [operation, directory, sha, tree, runId, runAttempt] = process.argv.slice(2);
const root = path.resolve(directory);
const manifestPath = path.join(root, "release-manifest.json");
const hash = (file) => {
  if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile()) throw Error("Unsafe artifact path");
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
};
const revision = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const required = [
  "dist/dev/server/production-gateway.js",
  "dist/dev/server/index.js",
  "dev/ui/desktop/index.html",
];
function files(directory) {
  const folder = path.join(root, directory);
  if (fs.realpathSync(folder) !== folder) throw Error("Unsafe artifact directory");
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const name = directory + "/" + entry.name;
    if (entry.isDirectory()) return files(name);
    if (!entry.isFile()) throw Error("Unexpected artifact type: " + name);
    return [name];
  });
}
function snapshot() {
  for (const file of required) {
    if (!fs.statSync(path.join(root, file)).size) throw Error("Empty artifact: " + file);
  }
  const names = [...files("dist"), ...files("dev/ui/desktop")].sort();
  return Object.fromEntries(names.map((file) => [file, hash(path.join(root, file))]));
}
if (!revision.test(sha ?? "")) throw Error("Expected a full source revision");
if (operation === "create") {
  if (!revision.test(tree ?? "") || !/^\d+$/.test(runId ?? "") || !/^\d+$/.test(runAttempt ?? "")) {
    throw Error("Invalid build provenance");
  }
  const manifest = {
    schemaVersion: 1, sha, tree, runId, runAttempt, builtAt: new Date().toISOString(),
    node: process.version, npm: execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(),
    lockfile: hash(path.join(root, "package-lock.json")), artifacts: snapshot(),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
} else if (operation === "verify") {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.schemaVersion !== 1 || manifest.sha !== sha || !revision.test(manifest.tree ?? "") ||
      (tree && manifest.tree !== tree) || !digest.test(manifest.lockfile ?? "") ||
      manifest.lockfile !== hash(path.join(root, "package-lock.json")) ||
      manifest.node !== process.version ||
      JSON.stringify(manifest.artifacts) !== JSON.stringify(snapshot())) {
    throw Error("Candidate manifest or artifact mismatch");
  }
} else {
  throw Error("Expected create or verify");
}
console.log(hash(manifestPath));
