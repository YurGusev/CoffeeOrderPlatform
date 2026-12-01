#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, runContext, validateRecord } from "./telemetry.mjs";

const API_URL = "https://api.github.com";

async function writeAtomic(destination, records) {
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  const pending = `${destination}.${randomUUID()}.tmp`;
  try {
    await writeFile(
      pending,
      records.map((record) => JSON.stringify(record)).join("\n") +
        (records.length ? "\n" : ""),
      { encoding: "utf8", mode: 0o600 },
    );
    await rename(pending, destination);
  } finally {
    await rm(pending, { force: true });
  }
}

async function ndjsonFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith(".ndjson")) files.push(path);
    if (entry.isDirectory()) files.push(...(await ndjsonFiles(path)));
  }
  return files.sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

export async function fetchJobs({ runId, attempt, repo, apiUrl, token }) {
  const response = await fetch(
    `${apiUrl}/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
    {
      headers: {
        accept: "application/vnd.github+json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!response.ok)
    throw new Error(`GitHub jobs API returned HTTP ${response.status}`);
  return (await response.json()).jobs ?? [];
}

const QUEUE_MISSING_METRICS = [
  "cpuUserMs",
  "cpuSystemMs",
  "peakRssBytes",
  "ioReadBytes",
  "ioWriteBytes",
];

function queueNotPerformed(runId, attempt, env, reason) {
  return validateRecord({
    schemaVersion: 1,
    recordType: "phase",
    ...runContext({
      ...env,
      GITHUB_RUN_ID: runId,
      GITHUB_RUN_ATTEMPT: attempt,
    }),
    phaseId: "runner-queue",
    parentPhaseId: null,
    command: "runner-queue",
    startedAt: null,
    finishedAt: null,
    durationMs: null,
    exitCode: 0,
    status: "not-performed",
    metricKind: "proxy",
    missingMetrics: ["duration"],
    reason,
  });
}

function queueRecord(jobs, runId, attempt, env) {
  const job = jobs.find(
    (entry) =>
      String(entry.run_id) === String(runId) &&
      entry.name === "check" &&
      (entry.run_attempt === undefined ||
        String(entry.run_attempt) === String(attempt)),
  );
  if (!job)
    return queueNotPerformed(runId, attempt, env, "runner-queue-job-not-found");
  if (!job.runner_id)
    return queueNotPerformed(
      runId,
      attempt,
      env,
      job.status === "skipped" || job.conclusion === "skipped"
        ? "runner-queue-job-skipped"
        : "runner-queue-runner-not-assigned",
    );
  if (!job.created_at || !job.started_at)
    return queueNotPerformed(
      runId,
      attempt,
      env,
      "runner-queue-timestamps-missing",
    );
  const durationMs = Math.round(
    new Date(job.started_at) - new Date(job.created_at),
  );
  if (!Number.isSafeInteger(durationMs) || durationMs < 0)
    return queueNotPerformed(
      runId,
      attempt,
      env,
      "runner-queue-timestamps-invalid",
    );
  return validateRecord({
    schemaVersion: 1,
    recordType: "phase",
    ...runContext({
      ...env,
      GITHUB_RUN_ID: runId,
      GITHUB_RUN_ATTEMPT: attempt,
    }),
    phaseId: "runner-queue",
    parentPhaseId: null,
    command: "runner-queue",
    startedAt: job.created_at,
    finishedAt: job.started_at,
    durationMs,
    cpuUserMs: null,
    cpuSystemMs: null,
    peakRssBytes: null,
    ioReadBytes: null,
    ioWriteBytes: null,
    exitCode: 0,
    status: "passed",
    metricKind: "proxy",
    missingMetrics: QUEUE_MISSING_METRICS,
  });
}

export async function collectRunTelemetry({
  artifactDir,
  outputDir,
  runId,
  attempt = 1,
  repo,
  apiUrl = API_URL,
  token = process.env.GITHUB_TOKEN,
  fetchJobs: jobsLoader = fetchJobs,
  env = process.env,
}) {
  const context = runContext({
    ...env,
    GITHUB_RUN_ID: runId,
    GITHUB_RUN_ATTEMPT: attempt,
  });
  const output = resolve(outputDir);
  const artifact = artifactDir ? resolve(artifactDir) : undefined;
  let records = [];
  let reason;
  try {
    if (!artifact) throw new Error("artifact directory is not configured");
    const files = await ndjsonFiles(artifact);
    if (files.length === 0) throw new Error("no NDJSON files in artifact");
    for (const file of files) {
      const lines = (await readFile(file, "utf8")).split("\n").filter(Boolean);
      for (const line of lines) {
        let record;
        try {
          record = JSON.parse(line);
        } catch {
          continue;
        }
        if (
          record?.runId &&
          record.runId !== "local" &&
          String(record.runId) !== String(runId)
        ) {
          reason = "foreign-run";
          break;
        }
        records.push(record);
      }
      if (reason) break;
    }
  } catch (error) {
    reason = "artifact-missing";
    process.stderr.write(
      `ci telemetry: artifact unavailable: ${error?.message ?? String(error)}\n`,
    );
  }
  const destination = join(output, "phases.ndjson");
  let queue;
  try {
    const jobs = await jobsLoader({ runId, attempt, repo, apiUrl, token });
    queue = queueRecord(jobs, runId, attempt, env);
  } catch (error) {
    process.stderr.write(
      `ci telemetry: runner queue proxy skipped: ${error?.message ?? String(error)}\n`,
    );
    queue = queueNotPerformed(
      runId,
      attempt,
      env,
      "runner-queue-api-unavailable",
    );
  }
  if (reason) {
    const records =
      reason === "foreign-run"
        ? [
            {
              schemaVersion: 1,
              recordType: "rejected",
              ...context,
              reason,
              status: "rejected",
            },
          ]
        : [
            {
              schemaVersion: 1,
              recordType: "absent",
              ...context,
              reason,
            },
            queue,
          ];
    await writeAtomic(destination, records);
    return { status: reason, records: records.length, output: destination };
  }
  const valid = [];
  for (const record of records) {
    try {
      valid.push(validateRecord(record));
    } catch (error) {
      process.stderr.write(
        `ci telemetry: invalid record dropped: ${error?.message ?? String(error)}\n`,
      );
    }
  }
  const directIds = new Set(
    valid
      .filter((record) => record.metricKind !== "proxy")
      .map((record) => record.phaseId),
  );
  if (!directIds.has(queue.phaseId)) valid.push(queue);
  await writeAtomic(destination, valid);
  return { status: "collected", records: valid.length, output: destination };
}

async function main(argv) {
  const options = parseArgs(argv);
  if (!options["run-id"] || !options.dir) {
    process.stderr.write(
      "usage: node scripts/ci/collect-run-telemetry.mjs --run-id ID --dir DIR [--artifact DIR] [--jobs FILE]\n",
    );
    process.exitCode = 2;
    return;
  }
  const jobsFile = options.jobs;
  const result = await collectRunTelemetry({
    artifactDir: options.artifact,
    outputDir: options.dir,
    runId: options["run-id"],
    attempt: options.attempt ?? process.env.GITHUB_RUN_ATTEMPT ?? 1,
    repo: options.repo ?? process.env.GITHUB_REPOSITORY ?? "",
    apiUrl: options["api-url"] ?? process.env.GITHUB_API_URL ?? API_URL,
    fetchJobs: jobsFile
      ? async () =>
          JSON.parse(await readFile(resolve(jobsFile), "utf8")).jobs ?? []
      : undefined,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
