import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import test from "node:test";

// This file runs in a fresh Node ESM process after the production build.
test("historical-only startup retries missing, unreadable and malformed offset archives", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "hfm-cold-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.KWIZERA_STORAGE_ROOT = root;
  const archive = await import("../../dist/ai/market-data/mt5-hfm/offset-archive.js");
  const { selectOffsetForBrokerCandle, normalizeHfmCandleOpenTime } = await import("../../dist/ai/market-data/mt5-hfm/candle-timestamp.js");
  const file = archive.resolveHfmOffsetArchivePath();
  const broker = 1800007200;
  const row = { offsetSec: 7200, observedAtBrokerSec: broker, observedAtGmtSec: broker - 7200, status: "NORMALIZED" };
  const valid = JSON.stringify({ provider: "HFM_MT5", schemaVersion: 1, observations: [row] });
  const lookup = () => selectOffsetForBrokerCandle(broker)?.offsetSec ?? null;
  assert.equal(lookup(), null);
  mkdirSync(dirname(file), { recursive: true });
  for (const raw of ["{", "{}", valid.replace("HFM_MT5", "OTHER"), valid.replace("7200,", "null,")]) {
    writeFileSync(file, raw);
    assert.equal(lookup(), null);
  }
  writeFileSync(file, valid);
  if (process.getuid?.() !== 0) {
    chmodSync(file, 0);
    assert.equal(lookup(), null);
    assert.equal((await archive.persistHfmOffsetArchive()).ok, false);
    chmodSync(file, 0o600);
    assert.equal(readFileSync(file, "utf8"), valid);
  }
  assert.equal(normalizeHfmCandleOpenTime({ brokerOpenTime: broker }).openTimeUtc, broker - 7200);
  assert.equal(lookup(), 7200);
  const loads = await Promise.all([archive.loadHfmOffsetArchive(), archive.loadHfmOffsetArchive()]);
  assert.deepEqual(loads.map(x => x.loaded), [1, 1]);
  archive.noteHfmOffsetArchiveObservation({ ...row, observedAtBrokerSec: broker + 60, observedAtGmtSec: broker - 7140 });
  const saved = archive.persistHfmOffsetArchive();
  archive.noteHfmOffsetArchiveObservation({ ...row, observedAtBrokerSec: broker + 90, observedAtGmtSec: broker - 7110 });
  assert.ok((await saved).ok);
  assert.ok((await archive.persistHfmOffsetArchive()).ok);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).observations[0].observedAtBrokerSec, broker + 90);
});
