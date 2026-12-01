import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  collectRunTelemetry,
  fetchJobs,
} from "../../scripts/ci/collect-run-telemetry.mjs";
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
  const absentRecords = (await readFile(absent.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.match(absentRecords[0].reason, /artifact-missing/u);
  assert.equal(absentRecords[1].phaseId, "runner-queue");
  assert.equal(absentRecords[1].status, "not-performed");
  assert.equal(absentRecords[1].durationMs, null);
  assert.ok(absentRecords[1].missingMetrics.includes("duration"));
  assert.equal(absentRecords[1].reason, "runner-queue-job-not-found");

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
        status: "completed",
        conclusion: "success",
        runner_id: 1000007424,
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

void test("production jobs request scopes to the attempt", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, headers: options.headers });
    return { ok: true, json: async () => ({ jobs: [{ name: "check" }] }) };
  };
  try {
    const jobs = await fetchJobs({
      runId: "46471981589",
      attempt: 2,
      repo: "YurGusev/CoffeeOrderPlatform",
      apiUrl: "https://api.github.test",
      token: "token",
    });
    assert.equal(jobs.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(
    calls[0].url,
    "https://api.github.test/repos/YurGusev/CoffeeOrderPlatform/actions/runs/46471981589/attempts/2/jobs?per_page=100",
  );
  assert.equal(calls[0].headers.authorization, "Bearer token");
});

void test("collector obtains runner queue time without telemetry artifact", async (t) => {
  const dir = await temporary("queue-without-artifact", t);
  const result = await collectRunTelemetry({
    artifactDir: join(dir, "missing"),
    outputDir: join(dir, "output"),
    runId: baseContext.runId,
    attempt: 2,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => [
      {
        run_id: Number(baseContext.runId),
        run_attempt: 2,
        name: "check",
        status: "completed",
        conclusion: "success",
        runner_id: 1000007424,
        created_at: "2026-11-30T09:00:00.000Z",
        started_at: "2026-11-30T09:00:03.500Z",
      },
    ],
  });
  const records = (await readFile(result.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  const queue = records.find((record) => record.phaseId === "runner-queue");
  assert.equal(queue.status, "passed");
  assert.equal(queue.durationMs, 3500);
  assert.equal(queue.attempt, 2);
});

void test("collector marks missing runner queue data explicitly instead of zero", async (t) => {
  const dir = await temporary("queue-missing", t);
  const output = join(dir, "output");
  const result = await collectRunTelemetry({
    artifactDir: join(dir, "missing"),
    outputDir: output,
    runId: baseContext.runId,
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => [
      {
        run_id: Number(baseContext.runId),
        run_attempt: 2,
        name: "check",
        status: "completed",
        conclusion: "success",
        runner_id: 1000007424,
        created_at: "2026-11-30T09:00:00.000Z",
        started_at: "2026-11-30T09:00:03.500Z",
      },
    ],
  });
  const queue = (await readFile(result.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .find((record) => record.phaseId === "runner-queue");
  assert.equal(queue.status, "not-performed");
  assert.equal(queue.durationMs, null);
  assert.equal(queue.reason, "runner-queue-job-not-found");
  assert.ok(queue.missingMetrics.includes("duration"));
});

void test("collector marks runner queue API failure explicitly", async (t) => {
  const dir = await temporary("queue-api-failure", t);
  const result = await collectRunTelemetry({
    artifactDir: join(dir, "missing"),
    outputDir: join(dir, "output"),
    runId: baseContext.runId,
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => {
      throw new Error("jobs API unavailable");
    },
  });
  const queue = (await readFile(result.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .find((record) => record.phaseId === "runner-queue");
  assert.equal(queue.status, "not-performed");
  assert.equal(queue.durationMs, null);
  assert.equal(queue.reason, "runner-queue-api-unavailable");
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

void test("collector marks skipped job without runner as not-performed", async (t) => {
  const dir = await temporary("queue-skipped", t);
  const result = await collectRunTelemetry({
    artifactDir: join(dir, "missing"),
    outputDir: join(dir, "output"),
    runId: baseContext.runId,
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => [
      {
        run_id: Number(baseContext.runId),
        run_attempt: 1,
        name: "check",
        status: "completed",
        conclusion: "skipped",
        runner_id: null,
        created_at: "2026-11-30T17:19:18Z",
        started_at: "2026-11-30T17:19:18Z",
      },
    ],
  });
  const queue = (await readFile(result.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .find((record) => record.phaseId === "runner-queue");
  assert.equal(queue.status, "not-performed");
  assert.equal(queue.durationMs, null);
  assert.equal(queue.reason, "runner-queue-job-skipped");
  assert.ok(queue.missingMetrics.includes("duration"));
});

void test("collector keeps zero wait for an assigned runner", async (t) => {
  const dir = await temporary("queue-zero-assigned", t);
  const result = await collectRunTelemetry({
    artifactDir: join(dir, "missing"),
    outputDir: join(dir, "output"),
    runId: baseContext.runId,
    attempt: 1,
    repo: "YurGusev/CoffeeOrderPlatform",
    fetchJobs: async () => [
      {
        run_id: Number(baseContext.runId),
        run_attempt: 1,
        name: "check",
        status: "completed",
        conclusion: "success",
        runner_id: 1000007424,
        created_at: "2026-11-30T17:19:18Z",
        started_at: "2026-11-30T17:19:18Z",
      },
    ],
  });
  const queue = (await readFile(result.output, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse)
    .find((record) => record.phaseId === "runner-queue");
  assert.equal(queue.status, "passed");
  assert.equal(queue.durationMs, 0);
});
