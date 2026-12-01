#!/usr/bin/env node
/**
 * Фиксирует sha256 каждого файла в каталогах `dist` workspace-проектов.
 *
 * Артефакт детерминирован: пути сортируются, временные метки не пишутся.
 * Поэтому одинаковый исходный код и toolchain дают побайтно одинаковый
 * `build-hashes.json` на `coffee-local` и на GitHub-hosted runner.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./telemetry.mjs";

const PROJECT_CONTAINERS = ["apps", "packages"];
const MAX_DIST_DEPTH = 3;

function portable(path) {
  return path.replaceAll("\\", "/");
}

function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function findDistProjects(dir, depth) {
  if (depth > MAX_DIST_DEPTH) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "dist") {
      projects.push(dir);
      continue;
    }
    if (entry.name === "node_modules") continue;
    projects.push(
      ...(await findDistProjects(join(dir, entry.name), depth + 1)),
    );
  }
  return projects;
}

export async function discoverProjects(root) {
  const projects = [];
  for (const container of PROJECT_CONTAINERS) {
    const base = join(root, container);
    if (!existsSync(base)) continue;
    projects.push(...(await findDistProjects(base, 0)));
  }
  return [...new Set(projects)].sort(compareStrings);
}

async function walkFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walkFiles(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/** Возвращает отсортированные записи `{project, file, sha256}`. */
export async function hashBuildOutput(root) {
  const entries = [];
  for (const projectDir of await discoverProjects(root)) {
    const dist = join(projectDir, "dist");
    if (!existsSync(dist)) continue;
    const project = portable(relative(root, projectDir));
    const files = (await walkFiles(dist)).sort(compareStrings);
    for (const path of files) {
      entries.push({
        project,
        file: portable(relative(projectDir, path)),
        sha256: createHash("sha256")
          .update(await readFile(path))
          .digest("hex"),
      });
    }
  }
  entries.sort((left, right) =>
    left.project === right.project
      ? left.file < right.file
        ? -1
        : left.file > right.file
          ? 1
          : 0
      : left.project < right.project
        ? -1
        : 1,
  );
  return entries;
}

export async function writeBuildHashes({ root, out }) {
  const entries = await hashBuildOutput(root);
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  await writeFile(
    out,
    `${JSON.stringify({ schemaVersion: 1, algorithm: "sha256", entries }, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  return entries;
}

async function main(argv) {
  const options = parseArgs(argv);
  const root = resolve(options.root ?? process.cwd());
  const out = resolve(
    options.out ??
      join(
        process.env.CI_TELEMETRY_DIR ?? join(root, ".ci-telemetry"),
        "build-hashes.json",
      ),
  );
  const entries = await writeBuildHashes({ root, out });
  const projects = new Set(entries.map((entry) => entry.project));
  process.stdout.write(
    `build hashes: ${entries.length} files in ${projects.size} projects\n`,
  );
  if (entries.length === 0) {
    process.stderr.write("build hashes: no dist output found\n");
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
