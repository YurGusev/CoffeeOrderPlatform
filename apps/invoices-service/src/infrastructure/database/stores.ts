import type { Database } from "@coffee-platform/database";
import {
  createSqlInboxStore,
  type SqlInboxStore,
} from "@coffee-platform/inbox";
import {
  createSqlOutboxStore,
  type SqlOutboxStore,
} from "@coffee-platform/outbox";

/** Владелец invoices: Inbox consumer и Outbox публикации живут в его схеме. */
export const INVOICES_TOPIC = "coffee.invoices.events.v1";
export const INVOICES_CONSUMER = "invoices-command-handler";

export function createInvoicesStores(database: Database): Readonly<{
  inbox: SqlInboxStore;
  outbox: SqlOutboxStore;
}> {
  return {
    inbox: createSqlInboxStore(database, {
      schema: "invoices",
      consumerName: INVOICES_CONSUMER,
    }),
    outbox: createSqlOutboxStore(database, {
      schema: "invoices",
      envelopeBytes: true,
      topics: [INVOICES_TOPIC],
    }),
  };
}
