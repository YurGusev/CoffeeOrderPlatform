import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { Database } from "@coffee-platform/database";
import { withTransaction } from "@coffee-platform/database";
import { createSqlInboxStore } from "@coffee-platform/inbox";
import type { KafkaRuntime } from "@coffee-platform/kafka-runtime";
import {
  createInvoiceProjectionStore,
  INVOICE_EVENTS_TOPIC,
} from "./infrastructure/projection-store.js";
import { decodeInvoiceEnvelope } from "./application/messages.js";

/** Период heartbeat и лага: `Без счёта` скрывается, если потребитель перестал идти. */
const HEARTBEAT_INTERVAL_MS = 5_000;
const RELAY_INTERVAL_MS = 1_000;
const LAG_INTERVAL_MS = 1_000;
export const INVOICE_CONSUMER_GROUP = "orders-invoice-events";

export type InvoiceConsumer = Readonly<{
  ready: () => boolean;
  start: (signal: AbortSignal) => Promise<void>;
  stop: () => Promise<void>;
}>;

/**
 * Durable consumer счётов: полный снимок состава заменяет проекцию, затем
 * sanctioned bump карточки и RealtimeInvalidated.v1 в Orders Outbox.
 * Регистрация роли в platform.yaml/wave-2 профиле выполняется при активации
 * W2-топологии (ADR-0030), не здесь.
 */
export function createInvoiceConsumer(
  database: Database,
  kafka: KafkaRuntime,
  options?: Readonly<{ groupId?: string; topics?: readonly string[] }>,
): InvoiceConsumer {
  const store = createInvoiceProjectionStore(database);
  let alive = false;
  let heartbeatAt = 0;
  let lagAt = 0;
  let failed = false;
  let controller: AbortController | undefined;
  let loop: Promise<void> | undefined;
  kafka.bind(options?.groupId ?? INVOICE_CONSUMER_GROUP, {
    processing: "durable",
    database,
    inbox: createSqlInboxStore(database, {
      schema: "orders",
      consumerName: options?.groupId ?? INVOICE_CONSUMER_GROUP,
    }),
    decode: decodeInvoiceEnvelope,
    handle: (tx, envelope, _record, signal) =>
      store.handle(tx, envelope, signal),
    onLag: (lag) => {
      const now = Date.now();
      if (now - lagAt < LAG_INTERVAL_MS) return;
      lagAt = now;
      void store.recordLag(lag).catch(() => {
        failed = true;
      });
    },
  });
  return {
    ready: () =>
      alive && !failed && Date.now() - heartbeatAt < HEARTBEAT_INTERVAL_MS * 6,
    start: async (signal) => {
      const owned = new AbortController();
      controller = owned;
      if (signal.aborted) owned.abort(signal.reason);
      else
        signal.addEventListener("abort", () => owned.abort(signal.reason), {
          once: true,
        });
      loop = (async () => {
        alive = true;
        try {
          while (!owned.signal.aborted) {
            try {
              await withTransaction(
                database,
                { mode: "background", correlationId: randomUUID() },
                (tx) => store.heartbeat(tx),
              );
              heartbeatAt = Date.now();
              await kafka.relay(store.outbox, database, owned.signal);
              failed = false;
            } catch {
              failed = true;
            }
            try {
              await sleep(RELAY_INTERVAL_MS, undefined, {
                signal: owned.signal,
              });
            } catch {
              if (!owned.signal.aborted) throw new Error("SLEEP_FAILED");
            }
          }
        } finally {
          alive = false;
        }
      })();
    },
    stop: async () => {
      alive = false;
      controller?.abort();
      await loop;
    },
  };
}

export { INVOICE_EVENTS_TOPIC };
