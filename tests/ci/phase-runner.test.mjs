import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  loadManifest,
  parseCheckChain,
  runPhases,
} from "../../scripts/ci/phase-runner.mjs";
import { validateRecord } from "../../scripts/ci/telemetry.mjs";

const env = {
  ...process.env,
  GITHUB_RUN_ID: "45123456789",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_SHA: "17f2008983291991ccc5069bbf7e47d41f094f28",
  GITHUB_WORKFLOW: "check",
  GITHUB_JOB: "check",
};

const manifestFor = (ids) =>
  ids.map((id) => ({ id, command: `pnpm ${id}`, timeoutMs: 1000 }));

const temporary = async (scope, t) => {
  const dir = await mkdtemp(join(tmpdir(), `ci-phases-${scope}-`));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

void test("runs phases in manifest order", async (t) => {
  const dir = await temporary("order", t);
  const ids = ["a", "b", "c"];
  const calls = [];
  const exitCode = await runPhases({
    manifest: manifestFor(ids),
    checkChain: ids,
    telemetryDir: dir,
    env,
    cwd: dir,
    spawn: async (command, args, options) => {
      calls.push({ command, args, phaseId: options.env.CI_PHASE_ID });
      return { exitCode: 0 };
    },
  });
  assert.equal(exitCode, 0);
  assert.deepEqual(
    calls.map((call) => call.phaseId),
    ids,
  );
  assert.ok(calls.every((call) => call.command === "pnpm"));
  const records = (await readFile(join(dir, "phases.ndjson"), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  for (const record of records)
    assert.doesNotThrow(() => validateRecord(record));
  assert.deepEqual(
    records.map((record) => record.phaseId),
    [...ids, "cleanup"],
  );
  assert.ok(
    records
      .slice(0, ids.length)
      .every((record) => record.parentPhaseId === null),
  );
  assert.equal(records.at(-1).status, "not-performed");
  assert.deepEqual(records.at(-1).missingMetrics, ["duration"]);
});

void test("stops at first failure", async (t) => {
  const dir = await temporary("fail-fast", t);
  const ids = ["a", "b", "c"];
  const calls = [];
  const exitCode = await runPhases({
    manifest: manifestFor(ids),
    checkChain: ids,
    telemetryDir: dir,
    env,
    cwd: dir,
    spawn: async (_command, args) => {
      calls.push(args[0]);
      return { exitCode: args[0] === "b" ? 7 : 0 };
    },
  });
  assert.equal(exitCode, 7);
  assert.deepEqual(calls, ["a", "b"]);
  const records = (await readFile(join(dir, "phases.ndjson"), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.equal(records[1].phaseId, "b");
  assert.equal(records[1].status, "failed");
  assert.equal(records[1].exitCode, 7);
});

void test("telemetry failure does not change exit", async (t) => {
  const dir = await temporary("bad-telemetry", t);
  const blocked = join(dir, "not-a-directory");
  await writeFile(blocked, "occupied\n");
  const exitCode = await runPhases({
    manifest: manifestFor(["a"]),
    checkChain: ["a"],
    telemetryDir: join(blocked, "telemetry"),
    env,
    cwd: dir,
    spawn: async () => ({ exitCode: 3 }),
  });
  assert.equal(exitCode, 3);
});

void test("check chain stays the authority", async () => {
  assert.deepEqual(
    parseCheckChain({ scripts: { check: "pnpm a && pnpm b" } }),
    ["a", "b"],
  );
  assert.throws(
    () => parseCheckChain({ scripts: { check: "pnpm a || pnpm b" } }),
    /unsupported phase command/u,
  );
  const manifest = await loadManifest(
    new URL("../../scripts/ci/required-phases.json", import.meta.url),
  );
  const fromPackage = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(
    parseCheckChain(fromPackage),
    manifest.map((phase) => phase.id),
  );
  assert.equal(manifest.length, 22);
});
