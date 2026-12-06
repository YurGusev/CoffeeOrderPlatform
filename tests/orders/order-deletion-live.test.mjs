import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDatabase } from "../../packages/platform-database/dist/index.js";
import { OrderStore } from "../../apps/orders-service/dist/infrastructure/database/order-store.js";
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
const draftRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const staleRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAX";
const confirmedRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAW";

function deletionScope(orderRef) {
  return createHash("sha256")
    .update(`POST\n/api/client-v1/orders/${orderRef}/commands/delete`)
    .digest("hex");
}

function poolFactory(databaseName, port, password) {
  return createDatabase({
    owner: "orders-deletion-test",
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

async function insertOrder(adminClient, order) {
  await adminClient.query(
    `INSERT INTO orders.orders(order_ref,status,version,projection_version,customer_ref,customer_version,customer_display_name,customer_state,customer_state_proof_hash,currency,confirmed_at,created_at,created_by_actor_ref,last_modified_by_actor_ref) VALUES($1,$2,$9,1,$3,1,$4,'Active',$5,$6,$7,$8::timestamptz,'actor-a','actor-a')`,
    [
      order.ref,
      order.status,
      customerA,
      "Ada",
      hash,
      order.status === "Confirmed" ? "RUB" : null,
      order.status === "Confirmed" ? "2026-09-01T10:00:00Z" : null,
      "2026-09-01T10:00:00Z",
      order.version,
    ],
  );
}

async function insertItem(adminClient, orderRef) {
  await adminClient.query(
    `INSERT INTO orders.order_items(order_ref,item_ref,line_position,product_ref,variant_ref,product_display_name,unit,quantity_milli,quote_ref,quote_line_number,quote_hash,internal_proof_hash,quote_expires_at,policy_version_ref,catalog_snapshot_revision,mapping_revision,offer_ref,unit_minor,line_total_minor,currency) VALUES($1,'itm_01ARZ3NDEKTSV4RRFFQ69G5FAV',1,'prd_01ARZ3NDEKTSV4RRFFQ69G5FAV','var_01ARZ3NDEKTSV4RRFFQ69G5FAV','Coffee','piece',1000,'prq_01ARZ3NDEKTSV4RRFFQ69G5FAV',1,$2,$2,transaction_timestamp()+interval '1 day','pvr_01ARZ3NDEKTSV4RRFFQ69G5FAV',1,1,'off_01ARZ3NDEKTSV4RRFFQ69G5FAV',350,350,'RUB')`,
    [orderRef, hash],
  );
}

function command(orderRef, key, expectedVersion, reason) {
  return {
    actorRef: "actor-a",
    identity: { actorRef: "actor-a", scope: deletionScope(orderRef), key },
    correlationId: randomUUID(),
    orderRef,
    expectedVersion,
    reason,
  };
}

async function effects(adminClient, orderRef) {
  const row = await adminClient.query(
    "SELECT version::text AS version, status, deleted_at, deleted_by_actor_ref, deletion_reason FROM orders.orders WHERE order_ref=$1",
    [orderRef],
  );
  const history = await adminClient.query(
    "SELECT count(*)::int AS count FROM orders.order_history WHERE order_ref=$1 AND event_type='OrderDeleted'",
    [orderRef],
  );
  const outbox = await adminClient.query(
    "SELECT count(*)::int AS count, min(payload#>>'{orderVersion}') AS version, min(payload#>>'{deletedAt}') AS deleted_at FROM orders.outbox_messages WHERE aggregate_ref=$1 AND message_type='OrderDeleted.v1'",
    [orderRef],
  );
  return {
    row: row.rows[0],
    history: history.rows[0].count,
    outbox: outbox.rows[0],
  };
}

const live = {
  timeout: 180_000,
  skip:
    process.env.COFFEE_DB_LIVE_PROOF !== "1"
      ? "set COFFEE_DB_LIVE_PROOF=1"
      : false,
};

void test(
  "live Draft delete writes one tombstone, one history row and one OrderDeleted outbox; replay and conflicts are terminal",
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
      await insertOrder(adminClient, {
        ref: draftRef,
        status: "Draft",
        version: 1,
      });
      await insertItem(adminClient, draftRef);
      await insertOrder(adminClient, {
        ref: staleRef,
        status: "Draft",
        version: 3,
      });
      await insertOrder(adminClient, {
        ref: confirmedRef,
        status: "Confirmed",
        version: 1,
      });

      // B1: 0026 must keep BOTH the event-type list and the composite item_ref rule.
      const historyConstraints = await adminClient.query(
        `SELECT conname FROM pg_constraint
         WHERE conrelid = 'orders.order_history'::regclass AND contype = 'c'`,
      );
      const constraintNames = new Set(
        historyConstraints.rows.map((row) => row.conname),
      );
      assert.ok(constraintNames.has("order_history_event_type_check"));
      assert.ok(constraintNames.has("order_history_event_item_ref_check"));
      for (const invalid of [
        {
          historyRef: "htr_01ARZ3NDEKTSV4RRFFQ69G5FA1",
          version: 1,
          eventType: "ItemUpserted",
          itemRef: null,
        },
        {
          historyRef: "htr_01ARZ3NDEKTSV4RRFFQ69G5FA2",
          version: 2,
          eventType: "DraftCreated",
          itemRef: "itm_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        },
      ]) {
        await assert.rejects(
          adminClient.query(
            `INSERT INTO orders.order_history(history_ref,order_ref,order_version,event_type,item_ref,actor_ref,correlation_id) VALUES($1,$2,$3,$4,$5,'actor-a',$6)`,
            [
              invalid.historyRef,
              draftRef,
              invalid.version,
              invalid.eventType,
              invalid.itemRef,
              randomUUID(),
            ],
          ),
          (error) => {
            assert.equal(error.code, "23514");
            return true;
          },
        );
      }
      const rejectedHistory = await adminClient.query(
        "SELECT count(*)::int AS count FROM orders.order_history WHERE order_ref=$1",
        [draftRef],
      );
      assert.equal(rejectedHistory.rows[0].count, 0);

      const database = poolFactory(databaseName, port, password);
      await database.resource.start(AbortSignal.timeout(5_000));
      try {
        const store = new OrderStore(database);
        const key = randomUUID();
        const deleted = await store.deleteOrder(
          command(draftRef, key, "1", "Customer called to cancel"),
        );
        assert.equal(deleted.status, 200);
        assert.equal(deleted.replayed, false);
        assert.equal(deleted.body.result, "deleted");
        assert.equal(deleted.body.orderVersion, "2");
        assert.match(deleted.body.deletedAt, /^2026-|^20\d\d-/u);

        const first = await effects(adminClient, draftRef);
        assert.equal(first.row.version, "2");
        assert.equal(first.row.status, "Draft");
        assert.equal(first.row.deleted_by_actor_ref, "actor-a");
        assert.equal(first.row.deletion_reason, "Customer called to cancel");
        assert.equal(first.history, 1);
        assert.equal(first.outbox.count, 1);
        assert.equal(first.outbox.version, "2");
        assert.equal(
          first.outbox.deleted_at,
          deleted.body.deletedAt.replace(".000Z", "Z"),
        );

        const list = await store.listOrders(
          {
            status: null,
            createdFrom: null,
            createdTo: null,
            orderRef: null,
            customerRef: null,
          },
          null,
          20,
          "0".repeat(64),
          { correlationId: randomUUID() },
        );
        assert.deepEqual(
          list.items.map((item) => item.orderRef),
          [staleRef, confirmedRef],
        );
        await assert.rejects(
          () =>
            store.getCard(draftRef, {
              permissions: [],
              correlationId: randomUUID(),
            }),
          (cause) => cause.code === "ORDER_NOT_FOUND",
        );

        const replayed = await store.deleteOrder(
          command(draftRef, key, "1", "Customer called to cancel"),
        );
        assert.equal(replayed.status, 200);
        assert.equal(replayed.replayed, true);
        assert.equal(replayed.body.deletedAt, deleted.body.deletedAt);
        const afterReplay = await effects(adminClient, draftRef);
        assert.equal(afterReplay.history, 1);
        assert.equal(afterReplay.outbox.count, 1);

        await assert.rejects(
          () => store.deleteOrder(command(draftRef, key, "1", "Another body")),
          (cause) => cause.code === "IDEMPOTENCY_CONFLICT",
        );
        await assert.rejects(
          () =>
            store.deleteOrder(
              command(staleRef, randomUUID(), "1", "Stale version"),
            ),
          (cause) => cause.code === "ORDER_VERSION_CONFLICT",
        );
        const stale = await effects(adminClient, staleRef);
        assert.equal(stale.row.version, "3");
        assert.equal(stale.row.deleted_at, null);
        await assert.rejects(
          () =>
            store.deleteOrder(
              command(draftRef, randomUUID(), "2", "Already deleted"),
            ),
          (cause) => cause.code === "ORDER_NOT_FOUND",
        );
        await assert.rejects(
          () =>
            store.deleteOrder(
              command(confirmedRef, randomUUID(), "1", "Confirmed delete"),
            ),
          (cause) => cause.code === "ORDER_DELETE_FORBIDDEN",
        );
        const confirmed = await effects(adminClient, confirmedRef);
        assert.equal(confirmed.row.version, "1");
        assert.equal(confirmed.row.deleted_at, null);
        assert.equal(confirmed.history, 0);
        assert.equal(confirmed.outbox.count, 0);

        await assert.rejects(
          () =>
            adminClient.query(
              "UPDATE orders.order_items SET quantity_milli=2000 WHERE order_ref=$1",
              [draftRef],
            ),
          /may only be mutated/u,
        );
      } finally {
        await database.resource.stop(AbortSignal.timeout(40_000));
      }
    }),
);
