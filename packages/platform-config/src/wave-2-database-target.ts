import type { RuntimeDatabaseTarget } from "./launch-database-target.js";

/**
 * W2-роль получает БД только из отдельного W2-профиля. Launch-ownership
 * (`config/database-ownership.json`) намеренно не читается: W2 не расширяет
 * frozen launch-профиль, а его активация принадлежит #77.
 */
export type Wave2RuntimeProfileDocument = Readonly<{
  schemaVersion: 1;
  activation: "wave-2";
  exactDeployableRuntimeCount: 1;
  runtimes: readonly Readonly<{
    name: string;
    owner: string;
    database: Readonly<{
      name: string;
      owner: string;
      migratorRole: string;
      migrationPath: string;
      role: string;
      secretRef: string;
    }>;
  }>[];
}>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(`platform/wave-2-runtime-profile.json: ${message}`);
}

export function deriveWave2DatabaseTarget(
  input: Readonly<{
    config: Readonly<{
      services: Readonly<
        Record<string, Readonly<{ database: string | null }> | undefined>
      >;
    }>;
    runtime: string;
    profile: unknown;
  }>,
): RuntimeDatabaseTarget {
  const { config, runtime, profile } = input;
  const path = `config.services.${runtime}.database`;
  const configuredDatabase = config.services[runtime]?.database;
  if (typeof configuredDatabase !== "string" || configuredDatabase.length === 0)
    fail(`${path}: runtime не владеет базой данных`);
  if (
    !isRecord(profile) ||
    profile["schemaVersion"] !== 1 ||
    profile["activation"] !== "wave-2" ||
    !Array.isArray(profile["runtimes"])
  )
    fail("некорректная W2 runtime authority");
  const runtimes = profile["runtimes"].filter(
    (entry): entry is Readonly<Record<string, unknown>> =>
      isRecord(entry) && entry["name"] === runtime,
  );
  if (runtimes.length !== 1)
    fail(`${path}: нет единственной W2 runtime записи`);
  const authority = runtimes[0]!;
  const database = authority["database"];
  if (!isRecord(database)) fail(`${path}: W2 database отсутствует`);
  if (
    typeof authority["owner"] !== "string" ||
    database["owner"] !== authority["owner"] ||
    database["name"] !== `coffee_platform_${database["owner"]}` ||
    database["name"] !== configuredDatabase
  )
    fail(`${path}: database не совпадает с W2 runtime claim`);
  return Object.freeze({
    database: configuredDatabase,
    allowedDatabase: configuredDatabase,
    owner: database["owner"] as string,
  });
}
