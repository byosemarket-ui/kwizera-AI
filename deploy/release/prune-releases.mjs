import fs from "node:fs";
import path from "node:path";

const [root, current, previous] = process.argv.slice(2);
if (root !== "/opt/kwizera-releases/releases" || fs.realpathSync(root) !== root) {
  throw Error("Unexpected managed release path");
}
const releases = fs.readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^[a-f0-9]{40}$/.test(entry.name))
  .map((entry) => path.join(root, entry.name))
  .filter((release) => release !== current && release !== previous &&
    fs.existsSync(path.join(release, "release-manifest.json")))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
for (const release of releases.slice(2)) {
  fs.rmSync(release, { recursive: true });
}
