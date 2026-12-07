import fs from "node:fs";
const pid = process.argv[2];
if (!/^[1-9][0-9]*$/.test(pid ?? "")) throw Error("Missing active process");
const fields = fs.readFileSync("/proc/" + pid + "/environ", "utf8").split("\0");
if (!fields.includes("KWIZERA_E4_POLICY_ENFORCEMENT=1")) throw Error("E4 baseline is not enforced");
if (!fields.includes("KWIZERA_STORAGE_ROOT=/var/lib/kwizera-ai-studio")) {
  throw Error("Active storage root requires explicit cutover verification");
}
