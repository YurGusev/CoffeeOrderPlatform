import { useCallback, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { BrowserSession } from "@coffee-platform/generated-edge-auth-v1";
import type {
  CatalogProductSummary,
  CustomerCreateRequest,
  CustomerResponse,
  OrderCardResponse,
  PricingQuoteResponse,
  ReconciliationAcceptedResponse,
} from "@coffee-platform/generated-client-v1";
import {
  api,
  ApiError,
  ProtocolError,
  SESSION_INVALIDATED,
  type OrderListQuery,
} from "./client.js";
import { compareDecimalVersion } from "./format.js";
import {
  clearPendingIntents,
  dismissRecoveryDiscardedWarning,
  markRecoveryDiscarded,
  readPendingIntents,
  type PendingIntent,
} from "./idempotency.js";
import {
  acceptOrderCard,
  isFatalOrderCardReadError,
  storeAcceptedOrderCard,
} from "./order-card.js";
import {
  assertApplicationSession,
  captureApplicationSession,
  currentApplicationActor,
  setApplicationSession,
} from "./session-identity.js";
import { currentEpochMilliseconds, instantEpochMilliseconds } from "./time.js";
import { queryKeys } from "../app/query-keys.js";
import { orderFetchCorrelation } from "../../realtime/order-invalidations.js";

function isForbiddenSearchError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.problem.status === 403;
}

export function useBrowserSession() {
  const queryClient = useQueryClient();
  return useQuery<BrowserSession>({
    queryFn: async ({ signal }) => {
      const next = await api.getSession(signal);
      if (
        instantEpochMilliseconds(next.expiresAt) <= currentEpochMilliseconds()
      ) {
        setApplicationSession(undefined);
        throw new ProtocolError("Сессия оператора истекла");
      }
      const previousActor = currentApplicationActor();
      const pending = readPendingIntents();
      if (
        pending.corrupt ||
        pending.items.some((intent) => intent.actorRef !== next.actorRef)
      ) {
        clearPendingIntents();
        markRecoveryDiscarded();
      }
      if (previousActor && previousActor !== next.actorRef) {
        void queryClient.cancelQueries({
          predicate: (query) => query.queryKey[0] !== "browser-session",
        });
        queryClient.getMutationCache().clear();
        queryClient.removeQueries({
          predicate: (query) => query.queryKey[0] !== "browser-session",
        });
      }
      setApplicationSession(next.actorRef);
      return next;
    },
    queryKey: ["browser-session"],
    refetchInterval: 30_000,
    staleTime: 30_000,
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.logout(),
    onSuccess: async () => {
      await queryClient.cancelQueries();
      clearPendingIntents();
      dismissRecoveryDiscardedWarning();
      setApplicationSession(undefined);
      queryClient.clear();
      window.dispatchEvent(new Event(SESSION_INVALIDATED));
    },
  });
}

export function useCustomerSearch(
  actorRef: string,
  q: string,
  cursor?: string,
) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.customersSearch({
    q,
    ...(cursor ? { cursor } : {}),
  });
  return useQuery({
    // Пустой запрос — это list-режим: первая страница клиентов без фильтра.
    enabled: q.trim().length === 0 || q.trim().length >= 2,
    queryFn: async ({ signal }) => {
      const session = captureApplicationSession(actorRef);
      try {
        const result = await api.searchCustomers(q, cursor, signal);
        assertApplicationSession(session);
        return result;
      } catch (error) {
        const previousError = queryClient.getQueryState(queryKey)?.error;
        if (isForbiddenSearchError(previousError)) throw previousError;
        throw error;
      }
    },
    queryKey,
    staleTime: 30_000,
  });
}

export function useCreateCustomer(actorRef: string) {
  return useMutation({
    mutationFn: (body: CustomerCreateRequest) =>
      api.createCustomer(actorRef, body),
  });
}

export function useCreateDraft(actorRef: string) {
  return useMutation({
    mutationFn: (customerRef: string) => api.createDraft(actorRef, customerRef),
  });
}

function orderCardQueryOptions(
  queryClient: QueryClient,
  actorRef: string,
  orderRef: string,
  onResponse?: (version: string) => void,
) {
  const orderKey = queryKeys.orderDetail(orderRef);
  return {
    queryKey: orderKey,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const session = captureApplicationSession(actorRef);
      try {
        const next = await api.getOrderCard(
          orderRef,
          signal,
          orderFetchCorrelation(queryClient, orderKey, signal),
        );
        assertApplicationSession(session);
        onResponse?.(next.version);
        const accepted = acceptOrderCard(
          queryClient.getQueryData<OrderCardResponse>(orderKey),
          next,
          "owner-get",
        );
        const previousError = queryClient.getQueryState(orderKey)?.error;
        if (
          isFatalOrderCardReadError(previousError) &&
          accepted.projectionVersion !== next.projectionVersion
        ) {
          throw previousError;
        }
        return accepted;
      } catch (error) {
        const previousError = queryClient.getQueryState(orderKey)?.error;
        if (isFatalOrderCardReadError(previousError)) throw previousError;
        throw error;
      }
    },
    staleTime: 0,
  };
}

export function useOrderCard(actorRef: string, orderRef: string) {
  const queryClient = useQueryClient();
  return useQuery({
    ...orderCardQueryOptions(queryClient, actorRef, orderRef),
    enabled: /^ord_[0-9A-HJKMNP-TV-Z]{26}$/u.test(orderRef),
  });
}

export type OrderConflictReadState =
  "idle" | "refreshing" | "refreshed" | "failed";

export function useOrderConflictRefresh(actorRef: string, orderRef: string) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<OrderConflictReadState>("idle");
  const reading = useRef(false);
  const settle = useCallback(
    async (conflictVersion?: string): Promise<void> => {
      if (reading.current) return;
      reading.current = true;
      setState("refreshing");
      const orderKey = queryKeys.orderDetail(orderRef);
      const versionBefore =
        conflictVersion ??
        queryClient.getQueryData<OrderCardResponse>(orderKey)?.version;
      let responseVersion: string | undefined;
      try {
        await queryClient.cancelQueries({ exact: true, queryKey: orderKey });
        const accepted = await queryClient.fetchQuery({
          ...orderCardQueryOptions(
            queryClient,
            actorRef,
            orderRef,
            (version) => {
              responseVersion = version;
            },
          ),
          retry: false,
        });
        const fresh =
          responseVersion !== undefined &&
          versionBefore !== undefined &&
          compareDecimalVersion(responseVersion, versionBefore) > 0 &&
          accepted.version === responseVersion;
        setState(fresh ? "refreshed" : "failed");
      } catch {
        setState("failed");
      } finally {
        reading.current = false;
      }
    },
    [actorRef, orderRef, queryClient],
  );
  return { settle, state };
}

export function useOrderList(actorRef: string, input: OrderListQuery) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.ordersList(input);
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const session = captureApplicationSession(actorRef);
      try {
        const result = await api.listOrders(input, signal);
        assertApplicationSession(session);
        return result;
      } catch (error) {
        const previousError = queryClient.getQueryState(queryKey)?.error;
        if (isForbiddenSearchError(previousError)) throw previousError;
        throw error;
      }
    },
    staleTime: 30_000,
  });
}

export function useCatalogSearch(
  actorRef: string,
  input: Readonly<{
    availability: CatalogProductSummary["availability"] | "";
    categoryCode?: string;
    family?: "coffee" | "tea";
    cursor?: string;
    mappedOnly?: true;
    orderRef: string;
    q: string;
    supplierDiscountBasisPoints?: "1000" | "3500";
  }>,
  enabled: boolean,
) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.catalogSearch(input);
  return useQuery({
    enabled: enabled && (input.q.length === 0 || input.q.length >= 2),
    queryFn: async ({ signal }) => {
      const session = captureApplicationSession(actorRef);
      try {
        const result = await api.searchCatalog(
          input.q,
          input.availability,
          input.supplierDiscountBasisPoints,
          input.cursor,
          signal,
          input.mappedOnly,
          input.categoryCode,
          input.family,
        );
        assertApplicationSession(session);
        return result;
      } catch (error) {
        const previousError = queryClient.getQueryState(queryKey)?.error;
        if (isForbiddenSearchError(previousError)) throw previousError;
        throw error;
      }
    },
    queryKey,
    staleTime: 30_000,
  });
}

export type QuoteAndPutInput = Readonly<{
  itemRef: string;
  product: Pick<CatalogProductSummary, "productRef" | "variantRef">;
  quantity: string;
  sourceGrindKeyHash?: string;
}>;

const attemptedVersions = new WeakMap<object, string>();

export function attemptedVersion(error: unknown): string | undefined {
  return error !== null && typeof error === "object"
    ? attemptedVersions.get(error)
    : undefined;
}

function rememberAttemptedVersion(error: unknown, version: string): void {
  if (error !== null && typeof error === "object")
    attemptedVersions.set(error, version);
}

export function useQuoteAndPutItem(actorRef: string, orderRef: string) {
  const queryClient = useQueryClient();
  const orderKey = queryKeys.orderDetail(orderRef);
  return useMutation({
    mutationFn: async (input: QuoteAndPutInput) => {
      const current = queryClient.getQueryData<OrderCardResponse>(orderKey);
      if (
        !current ||
        !current.allowedActions.includes("edit-items") ||
        current.status !== "Draft"
      ) {
        throw new ProtocolError(
          "Текущее состояние заказа не разрешает изменение состава",
        );
      }
      try {
        const quote = await api.createQuote(actorRef, {
          customerRef: current.customer.customerRef,
          lines: [
            {
              productRef: input.product.productRef,
              quantity: input.quantity,
              variantRef: input.product.variantRef,
              ...(input.sourceGrindKeyHash
                ? { sourceGrindKeyHash: input.sourceGrindKeyHash }
                : {}),
            },
          ],
        });
        const line = quote.lines[0];
        if (!line)
          throw new ProtocolError(
            "Сервис Pricing вернул цену без строки товара",
          );
        return await api.putOrderItem(
          actorRef,
          current.orderRef,
          input.itemRef,
          {
            expectedVersion: current.version,
            productRef: input.product.productRef,
            quantity: line.quantity,
            quoteHash: quote.hash,
            quoteLineNumber: line.lineNumber,
            quoteRef: quote.quoteRef,
            variantRef: input.product.variantRef,
            ...(input.sourceGrindKeyHash
              ? { sourceGrindKeyHash: input.sourceGrindKeyHash }
              : {}),
          },
        );
      } catch (error) {
        rememberAttemptedVersion(error, current.version);
        throw error;
      }
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: orderKey }),
    onSuccess: (next) => storeAcceptedOrderCard(queryClient, next),
  });
}

export function useDeleteOrderItem(
  actorRef: string,
  orderRef: string,
  onAccepted: () => void,
) {
  const queryClient = useQueryClient();
  const orderKey = queryKeys.orderDetail(orderRef);
  return useMutation({
    mutationFn: async (itemRef: string) => {
      const current = queryClient.getQueryData<OrderCardResponse>(orderKey);
      if (!current) throw new ProtocolError("Карточка заказа недоступна");
      try {
        return await api.deleteOrderItem(
          actorRef,
          current.orderRef,
          itemRef,
          current.version,
        );
      } catch (error) {
        rememberAttemptedVersion(error, current.version);
        throw error;
      }
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: orderKey }),
    onSuccess: (next) => {
      storeAcceptedOrderCard(queryClient, next);
      onAccepted();
    },
  });
}

export function useConfirmOrder(
  actorRef: string,
  orderRef: string,
  onAccepted: () => void,
) {
  const queryClient = useQueryClient();
  const orderKey = queryKeys.orderDetail(orderRef);
  return useMutation({
    mutationFn: async () => {
      const current = queryClient.getQueryData<OrderCardResponse>(orderKey);
      if (!current) throw new ProtocolError("Карточка заказа недоступна");
      try {
        return await api.confirmOrder(
          actorRef,
          current.orderRef,
          current.version,
        );
      } catch (error) {
        rememberAttemptedVersion(error, current.version);
        throw error;
      }
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: orderKey }),
    onSuccess: (next) => {
      storeAcceptedOrderCard(queryClient, next);
      onAccepted();
    },
  });
}

export function useRequestReconciliation(
  actorRef: string,
  orderRef: string,
  onAccepted: () => void,
) {
  const queryClient = useQueryClient();
  const orderKey = queryKeys.orderDetail(orderRef);
  return useMutation({
    mutationFn: async (reason: string) => {
      const current = queryClient.getQueryData<OrderCardResponse>(orderKey);
      if (!current) throw new ProtocolError("Карточка заказа недоступна");
      try {
        return await api.requestReconciliation(
          actorRef,
          current.orderRef,
          current.version,
          reason,
        );
      } catch (error) {
        rememberAttemptedVersion(error, current.version);
        throw error;
      }
    },
    onMutate: () => queryClient.cancelQueries({ queryKey: orderKey }),
    onSuccess: () => {
      onAccepted();
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: orderKey,
        refetchType: "active",
      });
    },
  });
}

export type ReplayResult =
  | CustomerResponse
  | PricingQuoteResponse
  | OrderCardResponse
  | ReconciliationAcceptedResponse;
export type ReplayOutcome = Readonly<{
  orderRef?: string;
  result: ReplayResult;
  verificationError?: unknown;
}>;

export function isCustomerResult(
  value: ReplayResult,
): value is CustomerResponse {
  return (
    "customerRef" in value && "displayName" in value && !("orderRef" in value)
  );
}

export function useReplayIntent(actorRef: string) {
  const queryClient = useQueryClient();
  return useMutation<ReplayOutcome, Error, PendingIntent>({
    mutationFn: async (intent) => {
      const result = await api.replayIntent(intent);
      if ("orderRef" in result) {
        try {
          const orderKey = queryKeys.orderDetail(result.orderRef);
          await queryClient.cancelQueries({ exact: true, queryKey: orderKey });
          await queryClient.fetchQuery(
            orderCardQueryOptions(queryClient, actorRef, result.orderRef),
          );
        } catch (verificationError) {
          return { orderRef: result.orderRef, result, verificationError };
        }
        return { orderRef: result.orderRef, result };
      }
      return { result };
    },
  });
}
