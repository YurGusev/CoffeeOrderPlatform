import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDatabase } from "../../packages/platform-database/dist/index.js";
import { OrderStore } from "../../apps/orders-service/dist/infrastructure/database/order-store.js";
import { parseInvoiceRegistryQuery } from "../../apps/orders-service/dist/domain/order-list.js";
import { withCatalogPostgres } from "../../scripts/catalog-live-harness.mjs";

// Live proof счётной проекции: чистая база, все миграции Orders включая 0027,
// роль consumer'а из database-role-map, активация ready и права.
const root = new URL("../../", import.meta.url);
const contractRequire = createRequire(
  new URL("../../packages/platform-time/dist/index.js", import.meta.url),
);
if (globalThis.Temporal === undefined)
  globalThis.Temporal = contractRequire("@js-temporal/polyfill").Temporal;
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
  "0027_create_invoice_projection.sql",
];
const live = process.env.COFFEE_DB_LIVE_PROOF === "1";
const invoiceRef = "inv_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const orderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const ordersDatabase = (databaseName, port, password) =>
  createDatabase({
    owner: "orders-invoice-live",
    database: databaseName,
    allowedDatabase: databaseName,
    host: "127.0.0.1",
    port,
    user: "coffee_orders_service_rw",
    password,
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

async function createRoles(adminClient, servicePassword) {
  await adminClient.query(
    `CREATE ROLE coffee_orders_service_rw LOGIN PASSWORD '${servicePassword}'`,
  );
  for (const role of [
    "coffee_orders_prepare_rw",
    "coffee_orders_observer_rw",
    "coffee_orders_convergence_rw",
    "coffee_orders_invoice_rw",
  ])
    await adminClient.query(`CREATE ROLE ${role} NOLOGIN`);
}

async function applyMigrations(adminClient) {
  for (const name of migrations)
    await adminClient.query(
      await readFile(
        new URL(`apps/orders-service/migrations/${name}`, root),
        "utf8",
      ),
    );
}

void test(
  "live invoice projection: миграция 0027, активация ready и права consumer-роли",
  live,
  async () =>
    withCatalogPostgres(async ({ adminClient }) => {
      await createRoles(adminClient, `service-${randomUUID()}`);
      await applyMigrations(adminClient);

      const initial = await adminClient.query(
        "SELECT ready, lag_messages, last_applied_sequence FROM orders.invoice_projection_status",
      );
      assert.equal(initial.rows.length, 1);
      assert.equal(initial.rows[0].ready, false);
      assert.equal(initial.rows[0].lag_messages, "0");

      // ready не ставится, пока потребитель не применил метку backfill.
      await assert.rejects(
        () => adminClient.query("SELECT orders.activate_invoice_projection(1)"),
        /watermark is ahead of applied sequence/u,
      );
      await adminClient.query(
        "UPDATE orders.invoice_projection_status SET last_applied_sequence = 1",
      );
      await adminClient.query("SELECT orders.activate_invoice_projection(1)");
      const ready = await adminClient.query(
        "SELECT ready, ready_sequence, ready_at IS NOT NULL AS stamped FROM orders.invoice_projection_status",
      );
      assert.equal(ready.rows[0].ready, true);
      assert.equal(ready.rows[0].ready_sequence, "1");
      assert.equal(ready.rows[0].stamped, true);
      await adminClient.query("SELECT orders.deactivate_invoice_projection()");
      assert.equal(
        (
          await adminClient.query(
            "SELECT ready, ready_sequence FROM orders.invoice_projection_status",
          )
        ).rows[0].ready,
        false,
      );

      // Guard ревизии: откат и тот же номер с другим hash запрещены.
      await adminClient.query(
        "INSERT INTO orders.invoice_projection (invoice_ref, last_source_sequence, payload_hash, source_message_id, allocation_count, received_at) VALUES ($1, '2', $2, 'msg_x', 1, transaction_timestamp())",
        [invoiceRef, "a".repeat(64)],
      );
      await assert.rejects(
        () =>
          adminClient.query(
            "UPDATE orders.invoice_projection SET last_source_sequence = 1 WHERE invoice_ref = $1",
            [invoiceRef],
          ),
        /revision regression/u,
      );
      await assert.rejects(
        () =>
          adminClient.query(
            "UPDATE orders.invoice_projection SET payload_hash = $2 WHERE invoice_ref = $1",
            [invoiceRef, "b".repeat(64)],
          ),
        /revision conflict/u,
      );

      // Consumer-роль: сирота даёт 0 строк, прямой UPDATE orders запрещён.
      await adminClient.query(
        "SET SESSION AUTHORIZATION coffee_orders_invoice_rw",
      );
      const orphan = await adminClient.query(
        "SELECT * FROM orders.write_card_projection($1, NULL::jsonb)",
        [orderRef],
      );
      assert.equal(orphan.rowCount, 0);
      await assert.rejects(
        () => adminClient.query("UPDATE orders.orders SET status = 'Draft'"),
        /permission denied/u,
      );
      await adminClient.query("RESET SESSION AUTHORIZATION");
    }),
);

// Live proof реестра «счёт → заказы»: M:N раскрытие заказа по счетам,
// partial-сводка, «Без счёта», lag-гейт и tombstone на реальном SQL.
const customerRef = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const proofHash = "a".repeat(64);
const registryOrders = [
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAA",
    createdAt: "2026-08-01T10:00:00.000000Z",
  },
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAB",
    createdAt: "2026-08-02T10:00:00.000000Z",
  },
  {
    ref: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAC",
    createdAt: "2026-08-03T10:00:00.000000Z",
  },
];

async function insertDraft(adminClient, ref, createdAt) {
  await adminClient.query(
    `INSERT INTO orders.orders(order_ref,status,version,projection_version,customer_ref,customer_version,customer_display_name,customer_state,customer_state_proof_hash,currency,confirmed_at,created_at,created_by_actor_ref,last_modified_by_actor_ref) VALUES($1,'Draft',1,1,$2,1,'Клиент','Active',$3,NULL,NULL,$4::timestamptz,'actor-a','actor-a')`,
    [ref, customerRef, proofHash, createdAt],
  );
}

async function seedProjection(adminClient) {
  await adminClient.query(
    `INSERT INTO orders.invoice_projection(invoice_ref,last_source_sequence,payload_hash,source_message_id,allocation_count,received_at) VALUES($1,'3',$2,'msg_1',2,transaction_timestamp()),($3,'1',$2,'msg_2',1,transaction_timestamp())`,
    [
      "inv_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      proofHash,
      "inv_01ARZ3NDEKTSV4RRFFQ69G5FAW",
    ],
  );
  await adminClient.query(
    `INSERT INTO orders.invoice_projection_allocation(invoice_ref,allocation_ref,order_ref,order_item_ref,quantity,allocated_minor,currency,allocation_status) VALUES
      ('inv_01ARZ3NDEKTSV4RRFFQ69G5FAV','alc_01ARZ3NDEKTSV4RRFFQ69G5FAA','ord_01ARZ3NDEKTSV4RRFFQ69G5FAA','itm_01ARZ3NDEKTSV4RRFFQ69G5FAA',1,12000,'RUB','Applied'),
      ('inv_01ARZ3NDEKTSV4RRFFQ69G5FAW','alc_01ARZ3NDEKTSV4RRFFQ69G5FAB','ord_01ARZ3NDEKTSV4RRFFQ69G5FAA','itm_01ARZ3NDEKTSV4RRFFQ69G5FAB',1,5000,'RUB','Applied'),
      ('inv_01ARZ3NDEKTSV4RRFFQ69G5FAV','alc_01ARZ3NDEKTSV4RRFFQ69G5FAC','ord_01ARZ3NDEKTSV4RRFFQ69G5FAB','itm_01ARZ3NDEKTSV4RRFFQ69G5FAC',1,NULL,'RUB','Pending')`,
  );
  await adminClient.query(
    "UPDATE orders.invoice_projection_status SET ready=true, ready_sequence=1, last_applied_sequence=1, ready_at=transaction_timestamp(), last_poll_at=transaction_timestamp()",
  );
}

void test(
  "live registry: M:N по счетам, partial, Без счёта, lag и tombstone",
  live,
  async () =>
    withCatalogPostgres(async ({ adminClient, databaseName, port }) => {
      const servicePassword = `service-${randomUUID()}`;
      await createRoles(adminClient, servicePassword);
      await applyMigrations(adminClient);
      for (const order of registryOrders)
        await insertDraft(adminClient, order.ref, order.createdAt);
      await seedProjection(adminClient);
      const database = ordersDatabase(databaseName, port, servicePassword);
      await database.resource.start(AbortSignal.timeout(5_000));
      try {
        const store = new OrderStore(database);
        const query = parseInvoiceRegistryQuery({});
        const page = await store.listInvoiceGroups(query, {
          correlationId: randomUUID(),
        });
        assert.equal(page.projection.state, "ready");
        assert.deepEqual(
          page.ordersPage.items.map((item) => [item.orderRef, item.groupRef]),
          [
            ["ord_01ARZ3NDEKTSV4RRFFQ69G5FAC", "no-invoice"],
            [
              "ord_01ARZ3NDEKTSV4RRFFQ69G5FAB",
              "inv_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            ],
            [
              "ord_01ARZ3NDEKTSV4RRFFQ69G5FAA",
              "inv_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            ],
            [
              "ord_01ARZ3NDEKTSV4RRFFQ69G5FAA",
              "inv_01ARZ3NDEKTSV4RRFFQ69G5FAW",
            ],
          ],
        );
        assert.deepEqual(
          page.groupRows.map((group) => [
            group.groupRef,
            group.orderCount,
            group.partial,
          ]),
          [
            ["inv_01ARZ3NDEKTSV4RRFFQ69G5FAV", 2, true],
            ["inv_01ARZ3NDEKTSV4RRFFQ69G5FAW", 1, false],
            ["no-invoice", 1, false],
          ],
        );
        assert.equal(page.summary.orderCount, 3);
        assert.equal(
          page.ordersPage.items.find(
            (item) => item.orderRef === "ord_01ARZ3NDEKTSV4RRFFQ69G5FAA",
          ).invoiceRefs.length,
          2,
        );

        // При lag группа «Без счёта» скрыта, invoice-группы остаются.
        await adminClient.query(
          "UPDATE orders.invoice_projection_status SET lag_messages=2",
        );
        const lagging = await store.listInvoiceGroups(query, {
          correlationId: randomUUID(),
        });
        assert.equal(lagging.projection.state, "lagging");
        assert.equal(
          lagging.groupRows.some((group) => group.groupRef === "no-invoice"),
          false,
        );

        // Tombstone исключён из реестра, даже если allocation осталась.
        await adminClient.query(
          "UPDATE orders.invoice_projection_status SET lag_messages=0",
        );
        await adminClient.query(
          "UPDATE orders.orders SET deleted_at=transaction_timestamp(), deleted_by_actor_ref='actor-a', deletion_reason='live-test', version=version+1, last_modified_by_actor_ref='actor-a' WHERE order_ref=$1",
          ["ord_01ARZ3NDEKTSV4RRFFQ69G5FAC"],
        );
        const afterDelete = await store.listInvoiceGroups(query, {
          correlationId: randomUUID(),
        });
        assert.equal(
          afterDelete.groupRows.some(
            (group) => group.groupRef === "no-invoice",
          ),
          false,
        );
        assert.equal(afterDelete.summary.orderCount, 2);
      } finally {
        await database.resource.stop(AbortSignal.timeout(40_000));
      }
    }),
);
