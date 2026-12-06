import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDatabase } from "../../packages/platform-database/dist/index.js";
import { OrderStore } from "../../apps/orders-service/dist/infrastructure/database/order-store.js";
import {
  decodeOrderListCursor,
  parseOrderListQuery,
} from "../../apps/orders-service/dist/domain/order-list.js";
import { withCatalogPostgres } from "../../scripts/catalog-live-harness.mjs";

const root = new URL("../../", import.meta.url);
const migrations = [
  "0001_create_orders.sql",
  "0002_create_order_items.sql",
  "0003_create_order_history.sql",
  "0004_create_order_contributions.sql",
  "0005_create_orders_idempotency.sql",
  "0006_create_orders_outbox.sql",
  "0007_order_grind_selection.sql",
  "0008_create_orders_inbox.sql",
  "0009_create_catalog_mapping_projection.sql",
  "0010_create_cart_desired.sql",
  "0011_create_cart_observed.sql",
  "0012_create_convergence_attempts.sql",
  "0013_create_convergence_leases.sql",
  "0014_create_mutation_reservations.sql",
  "0015_create_order_aroma_projections.sql",
  "0016_create_aroma_work_schedules.sql",
  "0017_allow_cart_outbox.sql",
  "0018_guard_order_card_projection.sql",
  "0019_read_guarded_aroma_card.sql",
  "0020_guard_cart_fact_batches.sql",
  "0021_optimize_observed_format_checks.sql",
  "0022_terminal_cart_item_rejection.sql",
  "0023_ascii_observed_identity.sql",
  "0024_restrict_runtime_order_delete.sql",
  "0025_orders_list_created_idx.sql",
  "0026_create_order_deletion.sql",
];
const pool = {
  max: 4,
  checkoutTimeoutMs: 2_000,
  lockTimeoutMs: 1_000,
  interactiveStatementTimeoutMs: 5_000,
  backgroundStatementTimeoutMs: 10_000,
  terminalTimeoutMs: 3_000,
  transactionTimeoutMs: 20_000,
  idleTimeoutMs: 30_000,
  maxLifetimeMs: 1_800_000,
};
const hash = "a".repeat(64);
const customerA = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const customerB = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const customerC = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAX";
const orders = [
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    status: "Draft",
    customerRef: customerA,
    displayName: "Ada",
    createdAt: "2026-09-01T10:00:00.123456Z",
    totalMinor: "350",
  },
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAW",
    status: "Confirmed",
    customerRef: customerA,
    displayName: "Ada",
    createdAt: "2026-09-01T10:00:00.123456Z",
    totalMinor: null,
  },
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAX",
    status: "Draft",
    customerRef: customerB,
    displayName: "Grace",
    createdAt: "2026-09-01T10:00:00.123457Z",
    totalMinor: "500",
  },
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAY",
    status: "Confirmed",
    customerRef: customerA,
    displayName: "Ada",
    createdAt: "2026-09-02T09:00:00.000001Z",
    totalMinor: "1000",
  },
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAZ",
    status: "Draft",
    customerRef: customerC,
    displayName: "Linus",
    createdAt: "2026-08-31T23:59:59.999999Z",
    totalMinor: null,
  },
];

function poolFactory(databaseName, port, password) {
  return createDatabase({
    owner: "orders-list-test",
    database: databaseName,
    allowedDatabase: databaseName,
    host: "127.0.0.1",
    port,
    user: "coffee_orders_service_rw",
    password,
    ssl: false,
    pool,
    shutdownGraceMs: 40000,
  });
}

async function insertOrder(adminClient, order, lineTotalMinor) {
  await adminClient.query(
    `INSERT INTO orders.orders(order_ref,status,version,projection_version,customer_ref,customer_version,customer_display_name,customer_state,customer_state_proof_hash,currency,confirmed_at,created_at,created_by_actor_ref,last_modified_by_actor_ref) VALUES($1,'Draft',1,1,$2,1,$3,'Active',$4,NULL,NULL,$5::timestamptz,'actor-a','actor-a')`,
    [order.ref, order.customerRef, order.displayName, hash, order.createdAt],
  );
  if (lineTotalMinor === null) {
    if (order.status === "Confirmed")
      await adminClient.query(
        `UPDATE orders.orders SET status='Confirmed',version=version+1,currency='RUB',confirmed_at=$2::timestamptz WHERE order_ref=$1`,
        [order.ref, order.createdAt],
      );
    return;
  }
  const suffix = order.ref.slice(-2);
  const lines =
    lineTotalMinor === "350"
      ? [
          {
            amount: 100,
            position: 1,
            item: `itm_01ARZ3NDEKTSV4RRFFQ69G${suffix}01`,
          },
          {
            amount: 250,
            position: 2,
            item: `itm_01ARZ3NDEKTSV4RRFFQ69G${suffix}02`,
          },
        ]
      : [
          {
            amount: Number(lineTotalMinor),
            position: 1,
            item: `itm_01ARZ3NDEKTSV4RRFFQ69G${suffix}01`,
          },
        ];
  for (const line of lines) {
    await adminClient.query(
      `INSERT INTO orders.order_items(order_ref,item_ref,line_position,product_ref,variant_ref,product_display_name,unit,quantity_milli,quote_ref,quote_line_number,quote_hash,internal_proof_hash,quote_expires_at,policy_version_ref,catalog_snapshot_revision,mapping_revision,offer_ref,unit_minor,line_total_minor,currency) VALUES($1,$2,$3,$4,$5,'Coffee','piece',1000,$6,$11,$7,$7,transaction_timestamp()+interval '1 day',$8,1,1,$9,$10,$10,'RUB')`,
      [
        order.ref,
        line.item,
        line.position,
        "prd_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        "var_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        "prq_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        hash,
        "pvr_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        "off_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        line.amount,
        line.position,
      ],
    );
  }
  if (order.status === "Confirmed")
    await adminClient.query(
      `UPDATE orders.orders SET status='Confirmed',version=version+1,currency='RUB',confirmed_at=$2::timestamptz WHERE order_ref=$1`,
      [order.ref, order.createdAt],
    );
}

const live = {
  timeout: 180_000,
  skip:
    process.env.COFFEE_DB_LIVE_PROOF !== "1"
      ? "set COFFEE_DB_LIVE_PROOF=1"
      : false,
};

void test(
  "live orders list paginates one stable keyset across tied timestamps and applies filters",
  live,
  async () =>
    withCatalogPostgres(async ({ adminClient, port, databaseName }) => {
      const password = `orders-${randomUUID().replaceAll("-", "")}`;
      await adminClient.query(
        `CREATE ROLE coffee_orders_service_rw LOGIN PASSWORD '${password}'`,
      );
      for (const role of [
        "coffee_orders_prepare_rw",
        "coffee_orders_observer_rw",
        "coffee_orders_convergence_rw",
      ])
        await adminClient.query(`CREATE ROLE ${role} NOLOGIN`);
      for (const name of migrations)
        await adminClient.query(
          await readFile(
            new URL(`apps/orders-service/migrations/${name}`, root),
            "utf8",
          ),
        );
      for (const order of orders)
        await insertOrder(adminClient, order, order.totalMinor);
      const index = await adminClient.query(
        "SELECT indexname FROM pg_indexes WHERE schemaname='orders' AND tablename='orders' AND indexname='orders_created_order_idx'",
      );
      assert.equal(index.rows.length, 1);
      await adminClient.query("SET enable_seqscan=off");
      const plan = await adminClient.query(
        `EXPLAIN (FORMAT JSON) SELECT o.order_ref FROM orders.orders AS o WHERE ($1::text IS NULL OR o.status=$1) AND ($2::text IS NULL OR (o.created_at,o.order_ref) < ($2::timestamptz,$3::text)) ORDER BY o.created_at DESC,o.order_ref DESC LIMIT 20`,
        [null, null, null],
      );
      assert.match(JSON.stringify(plan.rows), /orders_created_order_idx/u);
      const database = poolFactory(databaseName, port, password);
      await database.resource.start(AbortSignal.timeout(5_000));
      try {
        const store = new OrderStore(database);
        const all = parseOrderListQuery({});
        const first = await store.listOrders(
          all.filter,
          all.cursor,
          2,
          all.filterHash,
          { correlationId: randomUUID() },
        );
        assert.deepEqual(
          first.items.map((item) => item.orderRef),
          [orders[3].ref, orders[2].ref],
        );
        assert.deepEqual(
          first.items.map((item) => item.totalMinor),
          ["1000", "500"],
        );
        assert.ok(first.nextCursor);
        const seen = [...first.items];
        let cursor = decodeOrderListCursor(first.nextCursor, all.filterHash);
        for (let page = 0; page < 2; page++) {
          const next = await store.listOrders(
            all.filter,
            cursor,
            2,
            all.filterHash,
            { correlationId: randomUUID() },
          );
          seen.push(...next.items);
          if (next.nextCursor === null) break;
          cursor = decodeOrderListCursor(next.nextCursor, all.filterHash);
        }
        assert.deepEqual(
          seen.map((item) => item.orderRef),
          [
            orders[3].ref,
            orders[2].ref,
            orders[1].ref,
            orders[0].ref,
            orders[4].ref,
          ],
        );
        assert.equal(new Set(seen.map((item) => item.orderRef)).size, 5);
        assert.deepEqual(
          seen.map((item) => item.totalMinor),
          ["1000", "500", null, "350", null],
        );
        assert.deepEqual(
          seen.map((item) => item.customer.displayName),
          ["Ada", "Grace", "Ada", "Ada", "Linus"],
        );

        const drafts = parseOrderListQuery({ status: "Draft" });
        const draftPage = await store.listOrders(
          drafts.filter,
          null,
          20,
          drafts.filterHash,
          { correlationId: randomUUID() },
        );
        assert.deepEqual(
          draftPage.items.map((item) => item.orderRef),
          [orders[2].ref, orders[0].ref, orders[4].ref],
        );

        const byCustomer = parseOrderListQuery({ customerRef: customerA });
        const customerPage = await store.listOrders(
          byCustomer.filter,
          null,
          20,
          byCustomer.filterHash,
          { correlationId: randomUUID() },
        );
        assert.deepEqual(
          customerPage.items.map((item) => item.orderRef),
          [orders[3].ref, orders[1].ref, orders[0].ref],
        );

        const exact = parseOrderListQuery({ orderRef: orders[4].ref });
        const exactPage = await store.listOrders(
          exact.filter,
          null,
          20,
          exact.filterHash,
          { correlationId: randomUUID() },
        );
        assert.deepEqual(
          exactPage.items.map((item) => item.orderRef),
          [orders[4].ref],
        );

        const period = parseOrderListQuery({
          createdFrom: "2026-09-01T00:00:00Z",
          createdTo: "2026-09-02T00:00:00Z",
        });
        const periodPage = await store.listOrders(
          period.filter,
          null,
          20,
          period.filterHash,
          { correlationId: randomUUID() },
        );
        assert.deepEqual(
          periodPage.items.map((item) => item.orderRef),
          [orders[2].ref, orders[1].ref, orders[0].ref],
        );
      } finally {
        await database.resource.stop(AbortSignal.timeout(40_000));
      }
    }),
);
