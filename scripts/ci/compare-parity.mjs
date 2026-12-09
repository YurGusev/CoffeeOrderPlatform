#!/usr/bin/env node
/**
 * Сравнивает два артефакта телеметрии полного CI и доказывает (или опровергает)
 * эквивалентность прогонов для одного candidate SHA.
 *
 * Коды выхода: 0 — эквивалентно, 1 — расхождение результата, 2 — артефакты
 * несопоставимы (разный SHA, отсутствие обязательной записи, дрейф окружения).
 * Код 2 не считается успехом.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./telemetry.mjs";

const AUXILIARY_PHASES = new Set([
  "install",
  "runner-queue",
  "resource-wait",
  "cleanup",
]);

const ENVIRONMENT_VERSIONS = ["docker", "compose"];

// scripts.check остаётся authority; манифест Phase Runner повторяет его порядок.
const REQUIRED_PHASES = JSON.parse(
  await readFile(new URL("./required-phases.json", import.meta.url), "utf8"),
).phases.map((phase) => phase.id);

function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function finding(exitCode, code, message, extra = {}) {
  return { exitCode, code, message, ...extra };
}

async function readJson(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(await readFile(path, "utf8"));
}

async function readArtifact(dir) {
  const path = join(dir, "phases.ndjson");
  if (!existsSync(path))
    return { dir, error: `phases.ndjson is missing in ${dir}` };
  try {
    const lines = (await readFile(path, "utf8")).split("\n").filter(Boolean);
    const phases = lines.map((line) => JSON.parse(line));
    for (const name of ["runner.ndjson", "tests.ndjson"]) {
      const file = join(dir, name);
      if (!existsSync(file)) continue;
      for (const line of (await readFile(file, "utf8"))
        .split("\n")
        .filter(Boolean)) {
        phases.push(JSON.parse(line));
      }
    }
    return {
      dir,
      phases,
      buildHashes: await readJson(join(dir, "build-hashes.json")),
      preflight: await readJson(join(dir, "preflight.json")),
    };
  } catch (error) {
    return { dir, error: `${path}: ${error?.message ?? String(error)}` };
  }
}

function phaseRecords(artifact) {
  // Вложенные записи инструментированных pnpm-скриптов имеют parentPhaseId и
  // не входят в 22 фазы scripts.check.
  return artifact.phases.filter(
    (record) => record?.recordType === "phase" && record.parentPhaseId === null,
  );
}

function candidateShas(records) {
  return [
    ...new Set(
      records
        .map((record) => record.sha)
        .filter((sha) => typeof sha === "string" && sha.length > 0),
    ),
  ].sort(compareStrings);
}

function testFileRecords(artifact) {
  return artifact.phases.filter((record) => record?.recordType === "test-file");
}

function compareTestFiles(left, right, findings) {
  const leftFiles = new Map(
    testFileRecords(left).map((record) => [record.file, record]),
  );
  const rightFiles = new Map(
    testFileRecords(right).map((record) => [record.file, record]),
  );
  const allFiles = [
    ...new Set([...leftFiles.keys(), ...rightFiles.keys()]),
  ].sort(compareStrings);
  for (const file of allFiles) {
    const leftRecord = leftFiles.get(file);
    const rightRecord = rightFiles.get(file);
    if (!leftRecord || !rightRecord) {
      findings.push(
        finding(
          1,
          "test-file-missing",
          `test file ${file ?? "<unknown>"} is present in only one artifact`,
          { file },
        ),
      );
      continue;
    }
    for (const key of ["tests", "pass", "fail", "skipped", "todo"]) {
      if (leftRecord[key] !== rightRecord[key])
        findings.push(
          finding(
            1,
            "test-count",
            `test file ${file}: ${key} ${leftRecord[key]} != ${rightRecord[key]}`,
            {
              file,
              metric: key,
              left: leftRecord[key],
              right: rightRecord[key],
            },
          ),
        );
    }
  }
}

function entriesByProject(artifact) {
  const projects = new Map();
  for (const entry of artifact.buildHashes?.entries ?? []) {
    const entries = projects.get(entry.project) ?? [];
    entries.push(`${entry.file}:${entry.sha256}`);
    projects.set(entry.project, entries);
  }
  for (const entries of projects.values()) entries.sort(compareStrings);
  return projects;
}

function compareBuildHashes(left, right, findings) {
  if (!left.buildHashes || !right.buildHashes) {
    findings.push(
      finding(
        2,
        "build-hashes-missing",
        "build-hashes.json is required in both artifacts",
        {
          left: Boolean(left.buildHashes),
          right: Boolean(right.buildHashes),
        },
      ),
    );
    return;
  }
  const leftProjects = entriesByProject(left);
  const rightProjects = entriesByProject(right);
  const allProjects = [
    ...new Set([...leftProjects.keys(), ...rightProjects.keys()]),
  ].sort(compareStrings);
  for (const project of allProjects) {
    const leftEntries = leftProjects.get(project) ?? [];
    const rightEntries = rightProjects.get(project) ?? [];
    if (JSON.stringify(leftEntries) !== JSON.stringify(rightEntries))
      findings.push(
        finding(
          1,
          "build-hashes-differ",
          `build output differs for ${project}`,
          { project },
        ),
      );
  }
}

function compareEnvironment(left, right, findings) {
  if (!left.preflight || !right.preflight) return;
  for (const key of ENVIRONMENT_VERSIONS) {
    const leftVersion = left.preflight.versions?.[key];
    const rightVersion = right.preflight.versions?.[key];
    if (leftVersion && rightVersion && leftVersion !== rightVersion)
      findings.push(
        finding(
          2,
          "environment-drift",
          `${key} version differs: ${leftVersion} != ${rightVersion}`,
          { version: key, left: leftVersion, right: rightVersion },
        ),
      );
  }
}

export function summarizeParity({ left, right, leftDir, rightDir, findings }) {
  const exitCode = findings.some((entry) => entry.exitCode === 2)
    ? 2
    : findings.some((entry) => entry.exitCode === 1)
      ? 1
      : 0;
  return {
    schemaVersion: 1,
    status:
      exitCode === 0
        ? "equivalent"
        : exitCode === 1
          ? "mismatch"
          : "incomparable",
    exitCode,
    candidateSha: {
      left: left ? candidateShas(phaseRecords(left)) : [],
      right: right ? candidateShas(phaseRecords(right)) : [],
    },
    environment: {
      compared: Boolean(left?.preflight && right?.preflight),
      docker: {
        left: left?.preflight?.versions?.docker ?? null,
        right: right?.preflight?.versions?.docker ?? null,
      },
      compose: {
        left: left?.preflight?.versions?.compose ?? null,
        right: right?.preflight?.versions?.compose ?? null,
      },
    },
    phases: {
      left: left
        ? phaseRecords(left).filter(
            (record) => !AUXILIARY_PHASES.has(record.phaseId),
          ).length
        : 0,
      right: right
        ? phaseRecords(right).filter(
            (record) => !AUXILIARY_PHASES.has(record.phaseId),
          ).length
        : 0,
    },
    findings,
    left: leftDir,
    right: rightDir,
  };
}

export async function compareParity(leftDir, rightDir) {
  const left = await readArtifact(resolve(leftDir));
  const right = await readArtifact(resolve(rightDir));
  const findings = [];
  if (left.error) findings.push(finding(2, "artifact-unavailable", left.error));
  if (right.error)
    findings.push(finding(2, "artifact-unavailable", right.error));
  if (left.error || right.error)
    return summarizeParity({
      left: null,
      right: null,
      leftDir,
      rightDir,
      findings,
    });

  const leftRecords = phaseRecords(left);
  const rightRecords = phaseRecords(right);

  const leftShas = candidateShas(leftRecords);
  const rightShas = candidateShas(rightRecords);
  if (leftShas.length !== 1 || rightShas.length !== 1) {
    findings.push(
      finding(
        2,
        "candidate-sha-missing",
        "both artifacts must contain exactly one candidate SHA",
        { left: leftShas, right: rightShas },
      ),
    );
  } else if (leftShas[0] !== rightShas[0]) {
    findings.push(
      finding(
        2,
        "candidate-sha-mismatch",
        `different candidate SHA: ${leftShas[0]} != ${rightShas[0]}`,
        { left: leftShas[0], right: rightShas[0] },
      ),
    );
  }

  for (const side of [
    ["left", leftRecords],
    ["right", rightRecords],
  ]) {
    const [name, records] = side;
    for (const phaseId of AUXILIARY_PHASES) {
      const matches = records.filter((record) => record.phaseId === phaseId);
      if (matches.length === 0) {
        findings.push(
          finding(
            0,
            "auxiliary-unmeasured",
            `${name}: ${phaseId} was not measured`,
            { side: name, phaseId },
          ),
        );
      } else if (matches.length > 1) {
        findings.push(
          finding(
            2,
            "auxiliary-record-duplicate",
            `${name}: expected one ${phaseId} record, got ${matches.length}`,
            { side: name, phaseId },
          ),
        );
      }
    }
  }

  const leftPhases = leftRecords.filter(
    (record) => !AUXILIARY_PHASES.has(record.phaseId),
  );
  const rightPhases = rightRecords.filter(
    (record) => !AUXILIARY_PHASES.has(record.phaseId),
  );
  const leftIds = leftPhases.map((record) => record.phaseId);
  const rightIds = rightPhases.map((record) => record.phaseId);
  const expectedIds = REQUIRED_PHASES.join("\u0000");
  if (leftIds.join("\u0000") !== rightIds.join("\u0000")) {
    findings.push(
      finding(1, "phase-list", "ordered phase list differs", {
        left: leftIds,
        right: rightIds,
      }),
    );
  } else if (leftIds.join("\u0000") !== expectedIds) {
    findings.push(
      finding(
        2,
        "phase-chain-incomplete",
        "both artifacts differ from the required scripts.check phase chain",
        { expected: REQUIRED_PHASES, actual: leftIds },
      ),
    );
  } else {
    for (const [index, phaseId] of leftIds.entries()) {
      const leftPhase = leftPhases[index];
      const rightPhase = rightPhases[index];
      if (
        !Number.isInteger(leftPhase.exitCode) ||
        !Number.isInteger(rightPhase.exitCode)
      ) {
        findings.push(
          finding(
            2,
            "phase-result-missing",
            `missing exit code for ${phaseId}`,
            {
              phaseId,
            },
          ),
        );
        continue;
      }
      if (
        leftPhase.status === "not-performed" ||
        rightPhase.status === "not-performed"
      ) {
        findings.push(
          finding(
            2,
            "phase-not-performed",
            `phase ${phaseId} was not performed`,
            {
              phaseId,
            },
          ),
        );
        continue;
      }
      if (leftPhase.exitCode !== rightPhase.exitCode)
        findings.push(
          finding(
            1,
            "phase-exit-code",
            `phase ${phaseId}: exit ${leftPhase.exitCode} != ${rightPhase.exitCode}`,
            {
              phaseId,
              left: leftPhase.exitCode,
              right: rightPhase.exitCode,
            },
          ),
        );
    }
  }

  if (
    testFileRecords(left).length === 0 ||
    testFileRecords(right).length === 0
  ) {
    findings.push(
      finding(
        2,
        "test-results-missing",
        "both artifacts must contain test-file records",
        {
          left: testFileRecords(left).length,
          right: testFileRecords(right).length,
        },
      ),
    );
  } else {
    compareTestFiles(left, right, findings);
  }
  compareBuildHashes(left, right, findings);
  compareEnvironment(left, right, findings);

  return summarizeParity({
    left,
    right,
    leftDir: resolve(leftDir),
    rightDir: resolve(rightDir),
    findings,
  });
}

function printText(report) {
  const titles = {
    equivalent: "EQUIVALENT",
    mismatch: "MISMATCH",
    incomparable: "INCOMPARABLE",
  };
  process.stdout.write(
    `parity: ${titles[report.status]} (exit ${report.exitCode})\n`,
  );
  process.stdout.write(
    `  sha: left=${report.candidateSha.left.join(",") || "none"} right=${report.candidateSha.right.join(",") || "none"}\n`,
  );
  process.stdout.write(
    `  phases: left=${report.phases.left} right=${report.phases.right}\n`,
  );
  for (const entry of report.findings)
    process.stdout.write(
      `  - [${entry.exitCode}] ${entry.code}: ${entry.message}\n`,
    );
}

async function main(argv) {
  const options = parseArgs(argv);
  if (!options.left || !options.right) {
    process.stderr.write(
      "usage: node scripts/ci/compare-parity.mjs --left DIR --right DIR [--json]\n",
    );
    process.exitCode = 2;
    return;
  }
  const report = await compareParity(options.left, options.right);
  if (options.json)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else printText(report);
  process.exitCode = report.exitCode;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
