#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordChildPhase, spawnWithExitCode } from "./phase.mjs";
import { appendRecord, flush, parseArgs, runContext } from "./telemetry.mjs";

const PHASE_COMMAND = /^pnpm\s+([A-Za-z0-9:_-]+)$/u;

export function parseCheckChain(packageJson) {
  const chain = packageJson?.scripts?.check;
  if (typeof chain !== "string")
    throw new Error("package.json scripts.check must be a string");
  const scripts = chain
    .split("&&")
    .map((part) => part.trim())
    .filter(Boolean);
  const ids = scripts.map((script) => {
    const match = PHASE_COMMAND.exec(script);
    if (!match) throw new Error(`unsupported phase command: ${script}`);
    return match[1];
  });
  if (new Set(ids).size !== ids.length)
    throw new Error("scripts.check contains duplicate phases");
  return ids;
}

export async function loadManifest(path) {
  const parsed = JSON.parse(await readFile(path, "utf8"));
  const phases = Array.isArray(parsed) ? parsed : parsed.phases;
  if (!Array.isArray(phases) || phases.length === 0)
    throw new Error("phase manifest must contain a non-empty phases array");
  for (const phase of phases) {
    if (
      !phase ||
      typeof phase.id !== "string" ||
      typeof phase.command !== "string" ||
      !Number.isSafeInteger(phase.timeoutMs) ||
      phase.timeoutMs <= 0
    )
      throw new Error(`invalid phase manifest entry: ${JSON.stringify(phase)}`);
  }
  return phases;
}

async function writeCleanup(telemetryDir, env) {
  try {
    const file = resolve(telemetryDir, "phases.ndjson");
    await appendRecord(
      {
        schemaVersion: 1,
        recordType: "phase",
        ...runContext(env),
        phaseId: "cleanup",
        parentPhaseId: null,
        command: "cleanup",
        startedAt: null,
        finishedAt: new Date().toISOString(),
        durationMs: null,
        exitCode: 0,
        status: "not-performed",
        missingMetrics: ["duration"],
      },
      file,
    );
    await flush(file);
  } catch (error) {
    process.stderr.write(
      `ci telemetry: cleanup record skipped: ${error?.message ?? String(error)}\n`,
    );
  }
}

/** Sequential, fail-fast phase execution; scripts.check stays the authority. */
export async function runPhases({
  manifest,
  telemetryDir = process.env.CI_TELEMETRY_DIR,
  spawn,
  env = process.env,
  cwd = process.cwd(),
  checkChain,
  readPackage,
}) {
  const phases =
    typeof manifest === "string" ? await loadManifest(manifest) : manifest;
  const chain =
    checkChain ??
    parseCheckChain(
      typeof readPackage === "function"
        ? await readPackage()
        : JSON.parse(
            await readFile(readPackage ?? resolve(cwd, "package.json"), "utf8"),
          ),
    );
  const known = new Set(chain);
  const manifestIds = phases.map((phase) => phase.id);
  if (new Set(manifestIds).size !== manifestIds.length)
    throw new Error("phase manifest contains duplicate ids");
  for (const id of manifestIds)
    if (!known.has(id))
      throw new Error(`phase absent from scripts.check: ${id}`);
  if (manifestIds.join("|") !== chain.join("|"))
    process.stderr.write(
      "ci telemetry: manifest order differs from scripts.check; using scripts.check order\n",
    );
  const timeouts = new Map(phases.map((phase) => [phase.id, phase.timeoutMs]));
  const measurementEnv = { ...env, CI_TELEMETRY_DIR: telemetryDir };
  delete measurementEnv.CI_PHASE_ID;
  const runOne = async (id) => {
    const phaseEnv = {
      ...env,
      CI_PHASE_ID: id,
      CI_PHASE_RUN_ID: runContext(env).runId,
      ...(telemetryDir ? { CI_TELEMETRY_DIR: telemetryDir } : {}),
    };
    const result = await spawn("pnpm", [id], {
      cwd,
      env: phaseEnv,
      stdio: "inherit",
      timeout: timeouts.get(id),
    });
    return result?.exitCode ?? 1;
  };
  let exitCode = 0;
  for (const id of chain) {
    const result = telemetryDir
      ? await recordChildPhase(
          id,
          async () => ({ exitCode: await runOne(id) }),
          { env: measurementEnv },
        )
      : { exitCode: await runOne(id) };
    const code = result?.exitCode ?? result;
    if (Number.isInteger(code) && code !== 0) {
      exitCode = code;
      break;
    }
  }
  if (telemetryDir) await writeCleanup(telemetryDir, env);
  return exitCode;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (!options.manifest) {
    process.stderr.write(
      "usage: node scripts/ci/phase-runner.mjs --manifest FILE\n",
    );
    process.exitCode = 2;
    return;
  }
  process.exitCode = await runPhases({
    manifest: options.manifest,
    spawn: spawnWithExitCode,
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
