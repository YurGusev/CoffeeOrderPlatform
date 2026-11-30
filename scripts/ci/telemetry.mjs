#!/usr/bin/env node
import { appendFile, mkdir, open, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_PATH = fileURLToPath(
  new URL("./telemetry-schema.json", import.meta.url),
);

export const METRIC_FIELDS = Object.freeze([
  "durationMs",
  "cpuUserMs",
  "cpuSystemMs",
  "peakRssBytes",
  "ioReadBytes",
  "ioWriteBytes",
]);

const missingNameFor = (field) => (field === "durationMs" ? "duration" : field);

// The collector runs on a clean GitHub runner without pnpm install, so schema
// validation uses only this subset of JSON Schema and reads the committed file.
const schema = JSON.parse(await readFile(SCHEMA_PATH, "utf8"));

function telemetryError(code, message, errors) {
  const error = new Error(message);
  error.code = code;
  if (errors) error.errors = errors;
  return error;
}

function matchesType(value, type) {
  if (Array.isArray(type))
    return type.some((entry) => matchesType(value, entry));
  if (type === "object")
    return value !== null && typeof value === "object" && !Array.isArray(value);
  if (type === "array") return Array.isArray(value);
  if (type === "integer") return Number.isSafeInteger(value);
  if (type === "number") return Number.isFinite(value);
  if (type === "null") return value === null;
  return typeof value === type;
}

function checkNode(value, node, path, errors) {
  const fail = (keyword) => errors.push({ keyword, path });
  if (node.type && !matchesType(value, node.type)) fail("type");
  if (Object.hasOwn(node, "const") && !Object.is(value, node.const))
    fail("const");
  if (node.enum && !node.enum.some((entry) => Object.is(value, entry)))
    fail("enum");
  if (
    typeof value === "string" &&
    node.minLength &&
    value.length < node.minLength
  )
    fail("minLength");
  if (
    typeof value === "number" &&
    node.minimum !== undefined &&
    value < node.minimum
  )
    fail("minimum");
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of node.required ?? [])
      if (!Object.hasOwn(value, key))
        errors.push({ keyword: "required", path, missingProperty: key });
    if (node.additionalProperties === false)
      for (const key of Object.keys(value))
        if (!Object.hasOwn(node.properties ?? {}, key))
          fail("additionalProperties");
    for (const [key, child] of Object.entries(node.properties ?? {}))
      if (Object.hasOwn(value, key))
        checkNode(value[key], child, `${path}.${key}`, errors);
  }
  if (Array.isArray(value)) {
    if (node.items)
      for (const item of value) checkNode(item, node.items, path, errors);
    if (
      node.contains &&
      !value.some((item) => {
        const nested = [];
        checkNode(item, node.contains, path, nested);
        return nested.length === 0;
      })
    )
      fail("contains");
  }
  for (const child of node.allOf ?? []) checkNode(value, child, path, errors);
  if (node.if) {
    const nested = [];
    checkNode(value, node.if, path, nested);
    if (nested.length === 0 && node.then)
      checkNode(value, node.then, path, errors);
  }
  if (node.oneOf ?? node.anyOf) {
    const branches = node.oneOf ?? node.anyOf;
    const passing = branches.filter((child) => {
      const nested = [];
      checkNode(value, child, path, nested);
      return nested.length === 0;
    }).length;
    if (node.oneOf ? passing !== 1 : passing === 0)
      fail(node.oneOf ? "oneOf" : "anyOf");
  }
}

/** Validate one NDJSON record against the committed schema and metric rules. */
export function validateRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record))
    throw telemetryError("SCHEMA_INVALID", "record must be a JSON object");
  const errors = [];
  checkNode(record, schema, "$", errors);
  if (errors.length > 0) {
    const code = errors.some((error) => error.keyword === "required")
      ? "SCHEMA_REQUIRED"
      : "SCHEMA_INVALID";
    throw telemetryError(
      code,
      `invalid telemetry record: ${JSON.stringify(errors)}`,
      errors,
    );
  }
  const missing = Array.isArray(record.missingMetrics)
    ? record.missingMetrics
    : [];
  for (const field of METRIC_FIELDS) {
    if (!Object.hasOwn(record, field)) continue;
    const name = missingNameFor(field);
    if (record[field] === null && !missing.includes(name))
      throw telemetryError(
        "SCHEMA_MISSING_METRIC",
        `${field} is null but ${name} is absent from missingMetrics`,
      );
    if (missing.includes(name) && record[field] !== null)
      throw telemetryError(
        "SCHEMA_MISSING_METRIC",
        `${name} is in missingMetrics but ${field} is not null`,
      );
  }
  return record;
}

/** Append exactly one validated JSON line; O_APPEND keeps interleaved writers whole. */
export async function appendRecord(record, path) {
  const validated = validateRecord(record);
  const target = resolve(path);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await appendFile(target, `${JSON.stringify(validated)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return target;
}

/** Persist buffered bytes; appendRecord itself never leaves user-space buffers. */
export async function flush(path) {
  const handle = await open(resolve(path), "a");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function runContext(env = process.env) {
  const attempt = Number(env.GITHUB_RUN_ATTEMPT ?? 1);
  return {
    runId: env.CI_PHASE_RUN_ID || env.GITHUB_RUN_ID || "local",
    attempt: Number.isSafeInteger(attempt) && attempt > 0 ? attempt : 1,
    sha: env.GITHUB_SHA ?? "",
    workflow: env.GITHUB_WORKFLOW ?? "check",
    job: env.GITHUB_JOB ?? "check",
    runnerClass: env.CI_RUNNER_CLASS ?? "self-hosted",
  };
}

export function runnerRecord(
  { phaseId, durationMs, startedAt, finishedAt, metricKind = "direct" },
  env = process.env,
) {
  return validateRecord({
    schemaVersion: 1,
    recordType: "phase",
    ...runContext(env),
    phaseId,
    parentPhaseId: null,
    command: phaseId,
    startedAt: startedAt ?? new Date().toISOString(),
    finishedAt: finishedAt ?? new Date().toISOString(),
    durationMs,
    cpuUserMs: null,
    cpuSystemMs: null,
    peakRssBytes: null,
    ioReadBytes: null,
    ioWriteBytes: null,
    exitCode: 0,
    status: "passed",
    metricKind,
    missingMetrics: [
      "cpuUserMs",
      "cpuSystemMs",
      "peakRssBytes",
      "ioReadBytes",
      "ioWriteBytes",
    ],
  });
}

export function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const separator = token.indexOf("=");
    if (separator !== -1) {
      options[token.slice(2, separator)] = token.slice(separator + 1);
    } else if (index + 1 < argv.length && !argv[index + 1].startsWith("--")) {
      options[token.slice(2)] = argv[index + 1];
      index += 1;
    } else {
      options[token.slice(2)] = true;
    }
  }
  return options;
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command !== "runner") {
    process.stderr.write(
      "usage: node scripts/ci/telemetry.mjs runner --phase-id ID --duration-ms MS\n",
    );
    process.exitCode = 2;
    return;
  }
  const options = parseArgs(rest);
  const telemetryDir = options.file
    ? dirname(resolve(options.file))
    : process.env.CI_TELEMETRY_DIR;
  if (
    !options["phase-id"] ||
    !telemetryDir ||
    options["duration-ms"] === undefined
  ) {
    process.stderr.write(
      "telemetry: --phase-id, --duration-ms and CI_TELEMETRY_DIR are required\n",
    );
    process.exitCode = 2;
    return;
  }
  const durationMs = Number(options["duration-ms"]);
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) {
    process.stderr.write(
      "telemetry: --duration-ms must be a non-negative integer\n",
    );
    process.exitCode = 2;
    return;
  }
  const file = options.file ?? join(telemetryDir, "runner.ndjson");
  await appendRecord(
    runnerRecord({
      phaseId: options["phase-id"],
      durationMs,
      startedAt: options["started-at"],
      finishedAt: options["finished-at"],
      metricKind: options["metric-kind"] ?? "direct",
    }),
    file,
  );
  await flush(file);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
