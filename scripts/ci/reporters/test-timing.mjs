import { Transform } from "node:stream";
import { relative } from "node:path";
import { runContext } from "../telemetry.mjs";

const integer = (value) => (Number.isFinite(value) ? Math.round(value) : 0);

/** One NDJSON line per test file; test order and results are untouched. */
export function recordFromEvent(event, env = process.env) {
  if (!event || event.type !== "test:summary" || !event.data?.file) return null;
  const { file, counts = {}, duration_ms: durationMs } = event.data;
  const record = {
    schemaVersion: 1,
    recordType: "test-file",
    ...runContext(env),
    parentPhaseId: env.CI_PHASE_ID ?? null,
    file: relative(process.cwd(), file).split("\\").join("/"),
    tests: integer(counts.tests),
    pass: integer(counts.passed),
    fail: integer(counts.failed),
    skipped: integer(counts.skipped),
    todo: integer(counts.todo),
    durationMs: integer(durationMs),
  };
  return JSON.stringify(record);
}

export class TestTimingReporter extends Transform {
  constructor(options = {}) {
    super({ objectMode: true });
    this.env = options.env ?? process.env;
  }

  _transform(event, _encoding, callback) {
    try {
      const line = recordFromEvent(event, this.env);
      if (line) this.push(`${line}\n`);
      callback();
    } catch (error) {
      callback(error);
    }
  }
}

export default TestTimingReporter;
