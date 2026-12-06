import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import yaml from "js-yaml";
import { contractAjv } from "../../scripts/contracts-ajv.mjs";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SCHEMA_ROOT = join(ROOT, "contracts/schemas");
const MANIFEST_PATH = join(ROOT, "contracts/manifest.yaml");
const REGISTRY_PATH = join(ROOT, "contracts/message-schema-registry.yml");
const POSITIVE_ROOT = join(ROOT, "contracts/fixtures/positive");
const NEGATIVE_ROOT = join(ROOT, "contracts/fixtures/negative");
const MESSAGE_KINDS = new Set(["event", "command"]);

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const readYaml = async (path) => yaml.load(await readFile(path, "utf8"));

async function contractValidators() {
  const ajv = contractAjv();
  const titles = new Map();
  for (const directory of ["common", "events"])
    for (const name of await readdir(join(SCHEMA_ROOT, directory)))
      if (name.endsWith(".json")) {
        const schema = await readJson(join(SCHEMA_ROOT, directory, name));
        ajv.addSchema(schema);
        titles.set(schema.title, schema.$id);
      }
  return (title) => {
    const id = titles.get(title);
    assert.ok(id, `${title}: schema not found`);
    return ajv.getSchema(id);
  };
}

function milli(quantity) {
  const [whole, fraction = ""] = quantity.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}

// The manifest rules the invoice owner must apply before its local transaction:
// scope equality with the handoff, complete coverage of frozen and wholesale
// lines, quantity conservation and a proven supplier unit price per allocation.
function manifestViolations(manifest, handoff) {
  const scope = handoff.payload;
  const violations = [];
  for (const field of [
    "checkoutSnapshotRef",
    "wholesaleSnapshotRef",
    "profileName",
    "checkoutVersion",
    "convergenceProofHash",
    "currency",
  ])
    if (manifest[field] !== scope[field]) violations.push(`scope:${field}`);
  if (
    manifest.wholesaleOrder.wholesaleOrderRef !==
    scope.wholesaleOrderSnapshot.wholesaleOrderRef
  )
    violations.push("scope:wholesaleOrderRef");

  const allocationRefs = manifest.allocations.map((row) => row.allocationRef);
  if (new Set(allocationRefs).size !== allocationRefs.length)
    violations.push("duplicate:allocationRef");

  const frozen = new Map(
    manifest.frozenLines.map((line) => [line.orderItemRef, line]),
  );
  const wholesale = new Map(
    manifest.wholesaleLines.map((line) => [line.wholesaleLineRef, line]),
  );
  for (const row of manifest.allocations) {
    const line = frozen.get(row.orderItemRef);
    if (!line) violations.push(`orphan:${row.allocationRef}`);
    else if (line.orderRef !== row.orderRef)
      violations.push(`order:${row.orderItemRef}`);
    else if (line.orderVersionAtCheckout !== row.orderVersionAtCheckout)
      violations.push(`stale:${row.orderItemRef}`);
    const source = wholesale.get(row.wholesaleLineRef);
    if (!source) violations.push(`orphan-line:${row.allocationRef}`);
    else if (
      source.supplierUnitPriceMinor !== undefined &&
      row.supplierUnitPriceMinor !== undefined &&
      source.supplierUnitPriceMinor !== row.supplierUnitPriceMinor
    )
      violations.push(`price:${row.allocationRef}`);
  }

  for (const line of manifest.frozenLines) {
    const rows = manifest.allocations.filter(
      (row) => row.orderItemRef === line.orderItemRef,
    );
    if (rows.length === 0) violations.push(`coverage:${line.orderItemRef}`);
    else if (
      rows.reduce((total, row) => total + milli(row.quantity), 0n) !==
      milli(line.quantity)
    )
      violations.push(`quantity:${line.orderItemRef}`);
  }
  for (const line of manifest.wholesaleLines) {
    const rows = manifest.allocations.filter(
      (row) => row.wholesaleLineRef === line.wholesaleLineRef,
    );
    if (rows.length === 0)
      violations.push(`wholesale-coverage:${line.wholesaleLineRef}`);
    else if (
      rows.reduce((total, row) => total + milli(row.quantity), 0n) !==
      milli(line.quantity)
    )
      violations.push(`wholesale-quantity:${line.wholesaleLineRef}`);
  }
  return violations.sort((left, right) => left.localeCompare(right));
}

void test("message schema registry records the invoice topics with owner, key, consumer and replay policy", async () => {
  const registry = await readYaml(REGISTRY_PATH);
  const manifest = await readYaml(MANIFEST_PATH);
  const declared = manifest.contracts
    .filter((entry) => MESSAGE_KINDS.has(entry.kind))
    .map((entry) => entry.id)
    .sort((left, right) => left.localeCompare(right));
  assert.deepEqual(
    registry.messages
      .map((message) => message.messageType)
      .sort((left, right) => left.localeCompare(right)),
    declared,
    "registry must describe exactly the manifest message surface",
  );
  for (const message of registry.messages) {
    for (const field of ["topic", "kind", "owner", "key", "replayPolicy"])
      assert.ok(message[field], `${message.messageType}: missing ${field}`);
    assert.ok(
      Array.isArray(message.consumers),
      `${message.messageType}: consumers list required`,
    );
    assert.ok(message.schema, `${message.messageType}: schema required`);
    const schemaPath = join(ROOT, message.schema);
    await stat(schemaPath);
    assert.equal(
      (await readJson(schemaPath)).title,
      message.messageType,
      `${message.messageType}: registry schema title drift`,
    );
  }
  const invoices = new Map(
    registry.messages
      .filter((message) => message.topic.startsWith("coffee.invoices."))
      .map((message) => [message.messageType, message]),
  );
  assert.deepEqual(
    {
      command: invoices.get("InvoiceMaterializationRequested.v1")?.topic,
      commandKey: invoices.get("InvoiceMaterializationRequested.v1")?.key,
      commandConsumer: invoices.get("InvoiceMaterializationRequested.v1")
        ?.consumers,
      event: invoices.get("InvoiceOrderAllocationsChanged.v1")?.topic,
      eventKey: invoices.get("InvoiceOrderAllocationsChanged.v1")?.key,
      eventConsumer: invoices.get("InvoiceOrderAllocationsChanged.v1")
        ?.consumers,
      eventReplay: invoices.get("InvoiceOrderAllocationsChanged.v1")
        ?.replayPolicy,
    },
    {
      command: "coffee.invoices.commands.v1",
      commandKey: "checkoutSnapshotRef",
      commandConsumer: ["invoices-command-handler"],
      event: "coffee.invoices.events.v1",
      eventKey: "invoiceRef",
      eventConsumer: ["orders-invoice-events"],
      eventReplay: "consumer-specific",
    },
  );
});

void test("internal-v1 declares both invoice operations with key, idempotency and a resolvable schema", async () => {
  const document = await readYaml(
    join(ROOT, "contracts/openapi/internal-v1.yaml"),
  );
  const operations = new Map(
    (document["x-kafka-operations"] ?? []).map((operation) => [
      operation.messageType,
      operation,
    ]),
  );
  assert.deepEqual(
    [...operations.keys()].sort((left, right) => left.localeCompare(right)),
    ["InvoiceMaterializationRequested.v1", "InvoiceOrderAllocationsChanged.v1"],
  );
  const handoff = operations.get("InvoiceMaterializationRequested.v1");
  assert.equal(handoff.topic, "coffee.invoices.commands.v1");
  assert.equal(handoff.kind, "command");
  assert.equal(handoff.key, "checkoutSnapshotRef");
  assert.equal(handoff.idempotency, "checkoutSnapshotRef");
  assert.equal(handoff.manifestSchema, "checkout-allocation-manifest.v1");
  const change = operations.get("InvoiceOrderAllocationsChanged.v1");
  assert.equal(change.topic, "coffee.invoices.events.v1");
  assert.equal(change.kind, "event");
  assert.equal(change.key, "invoiceRef");
  assert.equal(change.idempotency, "invoiceRef+sequence");
  assert.equal(change.projection, "full-snapshot-per-invoice-sequence");
  for (const operation of operations.values()) {
    const target = resolve(
      join(ROOT, "contracts/openapi"),
      operation.schema.$ref,
    );
    assert.equal((await readJson(target)).title, operation.messageType);
  }
});

void test("the allocation manifest validates and matches the handoff scope", async () => {
  const validators = await contractValidators();
  const validate = validators("checkout-allocation-manifest.v1");
  const manifest = await readJson(
    join(POSITIVE_ROOT, "manifests/checkout-allocation-manifest.v1.json"),
  );
  const handoff = await readJson(
    join(POSITIVE_ROOT, "events/invoice-materialization-requested.v1.json"),
  );
  assert.equal(validate(manifest), true, JSON.stringify(validate.errors));
  assert.deepEqual(manifestViolations(manifest, handoff), []);
});

void test("an incomplete manifest is structurally invalid and a foreign scope is rejected by the rules", async () => {
  const validators = await contractValidators();
  const validate = validators("checkout-allocation-manifest.v1");
  const incomplete = await readJson(
    join(
      NEGATIVE_ROOT,
      "manifests/checkout-allocation-manifest-incomplete.v1.json",
    ),
  );
  assert.equal(validate(incomplete), false, "incomplete manifest accepted");

  const handoff = await readJson(
    join(POSITIVE_ROOT, "events/invoice-materialization-requested.v1.json"),
  );
  const foreign = await readJson(
    join(
      NEGATIVE_ROOT,
      "manifests/checkout-allocation-manifest-foreign-scope.v1.json",
    ),
  );
  assert.equal(
    validate(foreign),
    true,
    "foreign scope fixture must be schema-valid so only the rules can reject it",
  );
  assert.deepEqual(manifestViolations(foreign, handoff), [
    "coverage:itm_01ARZ3NDEKTSV4RRFFQ69G5FA3",
    "scope:checkoutSnapshotRef",
    "scope:profileName",
    "wholesale-coverage:whl_01ARZ3NDEKTSV4RRFFQ69G5FA6",
  ]);
});

void test("allocations change is a full invoice snapshot with per-unit price arithmetic", async () => {
  const validators = await contractValidators();
  const validate = validators("InvoiceOrderAllocationsChanged.v1");
  const event = await readJson(
    join(POSITIVE_ROOT, "events/invoice-order-allocations-changed.v1.json"),
  );
  const manifest = await readJson(
    join(POSITIVE_ROOT, "manifests/checkout-allocation-manifest.v1.json"),
  );
  assert.equal(validate(event), true, JSON.stringify(validate.errors));
  assert.deepEqual(event.aggregate, {
    type: "Invoice",
    ref: event.payload.invoiceRef,
    version: event.payload.sequence,
  });
  const lines = new Map(
    manifest.allocations.map((row) => [row.allocationRef, row]),
  );
  for (const row of event.payload.allocations) {
    const source = lines.get(row.allocationRef);
    assert.ok(source, `${row.allocationRef}: not in manifest`);
    if (row.allocationStatus === "Applied") {
      const allocated =
        BigInt(source.supplierUnitPriceMinor) * milli(row.quantity);
      assert.equal(
        allocated % 1000n,
        0n,
        `${row.allocationRef}: fractional minor units are not allowed`,
      );
      assert.equal(
        BigInt(row.allocatedMinor),
        allocated / 1000n,
        `${row.allocationRef}: allocatedMinor must be unit price x quantity`,
      );
    } else
      assert.equal(
        row.allocatedMinor,
        null,
        `${row.allocationRef}: unknown share must stay null, not zero`,
      );
  }
});

void test("allocatedMinor is required for Applied and null for pending or review", async () => {
  const validators = await contractValidators();
  const validate = validators("InvoiceOrderAllocationsChanged.v1");
  const event = await readJson(
    join(POSITIVE_ROOT, "events/invoice-order-allocations-changed.v1.json"),
  );
  const negative = await readJson(
    join(
      NEGATIVE_ROOT,
      "events/invoice-order-allocations-changed-applied-null-amount.v1.json",
    ),
  );
  assert.equal(validate(negative), false, "Applied without amount accepted");
  for (const status of ["Pending", "Review"]) {
    const withAmount = structuredClone(event);
    withAmount.payload.allocations[0].allocationStatus = status;
    assert.equal(
      validate(withAmount),
      false,
      `${status} with an amount accepted`,
    );
  }
  const withoutSequence = structuredClone(event);
  delete withoutSequence.payload.sequence;
  assert.equal(validate(withoutSequence), false, "missing sequence accepted");
  const numericSequence = structuredClone(event);
  numericSequence.payload.sequence = 4;
  assert.equal(validate(numericSequence), false, "numeric sequence accepted");
});

void test("invoice message schemas are generated beside the aroma export without widening it", async () => {
  const aroma = await readFile(
    join(ROOT, "packages/generated/internal-v1/src/message-schemas.gen.ts"),
    "utf8",
  );
  assert.equal(
    aroma.includes("Invoice"),
    false,
    "the aroma/realtime export must not absorb invoice message schemas",
  );
  const invoice = await readFile(
    join(
      ROOT,
      "packages/generated/internal-v1/src/invoice-message-schemas.gen.ts",
    ),
    "utf8",
  );
  for (const id of [
    "https://coffeeorderplatform.local/contracts/schemas/events/invoice-materialization-requested.v1.schema.json",
    "https://coffeeorderplatform.local/contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json",
  ])
    assert.equal(invoice.includes(id), true, `${id}: not generated`);
});

void test("contract types expose both invoice messages from internal-v1", async () => {
  const types = await readFile(
    join(ROOT, "packages/generated/internal-v1/src/types.gen.ts"),
    "utf8",
  );
  for (const type of [
    "InvoiceMaterializationRequestedV1Schema",
    "InvoiceOrderAllocationsChangedV1Schema",
  ])
    assert.equal(types.includes(type), true, `${type}: not generated`);
});
