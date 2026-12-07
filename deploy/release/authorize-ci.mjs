import { createPublicKey, verify } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const issuer = "https://token.actions.githubusercontent.com";
const repo = "byosemarket-ui/kwizera-AI";
const workflow = ".github/workflows/production-deploy.yml";
const audience = "kwizera-production-release";
function check(test) { if (!test) throw new Error("CI authorization rejected"); }

function audienceOk(value) {
  return value === audience || (Array.isArray(value) && value.includes(audience));
}

export async function authorize(proof, target, get, now = Date.now() / 1000) {
  check(/^[a-f0-9]{40}$/.test(target.sha) && /^[1-9][0-9]{0,18}$/.test(target.run) &&
    /^[1-9][0-9]{0,8}$/.test(target.attempt));
  // Actions github.token values are opaque bearer secrets; allow common token alphabet.
  check(typeof proof.github === "string" && /^[A-Za-z0-9_./+=-]{20,400}$/.test(proof.github));
  const parts = proof.token?.split(".");
  check(parts?.length === 3 && parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part)));
  const [header, claims] = parts.slice(0, 2).map((part) => JSON.parse(Buffer.from(part, "base64url")));
  check(header.alg === "RS256" && typeof header.kid === "string");
  const jwks = await get(issuer + "/.well-known/jwks");
  const key = jwks.keys?.find((entry) => entry.kty === "RSA" && entry.kid === header.kid && entry.use === "sig");
  check(key && verify("RSA-SHA256", Buffer.from(parts.slice(0, 2).join(".")),
    createPublicKey({ key, format: "jwk" }), Buffer.from(parts[2], "base64url")));
  check(claims.iss === issuer && audienceOk(claims.aud) && claims.repository === repo &&
    claims.ref === "refs/heads/main" && claims.workflow_ref === repo + "/" + workflow + "@refs/heads/main" &&
    claims.event_name === "push" && String(claims.sha) === target.sha && String(claims.workflow_sha) === target.sha &&
    String(claims.run_id) === target.run && String(claims.run_attempt) === target.attempt &&
    Number.isFinite(claims.exp) && claims.exp > now && Number.isFinite(claims.nbf) && claims.nbf <= now + 30 &&
    Number.isFinite(claims.iat) && claims.iat <= now + 30 && now - claims.iat < 600);
  const base = "https://api.github.com/repos/" + repo + "/actions/runs/" + target.run + "/attempts/" + target.attempt;
  const run = await get(base, proof.github);
  check(String(run.id) === target.run && String(run.run_attempt) === target.attempt &&
    run.event === "push" && run.head_branch === "main" && run.head_sha === target.sha &&
    [workflow, workflow + "@main", workflow + "@refs/heads/main"].includes(run.path) &&
    run.repository?.full_name === repo);
  const { jobs } = await get(base + "/jobs?per_page=100", proof.github);
  check(jobs.some(j => j.name === "Validate before deploy" && j.head_sha === target.sha &&
    j.status === "completed" && j.conclusion === "success") &&
    jobs.some(j => j.name === "Deploy exact commit to VPS" && j.head_sha === target.sha && j.status === "in_progress"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = "";
    for await (const chunk of process.stdin) {
      input += chunk;
      check(input.length < 16000);
    }
    const [sha, run, attempt] = process.argv.slice(2);
    await authorize(JSON.parse(input), { sha, run, attempt }, async (url, token) => {
      const headers = { "User-Agent": "kwizera-release-authorizer", Accept: "application/json" };
      if (token) headers.Authorization = "Bearer " + token;
      const r = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(7500) });
      check(r.ok);
      return r.json();
    });
    const stateRoot = process.env.KWIZERA_RELEASE_STATE &&
      process.env.KWIZERA_RELEASE_FIXTURE === "1"
      ? process.env.KWIZERA_RELEASE_STATE
      : "/var/lib/kwizera-release";
    if (stateRoot !== "/var/lib/kwizera-release" && !existsSync(stateRoot + "/.fixture-mode")) {
      throw new Error("CI authorization rejected");
    }
    writeFileSync(stateRoot + "/attempts/" + run + "-" + attempt + "-authorized",
      sha + "\n", { flag: "wx", mode: 0o600 });
  } catch {
    console.error("CI authorization rejected");
    process.exitCode = 77;
  }
}
