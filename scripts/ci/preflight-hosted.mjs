#!/usr/bin/env node
/**
 * Детерминированная проверка GitHub-hosted runner `ubuntu-24.04` перед полным
 * `pnpm check`. Скрипт только читает окружение и не меняет проверяемую цепочку.
 *
 * Каждая фактическая проверка отделена от сбора наблюдаемых значений: CLI
 * собирает версии, диск, Docker, Chromium и образ PostgreSQL, а чистая
 * `evaluatePreflight` применяет к ним фиксированные правила. Благодаря этому
 * отрицательные сценарии проверяются на фикстурах без реального runner.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statfsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { appendRecord, flush, parseArgs, runContext } from "./telemetry.mjs";

export const MINIMUM_FREE_BYTES = 6 * 1024 ** 3;

/** Коды отказа preflight; порядок совпадает с порядком проверок. */
export const PREFLIGHT_CODES = Object.freeze([
  "NODE_VERSION_MISMATCH",
  "NPM_VERSION_MISMATCH",
  "PNPM_VERSION_MISMATCH",
  "COREPACK_VERSION_MISMATCH",
  "TSC_VERSION_MISMATCH",
  "OXLINT_VERSION_MISMATCH",
  "AGE_VERSION_MISMATCH",
  "AGE_KEYGEN_VERSION_MISMATCH",
  "HOSTED_UID_MISMATCH",
  "HOSTED_DISK_INSUFFICIENT",
  "DOCKER_UNAVAILABLE",
  "COMPOSE_UNAVAILABLE",
  "CHROMIUM_MISSING",
  "IMAGE_PULL_FAILED",
]);

export const VERSION_CHECKS = Object.freeze([
  ["node", "NODE_VERSION_MISMATCH"],
  ["npm", "NPM_VERSION_MISMATCH"],
  ["pnpm", "PNPM_VERSION_MISMATCH"],
  ["corepack", "COREPACK_VERSION_MISMATCH"],
  ["tsc", "TSC_VERSION_MISMATCH"],
  ["oxlint", "OXLINT_VERSION_MISMATCH"],
  ["age", "AGE_VERSION_MISMATCH"],
  ["age-keygen", "AGE_KEYGEN_VERSION_MISMATCH"],
]);

const VERSION_PATTERN = /\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/u;

function expectedVersion(bom, key) {
  if (key === "tsc") return bom.typescript;
  if (key === "age-keygen") return bom.age;
  return bom[key];
}

/**
 * Применяет правила preflight к наблюдаемым значениям. Возвращает `code: null`,
 * когда runner пригоден, иначе код `PREFLIGHT:<CODE>` без префикса.
 */
export function evaluatePreflight({ observed, bom }) {
  for (const [key, code] of VERSION_CHECKS) {
    const expected = expectedVersion(bom, key);
    if (observed.versions[key] !== expected)
      return {
        code,
        detail: `${key}: expected ${expected}, got ${observed.versions[key]}`,
      };
  }
  if (observed.identity.uid !== 1000)
    return {
      code: "HOSTED_UID_MISMATCH",
      detail: `browser fixture requires uid 1000, got ${observed.identity.uid}`,
    };
  if (observed.disk.freeBytes < MINIMUM_FREE_BYTES)
    return {
      code: "HOSTED_DISK_INSUFFICIENT",
      detail: `free ${observed.disk.freeBytes} bytes < ${MINIMUM_FREE_BYTES}`,
    };
  if (observed.docker.exitCode !== 0)
    return { code: "DOCKER_UNAVAILABLE", detail: "docker info failed" };
  if (observed.compose.exitCode !== 0)
    return {
      code: "COMPOSE_UNAVAILABLE",
      detail: "docker compose version failed",
    };
  if (!observed.chromium.exists)
    return {
      code: "CHROMIUM_MISSING",
      detail: `missing ${observed.chromium.executablePath || "chromium"}`,
    };
  if (observed.image.exitCode !== 0)
    return {
      code: "IMAGE_PULL_FAILED",
      detail: `docker pull failed: ${observed.image.reference}`,
    };
  return { code: null, detail: null };
}

function lastVersion(text) {
  const matches = text.match(new RegExp(VERSION_PATTERN, "gu"));
  return matches?.at(-1) ?? "unavailable";
}

function readVersion(command, args, run) {
  const result = run(command, args, { encoding: "utf8" });
  if (result.error || result.status !== 0) return "unavailable";
  const fromStdout = lastVersion(result.stdout ?? "");
  return fromStdout === "unavailable"
    ? lastVersion(result.stderr ?? "")
    : fromStdout;
}

function readDisk(root) {
  const stats = statfsSync(root);
  return {
    path: root,
    freeBytes: Number(stats.bavail) * Number(stats.bsize),
    minimumBytes: MINIMUM_FREE_BYTES,
  };
}

/** Собирает фактические значения hosted runner; тесты вызывают только оценку. */
export function collectObserved({ root, bom, run = spawnSync }) {
  const dockerInfo = run("docker", ["info"], { encoding: "utf8" });
  const dockerVersion =
    dockerInfo.status === 0
      ? readVersion(
          "docker",
          ["version", "--format", "{{.Server.Version}}"],
          run,
        )
      : "unavailable";
  const composeVersion = run("docker", ["compose", "version"], {
    encoding: "utf8",
  });
  const chromiumPath = chromium.executablePath();
  return {
    versions: {
      node: process.version.replace(/^v/u, ""),
      npm: readVersion("npm", ["--version"], run),
      pnpm: readVersion("pnpm", ["--version"], run),
      corepack: readVersion("corepack", ["--version"], run),
      tsc: readVersion("pnpm", ["exec", "tsc", "--version"], run),
      oxlint: readVersion("pnpm", ["exec", "oxlint", "--version"], run),
      age: readVersion("age", ["--version"], run),
      "age-keygen": readVersion("age-keygen", ["--version"], run),
      docker: dockerVersion,
      compose:
        composeVersion.status === 0
          ? lastVersion(composeVersion.stdout ?? "")
          : "unavailable",
    },
    identity: { uid: process.getuid(), gid: process.getgid() },
    disk: readDisk(root),
    docker: { exitCode: dockerInfo.status ?? 1, version: dockerVersion },
    compose: {
      exitCode: composeVersion.status ?? 1,
      version: lastVersion(composeVersion.stdout ?? ""),
    },
    chromium: {
      executablePath: chromiumPath,
      exists: existsSync(chromiumPath),
    },
    image: {
      reference: bom.postgresFixtureImage,
      exitCode: 0,
      pulled: false,
    },
  };
}

/** Загружает закреплённый образ только после дешёвых проверок preflight. */
export function pullFixtureImage({ bom, run = spawnSync }) {
  const result = run("docker", ["pull", bom.postgresFixtureImage], {
    stdio: ["ignore", 2, 2],
  });
  return result.status ?? 1;
}

function preflightReport({ observed, bom, outcome, checkedAt }) {
  return {
    schemaVersion: 1,
    status: outcome.code ? "failed" : "passed",
    code: outcome.code,
    detail: outcome.detail,
    checkedAt,
    versions: observed.versions,
    identity: observed.identity,
    disk: observed.disk,
    docker: observed.docker,
    compose: observed.compose,
    chromium: observed.chromium,
    image: observed.image,
    expectations: {
      node: bom.node,
      npm: bom.npm,
      pnpm: bom.pnpm,
      corepack: bom.corepack,
      tsc: bom.typescript,
      oxlint: bom.oxlint,
      age: bom.age,
      ageKeygen: bom.age,
      uid: 1000,
      minimumFreeBytes: MINIMUM_FREE_BYTES,
    },
  };
}

async function recordResourceWait(telemetryDir, env) {
  const record = {
    schemaVersion: 1,
    recordType: "phase",
    ...runContext(env),
    phaseId: "resource-wait",
    parentPhaseId: null,
    command: "resource-wait",
    startedAt: null,
    finishedAt: new Date().toISOString(),
    durationMs: null,
    exitCode: 0,
    status: "not-performed",
    metricKind: "proxy",
    missingMetrics: ["duration"],
    reason: "no-shared-resource",
  };
  const file = join(telemetryDir, "runner.ndjson");
  await appendRecord(record, file);
  await flush(file);
}

async function main(argv) {
  const options = parseArgs(argv);
  const root = resolve(options.root ?? process.cwd());
  const telemetryDir = resolve(
    options["telemetry-dir"] ??
      process.env.CI_TELEMETRY_DIR ??
      join(root, ".ci-telemetry"),
  );
  const jsonOut = resolve(
    options["json-out"] ?? join(telemetryDir, "preflight.json"),
  );
  const bom = JSON.parse(
    await readFile(join(root, "config/toolchain-versions.json"), "utf8"),
  );
  const observed = collectObserved({ root, bom });
  let outcome = evaluatePreflight({ observed, bom });
  if (!outcome.code) {
    observed.image.exitCode = pullFixtureImage({ bom });
    observed.image.pulled = true;
    outcome = evaluatePreflight({ observed, bom });
  }
  const report = preflightReport({
    observed,
    bom,
    outcome,
    checkedAt: new Date().toISOString(),
  });

  await mkdir(dirname(jsonOut), { recursive: true, mode: 0o700 });
  await writeFile(jsonOut, `${JSON.stringify(report, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    await recordResourceWait(dirname(jsonOut), process.env);
  } catch (error) {
    process.stderr.write(
      `preflight: resource-wait record skipped: ${error?.message ?? String(error)}\n`,
    );
  }

  if (outcome.code) process.stderr.write(`preflight: ${outcome.detail}\n`);
  process.stdout.write(`PREFLIGHT:${outcome.code ?? "OK"}\n`);
  if (outcome.code) process.exitCode = 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
