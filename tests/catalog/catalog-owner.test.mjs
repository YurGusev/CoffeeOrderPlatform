import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import pg from "pg";
import test from "node:test";
import { createDatabase } from "../../packages/platform-database/dist/index.js";
import { createRuntime } from "../../packages/platform-runtime/dist/index.js";
import {
  CatalogOwnerError,
  createCatalogCursorSigner,
  readCatalogVariant,
  searchCatalog,
} from "../../apps/catalog-service/dist/application/search-catalog.js";
import { CatalogStore } from "../../apps/catalog-service/dist/infrastructure/postgres/catalog-store.js";

const productRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const variantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAV";

function row(overrides = {}) {
  return {
    snapshotRevision: "17",
    productRef,
    variantRef,
    displayName: "Coffee Arabica",
    displayNameSortKey: "coffee arabica",
    unit: "gram",
    availability: "Available",
    mappingAvailable: true,
    imageUrl: null,
    offerRef: "off_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    supplierUnitMinor: "1200",
    currency: "RUB",
    mappingRevision: "2",
    ...overrides,
  };
}

async function runtime(t, register) {
  const app = await createRuntime({
    name: "catalog-owner-test",
    host: "127.0.0.1",
    port: 0,
    shutdownGraceMs: 500,
    deadlineMs: 5_000,
    deadlineProfiles: { defaultMs: 5_000 },
  });
  register(app);
  await app.runtimeController.start();
  t.after(() => app.runtimeController.closeRuntime("SIGTERM"));
  return app;
}

function claims(operationId) {
  return {
    iss: "api-public",
    aud: "catalog-service",
    originalIssuer: "edge-gateway",
    sub: "usr_test",
    permissions: ["catalog:read"],
    operationId,
    correlationId: "correlation-test",
    traceparent: "00-00000000000000000000000000000000-0000000000000000-00",
    iat: 1_000,
    exp: 2_000,
    jti: "jti-test",
    kid: "test",
  };
}

function adapters(owner, counters = { verify: 0 }, overrides = {}) {
  return {
    verifyTransport:
      overrides.verifyTransport ??
      ((_request, expected) =>
        expected === "api-public" || expected === "api-internal"),
    verifyPublicDelegation:
      overrides.verifyPublicDelegation ??
      ((_token, operationId) => {
        counters.verify += 1;
        return claims(operationId);
      }),
    verifyInternalDelegation:
      overrides.verifyInternalDelegation ??
      ((_token, operationId) => ({
        iss: "api-internal",
        aud: "catalog-service",
        originalCaller: "pricing-service",
        operationId,
        correlationId: "correlation-test",
        traceparent: "00-00000000000000000000000000000000-0000000000000000-00",
        iat: 1_000,
        exp: 2_000,
        jti: "jti-test",
        kid: "test",
      })),
    ...(overrides.snapshotProofMaxAgeMs === undefined
      ? {}
      : { snapshotProofMaxAgeMs: overrides.snapshotProofMaxAgeMs }),
    owner,
  };
}

void test("catalog search normalizes query and binds signed keyset cursor to revision and filters", async () => {
  const active = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(
    active.privateKey,
    active.publicKey,
    { nowEpochSeconds: () => 1_000 },
  );
  const rows = [
    row(),
    row({
      productRef: "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      displayName: "Coffee Robusta",
      displayNameSortKey: "coffee robusta",
    }),
  ];
  const store = {
    search: async (input) => {
      assert.equal(input.query, "coffee");
      const start =
        input.after === null
          ? 0
          : rows.findIndex(
              (item) =>
                createHash("sha256")
                  .update(item.displayNameSortKey)
                  .digest("hex") === input.after.sortKeyHash &&
                item.productRef === input.after.productRef &&
                item.variantRef === input.after.variantRef,
            ) + 1;
      return {
        snapshotRevision: "17",
        cursorValid: input.after === null || start > 0,
        rows: rows.slice(start, start + input.limit),
      };
    },
  };
  const first = await searchCatalog(
    store,
    { query: "  ＣＯＦＦＥＥ ", availability: "Available", limit: 1 },
    signer,
  );
  assert.equal(first.snapshotRevision, "17");
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].displayName, "Coffee Arabica");
  assert.equal("offerRef" in first.items[0], false);
  assert.equal("supplierUnitMinor" in first.items[0], false);
  assert.ok(first.nextCursor);
  assert.ok(first.nextCursor.length <= 512);
  const legacyPayload = JSON.parse(
    Buffer.from(first.nextCursor.slice(0, -86), "base64url").toString("utf8"),
  );
  assert.equal(
    legacyPayload.filterHash,
    createHash("sha256")
      .update(JSON.stringify(["coffee", "Available"]))
      .digest("base64url"),
  );
  const observedFamilies = [];
  const categoryStore = {
    search: async (input) => {
      observedFamilies.push(input.family);
      assert.ok(input.categoryCode === null || input.categoryCode === "kofe");
      assert.ok(
        input.family === undefined ||
          input.family === "coffee" ||
          input.family === "tea",
      );
      return {
        snapshotRevision: "17",
        cursorValid: true,
        rows: rows.map((item) => ({ ...item, categoryCode: "kofe" })),
      };
    },
  };
  for (const filters of [{}, { mappedOnly: true }]) {
    const unfiltered = await searchCatalog(
      categoryStore,
      { query: "coffee", limit: 1, ...filters },
      signer,
    );
    assert.equal(unfiltered.items[0].displayName, "Coffee Arabica");
    assert.equal(Object.hasOwn(unfiltered.items[0], "categoryCode"), false);
  }
  const categorized = await searchCatalog(
    categoryStore,
    { query: "coffee", categoryCode: "kofe", limit: 1 },
    signer,
  );
  assert.equal(categorized.items[0].categoryCode, "kofe");
  const categoryPayload = JSON.parse(
    Buffer.from(categorized.nextCursor.slice(0, -86), "base64url").toString(
      "utf8",
    ),
  );
  assert.equal(
    categoryPayload.filterHash,
    createHash("sha256")
      .update(JSON.stringify(["coffee", null, "kofe"]))
      .digest("base64url"),
  );
  const familyPage = await searchCatalog(
    categoryStore,
    { query: "coffee", family: "coffee", limit: 1 },
    signer,
  );
  const familyPayload = JSON.parse(
    Buffer.from(familyPage.nextCursor.slice(0, -86), "base64url").toString(
      "utf8",
    ),
  );
  assert.equal(observedFamilies.at(-1), "coffee");
  assert.equal(
    familyPayload.filterHash,
    createHash("sha256")
      .update(JSON.stringify(["coffee", null, "coffee"]))
      .digest("base64url"),
  );
  await assert.rejects(
    () =>
      searchCatalog(
        categoryStore,
        { query: "coffee", family: "tea", cursor: familyPage.nextCursor },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  await searchCatalog(
    categoryStore,
    { query: "coffee", family: "tea", limit: 1 },
    signer,
  );
  assert.equal(observedFamilies.at(-1), "tea");
  await assert.rejects(
    () =>
      searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Available",
          categoryCode: "kofe",
          cursor: first.nextCursor,
        },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  const filtered = await searchCatalog(
    store,
    {
      query: "coffee",
      availability: "Available",
      supplierDiscountBasisPoints: 3500,
      limit: 1,
    },
    signer,
  );
  assert.ok(filtered.nextCursor);
  for (const supplierDiscountBasisPoints of [undefined, 1000])
    await assert.rejects(
      () =>
        searchCatalog(
          store,
          {
            query: "coffee",
            availability: "Available",
            supplierDiscountBasisPoints,
            cursor: filtered.nextCursor,
          },
          signer,
        ),
      { code: "INVALID_CURSOR" },
    );
  await assert.rejects(
    () =>
      searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Available",
          supplierDiscountBasisPoints: 3500,
          cursor: first.nextCursor,
        },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  assert.equal(
    (
      await searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Available",
          supplierDiscountBasisPoints: 1000,
          limit: 1,
        },
        signer,
      )
    ).items.length,
    1,
  );

  const second = await searchCatalog(
    store,
    {
      query: "coffee",
      availability: "Available",
      limit: 1,
      cursor: first.nextCursor,
    },
    signer,
  );
  assert.equal(second.items[0].displayName, "Coffee Robusta");
  assert.equal(second.nextCursor, null);
  await assert.rejects(
    () =>
      searchCatalog(
        {
          search: async () => ({
            snapshotRevision: "17",
            cursorValid: false,
            rows: [],
          }),
        },
        {
          query: "coffee",
          availability: "Available",
          limit: 1,
          cursor: first.nextCursor,
        },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  await assert.rejects(
    () =>
      searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Stopped",
          limit: 1,
          cursor: first.nextCursor,
        },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  const alteredCursor = `${first.nextCursor.slice(0, -1)}${first.nextCursor.endsWith("A") ? "B" : "A"}`;
  await assert.rejects(
    () =>
      searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Available",
          limit: 1,
          cursor: alteredCursor,
        },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  const changedRevisionStore = {
    search: async () => ({ snapshotRevision: "18", rows: [] }),
  };
  await assert.rejects(
    () =>
      searchCatalog(
        changedRevisionStore,
        {
          query: "coffee",
          availability: "Available",
          limit: 1,
          cursor: first.nextCursor,
        },
        signer,
      ),
    { code: "INVALID_CURSOR" },
  );
  const expiredSigner = createCatalogCursorSigner(
    active.privateKey,
    active.publicKey,
    { activeKid: "catalog-v1", nowEpochSeconds: () => 100_000 },
  );
  await assert.rejects(
    () =>
      searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Available",
          limit: 1,
          cursor: first.nextCursor,
        },
        expiredSigner,
      ),
    { code: "INVALID_CURSOR" },
  );
});

void test("catalog browse omits the query filter and binds its cursor to the same availability", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey, {
    nowEpochSeconds: () => 1_000,
  });
  const rows = [
    row(),
    row({
      productRef: "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      displayName: "Coffee Robusta",
      displayNameSortKey: "coffee robusta",
    }),
  ];
  const seen = [];
  const store = {
    search: async (input) => {
      seen.push(input);
      const start = input.after === null ? 0 : 1;
      return {
        snapshotRevision: "17",
        cursorValid:
          input.after === null || input.after.productRef === rows[0].productRef,
        rows: rows.slice(start, start + input.limit),
      };
    },
  };
  const first = await searchCatalog(
    store,
    { availability: "Available", limit: 1 },
    signer,
  );
  assert.equal(seen[0].query, "");
  assert.ok(first.nextCursor);
  const second = await searchCatalog(
    store,
    { availability: "Available", limit: 1, cursor: first.nextCursor },
    signer,
  );
  assert.deepEqual(
    second.items.map((item) => item.displayName),
    ["Coffee Robusta"],
  );
  assert.equal(second.nextCursor, null);
  assert.equal(seen[1].query, "");
  assert.ok(seen[1].after);
});

void test("catalog search preserves request cancellation metadata and supported optional fields", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const signal = new AbortController().signal;
  let seen;
  const result = await searchCatalog(
    {
      search: async (input) => {
        seen = input;
        return {
          snapshotRevision: "17",
          cursorValid: false,
          rows: [
            row({
              imageUrl: "https://catalog.example.test/coffee.png",
              grindOptions: [
                { sourceGrindKeyHash: "a".repeat(64), displayName: "Espresso" },
              ],
            }),
          ],
        };
      },
    },
    {
      query: "coffee",
      limit: 1,
      signal,
      correlationId: "catalog-search-context",
    },
    signer,
  );

  assert.equal(seen.signal, signal);
  assert.equal(seen.correlationId, "catalog-search-context");
  assert.equal(seen.limit, 2);
  assert.deepEqual(result.items[0].grindOptions, [
    { sourceGrindKeyHash: "a".repeat(64), displayName: "Espresso" },
  ]);
  assert.equal(
    result.items[0].imageUrl,
    "https://catalog.example.test/coffee.png",
  );
});

void test("catalog search fails closed on malformed signed cursor claims", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey, {
    nowEpochSeconds: () => 1_000,
  });
  const valid = {
    v: 1,
    kid: "catalog-v1",
    iat: 1_000,
    exp: 2_000,
    snapshotRevision: "17",
    filterHash: createHash("sha256")
      .update(JSON.stringify(["coffee", null]))
      .digest("base64url"),
    sortKeyHash: "a".repeat(64),
    productRef,
    variantRef,
  };
  const invalidPayloads = [
    null,
    [],
    { ...valid, v: 2 },
    { ...valid, kid: "retired-key" },
    { ...valid, iat: "1000" },
    { ...valid, exp: 995 },
    { ...valid, iat: 1_006 },
    { ...valid, exp: 1_000 },
    { ...valid, exp: 87_406 },
    { ...valid, snapshotRevision: "0" },
    { ...valid, filterHash: "different-query" },
    { ...valid, sortKeyHash: "not-a-hash" },
    { ...valid, productRef: "unknown-product" },
    { ...valid, variantRef: "unknown-variant" },
  ];
  const store = {
    search: async () => {
      throw new Error("invalid cursor reached the Catalog store");
    },
  };
  const signedCursor = (payload) => {
    const bytes = Buffer.from(JSON.stringify(payload), "utf8");
    return `${bytes.toString("base64url")}${sign(null, bytes, keys.privateKey).toString("base64url")}`;
  };

  for (const cursor of ["!", "A".repeat(86), "A".repeat(513)]) {
    await assert.rejects(
      () => searchCatalog(store, { query: "coffee", cursor }, signer),
      { code: "INVALID_CURSOR" },
    );
  }
  for (const payload of invalidPayloads) {
    await assert.rejects(
      () =>
        searchCatalog(
          store,
          { query: "coffee", cursor: signedCursor(payload) },
          signer,
        ),
      { code: "INVALID_CURSOR" },
    );
  }
});

void test("Catalog rejects malformed persisted search rows before exposing them", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  for (const malformed of [
    { unit: "unknown-unit" },
    { availability: "unknown-state" },
    { mappingAvailable: null },
    { displayNameSortKey: undefined },
    { grindOptions: [null] },
    { grindOptions: Array.from({ length: 101 }, () => ({})) },
  ]) {
    await assert.rejects(
      () =>
        searchCatalog(
          {
            search: async () => ({
              snapshotRevision: "17",
              rows: [row(malformed)],
            }),
          },
          { query: "coffee" },
          signer,
        ),
      { code: "CATALOG_UNAVAILABLE" },
    );
  }
});

void test("Catalog exposes only complete persisted grind options and rejects duplicate hashes", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const option = {
    sourceGrindKeyHash: "a".repeat(64),
    displayName: "Средний помол",
  };
  const store = {
    search: async () => ({
      snapshotRevision: "17",
      cursorValid: true,
      rows: [row({ grindOptions: [option] })],
    }),
  };
  const page = await searchCatalog(store, { query: "coffee" }, signer);
  assert.deepEqual(page.items[0].grindOptions, [option]);
  assert.equal("offerRef" in page.items[0], false);
  for (const options of [
    [option, option],
    [{ ...option, displayName: "" }],
    [{ ...option, sourceGrindKeyHash: "raw-id" }],
  ]) {
    await assert.rejects(
      searchCatalog(
        {
          search: async () => ({
            snapshotRevision: "17",
            rows: [row({ grindOptions: options })],
          }),
        },
        { query: "coffee" },
        signer,
      ),
      { code: "CATALOG_UNAVAILABLE" },
    );
  }
});

void test("Catalog opt-in counts expose per-row grind option counts and the page aggregate", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const firstOption = {
    sourceGrindKeyHash: "a".repeat(64),
    displayName: "Espresso",
  };
  const secondOption = {
    sourceGrindKeyHash: "b".repeat(64),
    displayName: "Фильтр",
  };
  const rows = [
    row({ grindOptions: [firstOption, secondOption] }),
    row({
      productRef: "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      displayName: "Coffee Robusta",
      displayNameSortKey: "coffee robusta",
    }),
  ];
  const countsByAvailability = {
    Available: 5,
    Unavailable: 2,
    Stopped: 1,
  };
  const seen = [];
  const store = {
    search: async (input) => {
      seen.push(input);
      const start =
        input.after === null
          ? 0
          : rows.findIndex(
              (item) =>
                createHash("sha256")
                  .update(item.displayNameSortKey)
                  .digest("hex") === input.after.sortKeyHash &&
                item.productRef === input.after.productRef &&
                item.variantRef === input.after.variantRef,
            ) + 1;
      return {
        snapshotRevision: "17",
        cursorValid: true,
        rows: rows.slice(start, start + input.limit),
        countsByAvailability,
      };
    },
  };

  const first = await searchCatalog(
    store,
    { query: "coffee", includeCounts: true, limit: 1 },
    signer,
  );
  assert.equal(seen[0].includeCounts, true);
  assert.equal(first.items[0].grindOptionCount, 2);
  assert.deepEqual(first.countsByAvailability, countsByAvailability);
  const second = await searchCatalog(
    store,
    {
      query: "coffee",
      includeCounts: true,
      limit: 1,
      cursor: first.nextCursor,
    },
    signer,
  );
  assert.equal(second.items[0].grindOptionCount, 0);
  assert.deepEqual(second.countsByAvailability, countsByAvailability);

  const plain = await searchCatalog(
    store,
    { query: "coffee", limit: 1 },
    signer,
  );
  assert.equal(seen.at(-1).includeCounts, undefined);
  assert.equal("grindOptionCount" in plain.items[0], false);
  assert.equal("countsByAvailability" in plain, false);

  const empty = await searchCatalog(
    {
      search: async () => ({
        snapshotRevision: "17",
        cursorValid: true,
        rows: [],
        countsByAvailability: { Available: 0, Unavailable: 0, Stopped: 0 },
      }),
    },
    { query: "coffee", includeCounts: true },
    signer,
  );
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.countsByAvailability, {
    Available: 0,
    Unavailable: 0,
    Stopped: 0,
  });

  for (const counts of [
    null,
    undefined,
    { Available: -1, Unavailable: 0, Stopped: 0 },
    { Available: 1.5, Unavailable: 0, Stopped: 0 },
  ]) {
    await assert.rejects(
      () =>
        searchCatalog(
          {
            search: async () => ({
              snapshotRevision: "17",
              cursorValid: true,
              rows: [],
              countsByAvailability: counts,
            }),
          },
          { query: "coffee", includeCounts: true },
          signer,
        ),
      { code: "CATALOG_UNAVAILABLE" },
    );
  }
});

void test("Catalog pricing refuses unavailable and non-RUB offer mappings", async () => {
  const { createCatalogOwner } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const complete = { ...row(), snapshotFresh: true };
  for (const unavailable of [
    { ...complete, mappingAvailable: false },
    { ...complete, currency: "USD" },
  ]) {
    const owner = createCatalogOwner({
      search: async () => ({ snapshotRevision: "17", rows: [] }),
      pricingInput: async () => unavailable,
    });
    await assert.rejects(
      () =>
        owner.pricingInput({
          productRef,
          variantRef,
          context: {
            signal: new AbortController().signal,
            correlationId: "catalog-pricing-context",
          },
        }),
      { code: "CATALOG_PRODUCT_NOT_FOUND" },
    );
  }
});

void test("keyset drains equal display names by product and variant refs without duplicates", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const rows = [
    row(),
    row({ variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAW" }),
    row({
      productRef: "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW",
      variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAX",
    }),
  ];
  const store = {
    search: async ({ after, limit }) => {
      const index =
        after === null
          ? 0
          : rows.findIndex(
              (item) =>
                item.productRef === after.productRef &&
                item.variantRef === after.variantRef,
            );
      const cursorValid =
        after === null ||
        (index >= 0 &&
          createHash("sha256")
            .update(rows[index].displayNameSortKey)
            .digest("hex") === after.sortKeyHash);
      return {
        snapshotRevision: "17",
        cursorValid,
        rows: rows.slice(
          after === null ? 0 : index + 1,
          (after === null ? 0 : index + 1) + limit,
        ),
      };
    },
  };
  const seen = [];
  let cursor;
  do {
    const page = await searchCatalog(
      store,
      {
        query: "coffee",
        limit: 1,
        ...(cursor === undefined ? {} : { cursor }),
      },
      signer,
    );
    seen.push(...page.items.map((item) => [item.productRef, item.variantRef]));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  assert.deepEqual(
    seen,
    rows.map((item) => [item.productRef, item.variantRef]),
  );
});

void test("signed Catalog cursor remains within 512 bytes for an incompressible 200-codepoint sort key", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const name = Array.from({ length: 200 }, (_, index) =>
    String.fromCodePoint(0x0410 + (index % 64)),
  ).join("");
  const sortKey = name.toLowerCase();
  const first = row({ displayName: name, displayNameSortKey: sortKey });
  const second = row({
    displayName: name,
    displayNameSortKey: sortKey,
    variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAW",
  });
  const store = {
    search: async ({ after }) => ({
      snapshotRevision: "17",
      cursorValid: true,
      rows: after === null ? [first, second] : [second],
    }),
  };
  const page = await searchCatalog(store, { query: "кофе", limit: 1 }, signer);
  assert.ok(page.nextCursor && page.nextCursor.length <= 512);
  assert.equal(
    (
      await searchCatalog(
        store,
        { query: "кофе", limit: 1, cursor: page.nextCursor },
        signer,
      )
    ).items[0].variantRef,
    second.variantRef,
  );
});

void test("catalog search validates query length after trim/NFKC/case", async () => {
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const seen = [];
  const store = {
    search: async (input) => {
      seen.push(input.query);
      return { snapshotRevision: "17", rows: [] };
    },
  };
  await searchCatalog(store, { query: "  Ab  " }, signer);
  await searchCatalog(store, { query: "ﬃ" }, signer);
  await searchCatalog(store, { query: `${"x".repeat(200)} ` }, signer);
  assert.deepEqual(seen, ["ab", "ffi", "x".repeat(200)]);
  for (const query of ["x", "  ", "x".repeat(201)]) {
    await assert.rejects(() => searchCatalog(store, { query }, signer), {
      code: "VALIDATION_FAILED",
    });
  }
});

void test("catalog owner reads only active views in one parameterized SELECT and fails incomplete snapshots", async () => {
  const { createCatalogOwner } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const repository = await readFile(
    new URL(
      "../../apps/catalog-service/src/infrastructure/postgres/catalog-repository.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(repository, /const SEARCH_SQL = `WITH \$\{SEARCH_METADATA\}/u);
  assert.match(
    repository,
    /const SEARCH_WITH_COUNTS_SQL = `WITH \$\{SEARCH_METADATA\}/u,
  );
  assert.match(repository, /const PRICING_SQL = `WITH metadata AS \(/u);
  assert.match(repository, /catalog\.active_snapshot_metadata/u);
  assert.match(
    repository,
    /lower\(normalize\(product\.display_name, NFKC\)\)/u,
  );
  assert.match(
    repository,
    /ORDER BY "displayNameSortKey", "productRef", "variantRef"/u,
  );
  assert.doesNotMatch(
    repository,
    /catalog\.(?:catalog_state|products|variants|offer_mappings|availability|snapshot_[a-z_]+)/u,
  );
  const signerKeys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(
    signerKeys.privateKey,
    signerKeys.publicKey,
  );
  const seen = [];
  const store = {
    search: async (input) => {
      seen.push(input);
      return { snapshotRevision: "17", rows: [row()] };
    },
    pricingInput: async () => row(),
  };
  const owner = createCatalogOwner(store, signer);
  const result = await owner.search({
    query: "coffee",
    limit: 20,
    context: { signal: new AbortController().signal, correlationId: "test" },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.items[0], {
    productRef,
    variantRef,
    displayName: "Coffee Arabica",
    unit: "gram",
    availability: "Available",
    mappingAvailable: true,
  });
  assert.deepEqual(seen[0].after, null);
  const incomplete = createCatalogOwner(
    {
      search: async () => ({ snapshotRevision: null, rows: [] }),
      pricingInput: async () => null,
    },
    signer,
  );
  await assert.rejects(
    () =>
      incomplete.search({
        query: "coffee",
        limit: 20,
        context: {
          signal: new AbortController().signal,
          correlationId: "test",
        },
      }),
    { code: "CATALOG_SNAPSHOT_INCOMPLETE" },
  );
  const stale = createCatalogOwner({
    search: async () => ({ snapshotRevision: "17", rows: [] }),
    pricingInput: async () => ({ ...row(), snapshotFresh: false }),
  });
  await assert.rejects(
    () =>
      stale.pricingInput({
        productRef,
        variantRef,
        maxSnapshotAgeMs: 60_000,
        context: {
          signal: new AbortController().signal,
          correlationId: "test",
        },
      }),
    { code: "CATALOG_UNAVAILABLE" },
  );
  const missing = createCatalogOwner({
    search: async () => ({ snapshotRevision: null, rows: [] }),
    pricingInput: async () => undefined,
  });
  await assert.rejects(
    () =>
      missing.pricingInput({
        productRef,
        variantRef,
        maxSnapshotAgeMs: 60_000,
        context: {
          signal: new AbortController().signal,
          correlationId: "test",
        },
      }),
    { code: "CATALOG_UNAVAILABLE" },
  );
});

void test("CatalogStore calls its repository with exact search and pricing parameters and handles empty active metadata", async (t) => {
  const searchRow = row({
    snapshotRevision: "42",
    displayName: "Coffee Arabica",
  });
  const searchCalls = [];
  const pricingCalls = [];
  let searchRows = [
    { ...searchRow, cursorValid: true },
    { ...searchRow, productRef: null, variantRef: null, cursorValid: true },
  ];
  let pricingRows = [{ ...searchRow, snapshotFresh: true }];
  const connection = new EventEmitter();
  connection.query = async (query) => {
    const sql = typeof query === "string" ? query : query.text;
    const values = typeof query === "string" ? [] : query.values;
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql))
      return { rows: [], rowCount: 0, command: sql };
    if (sql.startsWith("SET LOCAL "))
      return { rows: [], rowCount: 0, command: "SET" };
    if (sql.includes("FROM metadata LEFT JOIN candidates")) {
      searchCalls.push({ sql, values });
      return {
        rows: searchRows,
        rowCount: searchRows.length,
        command: "SELECT",
      };
    }
    if (
      sql.includes("FROM metadata") &&
      sql.includes("LEFT JOIN catalog.active_products")
    ) {
      pricingCalls.push({ sql, values });
      return {
        rows: pricingRows,
        rowCount: pricingRows.length,
        command: "SELECT",
      };
    }
    throw new Error(`unexpected CatalogStore SQL: ${sql}`);
  };
  connection.release = () => {};
  t.mock.method(pg.Pool.prototype, "connect", async () => connection);
  t.mock.method(pg.Pool.prototype, "end", async () => {});
  const database = createDatabase({
    owner: "catalog-service",
    database: "coffee_platform_catalog",
    allowedDatabase: "coffee_platform_catalog",
    host: "127.0.0.1",
    port: 5432,
    user: "catalog-unit",
    password: "catalog-unit-only",
    ssl: false,
    pool: {
      max: 2,
      checkoutTimeoutMs: 100,
      lockTimeoutMs: 100,
      interactiveStatementTimeoutMs: 1000,
      backgroundStatementTimeoutMs: 1000,
      terminalTimeoutMs: 100,
      transactionTimeoutMs: 2000,
      idleTimeoutMs: 5000,
      maxLifetimeMs: 10_000,
    },
    shutdownGraceMs: 5000,
  });
  t.after(() => database.resource.destroy());
  await database.resource.start(new AbortController().signal);
  const store = new CatalogStore(database);
  const after = { sortKeyHash: "a".repeat(64), productRef, variantRef };
  const page = await store.search({
    query: "coffee",
    categoryCode: null,
    availability: "Available",
    supplierDiscountBasisPoints: null,
    after,
    limit: 5,
    signal: new AbortController().signal,
    correlationId: "catalog-store-unit",
  });
  assert.deepEqual(page, {
    snapshotRevision: "42",
    cursorValid: true,
    rows: [{ ...searchRow, cursorValid: true }],
    countsByAvailability: null,
  });
  assert.deepEqual(searchCalls[0].values, [
    "coffee",
    "Available",
    after.sortKeyHash,
    productRef,
    variantRef,
    5,
    null,
    null,
    false,
    null,
  ]);
  assert.match(searchCalls[0].sql, /catalog\.active_snapshot_metadata/u);
  assert.match(searchCalls[0].sql, /catalog\.active_offer_mappings/u);
  assert.doesNotMatch(
    searchCalls[0].sql,
    /catalog\.(?:catalog_state|offer_mappings|snapshot_[a-z_]+)/u,
  );

  const { createCatalogAdapters } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const keys = generateKeyPairSync("ed25519");
  const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
  const security = {
    verifyTransport: () => true,
    verifyPublicDelegation: () => claims("searchCatalogProducts"),
    verifyInternalDelegation: () => ({
      iss: "api-internal",
      aud: "catalog-service",
      originalCaller: "pricing-service",
      operationId: "getCatalogPricingInput",
    }),
  };
  const adapters = createCatalogAdapters(database, security, signer, 60_000);
  assert.equal(adapters.verifyTransport, security.verifyTransport);
  assert.equal(
    adapters.verifyPublicDelegation,
    security.verifyPublicDelegation,
  );
  assert.equal(
    adapters.verifyInternalDelegation,
    security.verifyInternalDelegation,
  );
  assert.equal(adapters.snapshotProofMaxAgeMs, 60_000);
  const adaptedSearch = await adapters.owner.search({
    query: "Coffee",
    availability: "Available",
    limit: 3,
    context: {
      signal: new AbortController().signal,
      correlationId: "catalog-adapter-search",
    },
  });
  assert.equal(adaptedSearch.status, 200);
  assert.equal(adaptedSearch.body.items[0].productRef, productRef);
  assert.equal(
    searchCalls.length,
    2,
    "the adapter must use its real CatalogStore",
  );
  assert.deepEqual(searchCalls[1].values, [
    "coffee",
    "Available",
    null,
    null,
    null,
    4,
    null,
    null,
    false,
    null,
  ]);

  for (const supplierDiscountBasisPoints of [1000, 3500]) {
    await store.search({
      query: "coffee",
      categoryCode: null,
      availability: "Available",
      supplierDiscountBasisPoints,
      after,
      limit: 5,
    });
    assert.deepEqual(searchCalls.at(-1).values, [
      "coffee",
      "Available",
      after.sortKeyHash,
      productRef,
      variantRef,
      5,
      supplierDiscountBasisPoints,
      null,
      false,
      null,
    ]);
  }

  await store.search({
    query: "coffee",
    categoryCode: "kofe",
    mappedOnly: true,
    availability: "Available",
    supplierDiscountBasisPoints: null,
    after,
    limit: 5,
  });
  assert.deepEqual(searchCalls.at(-1).values, [
    "coffee",
    "Available",
    after.sortKeyHash,
    productRef,
    variantRef,
    5,
    null,
    "kofe",
    true,
    null,
  ]);
  assert.match(searchCalls.at(-1).sql, /product\.category_code = \$8/u);

  assert.match(
    searchCalls.at(-1).sql,
    /\$9::boolean[^\n]*mapping\.mapping_state = 'Active'/u,
  );

  await store.search({
    query: "coffee",
    categoryCode: null,
    family: "coffee",
    availability: "Available",
    supplierDiscountBasisPoints: null,
    after,
    limit: 5,
  });
  assert.deepEqual(searchCalls.at(-1).values, [
    "coffee",
    "Available",
    after.sortKeyHash,
    productRef,
    variantRef,
    5,
    null,
    null,
    false,
    "{kofe,kofe/espresso-smesi,kofe/monosorta,kofe/mikroloty,kofe/aromatizirovannyi-kofe}",
  ]);
  assert.ok(
    searchCalls.at(-1).sql.indexOf("product.category_source_key = ANY") >
      searchCalls.at(-1).sql.indexOf("$10::text[] IS NULL"),
    "the tenth parameter must be used as a text-array predicate",
  );
  assert.ok(
    searchCalls.at(-1).sql.indexOf("product.category_source_key = ANY") <
      searchCalls.at(-1).sql.indexOf('ORDER BY "displayNameSortKey"'),
    "family filtering must happen before ordering and LIMIT pagination",
  );

  await store.search({
    query: "coffee",
    categoryCode: null,
    family: "tea",
    availability: "Available",
    supplierDiscountBasisPoints: null,
    after: null,
    limit: 5,
  });
  assert.deepEqual(searchCalls.at(-1).values, [
    "coffee",
    "Available",
    null,
    null,
    null,
    5,
    null,
    null,
    false,
    "{chay,chai-i-zielionyi-kofie-v-mieshkakh/kitaiskii-cai-meskami}",
  ]);
  assert.match(searchCalls.at(-1).sql, /\$10::text\[\]/u);

  searchRows = [];
  assert.deepEqual(
    await store.search({
      query: "coffee",
      categoryCode: null,
      availability: null,
      supplierDiscountBasisPoints: null,
      after: null,
      limit: 5,
    }),
    {
      snapshotRevision: null,
      cursorValid: false,
      rows: [],
      countsByAvailability: null,
    },
  );
  const pricing = await store.pricingInput(
    productRef,
    variantRef,
    undefined,
    "catalog-pricing-unit",
    60_000,
  );
  assert.deepEqual(pricing, pricingRows[0]);
  assert.deepEqual(pricingCalls[0].values, [productRef, variantRef, 60_000]);
  assert.match(pricingCalls[0].sql, /catalog\.active_snapshot_metadata/u);
  assert.match(pricingCalls[0].sql, /snapshotFresh/u);
  const adaptedPricing = await adapters.owner.pricingInput({
    productRef,
    variantRef,
    maxSnapshotAgeMs: 60_000,
    context: {
      signal: new AbortController().signal,
      correlationId: "catalog-adapter-pricing",
    },
  });
  assert.equal(adaptedPricing.status, 200);
  assert.equal(adaptedPricing.body.offerRef, searchRow.offerRef);
  assert.deepEqual(pricingCalls[1].values, [productRef, variantRef, 60_000]);
  const adaptedVariant = await adapters.owner.variant({
    productRef,
    variantRef,
    context: {
      signal: new AbortController().signal,
      correlationId: "catalog-adapter-variant",
    },
  });
  assert.equal(adaptedVariant.status, 200);
  assert.deepEqual(adaptedVariant.body, {
    productRef,
    variantRef,
    snapshotRevision: "42",
    availability: "Available",
    grindOptions: [],
  });
  assert.deepEqual(pricingCalls[2].values, [productRef, variantRef, null]);
  assert.match(pricingCalls[2].sql, /catalog\.active_variants/u);
  assert.doesNotMatch(
    pricingCalls[2].sql,
    /catalog\.(?:catalog_state|offer_mappings|snapshot_[a-z_]+)/u,
  );
  pricingRows = [{ ...searchRow, snapshotFresh: false }];
  const staleVariant = await adapters.owner.variant({
    productRef,
    variantRef,
    context: {
      signal: new AbortController().signal,
      correlationId: "catalog-adapter-variant-stale",
    },
  });
  assert.equal(staleVariant.status, 200);
  assert.equal(staleVariant.body.snapshotRevision, "42");
  pricingRows = [];
  assert.equal(await store.pricingInput(productRef, variantRef), undefined);
});

void test("catalog routes enforce verified public and pricing audiences before owner calls", async (t) => {
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const calls = {
    search: 0,
    searchQuery: undefined,
    searchCategoryCode: undefined,
    pricingInput: 0,
  };
  const owner = {
    search: async (input) => {
      calls.search += 1;
      calls.searchQuery = input.query;
      calls.searchCategoryCode = input.categoryCode;
      return {
        status: 200,
        body: {
          snapshotRevision: "17",
          items: [
            {
              productRef,
              variantRef,
              displayName: "Coffee Arabica",
              categoryCode: "kofe",
              unit: "gram",
              availability: "Available",
              mappingAvailable: true,
            },
          ],
          nextCursor: null,
        },
      };
    },
    pricingInput: async () => {
      calls.pricingInput += 1;
      return {
        status: 200,
        body: {
          productRef,
          variantRef,
          offerRef: row().offerRef,
          snapshotRevision: "17",
          supplierUnitMinor: "1200",
          currency: "RUB",
          unit: "gram",
          availability: "Available",
          mappingRevision: "2",
          displayName: "Coffee Arabica",
        },
      };
    },
  };
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );
  const noActor = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products?query=coffee",
  });
  assert.equal(noActor.statusCode, 401);
  const badTransport = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, { verifyTransport: () => false }),
    ),
  );
  assert.equal(
    (
      await badTransport.inject({
        method: "GET",
        url: "/api/client-v1/catalog/products?query=coffee",
        headers: { "x-actor-context": "signed-test" },
      })
    ).statusCode,
    401,
  );
  const publicResult = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products?query=coffee&categoryCode=kofe",
    headers: { "x-actor-context": "signed-test" },
  });
  assert.equal(
    publicResult.statusCode,
    200,
    JSON.stringify(publicResult.json()),
  );
  const publicBody = publicResult.json();
  assert.equal(publicBody.items[0].categoryCode, "kofe");
  assert.equal(calls.searchCategoryCode, "kofe");
  const invalidCategory = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products?query=coffee&categoryCode=Kofe",
    headers: { "x-actor-context": "signed-test" },
  });
  assert.equal(invalidCategory.statusCode, 400);
  assert.equal(invalidCategory.json().code, "VALIDATION_FAILED");
  assert.equal("offerRef" in publicBody.items[0], false);
  assert.equal("supplierUnitMinor" in publicBody.items[0], false);
  const browseResult = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products",
    headers: { "x-actor-context": "signed-test" },
  });
  assert.equal(browseResult.statusCode, 200);
  assert.equal(calls.searchQuery, undefined);
  const pricingResult = await app.inject({
    method: "GET",
    url: `/api/internal-v1/catalog/products/${productRef}/variants/${variantRef}/pricing-input`,
    headers: { "x-service-delegation": "signed-test" },
  });
  assert.equal(pricingResult.statusCode, 200);
  assert.equal(pricingResult.json().offerRef, row().offerRef);
  assert.equal(calls.search, 2);
  assert.equal(calls.pricingInput, 1);
  const wrongCaller = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        verifyInternalDelegation: (_token, operationId) => ({
          iss: "api-internal",
          aud: "catalog-service",
          originalCaller: "catalog-supplier-sync",
          operationId,
        }),
      }),
    ),
  );
  assert.equal(
    (
      await wrongCaller.inject({
        method: "GET",
        url: `/api/internal-v1/catalog/products/${productRef}/variants/${variantRef}/pricing-input`,
        headers: { "x-service-delegation": "signed-test" },
      })
    ).statusCode,
    403,
  );
  assert.equal(calls.pricingInput, 1);
});

void test("Catalog pricing-input accepts exact convergence delegation only from api-internal mTLS", async (t) => {
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  let reads = 0;
  let freshnessThreshold;
  const owner = {
    search: async () => ({
      status: 200,
      body: { snapshotRevision: "17", items: [], nextCursor: null },
    }),
    pricingInput: async (input) => {
      reads += 1;
      freshnessThreshold = input.maxSnapshotAgeMs;
      return {
        status: 200,
        body: {
          productRef,
          variantRef,
          offerRef: row().offerRef,
          snapshotRevision: "17",
          supplierUnitMinor: "1200",
          currency: "RUB",
          unit: "gram",
          availability: "Available",
          mappingRevision: "2",
          displayName: "Coffee Arabica",
        },
      };
    },
  };
  const path = `/api/internal-v1/catalog/products/${productRef}/variants/${variantRef}/pricing-input`;
  const unconfigured = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        verifyInternalDelegation: (_token, operationId) => ({
          iss: "api-internal",
          aud: "catalog-service",
          originalCaller: "aroma-convergence",
          operationId,
        }),
      }),
    ),
  );
  assert.equal(
    (
      await unconfigured.inject({
        method: "GET",
        url: path,
        headers: { "x-service-delegation": "signed-convergence" },
      })
    ).statusCode,
    503,
  );
  assert.equal(reads, 0);
  const convergence = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        snapshotProofMaxAgeMs: 60_000,
        verifyInternalDelegation: (_token, operationId) => ({
          iss: "api-internal",
          aud: "catalog-service",
          originalCaller: "aroma-convergence",
          operationId,
        }),
      }),
    ),
  );
  assert.equal(
    (
      await convergence.inject({
        method: "GET",
        url: path,
        headers: { "x-service-delegation": "signed-convergence" },
      })
    ).statusCode,
    200,
  );
  assert.equal(freshnessThreshold, 60_000);
  const observer = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        verifyInternalDelegation: (_token, operationId) => ({
          iss: "api-internal",
          aud: "catalog-service",
          originalCaller: "aroma-observer",
          operationId,
        }),
      }),
    ),
  );
  assert.equal(
    (
      await observer.inject({
        method: "GET",
        url: path,
        headers: { "x-service-delegation": "signed-observer" },
      })
    ).statusCode,
    403,
  );
  const forged = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        verifyInternalDelegation: (_token, operationId) => ({
          iss: "pricing-service",
          aud: "catalog-service",
          originalCaller: "aroma-convergence",
          operationId,
        }),
      }),
    ),
  );
  assert.equal(
    (
      await forged.inject({
        method: "GET",
        url: path,
        headers: { "x-service-delegation": "forged-issuer" },
      })
    ).statusCode,
    403,
  );
  const noCertificate = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, { verifyTransport: () => false }),
    ),
  );
  assert.equal(
    (
      await noCertificate.inject({
        method: "GET",
        url: path,
        headers: { "x-service-delegation": "signed-convergence" },
      })
    ).statusCode,
    401,
  );
  assert.equal(reads, 1);
});

void test("catalog framework rejects invalid pricing params before transport or owner access", async (t) => {
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  let transportChecks = 0;
  let delegationChecks = 0;
  let ownerCalls = 0;
  const owner = {
    search: async () => {
      ownerCalls++;
      return {
        status: 200,
        body: { snapshotRevision: "17", items: [], nextCursor: null },
      };
    },
    pricingInput: async () => {
      ownerCalls++;
      return { status: 200, body: {} };
    },
  };
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        verifyTransport: () => {
          transportChecks++;
          return true;
        },
        verifyInternalDelegation: (_token, operationId) => {
          delegationChecks++;
          return {
            iss: "api-internal",
            aud: "catalog-service",
            originalCaller: "pricing-service",
            operationId,
          };
        },
      }),
    ),
  );
  const result = await app.inject({
    method: "GET",
    url: `/api/internal-v1/catalog/products/not-a-product/variants/${variantRef}/pricing-input`,
    headers: { "x-service-delegation": "signed-test" },
  });
  assert.equal(result.statusCode, 400);
  assert.equal(result.json().code, "VALIDATION_FAILED");
  assert.equal(result.json().detail, "request is invalid");
  assert.equal(transportChecks, 0);
  assert.equal(delegationChecks, 0);
  assert.equal(ownerCalls, 0);
});

void test("catalog owner maps database failures without leaking details", async (t) => {
  const { createCatalogOwner, registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const owner = createCatalogOwner({
    search: async () => {
      const error = new Error("private-canary");
      error.code = "DB_QUERY_FAILED";
      throw error;
    },
    pricingInput: async () => null,
  });
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );
  const result = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products?query=coffee",
    headers: { "x-actor-context": "signed-test" },
  });
  assert.equal(result.statusCode, 503);
  assert.equal(result.json().code, "CATALOG_UNAVAILABLE");
  assert.equal(JSON.stringify(result.json()).includes("private-canary"), false);
});

void test("catalog owner rejects error codes outside the operation contract", async (t) => {
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const invalid = {
    status: 503,
    body: {
      type: "about:blank",
      title: "CATALOG_PRODUCT_NOT_FOUND",
      status: 503,
      code: "CATALOG_PRODUCT_NOT_FOUND",
      detail: "private-canary",
      instance: "/",
      correlationId: "11111111-1111-4111-8111-111111111111",
      errors: [],
    },
  };
  const owner = {
    search: async () => invalid,
    pricingInput: async () => invalid,
  };
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );
  const search = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products?query=coffee",
    headers: { "x-actor-context": "signed-test" },
  });
  assert.equal(search.statusCode, 503);
  assert.equal(search.json().code, "CATALOG_UNAVAILABLE");
  assert.equal(JSON.stringify(search.json()).includes("private-canary"), false);
  const pricing = await app.inject({
    method: "GET",
    url: `/api/internal-v1/catalog/products/${productRef}/variants/${variantRef}/pricing-input`,
    headers: { "x-service-delegation": "signed-test" },
  });
  assert.equal(pricing.statusCode, 503);
  assert.equal(pricing.json().code, "CATALOG_UNAVAILABLE");
});

void test("Catalog search maps typed owner failures to safe public problems", async (t) => {
  const cases = [
    ["VALIDATION_FAILED", 400],
    ["INVALID_CURSOR", 400],
    ["CATALOG_SNAPSHOT_INCOMPLETE", 503],
    ["CATALOG_PRODUCT_NOT_FOUND", 404],
  ];
  let failure;
  const owner = {
    search: async () => {
      throw failure;
    },
    pricingInput: async () => ({ status: 200, body: {} }),
  };
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );

  for (const [code, status] of cases) {
    failure = new CatalogOwnerError(code);
    const result = await app.inject({
      method: "GET",
      url: "/api/client-v1/catalog/products?query=coffee",
      headers: { "x-actor-context": "signed-test" },
    });
    assert.equal(result.statusCode, status, code);
    assert.equal(result.json().code, code, code);
    assert.equal(result.json().detail.includes(code), false, code);
  }
});

void test("Catalog routes reject forged identities and under-scoped claims before owner access", async (t) => {
  let ownerCalls = 0;
  let delegationChecks = 0;
  const owner = {
    search: async () => {
      ownerCalls += 1;
      return {
        status: 200,
        body: { snapshotRevision: "17", items: [], nextCursor: null },
      };
    },
    pricingInput: async () => {
      ownerCalls += 1;
      return { status: 200, body: {} };
    },
  };
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(
      value,
      adapters(owner, undefined, {
        verifyPublicDelegation: (_token, operationId) => {
          delegationChecks += 1;
          return { ...claims(operationId), permissions: [] };
        },
      }),
    ),
  );

  for (const header of ["x-original-caller", "x-service-delegation"]) {
    const result = await app.inject({
      method: "GET",
      url: "/api/client-v1/catalog/products?query=coffee",
      headers: {
        "x-actor-context": "signed-test",
        [header]: "forged-canary",
      },
    });
    assert.equal(result.statusCode, 403);
    assert.equal(result.json().code, "ACTOR_CONTEXT_INVALID");
  }
  const underScoped = await app.inject({
    method: "GET",
    url: "/api/client-v1/catalog/products?query=coffee",
    headers: { "x-actor-context": "missing-catalog-permission" },
  });
  assert.equal(delegationChecks, 1);
  assert.equal(ownerCalls, 0);
  assert.equal(underScoped.statusCode, 403);
  assert.equal(underScoped.json().code, "ACTOR_CONTEXT_INVALID");
});

void test("Catalog pricing forwards a typed not-found result without leaking owner details", async (t) => {
  const owner = {
    search: async () => ({
      status: 200,
      body: { snapshotRevision: "17", items: [], nextCursor: null },
    }),
    pricingInput: async () => ({
      status: 404,
      body: {
        type: "about:blank",
        title: "CATALOG_PRODUCT_NOT_FOUND",
        status: 404,
        code: "CATALOG_PRODUCT_NOT_FOUND",
        detail: "supplier-secret-canary",
        instance: "/internal-source",
        correlationId: "11111111-1111-4111-8111-111111111111",
        errors: [],
      },
    }),
  };
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );
  const result = await app.inject({
    method: "GET",
    url: `/api/internal-v1/catalog/products/${productRef}/variants/${variantRef}/pricing-input`,
    headers: { "x-service-delegation": "signed-test" },
  });

  assert.equal(result.statusCode, 404);
  assert.equal(result.json().code, "CATALOG_PRODUCT_NOT_FOUND");
  assert.equal(result.json().detail, "catalog request failed");
  assert.equal(
    JSON.stringify(result.json()).includes("supplier-secret-canary"),
    false,
  );
  assert.equal(result.headers["cache-control"], "no-store");
});

void test("Catalog pricing rejects malformed successful owner DTOs", async (t) => {
  const owner = {
    search: async () => ({
      status: 200,
      body: { snapshotRevision: "17", items: [], nextCursor: null },
    }),
    pricingInput: async () => ({
      status: 200,
      body: { offerRef: "private-owner-payload" },
    }),
  };
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );
  const result = await app.inject({
    method: "GET",
    url: `/api/internal-v1/catalog/products/${productRef}/variants/${variantRef}/pricing-input`,
    headers: { "x-service-delegation": "signed-test" },
  });

  assert.equal(result.statusCode, 503);
  assert.equal(result.json().code, "CATALOG_UNAVAILABLE");
  assert.equal(
    JSON.stringify(result.json()).includes("private-owner-payload"),
    false,
  );
});

void test("Catalog variant point read keeps known pairs readable and refuses incomplete or malformed facts", () => {
  assert.deepEqual(readCatalogVariant(row()), {
    productRef,
    variantRef,
    snapshotRevision: "17",
    availability: "Available",
    grindOptions: [],
  });
  assert.deepEqual(
    readCatalogVariant(
      row({
        availability: "Unavailable",
        grindOptions: [
          { sourceGrindKeyHash: "a".repeat(64), displayName: "Средний помол" },
          { sourceGrindKeyHash: "b".repeat(64), displayName: "Крупный помол" },
        ],
      }),
    ),
    {
      productRef,
      variantRef,
      snapshotRevision: "17",
      availability: "Unavailable",
      grindOptions: [
        { sourceGrindKeyHash: "a".repeat(64), displayName: "Средний помол" },
        { sourceGrindKeyHash: "b".repeat(64), displayName: "Крупный помол" },
      ],
    },
  );
  assert.equal(
    readCatalogVariant(row({ snapshotFresh: false })).snapshotRevision,
    "17",
  );
  for (const malformed of [
    row({
      grindOptions: [{ sourceGrindKeyHash: "A".repeat(64), displayName: "x" }],
    }),
    row({
      grindOptions: [
        { sourceGrindKeyHash: "a".repeat(64), displayName: "x" },
        { sourceGrindKeyHash: "a".repeat(64), displayName: "y" },
      ],
    }),
    row({ grindOptions: [{ displayName: "x" }] }),
  ])
    assert.throws(
      () => readCatalogVariant(malformed),
      (error) =>
        error instanceof CatalogOwnerError &&
        error.code === "CATALOG_UNAVAILABLE",
    );
  assert.throws(
    () => readCatalogVariant(row({ snapshotRevision: null })),
    (error) =>
      error instanceof CatalogOwnerError &&
      error.code === "CATALOG_SNAPSHOT_INCOMPLETE",
  );
  assert.throws(
    () => readCatalogVariant(undefined),
    (error) =>
      error instanceof CatalogOwnerError &&
      error.code === "CATALOG_SNAPSHOT_INCOMPLETE",
  );
  for (const unknownPair of [
    row({ productRef: null, variantRef: null }),
    row({ productRef: "prd_invalid" }),
    row({ availability: null }),
  ])
    assert.throws(
      () => readCatalogVariant(unknownPair),
      (error) =>
        error instanceof CatalogOwnerError &&
        error.code === "CATALOG_PRODUCT_NOT_FOUND",
    );
});

void test("Catalog variant route requires the accepted operation and maps typed refusals", async (t) => {
  const { registerCatalogRoutes } =
    await import("../../apps/catalog-service/dist/http/index.js");
  const calls = [];
  const missingPairRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAZ";
  const incompleteRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAY";
  const unavailableRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW";
  const owner = {
    search: async () => {
      throw new Error("search must not handle a variant read");
    },
    pricingInput: async () => {
      throw new Error("pricingInput must not handle a variant read");
    },
    variant: async (input) => {
      calls.push({
        productRef: input.productRef,
        variantRef: input.variantRef,
      });
      if (input.productRef === missingPairRef)
        throw new CatalogOwnerError("CATALOG_PRODUCT_NOT_FOUND");
      if (input.productRef === incompleteRef)
        throw new CatalogOwnerError("CATALOG_SNAPSHOT_INCOMPLETE");
      return {
        status: 200,
        body: {
          productRef: input.productRef,
          variantRef: input.variantRef,
          snapshotRevision: "17",
          availability:
            input.productRef === unavailableRef ? "Unavailable" : "Available",
          grindOptions: [
            {
              sourceGrindKeyHash: "a".repeat(64),
              displayName: "Средний помол",
            },
          ],
        },
      };
    },
  };
  const app = await runtime(t, (value) =>
    registerCatalogRoutes(value, adapters(owner)),
  );
  const call = (
    product = productRef,
    variant = variantRef,
    headers = { "x-actor-context": "signed-test" },
  ) =>
    app.inject({
      method: "GET",
      url: `/api/client-v1/catalog/products/${product}/variants/${variant}`,
      headers,
    });

  assert.equal((await call(productRef, variantRef, {})).statusCode, 401);

  const available = await call();
  assert.equal(available.statusCode, 200, available.body);
  assert.deepEqual(available.json(), {
    productRef,
    variantRef,
    snapshotRevision: "17",
    availability: "Available",
    grindOptions: [
      { sourceGrindKeyHash: "a".repeat(64), displayName: "Средний помол" },
    ],
  });
  assert.deepEqual(calls.at(-1), { productRef, variantRef });

  const unavailable = await call(unavailableRef);
  assert.equal(unavailable.statusCode, 200, unavailable.body);
  assert.equal(unavailable.json().availability, "Unavailable");

  const invalidRef = await call("prd_invalid");
  assert.equal(invalidRef.statusCode, 400);
  assert.equal(invalidRef.json().code, "VALIDATION_FAILED");

  const missingPair = await call(missingPairRef);
  assert.equal(missingPair.statusCode, 404);
  assert.equal(missingPair.json().code, "CATALOG_PRODUCT_NOT_FOUND");

  const incomplete = await call(incompleteRef);
  assert.equal(incomplete.statusCode, 503);
  assert.equal(incomplete.json().code, "CATALOG_SNAPSHOT_INCOMPLETE");
});

void test(
  "LIVE: Catalog variant point read serves one active snapshot revision over HTTP",
  {
    timeout: 180_000,
    skip:
      process.env.COFFEE_DB_LIVE_PROOF !== "1"
        ? "disposable PostgreSQL required"
        : false,
  },
  async (t) => {
    const { withCatalogPostgres } =
      await import("../../scripts/catalog-live-harness.mjs");
    const { createCatalogAdapters, registerCatalogRoutes } =
      await import("../../apps/catalog-service/dist/http/index.js");
    const hashA = "a".repeat(64);
    const hashB = "b".repeat(64);
    const snapshotRef = "snp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    const supplierRef = "sup_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    const otherProductRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW";
    const otherVariantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAW";
    const unavailableVariantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAX";
    await withCatalogPostgres(
      async ({ adminClient: admin, port, databaseName }) => {
        await admin.query(
          "INSERT INTO catalog.supplier_snapshots (snapshot_ref, supplier_ref, provider_snapshot_ref, state) VALUES ($1, $2, 'provider-snapshot-1', 'Created')",
          [snapshotRef, supplierRef],
        );
        await admin.query(
          `UPDATE catalog.catalog_state
              SET active_snapshot_ref = $1,
                  active_snapshot_revision = 7,
                  active_content_hash = $2,
                  updated_at = clock_timestamp()`,
          [snapshotRef, "c".repeat(64)],
        );
        await admin.query(
          `INSERT INTO catalog.products (snapshot_ref, product_ref, display_name, display_name_sort_key, category_code)
           VALUES ($1, $2, 'Coffee Arabica', 'coffee arabica', 'kofe'),
                  ($1, $3, 'Coffee Robusta', 'coffee robusta', 'kofe')`,
          [snapshotRef, productRef, otherProductRef],
        );
        await admin.query(
          `INSERT INTO catalog.variants (snapshot_ref, variant_ref, product_ref, unit, image_url, grind_options)
           VALUES ($1, $2, $3, 'gram', NULL, $4::jsonb),
                  ($1, $5, $3, 'gram', NULL, '[]'::jsonb),
                  ($1, $6, $7, 'gram', NULL, '[]'::jsonb)`,
          [
            snapshotRef,
            variantRef,
            productRef,
            JSON.stringify([
              { sourceGrindKeyHash: hashA, displayName: "Средний помол" },
              { sourceGrindKeyHash: hashB, displayName: "Крупный помол" },
            ]),
            unavailableVariantRef,
            otherVariantRef,
            otherProductRef,
          ],
        );
        await admin.query(
          `INSERT INTO catalog.availability (snapshot_ref, variant_ref, state, checked_at)
           VALUES ($1, $2, 'Available', clock_timestamp()),
                  ($1, $3, 'Unavailable', clock_timestamp()),
                  ($1, $4, 'Available', clock_timestamp())`,
          [snapshotRef, variantRef, unavailableVariantRef, otherVariantRef],
        );

        await admin.query(
          "CREATE ROLE catalog_variant_proof LOGIN PASSWORD 'variant-proof' IN ROLE coffee_catalog_api_ro",
        );
        const database = createDatabase({
          owner: "catalog-variant-proof",
          database: databaseName,
          allowedDatabase: databaseName,
          host: "127.0.0.1",
          port,
          user: "catalog_variant_proof",
          password: "variant-proof",
          ssl: false,
          pool: {
            max: 4,
            checkoutTimeoutMs: 2_000,
            lockTimeoutMs: 1_000,
            interactiveStatementTimeoutMs: 5_000,
            backgroundStatementTimeoutMs: 10_000,
            terminalTimeoutMs: 3_000,
            transactionTimeoutMs: 20_000,
            idleTimeoutMs: 30_000,
            maxLifetimeMs: 1_800_000,
          },
          shutdownGraceMs: 40_000,
        });
        const keys = generateKeyPairSync("ed25519");
        const signer = createCatalogCursorSigner(
          keys.privateKey,
          keys.publicKey,
        );
        const security = {
          verifyTransport: (_request, expected) => expected === "api-public",
          verifyPublicDelegation: (_token, operationId) => claims(operationId),
          verifyInternalDelegation: () => {
            throw new Error("SERVICE_DELEGATION_INVALID");
          },
        };
        try {
          await database.resource.start(AbortSignal.timeout(5_000));
          const adapters = createCatalogAdapters(database, security, signer);
          const app = await runtime(t, (value) =>
            registerCatalogRoutes(value, adapters),
          );
          const url = (ref0, ref1) =>
            `/api/client-v1/catalog/products/${ref0}/variants/${ref1}`;
          const available = await app.inject({
            method: "GET",
            url: url(productRef, variantRef),
            headers: { "x-actor-context": "signed-test" },
          });
          assert.equal(available.statusCode, 200, available.body);
          assert.deepEqual(available.json(), {
            productRef,
            variantRef,
            snapshotRevision: "7",
            availability: "Available",
            grindOptions: [
              { sourceGrindKeyHash: hashA, displayName: "Средний помол" },
              { sourceGrindKeyHash: hashB, displayName: "Крупный помол" },
            ],
          });

          const unavailable = await app.inject({
            method: "GET",
            url: url(productRef, unavailableVariantRef),
            headers: { "x-actor-context": "signed-test" },
          });
          assert.equal(unavailable.statusCode, 200, unavailable.body);
          assert.deepEqual(unavailable.json(), {
            productRef,
            variantRef: unavailableVariantRef,
            snapshotRevision: "7",
            availability: "Unavailable",
            grindOptions: [],
          });

          const foreignPair = await app.inject({
            method: "GET",
            url: url(productRef, otherVariantRef),
            headers: { "x-actor-context": "signed-test" },
          });
          assert.equal(foreignPair.statusCode, 404);
          assert.equal(foreignPair.json().code, "CATALOG_PRODUCT_NOT_FOUND");

          const noActor = await app.inject({
            method: "GET",
            url: url(productRef, variantRef),
          });
          assert.equal(noActor.statusCode, 401);
          const invalidRef = await app.inject({
            method: "GET",
            url: url("prd_invalid", variantRef),
            headers: { "x-actor-context": "signed-test" },
          });
          assert.equal(invalidRef.statusCode, 400);
          assert.equal(invalidRef.json().code, "VALIDATION_FAILED");

          const underScoped = await runtime(t, (value) =>
            registerCatalogRoutes(
              value,
              createCatalogAdapters(
                database,
                {
                  ...security,
                  verifyPublicDelegation: (_token, operationId) => ({
                    ...claims(operationId),
                    permissions: [],
                  }),
                },
                signer,
              ),
            ),
          );
          const forbidden = await underScoped.inject({
            method: "GET",
            url: url(productRef, variantRef),
            headers: { "x-actor-context": "signed-test" },
          });
          assert.equal(forbidden.statusCode, 403);
          assert.equal(forbidden.json().code, "ACTOR_CONTEXT_INVALID");

          const wrongOperation = await runtime(t, (value) =>
            registerCatalogRoutes(
              value,
              createCatalogAdapters(
                database,
                {
                  ...security,
                  verifyPublicDelegation: () => claims("searchCatalogProducts"),
                },
                signer,
              ),
            ),
          );
          assert.equal(
            (
              await wrongOperation.inject({
                method: "GET",
                url: url(productRef, variantRef),
                headers: { "x-actor-context": "signed-test" },
              })
            ).statusCode,
            403,
          );
        } finally {
          await database.resource
            .stop(AbortSignal.timeout(5_000))
            .catch(() => undefined);
        }
      },
    );
  },
);
