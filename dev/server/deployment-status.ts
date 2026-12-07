/**
 * Real CI/CD deployment record written by deploy/update-from-github.sh.
 * Lives under KWIZERA_STORAGE_ROOT/deployment/status.json — never under git.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ReleaseIdentity } from "./release-identity.js";

export type DeploymentPhase =
  | "local"
  | "github"
  | "deploying"
  | "verifying"
  | "live"
  | "failed"
  | "rolled_back";

export interface DeploymentFailure {
  timestamp: string;
  commit: string | null;
  message: string;
}

export interface DeploymentRecord {
  status: DeploymentPhase;
  requestedCommit: string | null;
  deployedCommit: string | null;
  previousCommit: string | null;
  timestamp: string;
  result: "success" | "failure" | "in-progress" | null;
  message: string;
  lastFailure: DeploymentFailure | null;
  source: "deployment-file" | "git-head" | "local" | "release-transaction";
  /** Current `git rev-parse HEAD` at read time (observability). */
  runtimeGitHead: string | null;
  /** True when deployment-file SHA differs from runtime git HEAD (selective-deploy drift). */
  commitMismatch: boolean;
}

export const DEPLOYMENT_STATUS_RELATIVE = path.join("deployment", "status.json");

export function deploymentStatusPath(storageRoot: string): string {
  return path.join(storageRoot, DEPLOYMENT_STATUS_RELATIVE);
}

function gitHead(projectRoot: string): string | null {
  try {
    const result = spawnSync("git", ["-C", projectRoot, "rev-parse", "HEAD"], {
      encoding: "utf8",
      timeout: 4000,
    });
    if (result.status !== 0) return null;
    const sha = (result.stdout ?? "").trim();
    return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

function readJsonFile(filePath: string): Partial<DeploymentRecord> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<DeploymentRecord>;
  } catch {
    return null;
  }
}

export interface StageVerification {
  ok: boolean;
  onlineExecuted: boolean;
  errorCode: string | null;
  width: number | null;
  height: number | null;
}

/** Public, secret-free post-deploy verification summary (no providers, models, or prompts). */
export function loadImagePrepVerification(storageRoot: string): {
  commit: string | null;
  checkedAt: string | null;
  stages: Record<string, StageVerification>;
} | null {
  try {
    const file = path.join(storageRoot, "deployment", "phase7-verify.json");
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    const stages: Record<string, StageVerification> = {};
    const rawStages = (raw.stages ?? {}) as Record<string, Record<string, unknown>>;
    for (const name of ["SEGMENTATION", "EDITING", "ENHANCEMENT"]) {
      const s = rawStages[name];
      if (!s) continue;
      stages[name] = {
        ok: s.ok === true,
        onlineExecuted: s.onlineExecuted === true,
        errorCode: typeof s.errorCode === "string" ? s.errorCode.replace(/[^A-Z_]/g, "").slice(0, 40) : null,
        width: typeof s.width === "number" ? s.width : null,
        height: typeof s.height === "number" ? s.height : null,
      };
    }
    return {
      commit: typeof raw.commit === "string" && /^[0-9a-f]{7,40}$/i.test(raw.commit) ? raw.commit : null,
      checkedAt: typeof raw.checkedAt === "string" ? raw.checkedAt.slice(0, 40) : null,
      stages,
    };
  } catch {
    return null;
  }
}

export function loadDeploymentRecord(
  storageRoot: string,
  projectRoot: string,
  production: boolean,
): DeploymentRecord {
  const stored = readJsonFile(deploymentStatusPath(storageRoot));
  const head = gitHead(projectRoot);
  if (stored?.status) {
    const deployed = stored.deployedCommit ?? head;
    const commitMismatch = Boolean(
      head && deployed && head.toLowerCase() !== String(deployed).toLowerCase(),
    );
    const baseMessage = stored.message ?? "";
    return {
      status: stored.status,
      requestedCommit: stored.requestedCommit ?? head,
      deployedCommit: deployed,
      previousCommit: stored.previousCommit ?? null,
      timestamp: stored.timestamp ?? new Date().toISOString(),
      result: stored.result ?? null,
      message: commitMismatch
        ? `${baseMessage}${baseMessage ? " " : ""}[WARN: runtime git HEAD ${head} differs from deployment record ${deployed}]`.trim()
        : baseMessage,
      lastFailure: stored.lastFailure ?? null,
      source: "deployment-file",
      runtimeGitHead: head,
      commitMismatch,
    };
  }
  if (!production) {
    return {
      status: "local",
      requestedCommit: head,
      deployedCommit: head,
      previousCommit: null,
      timestamp: new Date().toISOString(),
      result: null,
      message: "No CI/CD deployment record. This process is not a verified production deploy.",
      lastFailure: null,
      source: "local",
      runtimeGitHead: head,
      commitMismatch: false,
    };
  }
  return {
    status: head ? "github" : "failed",
    requestedCommit: head,
    deployedCommit: head,
    previousCommit: null,
    timestamp: new Date().toISOString(),
    result: head ? null : "failure",
    message: head
      ? "Production process is running, but no CI/CD status file exists yet. This is not a verified live deploy."
      : "Production git HEAD could not be read.",
    lastFailure: null,
    source: "git-head",
    runtimeGitHead: head,
    commitMismatch: false,
  };
}

export const DEPLOYMENT_PHASE_LABELS: Record<DeploymentPhase, string> = {
  local: "Local",
  github: "GitHub",
  deploying: "Deploying",
  verifying: "Verifying",
  live: "Live",
  failed: "Failed",
  rolled_back: "Rolled Back",
};

export function loadActiveReleaseRecord(release: ReleaseIdentity): DeploymentRecord {
  const root = "/var/lib/kwizera-release";
  function read(name: string): Record<string, unknown> {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, name), "utf8")) ?? {};
    } catch {
      return {};
    }
  }
  const verified = read("last-verified.json");
  const attempt = read("current-attempt.json");
  const matched = verified.activeSha === release.sha && verified.manifestDigest === release.manifestDigest
    && (verified.status === "ACTIVE_VERIFIED" || verified.status === "NO_OP_VERIFIED");
  const failure = attempt.status === "FAILED" || attempt.status === "RECOVERY_FAILED" || attempt.status === "ROLLED_BACK";
  const attemptSha = typeof attempt.target === "string" && /^[0-9a-f]{40}$/.test(attempt.target) ? attempt.target : null;
  return {
    status: matched ? "live" : "verifying",
    requestedCommit: attemptSha,
    deployedCommit: release.sha,
    previousCommit: null,
    timestamp: typeof verified.timestamp === "string" ? verified.timestamp : "",
    result: matched ? "success" : "in-progress",
    message: matched ? "Runtime matches the independently verified release." : "Waiting for verified activation.",
    lastFailure: failure ? {
      timestamp: typeof attempt.timestamp === "string" ? attempt.timestamp : "",
      commit: attemptSha,
      message: String(attempt.status) + " at " + String(attempt.stage ?? "unknown"),
    } : null,
    source: "release-transaction",
    runtimeGitHead: null,
    commitMismatch: !matched,
  };
}

export function isVerifiedLive(record: DeploymentRecord): boolean {
  return (
    record.status === "live"
    && record.result === "success"
    && record.commitMismatch !== true
  );
}

export function deploymentPhaseLabel(record: DeploymentRecord): string {
  if (record.status === "live" && !isVerifiedLive(record)) {
    return DEPLOYMENT_PHASE_LABELS.verifying;
  }
  return DEPLOYMENT_PHASE_LABELS[record.status];
}
