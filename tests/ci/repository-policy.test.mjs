import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { evaluateRepositoryPolicy } from "../../scripts/ci/check-repository-policy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = resolve(HERE, "../../scripts/ci/repository-policy.json");
const SCRIPT_PATH = resolve(
  HERE,
  "../../scripts/ci/check-repository-policy.mjs",
);
const FIXTURES_PATH = resolve(HERE, "fixtures/repository-policy");
const CHECKED_AT = "2026-01-01T00:00:00.000Z";

const policy = JSON.parse(await readFile(POLICY_PATH, "utf8"));

async function fixtureState(name) {
  return JSON.parse(
    await readFile(resolve(FIXTURES_PATH, `${name}.json`), "utf8"),
  );
}

async function fixture(name) {
  return evaluateRepositoryPolicy({
    policy,
    ...(await fixtureState(name)),
    checkedAt: CHECKED_AT,
  });
}

async function mutatedValid(mutate) {
  const state = await fixtureState("valid");
  mutate(state);
  return evaluateRepositoryPolicy({ policy, ...state, checkedAt: CHECKED_AT });
}

async function cliResult(state) {
  const directory = await mkdtemp(join(tmpdir(), "repository-policy-"));
  try {
    const fixturePath = join(directory, "state.json");
    await writeFile(fixturePath, JSON.stringify(state), "utf8");
    const run = spawnSync(
      process.execPath,
      [SCRIPT_PATH, "--offline", "--fixture", fixturePath],
      { encoding: "utf8" },
    );
    return { exitCode: run.status, output: JSON.parse(run.stdout) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

void test("policy accepts reference ruleset", async () => {
  const result = await fixture("valid");
  assert.equal(result.status, "pass");
  assert.deepEqual(result.findings, []);
  assert.equal(result.checkedAt, CHECKED_AT);
});

void test("missing ruleset fails closed", async () => {
  const result = await fixture("no-ruleset");
  assert.equal(result.status, "fail");
  assert.ok(
    result.findings.some((finding) => finding.code === "RULESET_MISSING"),
  );

  const reference = await fixture("valid");
  const excluded = await mutatedValid((state) => {
    state.rulesets[0].conditions.ref_name.exclude = ["refs/heads/develop"];
  });
  const extraBranch = await mutatedValid((state) => {
    state.rulesets[0].conditions.ref_name.include.push("~ALL");
  });
  const linearHistory = await mutatedValid((state) => {
    state.rulesets[0].rules.push({
      type: "required_linear_history",
      parameters: {},
    });
  });
  const secondRuleset = await mutatedValid((state) => {
    state.rulesets.push({
      ...structuredClone(state.rulesets[0]),
      id: 2,
      name: "other-protection",
    });
  });
  const squashOnly = await mutatedValid((state) => {
    state.rulesets[0].rules[2].parameters.allowed_merge_methods = ["squash"];
  });
  const undeclaredRule = await mutatedValid((state) => {
    state.rulesets[0].rules.push({
      type: "required_deployments",
      parameters: {},
    });
  });
  assert.equal(reference.status, "pass");
  for (const result of [
    excluded,
    extraBranch,
    linearHistory,
    secondRuleset,
    squashOnly,
    undeclaredRule,
  ]) {
    assert.equal(result.status, "fail");
    assert.ok(
      result.findings.some((finding) => finding.code === "RULESET_MISSING"),
    );
  }
});

void test("agent bypass rejected", async () => {
  const result = await fixture("agent-bypass");
  assert.equal(result.status, "fail");
  assert.ok(result.findings.some((finding) => finding.code === "BYPASS_AGENT"));
});

void test("agent collaborator rejected", async () => {
  const result = await fixture("agent-collaborator");
  assert.equal(result.status, "fail");
  assert.ok(
    result.findings.some((finding) => finding.code === "AGENT_COLLABORATOR"),
  );
});

void test("write default token rejected", async () => {
  const result = await fixture("token-write");
  assert.equal(result.status, "fail");
  assert.ok(
    result.findings.some((finding) => finding.code === "TOKEN_WRITE_DEFAULT"),
  );
});

void test("required check source enforced", async () => {
  const result = await fixture("check-wrong-source");
  assert.equal(result.status, "fail");
  assert.ok(
    result.findings.some((finding) => finding.code === "REQUIRED_CHECK_SOURCE"),
  );
});

void test("review requirement enforced", async () => {
  const result = await fixture("review-disabled");
  assert.equal(result.status, "fail");
  assert.ok(
    result.findings.some((finding) => finding.code === "REVIEW_DISABLED"),
  );

  const extraApprovals = await mutatedValid((state) => {
    state.rulesets[0].rules[2].parameters.required_approving_review_count = 2;
  });
  assert.equal(extraApprovals.status, "fail");
  assert.ok(
    extraApprovals.findings.some(
      (finding) => finding.code === "REVIEW_DISABLED",
    ),
  );
});

void test("unreadable classic protection is not pass", async () => {
  const result = await fixture("classic-unreadable");
  assert.equal(result.status, "unverified");
  assert.ok(
    result.findings.some((finding) => finding.code === "CLASSIC_UNREADABLE"),
  );
});

void test("collaborators object is unverified", async () => {
  const state = await fixtureState("valid");
  state.collaborators = {};
  const result = evaluateRepositoryPolicy({
    policy,
    ...state,
    checkedAt: CHECKED_AT,
  });
  assert.equal(result.status, "unverified");
  assert.ok(
    result.findings.some((finding) => finding.code === "STATE_UNREADABLE"),
  );
  const cli = await cliResult(state);
  assert.equal(cli.exitCode, 2);
  assert.equal(cli.output.status, "unverified");
});

void test("missing allowed merge methods is unverified", async () => {
  const state = await fixtureState("valid");
  delete state.rulesets[0].rules[2].parameters.allowed_merge_methods;
  const result = evaluateRepositoryPolicy({
    policy,
    ...state,
    checkedAt: CHECKED_AT,
  });
  assert.equal(result.status, "unverified");
  assert.ok(
    result.findings.some((finding) => finding.code === "STATE_UNREADABLE"),
  );
  const cli = await cliResult(state);
  assert.equal(cli.exitCode, 2);
  assert.equal(cli.output.status, "unverified");
});

void test("extra allowed merge method fails", async () => {
  const state = await fixtureState("valid");
  state.rulesets[0].rules[2].parameters.allowed_merge_methods = [
    "merge",
    "squash",
  ];
  const result = evaluateRepositoryPolicy({
    policy,
    ...state,
    checkedAt: CHECKED_AT,
  });
  assert.equal(result.status, "fail");
  assert.ok(
    result.findings.some((finding) => finding.code === "RULESET_MISSING"),
  );
  const cli = await cliResult(state);
  assert.equal(cli.exitCode, 1);
  assert.equal(cli.output.status, "fail");
});

void test("policy script performs no writes", async () => {
  const source = await readFile(SCRIPT_PATH, "utf8");
  assert.match(source, /"api"/);
  for (const token of [
    "-X",
    "--method POST",
    "--method PATCH",
    "--method PUT",
    "--method DELETE",
  ]) {
    assert.ok(!source.includes(token), `запрещённый флаг: ${token}`);
  }
});
