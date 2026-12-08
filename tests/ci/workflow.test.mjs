import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import yaml from "js-yaml";

const workflow = yaml.load(
  await readFile(
    new URL("../../.github/workflows/check-hosted.yml", import.meta.url),
    "utf8",
  ),
);

void test("telemetry upload cannot fail the check job (check-hosted)", () => {
  const upload = workflow.jobs.check.steps.find(
    (step) => step.name === "Upload telemetry",
  );
  assert.ok(upload, "upload step exists");
  assert.equal(upload.if, "always()");
  assert.equal(upload["continue-on-error"], true);
  assert.equal(upload.with["if-no-files-found"], "warn");
  assert.equal(upload.with["include-hidden-files"], true);
});

void test("check-hosted keeps the telemetry summary job", () => {
  assert.ok(workflow.jobs.telemetry, "telemetry job exists");
  assert.equal(workflow.jobs.telemetry.needs, "check");
  assert.equal(workflow.jobs.telemetry.if, "always()");
  assert.equal(workflow.jobs.telemetry["continue-on-error"], true);
});
