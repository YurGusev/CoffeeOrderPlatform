#!/usr/bin/env node
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./telemetry.mjs";

const requiredPhaseIds = JSON.parse(
  await readFile(new URL("./required-phases.json", import.meta.url), "utf8"),
).phases.map((phase) => phase.id);

export function percentile(sortedValues, fraction) {
  if (sortedValues.length === 0) return null;
  const rank = Math.ceil(fraction * sortedValues.length);
  return sortedValues[Math.min(sortedValues.length - 1, Math.max(0, rank - 1))];
}

export function summarizeRecords(
  records,
  { requiredPhases = requiredPhaseIds } = {},
) {
  const direct = new Map();
  const proxy = new Map();
  const state = new Map();
  const keyFor = (record) => `${record.runId}#${record.attempt ?? 1}`;
  for (const record of records) {
    if (record?.recordType !== "phase" || !record.runId) continue;
    const key = keyFor(record);
    if (!state.has(key)) state.set(key, { passed: new Set(), failed: false });
    const entry = state.get(key);
    if (record.phaseId === "cleanup" || record.metricKind === "proxy") continue;
    if (
      record.status !== "passed" ||
      record.exitCode !== 0 ||
      !Number.isSafeInteger(record.durationMs) ||
      record.missingMetrics?.includes("duration")
    ) {
      entry.failed = true;
      continue;
    }
    entry.passed.add(record.phaseId);
  }
  const eligible = new Set(
    [...state.entries()]
      .filter(
        ([, entry]) =>
          !entry.failed && requiredPhases.every((id) => entry.passed.has(id)),
      )
      .map(([key]) => key),
  );
  for (const record of records) {
    if (
      record?.recordType !== "phase" ||
      !eligible.has(keyFor(record)) ||
      record.status !== "passed" ||
      record.exitCode !== 0 ||
      !Number.isSafeInteger(record.durationMs) ||
      record.missingMetrics?.includes("duration")
    )
      continue;
    const target = record.metricKind === "proxy" ? proxy : direct;
    if (!target.has(record.phaseId)) target.set(record.phaseId, []);
    target.get(record.phaseId).push(record.durationMs);
  }
  const summarize = (groups) =>
    Object.fromEntries(
      [...groups.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([phaseId, values]) => {
          values.sort((left, right) => left - right);
          return [
            phaseId,
            {
              samples: values.length,
              p50Ms: percentile(values, 0.5),
              p90Ms: percentile(values, 0.9),
            },
          ];
        }),
    );
  return {
    runsConsidered: eligible.size,
    recordsConsidered: [...direct.values()].reduce(
      (sum, list) => sum + list.length,
      0,
    ),
    phases: summarize(direct),
    proxyPhases: summarize(proxy),
  };
}

async function ndjsonFiles(path) {
  const result = [];
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) result.push(...(await ndjsonFiles(child)));
    else if (entry.name === "phases.ndjson") result.push(child);
  }
  return result.sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

export async function summarizeTelemetry({ dir, file }) {
  const files = file ? [resolve(file)] : await ndjsonFiles(resolve(dir));
  const records = [];
  for (const path of files) {
    const lines = (await readFile(path, "utf8")).split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        records.push(JSON.parse(line));
      } catch {
        // A damaged line is not a measurement; the summary stays reproducible.
      }
    }
  }
  return { files: files.length, ...summarizeRecords(records) };
}

async function main(argv) {
  const options = parseArgs(argv);
  if (!options.dir && !options.file) {
    process.stderr.write(
      "usage: node scripts/ci/summarize-telemetry.mjs --dir DIR [--file FILE]\n",
    );
    process.exitCode = 2;
    return;
  }
  process.stdout.write(
    `${JSON.stringify(await summarizeTelemetry(options))}\n`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
