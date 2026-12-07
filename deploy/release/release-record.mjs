import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const [root, id, target, status, stage, activeSha, manifestDigest] = process.argv.slice(2);
if (!/^\d+-\d+$/.test(id) || !/^[0-9a-f]{40}$/.test(target) || !/^[A-Z_]+$/.test(status)) {
  throw Error("Invalid deployment record identity");
}
const row = { id, target, status, stage, activeSha: activeSha || null,
  manifestDigest: manifestDigest || null, timestamp: new Date().toISOString() };
function atomic(file, contents) {
  const temporary = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(temporary, "wx", 0o644);
  try {
    fs.writeFileSync(fd, contents);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temporary, file);
  const directory = fs.openSync(path.dirname(file), "r");
  try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
}
const text = JSON.stringify(row) + "\n";
const key = Date.now() + "-" + randomUUID();
atomic(path.join(root, "attempts", id + "-" + key + ".json"), text);
atomic(path.join(root, "current-attempt.json"), text);
atomic(path.join(root, "attempts", id + "-latest.json"), text);
if (status === "ACTIVE_VERIFIED" || status === "NO_OP_VERIFIED") {
  atomic(path.join(root, "last-verified.json"), text);
}
console.log(text.trim());
