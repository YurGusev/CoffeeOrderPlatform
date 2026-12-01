import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { evaluatePreflight } from "../../scripts/ci/preflight-hosted.mjs";

const bom = JSON.parse(
  await readFile(
    new URL("../../config/toolchain-versions.json", import.meta.url),
    "utf8",
  ),
);

async function outcome(name) {
  const fixture = JSON.parse(
    await readFile(
      new URL(`./fixtures/hosted-preflight/${name}.json`, import.meta.url),
      "utf8",
    ),
  );
  return evaluatePreflight({ observed: fixture.observed, bom });
}

void test("valid preflight passes", async () => {
  assert.equal((await outcome("versions-ok")).code, null);
});

void test("node version must match bom", async () => {
  assert.equal((await outcome("node-mismatch")).code, "NODE_VERSION_MISMATCH");
});

void test("disk below threshold fails", async () => {
  assert.equal((await outcome("disk-low")).code, "HOSTED_DISK_INSUFFICIENT");
});

void test("docker must be available", async () => {
  assert.equal((await outcome("docker-down")).code, "DOCKER_UNAVAILABLE");
});

void test("compose must be available", async () => {
  assert.equal((await outcome("compose-down")).code, "COMPOSE_UNAVAILABLE");
});

void test("chromium must exist", async () => {
  assert.equal((await outcome("chromium-missing")).code, "CHROMIUM_MISSING");
});

void test("age must match bom", async () => {
  assert.equal((await outcome("age-mismatch")).code, "AGE_VERSION_MISMATCH");
});

void test("age-keygen must match bom", async () => {
  assert.equal(
    (await outcome("age-keygen-mismatch")).code,
    "AGE_KEYGEN_VERSION_MISMATCH",
  );
});

void test("hosted runner must use the browser fixture uid", async () => {
  assert.equal((await outcome("uid-mismatch")).code, "HOSTED_UID_MISMATCH");
});

void test("pinned image must pull", async () => {
  assert.equal((await outcome("image-pull-failed")).code, "IMAGE_PULL_FAILED");
});
