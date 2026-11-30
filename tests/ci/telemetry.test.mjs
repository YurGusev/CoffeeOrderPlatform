import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { collectRunTelemetry } from "../../scripts/ci/collect-run-telemetry.mjs";
import { createTreeSampler } from "../../scripts/ci/resource-sampler.mjs";
import {
  appendRecord,
  runnerRecord,
  validateRecord,
} from "../../scripts/ci/telemetry.mjs";
import { summarizeRecords } from "../../scripts/ci/summarize-telemetry.mjs";
import {
  baseContext,
  phaseRecord,
  writeNdjson,
} from "./fixtures/telemetry/records.mjs";

const temporary = async (scope, t) => {
  const dir = await mkdtemp(join(tmpdir(), `ci-telemetry-${scope}-`));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

void test("record requires all fields", async (t) => {
  const dir = await temporary("schema", t);
  const incomplete = phaseRecord();
  delete incomplete.durationMs;
  assert.throws(() => validateRecord(incomplete), { code: "SCHEMA_REQUIRED" });
  const complete = phaseRecord();
  assert.equal(validateRecord(complete), complete);
  const file = join(dir, "phases.ndjson");
  await appendRecord(complete, file);
  assert.equal((await readFile(file, "utf8")).trim().split("\n").length, 1);
});

void test("missing metric is null", () => {
  const record = phaseRecord({
    peakRssBytes: null,
    missingMetrics: ["peakRssBytes"],
  });
  assert.doesNotThrow(() => validateRecord(record));
  assert.throws(
    () =>
      validateRecord(
        phaseRecord({ peakRssBytes: 0, missingMetrics: ["peakRssBytes"] }),
      ),
    { code: "SCHEMA_MISSING_METRIC" },
  );
  assert.throws(
    () => validateRecord(phaseRecord({ durationMs: null, missingMetrics: [] })),
    { code: "SCHEMA_MISSING_METRIC" },
  );
  assert.doesNotThrow(() =>
    validateRecord(runnerRecord({ phaseId: "install", durationMs: 12 })),
  );
});

void test("collector rejects foreign run", async (t) => {
  const dir = await temporary("foreign", t);
  const artifact = join(dir, "artifact");
  const output = join(dir, "output");
  await writeNdjson(join(artifact, "phases.ndjson"), [phaseRecord()]);
  const result = await collectRunTelemetry({
    artifactDir: artifact,
    outputDir: output,
    runId: "another-run",
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    env: { ...process.env, GITHUB_RUN_ID: "another-run" },
    fetchJobs: async () => [],
  });
  assert.equal(result.status, "foreign-run");
  const records = (await readFile(result.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(records[0].status, "rejected");
  assert.equal(records[0].recordType, "rejected");
});

void test("collector drops missing artifact and records a proxy queue phase", async (t) => {
  const dir = await temporary("collector", t);
  const output = join(dir, "output");
  const absent = await collectRunTelemetry({
    artifactDir: join(dir, "missing"),
    outputDir: output,
    runId: baseContext.runId,
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => [],
  });
  assert.equal(absent.status, "artifact-missing");
  assert.match(
    await readFile(absent.output, "utf8"),
    /"reason":"artifact-missing"/u,
  );

  const artifact = join(dir, "artifact");
  await writeNdjson(join(artifact, "phases.ndjson"), [
    phaseRecord({ phaseId: "typecheck" }),
    phaseRecord({ phaseId: "lint", startedAt: null }),
  ]);
  await writeNdjson(join(artifact, "tests.ndjson"), [
    {
      ...baseContext,
      recordType: "test-file",
      file: "tests/ci/a.test.mjs",
      tests: 2,
      pass: 2,
      fail: 0,
      skipped: 0,
      todo: 0,
      durationMs: 12,
    },
  ]);
  const collected = await collectRunTelemetry({
    artifactDir: artifact,
    outputDir: output,
    runId: baseContext.runId,
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => [
      {
        run_id: Number(baseContext.runId),
        name: "check",
        created_at: "2026-11-30T09:00:00.000Z",
        started_at: "2026-11-30T09:00:03.500Z",
      },
    ],
  });
  assert.equal(collected.status, "collected");
  const records = (await readFile(collected.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  for (const record of records)
    assert.doesNotThrow(() => validateRecord(record));
  assert.deepEqual(
    records
      .filter((record) => record.recordType === "phase")
      .map((record) => record.phaseId),
    ["typecheck", "lint", "runner-queue"],
  );
  assert.equal(
    records.find((record) => record.phaseId === "runner-queue").metricKind,
    "proxy",
  );
});

void test("summary computes p50 and p90 from successful runs with valid durations", () => {
  const summary = summarizeRecords(
    [
      phaseRecord({ runId: "1", phaseId: "typecheck", durationMs: 10 }),
      phaseRecord({ runId: "2", phaseId: "typecheck", durationMs: 20 }),
      phaseRecord({ runId: "3", phaseId: "typecheck", durationMs: 30 }),
      phaseRecord({
        runId: "4",
        phaseId: "typecheck",
        durationMs: null,
        missingMetrics: ["duration"],
      }),
      phaseRecord({
        runId: "5",
        phaseId: "typecheck",
        status: "failed",
        exitCode: 1,
      }),
      phaseRecord({
        runId: "6",
        phaseId: "runner-queue",
        durationMs: 5000,
        metricKind: "proxy",
        missingMetrics: [
          "cpuUserMs",
          "cpuSystemMs",
          "peakRssBytes",
          "ioReadBytes",
          "ioWriteBytes",
        ],
        cpuUserMs: null,
        cpuSystemMs: null,
        peakRssBytes: null,
        ioReadBytes: null,
        ioWriteBytes: null,
      }),
      phaseRecord({
        runId: "7",
        phaseId: "typecheck",
        durationMs: 40,
        missingMetrics: ["peakRssBytes"],
        peakRssBytes: null,
      }),
    ],
    { requiredPhases: [] },
  );
  assert.equal(summary.runsConsidered, 5);
  assert.equal(summary.phases.typecheck.samples, 4);
  assert.equal(summary.phases.typecheck.p50Ms, 20);
  assert.equal(summary.phases.typecheck.p90Ms, 40);
  assert.equal(summary.phases["runner-queue"], undefined);
  assert.equal(summary.proxyPhases["runner-queue"].p50Ms, 5000);
});

void test("summary excludes runs that failed any required phase", () => {
  const summary = summarizeRecords(
    [
      phaseRecord({ runId: "ok", phaseId: "a", durationMs: 10 }),
      phaseRecord({ runId: "ok", phaseId: "b", durationMs: 20 }),
      phaseRecord({ runId: "bad", phaseId: "a", durationMs: 10 }),
      phaseRecord({
        runId: "bad",
        phaseId: "b",
        durationMs: 20,
        status: "failed",
        exitCode: 1,
      }),
    ],
    { requiredPhases: ["a", "b"] },
  );
  assert.equal(summary.runsConsidered, 1);
  assert.equal(summary.phases.a.samples, 1);
  assert.equal(summary.phases.b.samples, 1);
});

void test("sampler counts initial counters of newly observed children", async () => {
  const sampler = createTreeSampler(process.pid, { intervalMs: 1000 });
  await sampler.start();
  const child = spawn(
    process.execPath,
    [
      "-e",
      "const end=Date.now()+250;while(Date.now()<end){};setTimeout(()=>{},1000)",
    ],
    { stdio: "ignore" },
  );
  try {
    await new Promise((resolve) => child.once("spawn", resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
    const metrics = await sampler.stop();
    assert.ok(
      metrics.cpuUserMs >= 100,
      `initial child CPU must be counted, got ${metrics.cpuUserMs}`,
    );
    assert.ok(!metrics.missingMetrics.includes("cpuUserMs"));
  } finally {
    child.kill("SIGKILL");
  }
});
