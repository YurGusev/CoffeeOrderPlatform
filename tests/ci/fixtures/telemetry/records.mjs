import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const baseContext = {
  schemaVersion: 1,
  runId: "45123456789",
  attempt: 1,
  sha: "17f2008983291991ccc5069bbf7e47d41f094f28",
  workflow: "check",
  job: "check",
  runnerClass: "self-hosted",
};

export function phaseRecord(overrides = {}) {
  return {
    ...baseContext,
    recordType: "phase",
    phaseId: "typecheck",
    parentPhaseId: null,
    command: "pnpm typecheck",
    startedAt: "2026-11-30T09:00:00.123Z",
    finishedAt: "2026-11-30T09:00:42.456Z",
    durationMs: 42333,
    cpuUserMs: 38120,
    cpuSystemMs: 4102,
    peakRssBytes: 812345678,
    ioReadBytes: 123456789,
    ioWriteBytes: 987654,
    exitCode: 0,
    status: "passed",
    missingMetrics: [],
    ...overrides,
  };
}

export async function writeNdjson(path, records) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
  );
  return path;
}
