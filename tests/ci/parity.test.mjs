import assert from "node:assert/strict";
import test from "node:test";
import { compareParity } from "../../scripts/ci/compare-parity.mjs";

const fixture = (name) =>
  new URL(`./fixtures/parity/${name}`, import.meta.url).pathname;

async function compare(right) {
  return compareParity(fixture("base"), fixture(right));
}

void test("identical artifacts match", async () => {
  const report = await compare("base");
  assert.equal(report.exitCode, 0);
  assert.equal(report.status, "equivalent");
  assert.equal(report.phases.left, 21);
  assert.equal(report.phases.right, 21);
  assert.deepEqual(report.findings, []);
});

void test("exit code difference fails", async () => {
  const report = await compare("exit-mismatch");
  assert.equal(report.exitCode, 1);
  assert.equal(report.status, "mismatch");
  assert.ok(
    report.findings.some((entry) => entry.phaseId === "test"),
    "report names the differing phase",
  );
});

void test("sha difference is incomparable", async () => {
  const report = await compare("sha-mismatch");
  assert.equal(report.exitCode, 2);
  assert.equal(report.status, "incomparable");
});

void test("docker drift is incomparable", async () => {
  const report = await compare("docker-drift");
  assert.equal(report.exitCode, 2);
  assert.ok(
    report.findings.some(
      (entry) =>
        entry.code === "environment-drift" && entry.version === "docker",
    ),
  );
});

void test("missing phase fails", async () => {
  const report = await compare("missing-phase");
  assert.equal(report.exitCode, 1);
  assert.ok(
    report.findings.some((entry) => entry.code === "phase-list"),
    "report names the phase list difference",
  );
  const identicalIncomplete = await compareParity(
    fixture("missing-phase"),
    fixture("missing-phase"),
  );
  assert.equal(
    identicalIncomplete.exitCode,
    2,
    "two equally incomplete artifacts are incomparable",
  );
});

void test("test count difference fails", async () => {
  const report = await compare("tests-mismatch");
  assert.equal(report.exitCode, 1);
  assert.ok(
    report.findings.some(
      (entry) =>
        entry.code === "test-count" && entry.file === "tests/a.test.mjs",
    ),
  );
});
