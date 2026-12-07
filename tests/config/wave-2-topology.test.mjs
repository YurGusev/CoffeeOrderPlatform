import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkWave2Topology } from "../../scripts/check-wave-2-topology.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURES = join(ROOT, "tests/config/fixtures/wave-2-negative");

void test("wave-2 authority: ровно одна W2-роль и W2-база вне launch-манифестов", async () => {
  const result = await checkWave2Topology(ROOT);
  assert.equal(result.runtimeCount, 1);
  assert.equal(result.database, "coffee_platform_invoices");
});

void test("wave-2 authority: негативные фикстуры ловятся своими кодами", async () => {
  const names = (await readdir(FIXTURES)).filter((name) =>
    name.endsWith(".json"),
  );
  assert.ok(names.length >= 8, "негативный набор не должен усыхать");
  for (const name of names.sort()) {
    const fixture = JSON.parse(await readFile(join(FIXTURES, name), "utf8"));
    await assert.rejects(
      checkWave2Topology(ROOT, fixture.overrides),
      (error) => {
        assert.equal(
          error.ruleId,
          fixture.expectCode,
          `${name}: ожидался ${fixture.expectCode}, получен ${error.ruleId ?? error.message}`,
        );
        return true;
      },
    );
  }
});
