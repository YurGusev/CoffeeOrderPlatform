#!/usr/bin/env node
import { spawn as spawnProcess } from "node:child_process";
import { constants } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createTreeSampler,
  DEFAULT_SAMPLING_INTERVAL_MS,
} from "./resource-sampler.mjs";
import { appendRecord, flush, runContext } from "./telemetry.mjs";

const telemetryDiagnostic = (error) =>
  process.stderr.write(
    `ci telemetry: phase record skipped: ${error?.message ?? String(error)}\n`,
  );

export function phaseIdentity(id, parentPhaseId) {
  return parentPhaseId && parentPhaseId !== id
    ? { phaseId: `${id}@${parentPhaseId}`, parentPhaseId }
    : { phaseId: id, parentPhaseId: parentPhaseId ?? null };
}

export async function spawnWithExitCode(command, args, options) {
  return new Promise((resolveExit) => {
    const child = spawnProcess(command, args, options);
    child.on("error", () => resolveExit({ exitCode: 127, child }));
    child.on("close", (code, signal) => {
      const signalNumber = signal ? constants.signals[signal] : undefined;
      resolveExit({
        exitCode: Number.isInteger(code)
          ? code
          : Number.isInteger(signalNumber)
            ? 128 + signalNumber
            : 1,
        child,
      });
    });
  });
}

/** Measure an async operation as a child phase without changing its behavior. */
export async function recordChildPhase(
  phaseId,
  run,
  { env = process.env } = {},
) {
  const telemetryDir = env.CI_TELEMETRY_DIR;
  if (!telemetryDir) return run();
  const identity = phaseIdentity(phaseId, env.CI_PHASE_ID);
  const startedAt = new Date().toISOString();
  const started = process.hrtime.bigint();
  const sampler = createTreeSampler(process.pid, {
    intervalMs: DEFAULT_SAMPLING_INTERVAL_MS,
  });
  let result;
  let failed = false;
  try {
    await sampler.start();
    result = await run();
    return result;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const metrics = await sampler.stop();
    const context = runContext(env);
    const measuredExitCode = failed
      ? 1
      : result && Number.isInteger(result.exitCode)
        ? result.exitCode
        : 0;
    try {
      const file = resolve(telemetryDir, "phases.ndjson");
      await appendRecord(
        {
          schemaVersion: 1,
          recordType: "phase",
          ...context,
          ...identity,
          command: phaseId,
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Math.round(
            Number(process.hrtime.bigint() - started) / 1e6,
          ),
          cpuUserMs: metrics.cpuUserMs,
          cpuSystemMs: metrics.cpuSystemMs,
          peakRssBytes: metrics.peakRssBytes,
          ioReadBytes: metrics.ioReadBytes,
          ioWriteBytes: metrics.ioWriteBytes,
          exitCode: measuredExitCode,
          status: measuredExitCode === 0 ? "passed" : "failed",
          missingMetrics: metrics.missingMetrics,
          metricKind: "direct",
          samplingIntervalMs: DEFAULT_SAMPLING_INTERVAL_MS,
        },
        file,
      );
      await flush(file);
    } catch (error) {
      telemetryDiagnostic(error);
    }
  }
}

/** Wrap one command: transparent without telemetry, one NDJSON phase with it. */
export async function runCommandPhase({
  id,
  command,
  args,
  env = process.env,
  telemetryDir = env.CI_TELEMETRY_DIR,
  spawn = spawnWithExitCode,
}) {
  const identity = phaseIdentity(id, env.CI_PHASE_ID);
  const childEnv = {
    ...env,
    CI_PHASE_ID: identity.phaseId,
    CI_PHASE_RUN_ID: runContext(env).runId,
  };
  if (telemetryDir) childEnv.CI_TELEMETRY_DIR = telemetryDir;
  if (!telemetryDir) {
    const result = await spawn(command, args, {
      env: childEnv,
      stdio: "inherit",
    });
    return result.exitCode;
  }
  const startedAt = new Date().toISOString();
  const started = process.hrtime.bigint();
  const sampler = createTreeSampler(process.pid, {
    intervalMs: DEFAULT_SAMPLING_INTERVAL_MS,
  });
  let result;
  try {
    await sampler.start();
    result = await spawn(command, args, { env: childEnv, stdio: "inherit" });
  } finally {
    const metrics = await sampler.stop();
    const context = runContext(env);
    try {
      const file = resolve(telemetryDir, "phases.ndjson");
      await appendRecord(
        {
          schemaVersion: 1,
          recordType: "phase",
          ...context,
          ...identity,
          command: [command, ...args].join(" "),
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Math.round(
            Number(process.hrtime.bigint() - started) / 1e6,
          ),
          cpuUserMs: metrics.cpuUserMs,
          cpuSystemMs: metrics.cpuSystemMs,
          peakRssBytes: metrics.peakRssBytes,
          ioReadBytes: metrics.ioReadBytes,
          ioWriteBytes: metrics.ioWriteBytes,
          exitCode: result?.exitCode ?? 1,
          status: result?.exitCode === 0 ? "passed" : "failed",
          missingMetrics: metrics.missingMetrics,
          metricKind: "direct",
          samplingIntervalMs: DEFAULT_SAMPLING_INTERVAL_MS,
        },
        file,
      );
      await flush(file);
    } catch (error) {
      telemetryDiagnostic(error);
    }
  }
  return result?.exitCode ?? 1;
}

export function parsePhaseArgs(argv) {
  const separator = argv.indexOf("--");
  if (separator === -1) return { id: undefined, command: undefined, args: [] };
  const before = argv.slice(0, separator);
  const idIndex = before.indexOf("--id");
  const id =
    idIndex !== -1
      ? before[idIndex + 1]
      : before.find((token) => token.startsWith("--id="))?.slice(5);
  const command = argv[separator + 1];
  return { id, command, args: argv.slice(separator + 2) };
}

async function main(argv) {
  const { id, command, args } = parsePhaseArgs(argv);
  if (!id || !command) {
    process.stderr.write(
      "usage: node scripts/ci/phase.mjs --id ID -- COMMAND [ARGS]\n",
    );
    process.exitCode = 2;
    return;
  }
  process.exitCode = await runCommandPhase({ id, command, args });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
