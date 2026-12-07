import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";

export interface ReleaseIdentity {
  sha: string;
  manifestDigest: string;
  pid: number;
}

export function readBootRelease(root: string, entry: string): ReleaseIdentity | null {
  if (process.env.KWIZERA_IMMUTABLE_RELEASE !== "1") return null;
  const pinnedRoot = realpathSync(root);
  const bytes = readFileSync(path.join(pinnedRoot, "release-manifest.json"));
  const manifest = JSON.parse(bytes.toString("utf8"));
  const hash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
  if (manifest.schemaVersion !== 1 || !/^[0-9a-f]{40}$/.test(manifest.sha) ||
      path.basename(pinnedRoot) !== manifest.sha ||
      manifest.artifacts?.[entry] !== hash(readFileSync(path.join(pinnedRoot, entry)))) {
    throw new Error("Immutable release boot verification failed");
  }
  return { sha: manifest.sha, manifestDigest: hash(bytes), pid: process.pid };
}
