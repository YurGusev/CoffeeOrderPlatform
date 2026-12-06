import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { createDatabase } from "../../packages/platform-database/dist/index.js";
import {
  createCatalogCursorSigner,
  searchCatalog,
} from "../../apps/catalog-service/dist/application/search-catalog.js";
import { CatalogStore } from "../../apps/catalog-service/dist/infrastructure/postgres/catalog-store.js";
import { withCatalogPostgres } from "../../scripts/catalog-live-harness.mjs";

const snapshotRef = "snp_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const supplierRef = "sup_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const productRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const robustaProductRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const variantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const unavailableVariantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const robustaVariantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAX";
const stoppedVariantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAY";
const offerRef = "off_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const grindOptions = [
  { sourceGrindKeyHash: "a".repeat(64), displayName: "Espresso" },
  { sourceGrindKeyHash: "b".repeat(64), displayName: "Фильтр" },
];

async function seed(adminClient) {
  await adminClient.query(
    "INSERT INTO catalog.supplier_snapshots (snapshot_ref, supplier_ref, state) VALUES ($1, $2, 'Created')",
    [snapshotRef, supplierRef],
  );
  await adminClient.query(
    "UPDATE catalog.catalog_state SET active_snapshot_ref = $1, active_snapshot_revision = 7, active_content_hash = $2",
    [snapshotRef, "f".repeat(64)],
  );
  await adminClient.query(
    `INSERT INTO catalog.products
       (snapshot_ref, product_ref, display_name, display_name_sort_key, category_name, category_code, category_source_key)
     VALUES
       ($1, $2, 'Coffee Arabica', 'coffee arabica', 'Кофе', 'kofe', 'kofe'),
       ($1, $3, 'Coffee Robusta', 'coffee robusta', 'Кофе', 'kofe', 'kofe')`,
    [snapshotRef, productRef, robustaProductRef],
  );
  await adminClient.query(
    `INSERT INTO catalog.variants
       (snapshot_ref, variant_ref, product_ref, unit, grind_options)
     VALUES
       ($1, $2, $3, 'gram', $5::jsonb),
       ($1, $4, $3, 'gram', '[]'::jsonb),
       ($1, $6, $7, 'gram', NULL),
       ($1, $8, $7, 'gram', $5::jsonb)`,
    [
      snapshotRef,
      variantRef,
      productRef,
      unavailableVariantRef,
      JSON.stringify(grindOptions),
      robustaVariantRef,
      robustaProductRef,
      stoppedVariantRef,
    ],
  );
  await adminClient.query(
    `INSERT INTO catalog.availability (snapshot_ref, variant_ref, state, checked_at)
     VALUES
       ($1, $2, 'Available', now()),
       ($1, $3, 'Unavailable', now()),
       ($1, $4, 'Available', now()),
       ($1, $5, 'Stopped', now())`,
    [
      snapshotRef,
      variantRef,
      unavailableVariantRef,
      robustaVariantRef,
      stoppedVariantRef,
    ],
  );
  await adminClient.query(
    `INSERT INTO catalog.offer_mappings
       (snapshot_ref, variant_ref, offer_ref, mapping_revision, mapping_state, supplier_unit_minor, currency, effective_at)
     VALUES
       ($1, $2, $3, 2, 'Active', 1200, 'RUB', now()),
       ($1, $4, NULL, 1, 'Missing', NULL, NULL, now())`,
    [snapshotRef, variantRef, offerRef, unavailableVariantRef],
  );
}

void test(
  "live Catalog counts variants over the whole filtered selection independently of the cursor",
  { timeout: 300_000 },
  async (t) => {
    await withCatalogPostgres(async ({ adminClient, port, databaseName }) => {
      await seed(adminClient);
      await adminClient.query(
        `CREATE ROLE catalog_variant_proof LOGIN PASSWORD 'variant-proof' IN ROLE coffee_catalog_api_ro`,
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
          max: 2,
          checkoutTimeoutMs: 1_000,
          lockTimeoutMs: 1_000,
          interactiveStatementTimeoutMs: 5_000,
          backgroundStatementTimeoutMs: 5_000,
          terminalTimeoutMs: 1_000,
          transactionTimeoutMs: 10_000,
          idleTimeoutMs: 5_000,
          maxLifetimeMs: 30_000,
        },
        shutdownGraceMs: 40_000,
      });
      t.after(() => database.resource.destroy());
      await database.resource.start(new AbortController().signal);
      const store = new CatalogStore(database);
      const keys = generateKeyPairSync("ed25519");
      const signer = createCatalogCursorSigner(keys.privateKey, keys.publicKey);
      const base = {
        query: "coffee",
        categoryCode: null,
        availability: null,
        supplierDiscountBasisPoints: null,
        signal: new AbortController().signal,
        correlationId: "catalog-counts-live",
      };

      const plainPage = await store.search({
        ...base,
        after: null,
        limit: 10,
      });
      assert.equal(plainPage.countsByAvailability, null);
      assert.equal(plainPage.rows.length, 4);

      const plain = await searchCatalog(
        store,
        { query: "coffee", limit: 10, signal: base.signal },
        signer,
      );
      assert.equal(plain.items.length, 4);
      assert.equal("countsByAvailability" in plain, false);
      for (const item of plain.items)
        assert.equal("grindOptionCount" in item, false);

      const first = await searchCatalog(
        store,
        { query: "coffee", limit: 1, includeCounts: true, signal: base.signal },
        signer,
      );
      assert.equal(first.items.length, 1);
      assert.equal(first.items[0].grindOptionCount, 2);
      assert.deepEqual(first.countsByAvailability, {
        Available: 2,
        Unavailable: 1,
        Stopped: 1,
      });

      const second = await searchCatalog(
        store,
        {
          query: "coffee",
          limit: 1,
          cursor: first.nextCursor,
          includeCounts: true,
          signal: base.signal,
        },
        signer,
      );
      assert.equal(second.items.length, 1);
      assert.deepEqual(second.countsByAvailability, first.countsByAvailability);

      const available = await searchCatalog(
        store,
        {
          query: "coffee",
          availability: "Available",
          limit: 10,
          includeCounts: true,
          signal: base.signal,
        },
        signer,
      );
      assert.equal(available.items.length, 2);
      assert.deepEqual(available.countsByAvailability, {
        Available: 2,
        Unavailable: 0,
        Stopped: 0,
      });
      const zeroOption = available.items.find(
        (item) => item.variantRef === robustaVariantRef,
      );
      assert.equal(zeroOption?.grindOptionCount, 0);
      const priced = available.items.find(
        (item) => item.variantRef === variantRef,
      );
      assert.equal(priced?.grindOptionCount, 2);
      assert.equal("prices" in (priced ?? {}), false);

      const empty = await searchCatalog(
        store,
        {
          query: "no-such-product",
          limit: 10,
          includeCounts: true,
          signal: base.signal,
        },
        signer,
      );
      assert.deepEqual(empty.items, []);
      assert.equal(empty.nextCursor, null);
      assert.deepEqual(empty.countsByAvailability, {
        Available: 0,
        Unavailable: 0,
        Stopped: 0,
      });
    });
  },
);
