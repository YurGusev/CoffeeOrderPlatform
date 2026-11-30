#!/usr/bin/env node
/**
 * Read-only проверка политики прав репозитория.
 *
 * Источник ожидаемого состояния — scripts/ci/repository-policy.json.
 * Режим `--offline --fixture <path>` читает локальный JSON и не обращается к сети.
 * Live-режим читает состояние GitHub CLI только GET-запросами: мутирующих
 * методов и флагов в этом файле нет.
 *
 * Вывод — JSON `{status, checkedAt, findings}`. Коды выхода: 0 — состояние
 * совпадает, 1 — расхождение, 2 — чтение недоступно или состояние неполное.
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = resolve(HERE, "repository-policy.json");
const EXIT_CODES = Object.freeze({ pass: 0, fail: 1, unverified: 2 });

function same(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    return (
      left.length === right.length &&
      left.every((value, index) => same(value, right[index]))
    );
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every(
        (key, index) => key === rightKeys[index] && same(left[key], right[key]),
      )
    );
  }
  return false;
}

function normalizeRules(rules) {
  const normalized = {};
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (rule && typeof rule.type === "string")
      normalized[rule.type] = rule.parameters ?? {};
  }
  return normalized;
}

function refPatternMatches(pattern, reference, defaultBranch) {
  if (pattern === "~ALL") return true;
  if (pattern === "~DEFAULT_BRANCH")
    return reference === `refs/heads/${defaultBranch}`;
  const body = String(pattern)
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\*/g, ".*")
    .replace(/\\\?/g, ".");
  return new RegExp(`^${body}$`).test(reference);
}

function findRuleset(rulesets, expected, defaultBranch) {
  if (!Array.isArray(rulesets)) return undefined;
  const expectedInclude = expected.conditions?.ref_name?.include ?? [];
  return rulesets.find((entry) => {
    if (!entry || typeof entry !== "object") return false;
    if (
      entry.name !== expected.name ||
      entry.target !== expected.target ||
      entry.enforcement !== expected.enforcement
    )
      return false;
    const conditions = entry.conditions?.ref_name;
    const include = conditions?.include;
    const exclude = Array.isArray(conditions?.exclude)
      ? conditions.exclude
      : [];
    return (
      Array.isArray(include) &&
      include.length === expectedInclude.length &&
      expectedInclude.every((ref) => include.includes(ref)) &&
      expectedInclude.every(
        (ref) =>
          !exclude.some((pattern) =>
            refPatternMatches(pattern, ref, defaultBranch),
          ),
      )
    );
  });
}

function appliesToRef(entry, reference, defaultBranch) {
  if (entry?.enforcement !== "active" || entry?.target !== "branch")
    return false;
  const conditions = entry.conditions?.ref_name;
  const include = Array.isArray(conditions?.include) ? conditions.include : [];
  const exclude = Array.isArray(conditions?.exclude) ? conditions.exclude : [];
  return (
    include.some((pattern) =>
      refPatternMatches(pattern, reference, defaultBranch),
    ) &&
    !exclude.some((pattern) =>
      refPatternMatches(pattern, reference, defaultBranch),
    )
  );
}

/**
 * Сравнивает снимок состояния с политикой. `null` в любом поле означает,
 * что состояние не прочитано: такой результат никогда не считается успехом.
 */
export function evaluateRepositoryPolicy(input) {
  const {
    policy,
    rulesets,
    classicProtection,
    workflowPermissions,
    collaborators,
  } = input;
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const findings = [];
  const add = (code, expected, actual) => {
    findings.push({ code, expected, actual });
  };

  if (rulesets === null || rulesets === undefined)
    add("STATE_UNREADABLE", "readable rulesets", null);
  if (!Array.isArray(collaborators))
    add(
      "STATE_UNREADABLE",
      "array of direct collaborators",
      collaborators ?? null,
    );
  if (workflowPermissions === null || workflowPermissions === undefined)
    add("STATE_UNREADABLE", "readable workflow permissions", null);
  if (classicProtection === null || classicProtection === undefined)
    add("CLASSIC_UNREADABLE", "readable classic branch protection", null);

  const expectedRuleset = policy.ruleset;
  const ruleset = findRuleset(rulesets, expectedRuleset, policy.branch);
  const applicable = Array.isArray(rulesets)
    ? rulesets.filter((entry) =>
        appliesToRef(entry, `refs/heads/${policy.branch}`, policy.branch),
      )
    : [];
  if (applicable.length > 1)
    add(
      "RULESET_MISSING",
      [expectedRuleset.name],
      applicable.map((entry) => entry.name ?? null),
    );

  if (Array.isArray(rulesets) && !ruleset) {
    add(
      "RULESET_MISSING",
      {
        name: expectedRuleset.name,
        target: expectedRuleset.target,
        enforcement: expectedRuleset.enforcement,
        conditions: expectedRuleset.conditions,
      },
      rulesets.map((entry) => ({
        name: entry?.name ?? null,
        target: entry?.target ?? null,
        enforcement: entry?.enforcement ?? null,
      })),
    );
  } else if (ruleset) {
    const actualRules = normalizeRules(ruleset.rules);
    const expectedRules = normalizeRules(expectedRuleset.rules);

    for (const type of ["deletion", "non_fast_forward"]) {
      if (!Object.hasOwn(actualRules, type))
        add(
          "RULESET_MISSING",
          { [`rules.${type}`]: expectedRules[type] },
          null,
        );
    }
    if (
      !same(Object.keys(actualRules).sort(), Object.keys(expectedRules).sort())
    )
      add(
        "RULESET_MISSING",
        Object.keys(expectedRules).sort(),
        Object.keys(actualRules).sort(),
      );

    const pullRequest = actualRules.pull_request ?? {};
    const expectedPullRequest = expectedRules.pull_request ?? {};
    for (const field of [
      "dismiss_stale_reviews_on_push",
      "require_code_owner_review",
      "require_last_push_approval",
      "required_review_thread_resolution",
    ]) {
      if (!same(pullRequest[field], expectedPullRequest[field]))
        add(
          "RULESET_MISSING",
          { [`rules.pull_request.${field}`]: expectedPullRequest[field] },
          { [`rules.pull_request.${field}`]: pullRequest[field] ?? null },
        );
    }

    const reviewCount = pullRequest.required_approving_review_count;
    const expectedReviewCount =
      expectedPullRequest.required_approving_review_count;
    if (reviewCount !== expectedReviewCount)
      add("REVIEW_DISABLED", expectedReviewCount, reviewCount ?? null);

    const mergeMethods = pullRequest.allowed_merge_methods;
    if (!Array.isArray(mergeMethods)) {
      add("STATE_UNREADABLE", "pull_request.allowed_merge_methods", null);
    } else if (!same(mergeMethods, expectedPullRequest.allowed_merge_methods)) {
      add(
        "RULESET_MISSING",
        {
          "rules.pull_request.allowed_merge_methods":
            expectedPullRequest.allowed_merge_methods,
        },
        { "rules.pull_request.allowed_merge_methods": mergeMethods },
      );
    }

    const statusChecks = actualRules.required_status_checks ?? {};
    const expectedStatusChecks = expectedRules.required_status_checks ?? {};
    if (
      !same(
        statusChecks.strict_required_status_checks_policy,
        expectedStatusChecks.strict_required_status_checks_policy,
      )
    )
      add(
        "RULESET_MISSING",
        {
          "rules.required_status_checks.strict_required_status_checks_policy":
            expectedStatusChecks.strict_required_status_checks_policy,
        },
        {
          "rules.required_status_checks.strict_required_status_checks_policy":
            statusChecks.strict_required_status_checks_policy ?? null,
        },
      );

    const expectedCheck = {
      context: policy.requiredStatusCheck.context,
      app_id: policy.requiredStatusCheck.appId,
    };
    // Ruleset использует required_status_checks/integration_id, classic — checks/app_id.
    const checksField =
      statusChecks.required_status_checks ?? statusChecks.checks;
    const actualChecks = Array.isArray(checksField)
      ? checksField.map((check) => ({
          context: check?.context ?? null,
          app_id: check?.app_id ?? check?.integration_id ?? null,
        }))
      : null;
    if (!same(actualChecks, [expectedCheck]))
      add("REQUIRED_CHECK_SOURCE", [expectedCheck], actualChecks);

    const bypassActors = ruleset.bypass_actors;
    if (!Array.isArray(bypassActors) || bypassActors.length > 0)
      add("BYPASS_AGENT", expectedRuleset.bypass_actors, bypassActors ?? null);
  }

  const forbiddenLogins = new Set(
    (policy.forbiddenCollaborators ?? []).map((login) =>
      String(login).toLowerCase(),
    ),
  );
  const agentCollaborators = (Array.isArray(collaborators) ? collaborators : [])
    .filter(
      (entry) =>
        entry && forbiddenLogins.has(String(entry.login ?? "").toLowerCase()),
    )
    .map((entry) => entry.login);
  if (agentCollaborators.length > 0)
    add(
      "AGENT_COLLABORATOR",
      policy.forbiddenCollaborators,
      agentCollaborators,
    );

  const expectedPermissions = policy.defaultWorkflowPermissions;
  if (workflowPermissions !== null && workflowPermissions !== undefined) {
    for (const field of [
      "default_workflow_permissions",
      "can_approve_pull_request_reviews",
    ]) {
      if (!same(workflowPermissions[field], expectedPermissions[field]))
        add(
          "TOKEN_WRITE_DEFAULT",
          { [field]: expectedPermissions[field] },
          { [field]: workflowPermissions[field] ?? null },
        );
    }
  }

  const unreadable = findings.some(
    (finding) =>
      finding.code === "CLASSIC_UNREADABLE" ||
      finding.code === "STATE_UNREADABLE",
  );
  const status = unreadable
    ? "unverified"
    : findings.length > 0
      ? "fail"
      : "pass";
  return { status, checkedAt, findings };
}

function parseArgs(argv) {
  const options = {
    offline: false,
    fixture: undefined,
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--offline") options.offline = true;
    else if (argument === "--fixture") options.fixture = argv[++index];
    else if (argument.startsWith("--fixture="))
      options.fixture = argument.slice("--fixture=".length);
    // Флаг принят для совместимости: вывод всегда JSON.
    else if (argument === "--json") options.json = true;
    else if (argument === "--help") options.help = true;
    else throw new Error(`неизвестный аргумент: ${argument}`);
  }
  return options;
}

async function readFixture(fixturePath) {
  const raw = JSON.parse(await readFile(fixturePath, "utf8"));
  return {
    rulesets: raw.rulesets,
    classicProtection: raw.classicProtection,
    workflowPermissions: raw.workflowPermissions,
    collaborators: raw.collaborators,
  };
}

function apiGet(endpoint) {
  return JSON.parse(
    execFileSync("gh", ["api", endpoint], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}

function apiGetAll(endpoint) {
  const output = execFileSync(
    "gh",
    ["api", "--paginate", "--jq", ".[]", endpoint],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function tryApi(read) {
  try {
    return read();
  } catch {
    return null;
  }
}

function readClassicProtection(repository) {
  try {
    return apiGet(`repos/${repository}/branches/develop/protection`);
  } catch (error) {
    const response = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    // Только явный ответ «ветка не защищена» означает отсутствие classic rule.
    if (/\b404\b/.test(response) && /Branch not protected/.test(response))
      return { protected: false };
    return null;
  }
}

function readLiveState(policy) {
  const repository = policy.repository;
  return {
    rulesets: tryApi(() =>
      apiGetAll(`repos/${repository}/rulesets`).map((entry) =>
        Number.isInteger(entry.id)
          ? apiGet(`repos/${repository}/rulesets/${entry.id}`)
          : entry,
      ),
    ),
    classicProtection: readClassicProtection(repository),
    workflowPermissions: tryApi(() =>
      apiGet(`repos/${repository}/actions/permissions/workflow`),
    ),
    collaborators: tryApi(() =>
      apiGetAll(`repos/${repository}/collaborators?affiliation=direct`),
    ),
  };
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(
      "usage: check-repository-policy.mjs [--offline --fixture <path>] [--json]\n",
    );
    return;
  }
  const policy = JSON.parse(await readFile(POLICY_PATH, "utf8"));
  const state = options.offline
    ? await (async () => {
        if (!options.fixture)
          throw new Error("режим --offline требует --fixture <path>");
        return readFixture(options.fixture);
      })()
    : readLiveState(policy);
  const result = evaluateRepositoryPolicy({ policy, ...state });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = EXIT_CODES[result.status] ?? 2;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
