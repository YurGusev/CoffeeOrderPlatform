import { useCallback, useRef, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { BrowserSession } from "@coffee-platform/generated-edge-auth-v1";
import type {
  CatalogProductSummary,
  CatalogSearchResponse,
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

export function useCustomerStats(
  actorRef: string,
  customerRefs: readonly string[],
) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.customerStats(customerRefs);
  return useQuery({
    enabled: customerRefs.length > 0,
    queryKey,
    queryFn: async ({ signal }) => {
      const session = captureApplicationSession(actorRef);
      try {
        const result = await api.getCustomerOrderStats(customerRefs, signal);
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

export function useCustomerHistory(actorRef: string, customerRef: string) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.customerHistory(customerRef);
  return useQuery({
    enabled: customerRef.length > 0,
    queryKey,
    queryFn: async ({ signal }) => {
      const session = captureApplicationSession(actorRef);
      try {
        const result = await api.listOrders(
          { customerRef, limit: 50 },
          signal,
        );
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

export function useCreateDraft(actorRef: string) {
  return useMutation({
    mutationFn: (customerRef: string) => api.createDraft(actorRef, customerRef),
  });
}

function orderCardQueryOptions(
  queryClient: QueryClient,
  actorRef: string,
  orderRef: string,
  onResponse?: (card: OrderCardResponse) => void,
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
        onResponse?.(next);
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

export function useOrderCard(
  actorRef: string,
  orderRef: string,
  options: Readonly<{ staleTime?: number }> = {},
) {
  const queryClient = useQueryClient();
  return useQuery({
    ...orderCardQueryOptions(queryClient, actorRef, orderRef),
    enabled: /^ord_[0-9A-HJKMNP-TV-Z]{26}$/u.test(orderRef),
    ...(options.staleTime === undefined
      ? {}
      : { staleTime: options.staleTime }),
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
      let response: OrderCardResponse | undefined;
      try {
        await queryClient.cancelQueries({ exact: true, queryKey: orderKey });
        const accepted = await queryClient.fetchQuery({
          ...orderCardQueryOptions(queryClient, actorRef, orderRef, (next) => {
            response = next;
          }),
          retry: false,
        });
        const fresh =
          response !== undefined &&
          versionBefore !== undefined &&
          compareDecimalVersion(response.version, versionBefore) > 0 &&
          accepted.version === response.version &&
          accepted.projectionVersion === response.projectionVersion;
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
          {
            availability: input.availability,
            ...(input.categoryCode ? { categoryCode: input.categoryCode } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.family ? { family: input.family } : {}),
            ...(input.mappedOnly ? { mappedOnly: input.mappedOnly } : {}),
            q: input.q,
            ...(input.supplierDiscountBasisPoints
              ? {
                  supplierDiscountBasisPoints:
                    input.supplierDiscountBasisPoints,
                }
              : {}),
          },
          signal,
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

export type CatalogRegistryInput = Readonly<{
  family?: "coffee" | "tea";
  q: string;
}>;

export type CatalogRegistryData = Readonly<{
  countsByAvailability?: CatalogSearchResponse["countsByAvailability"];
  items: CatalogProductSummary[];
  snapshotRevision: string;
  truncated: boolean;
}>;

const catalogRegistryPageSize = 10;

function catalogRegistryQueryOptions(
  actorRef: string,
  input: CatalogRegistryInput,
) {
  const queryKey = queryKeys.catalogRegistry(input);
  return {
    queryKey,
    queryFn: async ({
      client,
      signal,
    }: {
      client: QueryClient;
      signal: AbortSignal;
    }): Promise<CatalogRegistryData> => {
      const session = captureApplicationSession(actorRef);
      try {
        const items: CatalogProductSummary[] = [];
        let cursor: string | undefined;
        let counts: CatalogSearchResponse["countsByAvailability"];
        let snapshotRevision = "";
        let truncated = false;
        for (let page = 0; ; page += 1) {
          const result = await api.searchCatalog(
            {
              ...(cursor ? { cursor } : {}),
              ...(input.family ? { family: input.family } : {}),
              includeCounts: true,
              limit: "50",
              q: input.q,
            },
            signal,
          );
          if (page === 0) {
            counts = result.countsByAvailability;
            snapshotRevision = result.snapshotRevision;
          }
          items.push(...result.items);
          if (!result.nextCursor) break;
          if (page + 1 >= catalogRegistryPageSize) {
            truncated = true;
            break;
          }
          cursor = result.nextCursor;
        }
        assertApplicationSession(session);
        return {
          ...(counts ? { countsByAvailability: counts } : {}),
          items,
          snapshotRevision,
          truncated,
        };
      } catch (error) {
        const previousError = client.getQueryState(queryKey)?.error;
        if (isForbiddenSearchError(previousError)) throw previousError;
        throw error;
      }
    },
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  };
}

export function useCatalogRegistry(
  actorRef: string,
  input: CatalogRegistryInput,
  enabled = true,
) {
  return useQuery({
    ...catalogRegistryQueryOptions(actorRef, input),
    enabled: enabled && (input.q.length === 0 || input.q.length >= 2),
  });
}

export function useCatalogProductRow(
  actorRef: string,
  productRef: string,
  variantRef: string,
) {
  return useQuery({
    ...catalogRegistryQueryOptions(actorRef, { q: "" }),
    select: (data: CatalogRegistryData) =>
      data.items.find(
        (item) =>
          item.productRef === productRef && item.variantRef === variantRef,
      ) ?? null,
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
