import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import pg from "pg";

const execFileAsync = promisify(execFile);
const REPOSITORY_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

export const POSTGRES_IMAGE =
  "postgres:17.11-alpine@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73";
export const INVOICES_DATABASE = "coffee_platform_invoices";
export const INVOICES_RUNTIME_ROLE = "coffee_invoices_api_rw";
export const INVOICES_MIGRATOR_ROLE = "coffee_invoices_migrator";
const MIGRATIONS = join(REPOSITORY_ROOT, "apps/invoices-service/migrations");

async function docker(args) {
  try {
    return await execFileAsync("docker", args, {
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
    });
  } catch (error) {
    const stderr = String(error.stderr ?? "").trim();
    throw new Error(
      `INVOICES-LIVE-PROOF docker ${args[0] ?? "command"} failed${stderr ? `: ${stderr}` : ""}`,
    );
  }
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

async function connectWhenReady(options, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    const client = new pg.Client(options);
    try {
      await client.connect();
      await client.query("SELECT 1");
      return client;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await delay(250);
    }
  }
  throw new Error(
    `INVOICES-LIVE-PROOF PostgreSQL ${options.host}:${options.port} is not ready: ${lastError?.message ?? "timeout"}`,
  );
}

async function migrationFiles() {
  const names = (await readdir(MIGRATIONS))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
  if (names.length === 0)
    throw new Error("INVOICES-LIVE-PROOF migrations are missing");
  return names;
}

/**
 * Поднимает настоящий PostgreSQL под W2-владельца: отдельная база, роли
 * migrator/runtime и те же миграции, что поедут в compose. Launch-манифесты при
 * этом не трогаются — база и роли создаются стендом, как их создаст #77.
 */
export async function openInvoicesPostgres() {
  const suffix = randomBytes(4).toString("hex");
  const container = `invoices-live-${suffix}`;
  const adminPassword = randomBytes(18).toString("base64url");
  const runtimePassword = randomBytes(18).toString("base64url");
  await docker([
    "run",
    "-d",
    "--rm",
    "--name",
    container,
    "-e",
    `POSTGRES_PASSWORD=${adminPassword}`,
    "-p",
    "127.0.0.1::5432",
    POSTGRES_IMAGE,
  ]);
  try {
    const { stdout } = await docker(["port", container, "5432/tcp"]);
    const port = Number(stdout.trim().split(":").pop());
    if (!Number.isSafeInteger(port) || port <= 0)
      throw new Error("INVOICES-LIVE-PROOF cannot resolve published port");
    const admin = await connectWhenReady({
      host: "127.0.0.1",
      port,
      user: "postgres",
      password: adminPassword,
      database: "postgres",
    });
    await admin.query(
      `CREATE ROLE ${INVOICES_MIGRATOR_ROLE} LOGIN PASSWORD '${adminPassword}'`,
    );
    await admin.query(
      `CREATE ROLE ${INVOICES_RUNTIME_ROLE} LOGIN PASSWORD '${runtimePassword}'`,
    );
    await admin.query(`CREATE DATABASE ${INVOICES_DATABASE}`);

    const database = new pg.Client({
      host: "127.0.0.1",
      port,
      user: "postgres",
      password: adminPassword,
      database: INVOICES_DATABASE,
    });
    await database.connect();
    const foreignTables = async () =>
      (
        await database.query(
          "SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE schemaname NOT IN ('invoices') ORDER BY 1",
        )
      ).rows.map((row) => row.name);
    const before = await foreignTables();
    const applied = await migrationFiles();
    for (const name of applied)
      await database.query(await readFile(join(MIGRATIONS, name), "utf8"));

    const connection = {
      host: "127.0.0.1",
      port,
      database: INVOICES_DATABASE,
      adminPassword,
      runtimePassword,
      migrations: applied,
      foreignSchemaBefore: before,
      foreignSchemaAfter: await foreignTables(),
    };

    const connect = async (
      role,
      password,
      databaseName = INVOICES_DATABASE,
    ) => {
      const client = new pg.Client({
        host: connection.host,
        port: connection.port,
        user: role,
        password,
        database: databaseName,
      });
      await client.connect();
      return client;
    };

    const close = async () => {
      await database.end().catch(() => {});
      await admin.end().catch(() => {});
      await docker(["rm", "-f", container]).catch(() => {});
    };

    return { ...connection, connect, close };
  } catch (error) {
    await docker(["rm", "-f", container]).catch(() => {});
    throw error;
  }
}

export function invoicesLiveProofEnabled() {
  return process.env["COFFEE_DB_LIVE_PROOF"] === "1";
}
