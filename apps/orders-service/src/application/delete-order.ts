import { canonicalRequestHash } from "@coffee-platform/idempotency";
import type {
  OrderDeletionCommandResult,
  OrderStore,
} from "../infrastructure/database/order-store.js";
import { observe } from "../telemetry/index.js";
import {
  failure,
  lookupReplay,
  precheckCommand,
  type CommandContext,
  type CommandOutcome,
} from "./create-draft.js";

export async function deleteOrder(
  store: Pick<OrderStore, "replay" | "precheck" | "deleteOrder">,
  input: CommandContext &
    Readonly<{
      orderRef: string;
      expectedVersion: string | undefined;
      reason: string | undefined;
    }>,
): Promise<CommandOutcome<OrderDeletionCommandResult>> {
  return observe(
    "orders.use_case.delete",
    async () => {
      if (input.replayOnly) return lookupReplay(store, input);
      if (input.expectedVersion === undefined)
        throw failure("VALIDATION_FAILED");
      if (input.reason === undefined) throw failure("VALIDATION_FAILED");
      const hash = canonicalRequestHash({
        orderRef: input.orderRef,
        expectedVersion: input.expectedVersion,
        reason: input.reason,
      });
      const checked = await precheckCommand(store, input, hash);
      if (checked.kind !== "proceed") return checked;
      return store.deleteOrder({
        actorRef: input.actorRef,
        identity: input.identity,
        correlationId: input.correlationId,
        signal: input.signal,
        cardPermissions: input.permissions,
        ...(input.traceparent === undefined
          ? {}
          : { traceparent: input.traceparent }),
        orderRef: input.orderRef,
        expectedVersion: input.expectedVersion,
        reason: input.reason,
      });
    },
    input.signal,
  );
}
