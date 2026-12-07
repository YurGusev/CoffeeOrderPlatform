import { startConfiguredRuntime } from "@coffee-platform/runtime";
import { createInvoicesStores } from "./infrastructure/database/stores.js";

await startConfiguredRuntime("invoices-service", {
  configure: (_app, _signal, database) => {
    if (database === undefined)
      throw new Error("invoices-service database is required");
    /** Stores принадлежат процессу; эффекты p2 не публикуются. */
    createInvoicesStores(database);
  },
});
