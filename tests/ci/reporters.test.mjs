import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import {
  recordFromEvent,
  TestTimingReporter,
} from "../../scripts/ci/reporters/test-timing.mjs";
import { validateRecord } from "../../scripts/ci/telemetry.mjs";

const env = {
  ...process.env,
  CI_PHASE_ID: "test",
  GITHUB_RUN_ID: "45123456789",
  GITHUB_RUN_ATTEMPT: "1",
};

const summary = (name, passed) => ({
  type: "test:summary",
  data: {
    file: join(process.cwd(), name),
    counts: { tests: 2, passed, failed: 2 - passed, skipped: 0, todo: 0 },
    duration_ms: 12.6,
  },
});

async function collect(events) {
  const reporter = new TestTimingReporter({ env });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    reporter.on("data", (chunk) => chunks.push(chunk));
    reporter.on("end", resolve);
    reporter.on("error", reject);
  });
  for (const event of events) reporter.write(event);
  reporter.end();
  await done;
  return chunks.join("");
}

void test("one record per file", async () => {
  const output = await collect([
    { type: "test:start", data: {} },
    summary("tests/ci/a.test.mjs", 2),
    summary("tests/ci/b.test.mjs", 1),
    { type: "test:summary", data: { counts: { tests: 1 } } },
  ]);
  const lines = output.trim().split("\n");
  assert.equal(lines.length, 2);
  const records = lines.map(JSON.parse);
  for (const record of records)
    assert.doesNotThrow(() => validateRecord(record));
  assert.deepEqual(
    records.map((record) => record.file),
    ["tests/ci/a.test.mjs", "tests/ci/b.test.mjs"],
  );
  assert.deepEqual(
    records.map((record) => record.pass),
    [2, 1],
  );
  assert.ok(records.every((record) => record.recordType === "test-file"));
  assert.ok(records.every((record) => record.parentPhaseId === "test"));
  assert.equal(recordFromEvent({ type: "test:pass", data: {} }, env), null);
});
