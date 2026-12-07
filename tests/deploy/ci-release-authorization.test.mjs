import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { authorize } from "../../deploy/release/authorize-ci.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const key = { ...publicKey.export({ format: "jwk" }), kid: "tested-key", use: "sig" };
const repo = "byosemarket-ui/kwizera-AI";
const workflow = ".github/workflows/production-deploy.yml";
const now = 1800000000;
const target = { sha: "a".repeat(40), run: "1234", attempt: "2" };
const claims = {
  iss: "https://token.actions.githubusercontent.com", aud: "kwizera-production-release", repository: repo,
  ref: "refs/heads/main", workflow_ref: repo + "/" + workflow + "@refs/heads/main", event_name: "push",
  sha: target.sha, workflow_sha: target.sha, run_id: target.run, run_attempt: target.attempt,
  exp: now + 60, nbf: now - 1, iat: now - 1,
};
const run = { id: 1234, run_attempt: 2, event: "push", head_branch: "main", head_sha: target.sha,
  path: workflow, repository: { full_name: repo } };
const jobs = [
  { name: "Validate before deploy", head_sha: target.sha, status: "completed", conclusion: "success" },
  { name: "Deploy exact commit to VPS", head_sha: target.sha, status: "in_progress" },
];
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
function proof(overrides = {}) {
  const bytes = encode({ alg: "RS256", kid: key.kid }) + "." + encode({ ...claims, ...overrides });
  return { github: "fixtureToken_NotARealSecret_123", token: bytes + "." + sign("RSA-SHA256", Buffer.from(bytes), privateKey).toString("base64url") };
}
const get = async (url, credential) => {
  if (url.endsWith("/jwks")) {
    assert.equal(credential, undefined);
    return { keys: [key] };
  }
  assert.match(url, /^https:\/\/api\.github\.com\//);
  assert.equal(credential, proof().github);
  return url.includes("/jobs?") ? { jobs } : run;
};
test("verified main run and successful validation authorize the exact target", async () => {
  await authorize(proof(), target, get, now);
});
test("numeric run claims and array audience still authorize", async () => {
  await authorize(proof({
    run_id: Number(target.run), run_attempt: Number(target.attempt),
    aud: ["kwizera-production-release", "extra"],
  }), target, get, now);
});
for (const [label, changes] of [
  ["forged run", { run_id: "8392" }], ["wrong attempt", { run_attempt: "1" }],
  ["older SHA", { sha: "b".repeat(40) }], ["non-main branch", { ref: "refs/heads/other" }],
  ["other repository", { repository: "example/untrusted" }], ["expired JWT", { exp: now - 1 }],
]) test(label + " is rejected", () => assert.rejects(authorize(proof(changes), target, get, now)));
test("bad signature and invalid SHA reject before dispatch", async () => {
  const p = proof();
  p.token = p.token.split(".").slice(0, 2).join(".") + ".AAAA";
  await assert.rejects(authorize(p, target, get, now));
  await assert.rejects(authorize(proof(), { ...target, sha: "--flag" }, get, now));
});
test("a signed token without successful validation is rejected", () => assert.rejects(authorize(proof(), target,
  (url, token) => url.includes("/jobs?") ? { jobs: [jobs[1]] } : get(url, token), now)));
