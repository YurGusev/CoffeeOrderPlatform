#!/usr/bin/env node
import { access, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { load as parseYaml } from "js-yaml";
import { runtimeContainerLimits } from "./config-lib.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROFILE_PATH = "platform/wave-2-runtime-profile.json";
const POLICY_PATH = "platform/wave-2-connectivity-policy.json";
const CATALOG_PATH = "config/service-catalog.json";
const OWNERSHIP_PATH = "config/database-ownership.json";
// Зеркалируют exact launch authority; W2 не имеет права их менять.
const CATALOG_DIGEST =
  "b0d0116cd4488f88d7f9bd499431438ddc86d14f54789c4cf0fabc81d01b8d34";
const OWNERSHIP_DIGEST =
  "4c2cc9268534b1bfc35322d64e7dd98aaabe0a39db4d435ffcc3b6c858769dc2";
const W2_RUNTIME = "invoices-service";
const W2_DATABASE = "coffee_platform_invoices";
// W2 использует только реально существующие сети launch-compose:
// `coffee_telemetry` в топологии отсутствует, а мёртвая сеть не даёт связи.
const W2_NETWORKS = ["coffee_internal_api", "coffee_postgres_data"];
const sorted = (values) =>
  [...values].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

function fail(rule, message) {
  const error = new Error(`${rule} ${message}`);
  error.ruleId = rule;
  throw error;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(stable(value)).digest("hex");
}

function patchPointer(document, pointer, value, remove = false) {
  const tokens = pointer
    .split("/")
    .slice(1)
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
  if (tokens.length === 0) return value;
  let cursor = document;
  for (const token of tokens.slice(0, -1)) {
    if (cursor === null || typeof cursor !== "object")
      fail("W2-FIXTURE", `${pointer}: промежуточный узел отсутствует`);
    cursor = cursor[token];
  }
  const last = tokens.at(-1);
  if (cursor === null || typeof cursor !== "object")
    fail("W2-FIXTURE", `${pointer}: родительский узел отсутствует`);
  if (Array.isArray(cursor) && last === "-") cursor.push(value);
  else if (remove) delete cursor[last];
  else cursor[last] = value;
  return document;
}

async function readJson(root, path, overrides) {
  const override = overrides[path];
  if (override?.remove)
    fail("W2-SOURCE", `${path}: обязательный файл отсутствует`);
  let document;
  try {
    document = JSON.parse(await readFile(join(root, path), "utf8"));
  } catch (error) {
    fail("W2-SOURCE", `${path}: cannot read strict JSON: ${error.message}`);
  }
  if (override?.set !== undefined) document = override.set;
  for (const patch of override?.patch ?? [])
    document = patchPointer(
      document,
      patch.pointer,
      patch.value,
      patch.delete === true,
    );
  return document;
}

async function readYaml(root, path, overrides) {
  const override = overrides[path];
  if (override?.remove)
    fail("W2-SOURCE", `${path}: обязательный файл отсутствует`);
  let document;
  try {
    document = parseYaml(await readFile(join(root, path), "utf8"), {
      json: true,
    });
  } catch (error) {
    fail("W2-SOURCE", `${path}: cannot read YAML: ${error.message}`);
  }
  for (const patch of override?.patch ?? [])
    document = patchPointer(
      document,
      patch.pointer,
      patch.value,
      patch.delete === true,
    );
  return document;
}

function validateSchema(schema, document, label, path) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  if (!validate(document))
    fail(
      "W2-SCHEMA",
      `${path} ${label}: ${ajv.errorsText(validate.errors, { separator: "; " })}`,
    );
}

function requireExactlyOne(entries, label, path, rule = "W2-RUNTIME-SET") {
  if (!Array.isArray(entries) || entries.length !== 1)
    fail(rule, `${path}: ожидалась ровно одна запись ${label}`);
  return entries[0];
}

export async function checkWave2Topology(root = REPO_ROOT, overrides = {}) {
  const profileSchema = await readJson(
    root,
    `${PROFILE_PATH.replace(".json", ".schema.json")}`,
    {},
  );
  const policySchema = await readJson(
    root,
    `${POLICY_PATH.replace(".json", ".schema.json")}`,
    {},
  );
  const profile = await readJson(root, PROFILE_PATH, overrides);
  const policy = await readJson(root, POLICY_PATH, overrides);
  validateSchema(profileSchema, profile, "runtime profile", PROFILE_PATH);
  validateSchema(policySchema, policy, "connectivity policy", POLICY_PATH);

  const secretSchema = await readJson(
    root,
    "secrets/platform-secrets.schema.json",
    overrides,
  );
  if (secretSchema?.$defs?.postgres?.properties?.invoices === undefined)
    fail(
      "W2-SECRETS",
      "secrets/platform-secrets.schema.json: postgres.invoices отсутствует",
    );
  if (
    !(secretSchema?.$defs?.username?.enum ?? []).includes(
      "coffee_invoices_api_rw",
    )
  )
    fail(
      "W2-SECRETS",
      "secrets/platform-secrets.schema.json: username coffee_invoices_api_rw отсутствует",
    );
  if (
    secretSchema?.$defs?.security?.properties?.serviceTransportKeys
      ?.properties?.["invoices-service"] === undefined
  )
    fail(
      "W2-SECRETS",
      "secrets/platform-secrets.schema.json: serviceTransportKeys.invoices-service отсутствует",
    );

  const runtimes = profile.runtimes;
  const runtime = requireExactlyOne(runtimes, W2_RUNTIME, PROFILE_PATH);
  if (runtime.name !== W2_RUNTIME)
    fail("W2-RUNTIME-SET", `${PROFILE_PATH}: неизвестная W2-роль`);
  const launchProfile = await readJson(
    root,
    "platform/launch-v1-runtime-profile.json",
    overrides,
  );
  const launchNames = new Set(
    (launchProfile.runtimes ?? []).map((entry) => entry.name),
  );
  if (launchNames.has(runtime.name))
    fail(
      "W2-LAUNCH-OVERLAP",
      `${PROFILE_PATH}: W2-роль не может входить в launch-профиль`,
    );

  const database = runtime.database;
  if (database.name !== W2_DATABASE)
    fail("W2-PROFILE", `${PROFILE_PATH}: неожиданная W2-база`);

  const platformYaml = await readYaml(root, "config/platform.yaml", overrides);
  const service = platformYaml.services?.[runtime.name];
  if (!service || typeof service !== "object")
    fail(
      "W2-PLATFORM-SERVICE",
      `config/platform.yaml: services.${runtime.name} отсутствует`,
    );
  if (
    service.database !== database.name ||
    service.transportMode !== runtime.transportMode ||
    JSON.stringify(sorted(service.secretRefs)) !==
      JSON.stringify(sorted(runtime.secretRefs))
  )
    fail(
      "W2-PLATFORM-SERVICE",
      `config/platform.yaml: services.${runtime.name} расходится с W2-профилем`,
    );
  const w2Services = Object.keys(platformYaml.services).filter(
    (name) => name.startsWith("invoices-") || name === "invoice-intake",
  );
  if (JSON.stringify(w2Services) !== JSON.stringify([runtime.name]))
    fail(
      "W2-PLATFORM-SERVICE",
      `config/platform.yaml: W2-роли объявлены не ровно один раз`,
    );

  const roleMap = await readJson(
    root,
    "config/database-role-map.json",
    overrides,
  );
  const wave2Database = requireExactlyOne(
    roleMap.wave2Databases,
    `wave2Databases:${database.name}`,
    "config/database-role-map.json",
    "W2-ROLE-MAP",
  );
  if (
    wave2Database.name !== database.name ||
    wave2Database.schema !== "invoices" ||
    wave2Database.migratorRole !== database.migratorRole
  )
    fail(
      "W2-ROLE-MAP",
      "config/database-role-map.json: W2-база расходится с W2-профилем",
    );
  const runtimeRole = requireExactlyOne(
    wave2Database.runtimeRoles,
    `runtimeRoles:${runtime.name}`,
    "config/database-role-map.json",
    "W2-ROLE-MAP",
  );
  if (
    runtimeRole.runtime !== runtime.name ||
    runtimeRole.role !== database.role
  )
    fail(
      "W2-ROLE-MAP",
      "config/database-role-map.json: runtime role расходится с W2-профилем",
    );
  if (roleMap.databases?.length !== 5)
    fail(
      "W2-ROLE-MAP",
      "config/database-role-map.json: launch databases остаются ровно 5",
    );

  const permissions = await readJson(
    root,
    `config/permissions/${runtime.name}.json`,
    overrides,
  );
  if (permissions.runtime !== runtime.name)
    fail(
      "W2-PERMISSIONS",
      `config/permissions/${runtime.name}.json: runtime identity`,
    );
  if (
    JSON.stringify(permissions.allowNet) !==
    JSON.stringify(["coffee_postgres:5432"])
  )
    fail(
      "W2-PERMISSIONS",
      `config/permissions/${runtime.name}.json: allowNet не owner-база`,
    );

  const compose = await readYaml(root, "compose.yaml", overrides);
  const composeService = compose.services?.[runtime.name];
  if (!composeService || typeof composeService !== "object")
    fail("W2-COMPOSE", `compose.yaml: services.${runtime.name} отсутствует`);
  if (JSON.stringify(composeService.profiles) !== JSON.stringify(["wave-2"]))
    fail("W2-COMPOSE", `compose.yaml: ${runtime.name} требует profiles wave-2`);
  if (Object.hasOwn(composeService, "ports"))
    fail("W2-COMPOSE", `compose.yaml: ${runtime.name} не публикует host-порт`);
  const expectedNetworks = sorted(W2_NETWORKS);
  if (
    JSON.stringify(sorted(composeService.networks)) !==
    JSON.stringify(expectedNetworks)
  )
    fail(
      "W2-COMPOSE",
      `compose.yaml: ${runtime.name} подключён не к ${W2_NETWORKS.length} W2-сетям`,
    );
  const limits = runtimeContainerLimits(platformYaml, runtime.name);
  if (
    composeService.cpus !== limits.cpus ||
    composeService.mem_limit !== limits.mem_limit
  )
    fail(
      "W2-COMPOSE",
      `compose.yaml: ${runtime.name} cpus/mem_limit расходятся с containerLimits`,
    );

  const allowed = requireExactlyOne(
    policy.allowedServices,
    `allowedServices:${runtime.name}`,
    POLICY_PATH,
  );
  if (allowed.runtime !== runtime.name)
    fail("W2-POLICY", `${POLICY_PATH}: неизвестная W2-роль`);
  if (
    allowed.database?.name !== database.name ||
    allowed.database?.role !== database.role
  )
    fail("W2-POLICY", `${POLICY_PATH}: W2 database расходится с профилем`);
  if (
    JSON.stringify(sorted(allowed.networks)) !==
    JSON.stringify(expectedNetworks)
  )
    fail("W2-POLICY", `${POLICY_PATH}: W2 networks расходятся с W2-топологией`);
  if (allowed.databaseEdgesAcrossOwnersAllowed !== false)
    fail("W2-POLICY", `${POLICY_PATH}: cross-owner database edge запрещён`);
  if (!Array.isArray(policy.interactions) || policy.interactions.length !== 0)
    fail("W2-POLICY", `${POLICY_PATH}: бизнес-рёбер в p2 нет`);

  const catalog = await readJson(root, CATALOG_PATH, overrides);
  const catalogNames = new Set(
    (catalog.runtimes ?? []).map((entry) => entry.name),
  );
  if (catalogNames.has(runtime.name))
    fail(
      "W2-LAUNCH-DIGEST",
      `${CATALOG_PATH}: W2-роль не входит в launch service catalog`,
    );
  if (digest(catalog) !== CATALOG_DIGEST)
    fail("W2-LAUNCH-DIGEST", `${CATALOG_PATH}: launch digest изменён`);
  const ownership = await readJson(root, OWNERSHIP_PATH, overrides);
  if (
    (ownership.databases ?? []).some(
      (entry) => entry.name === database.name || entry.owner === "invoices",
    ) ||
    (ownership.runtimeClaims ?? []).some(
      (entry) => entry.runtime === runtime.name,
    )
  )
    fail(
      "W2-LAUNCH-DIGEST",
      `${OWNERSHIP_PATH}: W2-база не входит в launch ownership`,
    );
  if (digest(ownership) !== OWNERSHIP_DIGEST)
    fail("W2-LAUNCH-DIGEST", `${OWNERSHIP_PATH}: launch digest изменён`);

  try {
    await access(join(root, "apps/invoices-service/migrations"));
    await access(join(root, "apps/invoices-service/package.json"));
  } catch {
    fail(
      "W2-SOURCE",
      "apps/invoices-service: source root или миграции отсутствуют",
    );
  }
  const packageJson = await readJson(
    root,
    "apps/invoices-service/package.json",
    overrides,
  );
  if (packageJson.name !== "@coffee-platform/invoices-service")
    fail("W2-SOURCE", "apps/invoices-service: package name");

  return {
    runtimeCount: runtimes.length,
    database: database.name,
    profile: relative(root, join(root, PROFILE_PATH)),
  };
}

function parseArguments(argv) {
  const options = { root: REPO_ROOT, fixture: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--root") options.root = resolve(argv[++index]);
    else if (argument === "--fixture") options.fixture = resolve(argv[++index]);
    else throw new Error(`unknown argument ${argument}`);
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const overrides = options.fixture
    ? JSON.parse(await readFile(options.fixture, "utf8"))
    : {};
  const result = await checkWave2Topology(
    options.root,
    overrides.overrides ?? {},
  );
  if (overrides.expectFailure)
    throw new Error("W2-FIXTURE: fixture ожидала отказ, но проверка прошла");
  console.log(
    `wave-2 topology passed (${result.runtimeCount} runtime, ${result.database})`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
