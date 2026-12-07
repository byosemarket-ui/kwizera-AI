import fs from "node:fs";
const token = fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/)
  .find((line) => line.startsWith("KWIZERA_ADMIN_API_TOKEN="))?.slice("KWIZERA_ADMIN_API_TOKEN=".length)
  .trim().replace(/^(['"])(.*)\1$/, "$2");
if (!token || /[\r\n\0]/.test(token)) process.exit(78);
process.stdout.write(token);
