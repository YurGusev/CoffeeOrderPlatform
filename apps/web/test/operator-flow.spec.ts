import type { IncomingMessage, ServerResponse } from "node:http";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { preview, type PreviewServer } from "vite";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from "playwright";
import { expect } from "playwright/test";
import { AxeBuilder } from "@axe-core/playwright";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const appRoot = resolve(repoRoot, "apps/web");
const port = Number(process.env.WEB_OPERATOR_PORT ?? "4175");
const origin = `http://localhost:${port}`;
const customerRef = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const paginatedCustomerRef = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAY";
const orderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const confirmedOrderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const productRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const variantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const puerProductRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const puerVariantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const coffeeSourceKey = "kofe";
const teaSourceKey = "chay";
const coffeeFamily = "coffee";
const teaFamily = "tea";
const quoteRef = "prq_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const policyVersionRef = "pvr_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const timestamp = "2026-09-28T12:00:00.000Z";
const correlationPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const hash = "a".repeat(64);
const grindHash = "b".repeat(64);
const replacementGrindHash = "c".repeat(64);
const screenshotDir = process.env.WEB_SCREENSHOT_DIR;

async function capture(
  page: Page,
  name: string,
  fullPage = true,
): Promise<void> {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ fullPage, path: resolve(screenshotDir, name) });
}

export function customerSummary() {
  return {
    customerRef,
    version: "1",
    displayName: "Иван Петров",
    phone: "+79999994567",
  };
}

function customerResponse() {
  return { ...customerSummary(), createdAt: timestamp, updatedAt: timestamp };
}

export function orderCard(
  version = "1",
  status: "Draft" | "Confirmed" = "Draft",
  withItem = false,
  aromaState:
    | "NotRequested"
    | "PendingObservation"
    | "OutOfSync"
    | "Converging"
    | "InSync"
    | "Blocked"
    | "UnknownOutcome" = status === "Confirmed"
    ? "PendingObservation"
    : "NotRequested",
  sourceGrindKeyHash?: string,
  aromaBlockerCode:
    "MAPPING_MISSING" | "AROMA_QUANTITY_NOT_SUPPORTED" = "MAPPING_MISSING",
  projectionVersion = version,
) {
  return {
    orderRef,
    version,
    projectionVersion,
    status,
    customer: { customerRef, displayName: "Иван Петров" },
    items: withItem
      ? [
          {
            itemRef: "itm_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            linePosition: 1,
            productRef,
            variantRef,
            displayName: "Капучино",
            quantity: "2",
            unit: "piece",
            quoteRef,
            quoteLineNumber: 1,
            unitMinor: "25000",
            lineTotalMinor: "50000",
            ...(sourceGrindKeyHash
              ? { sourceGrindKeyHash, grindDisplayName: "Мелкий помол" }
              : {}),
          },
        ]
      : [],
    pricing: withItem
      ? {
          totalMinor: "50000",
          currency: "RUB",
          quoteProofs: [
            { quoteRef, hash, expiresAt: "2030-01-01T00:10:00.000Z" },
          ],
        }
      : null,
    aroma: {
      state: aromaState,
      desiredRevision: status === "Confirmed" ? "1" : "0",
      observedRevision: "0",
      blockers:
        aromaState === "Blocked"
          ? [
              {
                code: aromaBlockerCode,
                message:
                  aromaBlockerCode === "AROMA_QUANTITY_NOT_SUPPORTED"
                    ? "Количество нельзя безопасно передать в AROMA"
                    : "Для позиции отсутствует безопасное сопоставление",
              },
            ]
          : [],
    },
    allowedActions:
      status === "Draft"
        ? ["edit-items", "confirm"]
        : ["Blocked", "UnknownOutcome"].includes(aromaState)
          ? []
          : ["request-aroma-reconciliation"],
  };
}

async function fulfillJson(
  route: Route,
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: "application/json",
    headers,
    status,
  });
}

async function captureBrowserTelemetry(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as Window & { __coffeeTelemetry?: unknown[] };
    scope.__coffeeTelemetry = [];
    window.addEventListener("coffee:browser-telemetry", (event) => {
      scope.__coffeeTelemetry?.push((event as CustomEvent).detail);
    });
  });
}

type BrowserTelemetryEvent = Readonly<{
  correlationId: string;
  durationMs: number;
  endpoint: string;
  name: string;
  result: string;
  route: string;
}>;

async function browserTelemetry(page: Page): Promise<BrowserTelemetryEvent[]> {
  return page.evaluate(
    () =>
      (window as Window & { __coffeeTelemetry?: BrowserTelemetryEvent[] })
        .__coffeeTelemetry ?? [],
  );
}

type MockTelemetry = Readonly<{
  correlationFailures: string[];
  draftRequests: Array<
    Readonly<{
      body: string | null;
      key: string | undefined;
      replayOnly: boolean;
    }>
  >;
  putReplayOnly: boolean[];
  orderReadVersions: string[];
  orderReadProjectionVersions: string[];
  logoutRequests: string[];
  quoteRequests: string[];
  putRequests: string[];
  putIntentKeys: string[];
  reconciliationReasons: string[];
  reconciliationExpectedVersions: string[];
  reconciliationKeys: string[];
  advanceReconciliationProjection: () => void;
  releaseReconciliationRefresh: () => void;
  releaseFirstPut: () => void;
  releaseCatalogRefetch: () => void;
  armCustomerFailure: () => void;
  armCatalogFailure: () => void;
  clearSearchFailures: () => void;
  armOrderFailure: () => void;
  setSessionAvailable: (available: boolean) => void;
  switchActor: () => void;
}>;

async function installCommonMocks(
  page: Page,
  options: {
    nativeRealtime?: boolean;
    abortFirstDraft?: boolean;
    abortFirstPut?: boolean;
    holdFirstPut?: boolean;
    aromaBlocker?: "MAPPING_MISSING" | "AROMA_QUANTITY_NOT_SUPPORTED";
    aromaScenario?: "Blocked" | "UnknownOutcome";
    catalogUnavailable?: boolean;
    catalogNextCursor?: boolean;
    catalogMappingUnavailable?: boolean;
    multipleCatalogProducts?: boolean;
    incrementOrderVersions?: boolean;
    composerExcludesProduct?: string;
    composerCustomerPages?: boolean;
    referenceParity?: boolean;
    composerGrindOptions?: boolean;
    catalogManyGrinds?: boolean;
    catalogRefetchFailure?: Readonly<{ query: string; status: 403 | 503 }>;
    catalogRefetchFailureSequence?: Readonly<{
      query: string;
      statuses: readonly (200 | 403 | 503)[];
    }>;
    conflictPut?: boolean;
    conflictPutAt?: number;
    initialOrderVersion?: string;
    initialOrderProjectionVersion?: string;
    staleConflictRead?: boolean;
    staleProjectionConflict?: boolean;
    confirmConflict?: boolean;
    customerNextCursor?: boolean;
    customersUnavailable?: boolean;
    grindSelectionRefresh?: boolean;
    customerValidationError?: boolean;
    customerCreateConflict?: "phone" | "email";
    customerStatsUnavailable?: boolean;
    customerStatsMissingRefs?: boolean;
    customersEmpty?: boolean;
    customerRefetchFailureSequence?: Readonly<{
      query: string;
      statuses: readonly (200 | 403 | 503)[];
    }>;
    draftStatusMismatch?: boolean;
    expiredSession?: boolean;
    expiredDraftQuote?: boolean;
    forbiddenCustomers?: boolean;
    forbiddenCustomerQueryOnRefetch?: string;
    holdReconciliationRefresh?: boolean;
    initialItem?: boolean;
    initialItemGrind?: boolean;
    malformedCustomers?: boolean;
    orderNotFound?: boolean;
    orderUnavailable?: boolean;
    orderListNextCursor?: boolean;
    forbiddenOrders?: boolean;
    orderListEmpty?: boolean;
    orderListFailureCount?: number;
    orderFailureOnRefetch?: 403 | 404 | 503;
    orderFailureSequence?: readonly (403 | 404 | 503 | "divergent-200")[];
    orderRefetchUnavailableAfterConflict?: boolean;
    conflictRefetchConfirmed?: boolean;
    allowUnknownOutcomeReconciliation?: boolean;
    pricingUnavailable?: boolean;
    reconciliationRefreshFails?: boolean;
    replayWrongTerminal?: boolean;
    sessionUnavailable?: boolean;
    staleGrind?: boolean;
    stalePut?: boolean;
  } = {},
): Promise<MockTelemetry> {
  let draftAttempt = 0;
  let confirmConflictTriggered = false;
  let firstPutAborted = false;
  let firstPutHeld = false;
  let orderListFailuresRemaining = options.orderListFailureCount ?? 0;
  let releaseFirstPut = (): void => undefined;
  const firstPutGate = options.holdFirstPut
    ? new Promise<void>((resolve) => {
        releaseFirstPut = resolve;
      })
    : Promise.resolve();
  let customerFailureArmed = false;
  let customerFailureSequenceIndex = 0;
  let catalogFailureArmed = false;
  let catalogFailureSequenceIndex = 0;
  let releaseCatalogRefetch = (): void => undefined;
  const catalogRefetchGate = new Promise<void>((resolve) => {
    releaseCatalogRefetch = resolve;
  });
  let orderCardReads = 0;
  let orderFailureArmed = false;
  let orderFailureSequenceIndex = 0;
  let orderRefetchFailuresRemaining = 0;
  let grindOptionSearchCount = 0;
  let current = options.aromaScenario
    ? orderCard(
        "5",
        "Confirmed",
        true,
        options.aromaScenario,
        options.initialItemGrind ? grindHash : undefined,
        options.aromaBlocker,
      )
    : options.initialItem
      ? orderCard(
          options.initialOrderVersion ?? (options.conflictPut ? "1" : "2"),
          "Draft",
          true,
          "NotRequested",
          options.initialItemGrind ? grindHash : undefined,
          undefined,
          options.initialOrderProjectionVersion,
        )
      : orderCard();
  if (options.expiredDraftQuote && current.pricing) {
    current = {
      ...current,
      allowedActions: ["edit-items"],
      pricing: {
        ...current.pricing,
        quoteProofs: current.pricing.quoteProofs.map((proof) => ({
          ...proof,
          expiresAt: "2020-01-01T00:00:00.000Z",
        })),
      },
    };
  }
  if (options.allowUnknownOutcomeReconciliation)
    current = { ...current, allowedActions: ["request-aroma-reconciliation"] };
  let reconciliationAccepted = false;
  let activeActor = "operator-1";
  let sessionAvailable = true;
  let loggedOut = false;
  const quoteRequests: string[] = [];
  const putRequests: string[] = [];
  const putIntentKeys: string[] = [];
  const putReplayOnly: boolean[] = [];
  const orderReadVersions: string[] = [];
  const orderReadProjectionVersions: string[] = [];
  let quotedCanonicalQuantity = "2";
  const reconciliationExpectedVersions: string[] = [];
  const reconciliationKeys: string[] = [];
  let releaseReconciliationRefresh = (): void => undefined;
  const reconciliationRefreshGate = options.holdReconciliationRefresh
    ? new Promise<void>((resolve) => {
        releaseReconciliationRefresh = resolve;
      })
    : Promise.resolve();
  const telemetry: MockTelemetry = {
    correlationFailures: [],
    draftRequests: [],
    logoutRequests: [],
    quoteRequests,
    putRequests,
    putIntentKeys,
    putReplayOnly,
    orderReadVersions,
    orderReadProjectionVersions,
    reconciliationReasons: [],
    reconciliationExpectedVersions,
    reconciliationKeys,
    advanceReconciliationProjection: () => {
      current = {
        ...orderCard("5", "Confirmed", true, "OutOfSync"),
        projectionVersion: "6",
      };
    },
    releaseReconciliationRefresh: () => releaseReconciliationRefresh(),
    releaseFirstPut: () => releaseFirstPut(),
    releaseCatalogRefetch: () => releaseCatalogRefetch(),
    armCustomerFailure: () => {
      customerFailureArmed = true;
    },
    armCatalogFailure: () => {
      catalogFailureArmed = true;
    },
    clearSearchFailures: () => {
      customerFailureArmed = false;
      catalogFailureArmed = false;
    },
    armOrderFailure: () => {
      orderFailureArmed = true;
    },
    setSessionAvailable: (available) => {
      sessionAvailable = available;
    },
    switchActor: () => {
      activeActor = "operator-2";
    },
  };
  await page.route("**/auth/session", (route) => {
    if (
      !correlationPattern.test(
        route.request().headers()["x-correlation-id"] ?? "",
      )
    )
      telemetry.correlationFailures.push("/auth/session");
    if (options.sessionUnavailable)
      return fulfillJson(
        route,
        {
          type: "about:blank",
          title: "Authorization unavailable",
          status: 503,
          code: "AUTHORIZATION_UNAVAILABLE",
          detail: "Session service unavailable",
          instance: "/auth/session",
          correlationId: "00000000-0000-4000-8000-000000000008",
          errors: [],
        },
        503,
      );
    return loggedOut || !sessionAvailable
      ? fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Authentication required",
            status: 401,
            code: "AUTHENTICATION_REQUIRED",
            detail: "Session ended",
            instance: "/auth/session",
            correlationId: "00000000-0000-4000-8000-000000000005",
            errors: [],
          },
          401,
        )
      : fulfillJson(route, {
          actorRef: activeActor,
          expiresAt: options.expiredSession
            ? "2020-01-01T00:00:00.000Z"
            : "2030-01-01T00:00:00.000Z",
        });
  });
  await page.route("**/auth/logout", async (route) => {
    if (
      !correlationPattern.test(
        route.request().headers()["x-correlation-id"] ?? "",
      )
    )
      telemetry.correlationFailures.push("/auth/logout");
    telemetry.logoutRequests.push(route.request().method());
    loggedOut = true;
    await route.fulfill({ status: 204 });
  });
  await page.route("**/api/client-v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!correlationPattern.test(request.headers()["x-correlation-id"] ?? ""))
      telemetry.correlationFailures.push(url.pathname);
    const method = request.method();
    if (url.pathname === "/api/client-v1/customers" && method === "GET") {
      const forbiddenCustomerRefetch =
        customerFailureArmed &&
        options.forbiddenCustomerQueryOnRefetch ===
          url.searchParams.get("query");
      const customerSequenceMatches =
        customerFailureArmed &&
        options.customerRefetchFailureSequence?.query ===
          url.searchParams.get("query");
      const customerFailureStatus = customerSequenceMatches
        ? options.customerRefetchFailureSequence?.statuses[
            Math.min(
              customerFailureSequenceIndex++,
              (options.customerRefetchFailureSequence?.statuses.length ?? 1) -
                1,
            )
          ]
        : forbiddenCustomerRefetch
          ? 403
          : undefined;
      if (options.customersUnavailable)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Customer unavailable",
            status: 503,
            code: "CUSTOMER_UNAVAILABLE",
            detail: "Поиск клиентов временно недоступен",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000010",
            errors: [],
          },
          503,
        );
      if (options.forbiddenCustomers || customerFailureStatus === 403)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Forbidden",
            status: 403,
            code: "AUTHORIZATION_FORBIDDEN",
            detail: "Actor cannot read customers",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000009",
            errors: [],
          },
          403,
        );
      if (customerFailureStatus === 503)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Customer unavailable",
            status: 503,
            code: "CUSTOMER_UNAVAILABLE",
            detail: "Поиск клиентов временно недоступен",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000010",
            errors: [],
          },
          503,
        );
      if (options.malformedCustomers)
        return fulfillJson(route, { items: "invalid", nextCursor: null });
      if (options.referenceParity) {
        return fulfillJson(route, {
          items: [
            {
              ...customerSummary(),
              displayName: "Анна Смирнова",
              phone: "+79990000000",
            },
          ],
          nextCursor: null,
        });
      }
      if (options.customersEmpty)
        return fulfillJson(route, { items: [], nextCursor: null });
      if (options.composerCustomerPages) {
        const customer = {
          ...customerSummary(),
          customerRef: paginatedCustomerRef,
          displayName: "Наталья Миронова",
        };
        if (
          url.searchParams.get("cursor") === "customer-next-page" ||
          url.searchParams.get("query") === "Миронова"
        )
          return fulfillJson(route, { items: [customer], nextCursor: null });
        return fulfillJson(route, {
          items: Array.from({ length: 20 }, (_, i) => ({
            ...customerSummary(),
            customerRef: customerRef.slice(0, -2) + String(i).padStart(2, "0"),
            displayName: `Клиент ${i + 1}`,
          })),
          nextCursor: "customer-next-page",
        });
      }
      return fulfillJson(route, {
        items: [customerSummary()],
        nextCursor: options.customerNextCursor ? "customer-next-page" : null,
      });
    }
    if (url.pathname === "/api/client-v1/customers" && method === "POST") {
      if (options.customerValidationError) {
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Validation failed",
            status: 400,
            code: "VALIDATION_FAILED",
            detail: "Некорректное имя клиента",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000002",
            errors: [
              {
                field: "/displayName",
                code: "INVALID",
                message: "Исправьте имя клиента",
              },
            ],
          },
          400,
        );
      }
      if (options.customerCreateConflict) {
        const conflictField = options.customerCreateConflict;
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            code:
              conflictField === "phone"
                ? "CUSTOMER_PHONE_CONFLICT"
                : "CUSTOMER_EMAIL_CONFLICT",
            detail: "Contact already belongs to an active customer",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000011",
            errors: [
              {
                field: `/${conflictField}`,
                code:
                  conflictField === "phone"
                    ? "CUSTOMER_PHONE_CONFLICT"
                    : "CUSTOMER_EMAIL_CONFLICT",
                message:
                  conflictField === "phone"
                    ? "Phone is already registered"
                    : "Email is already registered",
              },
            ],
          },
          409,
        );
      }
      return fulfillJson(route, customerResponse(), 201);
    }
    if (
      url.pathname === "/api/client-v1/orders/customer-stats" &&
      method === "GET"
    ) {
      const customerRefs = url.searchParams.getAll("customerRef");
      if (options.customerStatsUnavailable)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Customer unavailable",
            status: 503,
            code: "CUSTOMER_UNAVAILABLE",
            detail: "Customer aggregates unavailable",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000012",
            errors: [],
          },
          503,
        );
      return fulfillJson(route, {
        items: customerRefs.map((ref) => ({
          customerRef: ref,
          orderCount: 2,
          orderTotals: [{ currency: "RUB", totalMinor: "150000" }],
          lastOrderAt: "2026-09-28T12:00:00.000000Z",
        })),
        missingRefs: options.customerStatsMissingRefs
          ? [paginatedCustomerRef]
          : [],
      });
    }
    if (url.pathname === "/api/client-v1/orders" && method === "GET") {
      if (orderListFailuresRemaining > 0) {
        orderListFailuresRemaining -= 1;
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Service Unavailable",
            status: 503,
            code: "ORDERS_UNAVAILABLE",
            detail: "Orders are temporarily unavailable",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000018",
            errors: [],
          },
          503,
        );
      }
      if (options.orderListEmpty)
        return fulfillJson(route, { items: [], nextCursor: null });
      if (options.forbiddenOrders)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Forbidden",
            status: 403,
            code: "AUTHORIZATION_FORBIDDEN",
            detail: "Actor cannot read orders",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000017",
            errors: [],
          },
          403,
        );
      const rows = [
        {
          orderRef,
          createdAt: "2026-09-28T12:00:00.000000Z",
          status: "Draft",
          customer: { customerRef, displayName: "Иван Петров" },
          totalMinor: null,
        },
        {
          orderRef: confirmedOrderRef,
          createdAt: "2026-09-27T12:00:00.000000Z",
          status: "Confirmed",
          customer: { customerRef, displayName: "Иван Петров" },
          totalMinor: "50000",
        },
      ];
      const status = url.searchParams.get("status");
      const exactOrderRef = url.searchParams.get("orderRef");
      const customerFilter = url.searchParams.get("customerRef");
      const limit = Number(url.searchParams.get("limit") ?? "20");
      return fulfillJson(route, {
        items: rows
          .filter((row) => status === null || row.status === status)
          .filter(
            (row) => exactOrderRef === null || row.orderRef === exactOrderRef,
          )
          .filter(
            (row) =>
              customerFilter === null ||
              row.customer.customerRef === customerFilter,
          )
          .slice(0, limit),
        nextCursor:
          options.orderListNextCursor && !url.searchParams.has("cursor")
            ? "orders-next-page"
            : null,
      });
    }
    if (url.pathname === "/api/client-v1/orders/drafts" && method === "POST") {
      draftAttempt += 1;
      telemetry.draftRequests.push({
        body: request.postData(),
        key: request.headers()["idempotency-key"],
        replayOnly: request.headers()["idempotency-replay-only"] === "true",
      });
      if (options.abortFirstDraft && draftAttempt === 1)
        return route.abort("connectionfailed");
      if (options.draftStatusMismatch) {
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Validation failed",
            status: 400,
            code: "VALIDATION_FAILED",
            detail: "Mismatched transport status",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000006",
            errors: [],
          },
          500,
        );
      }
      const replayed = request.headers()["idempotency-replay-only"] === "true";
      if (options.replayWrongTerminal && replayed) {
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Item not found",
            status: 404,
            code: "ORDER_ITEM_NOT_FOUND",
            detail:
              "Сохранённый ответ не соответствует команде создания заказа",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000014",
            errors: [],
          },
          404,
          { "Idempotency-Replayed": "true" },
        );
      }
      current = orderCard();
      return fulfillJson(
        route,
        current,
        201,
        replayed ? { "Idempotency-Replayed": "true" } : {},
      );
    }
    if (
      url.pathname === `/api/client-v1/orders/${orderRef}` &&
      method === "GET"
    ) {
      orderCardReads += 1;
      const sequencedRead =
        orderFailureArmed && options.orderFailureSequence
          ? options.orderFailureSequence[orderFailureSequenceIndex++]
          : undefined;
      if (sequencedRead === "divergent-200") {
        return fulfillJson(route, {
          ...orderCard("2", "Confirmed", true),
          projectionVersion: "2",
        });
      }
      const status = sequencedRead ?? options.orderFailureOnRefetch;
      if (orderFailureArmed && orderCardReads > 1 && status) {
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title:
              status === 403
                ? "Forbidden"
                : status === 404
                  ? "Order not found"
                  : "Order unavailable",
            status,
            code:
              status === 403
                ? "AUTHORIZATION_FORBIDDEN"
                : status === 404
                  ? "ORDER_NOT_FOUND"
                  : "ORDER_UNAVAILABLE",
            detail:
              status === 403
                ? "Actor cannot read order"
                : status === 404
                  ? "Заказ не найден"
                  : "Текущее состояние заказа временно недоступно",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000016",
            errors: [],
          },
          status,
        );
      }
      if (options.holdReconciliationRefresh && reconciliationAccepted)
        await reconciliationRefreshGate;
      if (options.orderNotFound)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Order not found",
            status: 404,
            code: "ORDER_NOT_FOUND",
            detail: "Заказ не найден",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000013",
            errors: [],
          },
          404,
        );
      const failConflictRefetch = orderRefetchFailuresRemaining > 0;
      if (failConflictRefetch) orderRefetchFailuresRemaining -= 1;
      if (
        failConflictRefetch ||
        options.orderUnavailable ||
        (options.reconciliationRefreshFails && reconciliationAccepted)
      ) {
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Order unavailable",
            status: 503,
            code: "ORDER_UNAVAILABLE",
            detail: "Текущее состояние заказа временно недоступно",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000007",
            errors: [],
          },
          503,
        );
      }
      orderReadVersions.push(current.version);
      orderReadProjectionVersions.push(current.projectionVersion);
      return fulfillJson(route, current);
    }
    if (
      url.pathname === "/api/client-v1/catalog/products" &&
      method === "GET"
    ) {
      const family = url.searchParams.get("family");
      const catalogSequenceMatches =
        catalogFailureArmed &&
        options.catalogRefetchFailureSequence?.query ===
          url.searchParams.get("query");
      const sequencedCatalogStatus = catalogSequenceMatches
        ? options.catalogRefetchFailureSequence?.statuses[
            Math.min(
              catalogFailureSequenceIndex++,
              (options.catalogRefetchFailureSequence?.statuses.length ?? 1) - 1,
            )
          ]
        : undefined;
      const catalogFailureStatus =
        sequencedCatalogStatus ??
        (catalogFailureArmed &&
        options.catalogRefetchFailure?.query === url.searchParams.get("query")
          ? options.catalogRefetchFailure.status
          : options.catalogUnavailable
            ? 503
            : undefined);
      if (catalogFailureStatus === 403 || catalogFailureStatus === 503) {
        if (
          catalogSequenceMatches ||
          (catalogFailureArmed &&
            options.catalogRefetchFailure?.query ===
              url.searchParams.get("query"))
        )
          await catalogRefetchGate;
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title:
              catalogFailureStatus === 403
                ? "Forbidden"
                : "Catalog unavailable",
            status: catalogFailureStatus,
            code:
              catalogFailureStatus === 403
                ? "AUTHORIZATION_FORBIDDEN"
                : "CATALOG_UNAVAILABLE",
            detail:
              catalogFailureStatus === 403
                ? "Actor cannot read catalog"
                : "Каталог временно недоступен",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000011",
            errors: [],
          },
          catalogFailureStatus,
        );
      }
      let grindOptions = options.catalogManyGrinds
        ? Array.from({ length: 10 }, (_, index) => ({
            sourceGrindKeyHash: `${"d".repeat(62)}${String(index + 1).padStart(2, "0")}`,
            displayName: `Помол ${index + 1}`,
          }))
        : [{ sourceGrindKeyHash: grindHash, displayName: "Мелкий помол" }];
      if (options.composerGrindOptions) {
        grindOptions.push({
          sourceGrindKeyHash: replacementGrindHash,
          displayName: "Крупный помол",
        });
      }
      if (options.grindSelectionRefresh) {
        grindOptionSearchCount += 1;
        if (grindOptionSearchCount === 2) grindOptions = [];
        else if (grindOptionSearchCount > 2)
          grindOptions = [
            {
              sourceGrindKeyHash: replacementGrindHash,
              displayName: "Крупный помол B",
            },
          ];
      }
      if (options.referenceParity) {
        const referenceProducts = [
          ["Бразилия Сантос", "Кофе", coffeeSourceKey, "65000", "gram", "A1"],
          ["Эфиопия Сидамо", "Кофе", coffeeSourceKey, "82000", "gram", "A2"],
          ["Эрл Грей", "Чай", teaSourceKey, "32000", "gram", "A3"],
          ["Колумбия Супремо", "Кофе", coffeeSourceKey, "125000", "gram", "A4"],
          ["Молочный улун", "Чай", teaSourceKey, "47000", "gram", "A5"],
          ["Гватемала Антигуа", "Кофе", coffeeSourceKey, "89000", "gram", "A6"],
          ["Руанда Ньямашеке", "Кофе", coffeeSourceKey, "95000", "gram", "A7"],
          ["Сенча", "Чай", teaSourceKey, "36000", "gram", "A8"],
          ["House Blend", "Кофе", coffeeSourceKey, "219000", "kilogram", "A9"],
        ] as const;
        return fulfillJson(route, {
          snapshotRevision: "7",
          items: referenceProducts.map(
            ([name, categoryName, categoryCode, priceMinor, unit, suffix]) => ({
              productRef: `prd_01ARZ3NDEKTSV4RRFFQ69G5F${suffix}`,
              variantRef: `var_01ARZ3NDEKTSV4RRFFQ69G5F${suffix}`,
              displayName: name,
              categoryCode,
              categoryName,
              prices: {
                supplierUnitMinor: priceMinor,
                saleUnitMinor: priceMinor,
                currency: "RUB",
              },
              unit,
              availability: "Available",
              mappingAvailable: true,
              grindOptions: [],
            }),
          ),
          nextCursor: null,
        });
      }
      const countsByAvailability =
        family === coffeeFamily
          ? { Available: 3, Stopped: 0, Unavailable: 1 }
          : family === teaFamily
            ? { Available: 2, Stopped: 0, Unavailable: 0 }
            : { Available: 5, Stopped: 0, Unavailable: 1 };
      return fulfillJson(route, {
        countsByAvailability,
        snapshotRevision: "7",
        items: [
          {
            productRef,
            variantRef,
            displayName: "Капучино",
            categoryCode: coffeeSourceKey,
            ...(options.catalogNextCursor &&
            (url.searchParams.get("supplierDiscountBasisPoints") === "1000" ||
              url.searchParams.get("supplierDiscountBasisPoints") === "3500")
              ? {
                  displayName: `Товар ${url.searchParams.get("supplierDiscountBasisPoints")}${url.searchParams.has("cursor") ? " страница 2" : ""}`,
                  supplierPromotions: [
                    {
                      discountBasisPoints: Number(
                        url.searchParams.get("supplierDiscountBasisPoints"),
                      ),
                      minimumWeightRaw: "0",
                      providerCreatedAt: timestamp,
                      providerUpdatedAt: timestamp,
                    },
                  ],
                }
              : {}),
            ...(options.multipleCatalogProducts
              ? {
                  categoryName: "Эспрессо-смеси",
                  supplierPromotions: [
                    {
                      discountBasisPoints: 3500,
                      minimumWeightRaw: "0",
                      providerCreatedAt: timestamp,
                      providerUpdatedAt: timestamp,
                    },
                    {
                      discountBasisPoints: 1234,
                      minimumWeightRaw: "1.5",
                      providerCreatedAt: timestamp,
                      providerUpdatedAt: timestamp,
                    },
                  ],
                  prices: {
                    supplierUnitMinor: "18015",
                    saleUnitMinor: "23590",
                    currency: "RUB",
                  },
                }
              : {}),
            unit: "piece",
            availability: "Available",
            mappingAvailable: !options.catalogMappingUnavailable,
            grindOptions,
            grindOptionCount: grindOptions.length,
          },
          ...(options.multipleCatalogProducts
            ? [
                {
                  productRef: "prd_01ARZ3NDEKTSV4RRFFQ69G5FAW",
                  variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAW",
                  displayName: "Пуэр",
                  categoryCode: teaSourceKey,
                  categoryName: "Китайский чай",
                  supplierPromotions: [
                    {
                      discountBasisPoints: 1000,
                      minimumWeightRaw: "0.5",
                      providerCreatedAt: timestamp,
                      providerUpdatedAt: timestamp,
                    },
                  ],
                  prices: {
                    supplierUnitMinor: "105000",
                    saleUnitMinor: "125000",
                    currency: "RUB",
                  },
                  unit: "kilogram",
                  availability: "Available",
                  mappingAvailable: true,
                  grindOptions: [],
                  grindOptionCount: 0,
                },
              ]
            : []),
        ].filter((item) => {
          if (family === coffeeFamily && item.categoryCode !== coffeeSourceKey)
            return false;
          if (family === teaFamily && item.categoryCode !== teaSourceKey)
            return false;
          return !(
            options.composerExcludesProduct &&
            page.url().includes("/app/orders/new") &&
            item.displayName === options.composerExcludesProduct
          );
        }),
        nextCursor: options.catalogNextCursor ? "catalog-next-page" : null,
      });
    }
    if (url.pathname === "/api/client-v1/pricing/quotes" && method === "POST") {
      quoteRequests.push(request.postData() ?? "");
      if (options.staleGrind)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Grind unavailable",
            status: 422,
            code: "PRICING_GRIND_NOT_AVAILABLE",
            detail: "Выбранный помол больше недоступен",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000015",
            errors: [],
          },
          422,
        );
      if (options.pricingUnavailable)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Pricing unavailable",
            status: 503,
            code: "PRICING_POLICY_UNAVAILABLE",
            detail: "Расчёт цены временно недоступен",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000012",
            errors: [],
          },
          503,
        );
      const quoteRequest = request.postDataJSON() as {
        lines?: Array<{ quantity?: string; sourceGrindKeyHash?: string }>;
      };
      const requestedQuantity = quoteRequest.lines?.[0]?.quantity ?? "2";
      const canonicalQuantity = requestedQuantity.includes(".")
        ? requestedQuantity.replace(/0+$/u, "").replace(/\.$/u, "")
        : requestedQuantity;
      quotedCanonicalQuantity = canonicalQuantity;
      const sourceGrindKeyHash = quoteRequest.lines?.[0]?.sourceGrindKeyHash;
      return fulfillJson(
        route,
        {
          quoteRef,
          policyVersionRef,
          catalogSnapshotRevision: "7",
          customerRef,
          createdAt: timestamp,
          expiresAt: "2030-01-01T00:10:00.000Z",
          currency: "RUB",
          lines: [
            {
              lineNumber: 1,
              productRef,
              variantRef,
              productDisplayName: "Капучино",
              quantity: canonicalQuantity,
              unit: "piece",
              unitMinor: "25000",
              lineTotalMinor: "50000",
              ...(sourceGrindKeyHash
                ? { sourceGrindKeyHash, grindDisplayName: "Мелкий помол" }
                : {}),
            },
          ],
          totalMinor: "50000",
          hash,
        },
        201,
      );
    }
    if (
      /^\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
        url.pathname,
      ) &&
      method === "PUT"
    ) {
      putRequests.push(request.postData() ?? "");
      putIntentKeys.push(request.headers()["idempotency-key"] ?? "");
      const replayOnly =
        request.headers()["idempotency-replay-only"] === "true";
      putReplayOnly.push(replayOnly);
      if (replayOnly)
        return fulfillJson(route, current, 200, {
          "Idempotency-Replayed": "true",
        });
      if (options.abortFirstPut && !firstPutAborted) {
        firstPutAborted = true;
        current = orderCard("3", "Draft", true);
        return route.abort("connectionfailed");
      }
      if (options.stalePut) {
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Quote is stale",
            status: 409,
            code: "ORDER_QUOTE_STALE",
            detail: "Получите новую цену",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000003",
            errors: [],
          },
          409,
        );
      }
      const putRequest = request.postDataJSON() as {
        expectedVersion?: string;
        quantity?: string;
        sourceGrindKeyHash?: string;
      };
      if (putRequest.quantity !== quotedCanonicalQuantity)
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Quote scope mismatch",
            status: 409,
            code: "ORDER_QUOTE_SCOPE_MISMATCH",
            detail: "PUT quantity must match the selected quote line",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000016",
            errors: [],
          },
          409,
        );
      const putAttempt = putRequests.length;
      const staleConflictThisPut =
        options.staleConflictRead === true && putAttempt === 1;
      const staleProjectionThisPut =
        options.staleProjectionConflict === true && putAttempt === 1;
      if (staleConflictThisPut) {
        current = orderCard("5", "Draft", true);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        current = orderCard("4", "Draft", true);
      }
      if (staleProjectionThisPut) {
        current = orderCard(
          "5",
          "Draft",
          true,
          "NotRequested",
          undefined,
          undefined,
          "7",
        );
        await new Promise((resolve) => setTimeout(resolve, 1500));
        current = orderCard(
          "5",
          "Draft",
          true,
          "NotRequested",
          undefined,
          undefined,
          "6",
        );
      }
      const conflictThisPut =
        staleConflictThisPut ||
        staleProjectionThisPut ||
        (options.conflictPutAt !== undefined
          ? putAttempt === options.conflictPutAt
          : options.conflictPut && putRequest.expectedVersion === "1");
      if (conflictThisPut) {
        if (options.orderRefetchUnavailableAfterConflict)
          orderRefetchFailuresRemaining = 2;
        current = staleProjectionThisPut
          ? orderCard(
              "5",
              "Draft",
              true,
              "NotRequested",
              undefined,
              undefined,
              "6",
            )
          : orderCard(
              "4",
              options.conflictRefetchConfirmed ? "Confirmed" : "Draft",
              true,
            );
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Order changed",
            status: 409,
            code: "ORDER_VERSION_CONFLICT",
            detail: "Заказ изменился на сервере",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000004",
            errors: [],
          },
          409,
        );
      }
      current = orderCard(
        options.incrementOrderVersions
          ? String(Number(current.version) + 1)
          : options.holdFirstPut
            ? "3"
            : options.expiredDraftQuote
              ? "3"
              : options.conflictPut
                ? "5"
                : "2",
        "Draft",
        true,
        "NotRequested",
        putRequest.sourceGrindKeyHash,
      );
      if (options.holdFirstPut && !firstPutHeld) {
        firstPutHeld = true;
        const accepted = current;
        await firstPutGate;
        return fulfillJson(route, accepted);
      }
      return fulfillJson(route, current);
    }
    if (
      /^\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
        url.pathname,
      ) &&
      method === "DELETE"
    ) {
      current = orderCard(
        options.incrementOrderVersions
          ? String(Number(current.version) + 1)
          : "3",
        "Draft",
        false,
      );
      return fulfillJson(route, current);
    }
    if (
      url.pathname === `/api/client-v1/orders/${orderRef}/commands/confirm` &&
      method === "POST"
    ) {
      if (options.confirmConflict && !confirmConflictTriggered) {
        confirmConflictTriggered = true;
        if (options.orderRefetchUnavailableAfterConflict)
          orderRefetchFailuresRemaining = 2;
        current = orderCard("4", "Draft", true);
        return fulfillJson(
          route,
          {
            type: "about:blank",
            title: "Order changed",
            status: 409,
            code: "ORDER_VERSION_CONFLICT",
            detail: "Заказ изменился на сервере",
            instance: url.pathname,
            correlationId: "00000000-0000-4000-8000-000000000004",
            errors: [],
          },
          409,
        );
      }
      current = orderCard(
        options.incrementOrderVersions
          ? String(Number(current.version) + 1)
          : "3",
        "Confirmed",
        true,
        "OutOfSync",
      );
      return fulfillJson(route, current);
    }
    if (
      url.pathname ===
        `/api/client-v1/orders/${orderRef}/commands/request-aroma-reconciliation` &&
      method === "POST"
    ) {
      const body = request.postDataJSON() as {
        expectedVersion?: string;
        reason?: string;
      };
      telemetry.reconciliationReasons.push(body.reason ?? "");
      reconciliationExpectedVersions.push(body.expectedVersion ?? "");
      reconciliationKeys.push(request.headers()["idempotency-key"] ?? "");
      reconciliationAccepted = true;
      return fulfillJson(
        route,
        {
          orderRef,
          orderVersion: current.version,
          requestedAt: "2026-09-28T18:00:00.000Z",
          aromaState: "PendingObservation",
        },
        202,
      );
    }
    await fulfillJson(
      route,
      {
        type: "about:blank",
        title: "Not found",
        status: 404,
        code: "ORDER_NOT_FOUND",
        detail: "Not found",
        instance: url.pathname,
        correlationId: "00000000-0000-4000-8000-000000000001",
        errors: [],
      },
      404,
    );
  });
  // Non-realtime groups do not emulate a stream; HTTP 204 explicitly stops
  // native reconnect and keeps their established networkidle route helpers.
  if (!options.nativeRealtime)
    await page.route("**/events", (route) => route.fulfill({ status: 204 }));
  return telemetry;
}

async function assertNoSeriousA11y(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const violations = results.violations.filter(
    (item) => item.impact === "serious" || item.impact === "critical",
  );
  assert.deepEqual(violations, [], `${label}: ${JSON.stringify(violations)}`);
}

async function stageComposerProduct(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: /^Добавить .+ в заказ$/u })
    .first()
    .click({ timeout: 10_000 });
}

async function happyPath(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  await captureBrowserTelemetry(page);
  const telemetry = await installCommonMocks(page, {
    multipleCatalogProducts: true,
    incrementOrderVersions: true,
  });
  await page.goto(`${origin}/`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Клиенты" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/customers");
  const desktopSurface = await page.evaluate(async () => {
    await document.fonts.ready;
    const body = getComputedStyle(document.body);
    const heading = getComputedStyle(
      document.querySelector("h1") as HTMLElement,
    );
    const surface = getComputedStyle(
      document.querySelector(".surface") as HTMLElement,
    );
    return {
      bodyFont: body.fontFamily,
      fontStatus: document.fonts.status,
      headingFont: heading.fontFamily,
      radius: Number.parseFloat(surface.borderRadius),
    };
  });
  assert.equal(desktopSurface.fontStatus, "loaded");
  assert.match(desktopSurface.bodyFont, /Inter/u);
  assert.match(desktopSurface.headingFont, /Manrope/u);
  assert.ok(desktopSurface.radius > 0);
  const focusedHeading = await page.evaluate(() => {
    const heading = document.querySelector(".page-header h1") as HTMLElement;
    const style = getComputedStyle(heading);
    return {
      active: heading === document.activeElement,
      boxShadow: style.boxShadow,
    };
  });
  assert.equal(focusedHeading.active, true);
  assert.notEqual(
    focusedHeading.boxShadow,
    "none",
    "route heading focus должен быть видимым",
  );
  const newCustomerTarget = await page
    .getByRole("button", { name: "Новый клиент" })
    .boundingBox();
  assert.ok(
    newCustomerTarget && newCustomerTarget.height >= 44,
    `desktop target bounds: ${JSON.stringify(newCustomerTarget)}`,
  );
  await capture(page, "customers-1280.png");
  const skipLink = page.getByRole("link", { name: "К основному содержимому" });
  await skipLink.focus();
  assert.equal(
    await skipLink.evaluate((node) => node === document.activeElement),
    true,
  );
  await page.keyboard.press("Enter");
  assert.equal(
    await page.locator(":focus").getAttribute("id"),
    "route-content",
  );
  const newCustomerButton = page.getByRole("button", { name: "Новый клиент" });
  await newCustomerButton.click();
  const customerDialog = page.getByRole("dialog", { name: "Новый клиент" });
  const customerName = customerDialog.getByRole("textbox", {
    name: "Имя",
    exact: true,
  });
  await customerName.waitFor();
  assert.equal(
    await customerName.evaluate((node) => node === document.activeElement),
    true,
  );
  await customerName.fill("Иван Петров");
  await page.keyboard.press("Escape");
  assert.equal(
    await customerDialog.isVisible(),
    true,
    "dirty Customer dialog не должен закрываться по Escape",
  );
  await customerDialog
    .getByRole("textbox", { name: "Телефон", exact: true })
    .fill("+79999994567");
  await page.getByRole("button", { name: "Создать" }).click();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByRole("button", { name: "Новый заказ" }).click();
  await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByRole("link", { name: "Открыть каталог" }).click();
  await page.getByRole("heading", { name: "Поиск товаров" }).waitFor();
  const searchResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/client-v1/catalog/products" &&
      url.searchParams.get("query") === "капучино" &&
      response.status() === 200
    );
  });
  await page.getByRole("textbox", { name: "Название товара" }).fill("капучино");
  await page.getByRole("button", { name: "Найти" }).click();
  await searchResponse;
  try {
    await page
      .getByRole("heading", { name: "Капучино" })
      .waitFor({ timeout: 5_000 });
  } catch {
    throw new Error(
      `Каталог не показал товар: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  const productList = page.getByRole("list", { name: "Товары" });
  const productRows = productList.getByRole("listitem");
  await expect(productRows).toHaveCount(2);
  for (const [index, name] of ["Капучино", "Пуэр"].entries()) {
    const row = productRows.nth(index);
    await row.getByRole("heading", { name }).waitFor();
    await row
      .getByText(`Категория: ${["Эспрессо-смеси", "Китайский чай"][index]}`)
      .waitFor();
    await row
      .getByRole("textbox", { name: `Количество для ${name}` })
      .waitFor();
    if (index === 0)
      await row.getByRole("combobox", { name: `Помол для ${name}` }).waitFor();
    else
      assert.equal(
        await row.getByRole("combobox", { name: `Помол для ${name}` }).count(),
        0,
      );
    assert.equal(
      await row.getByRole("button", { name: "Добавить" }).isEnabled(),
      true,
    );
  }
  for (const [index, unit, supplier, sale] of [
    [0, "штука", "180,15 ₽", "235,90 ₽"],
    [1, "килограмм", "1 050,00 ₽", "1 250,00 ₽"],
  ] as const) {
    const row = productRows.nth(index);
    await row.getByText(`Цена поставщика / ${unit}`).waitFor();
    await row.getByText(`Цена продажи / ${unit}`).waitFor();
    await row.getByText(supplier, { exact: true }).waitFor();
    await row.getByText(sale, { exact: true }).waitFor();
  }
  await productRows.nth(0).getByText("Скидка поставщика:").waitFor();
  await productRows.nth(0).getByText("35%", { exact: true }).waitFor();
  await productRows
    .nth(0)
    .getByText("12,34% · есть условия", { exact: true })
    .waitFor();
  await productRows.nth(1).getByText("Скидка поставщика:").waitFor();
  await productRows
    .nth(1)
    .getByText("10% · есть условия", { exact: true })
    .waitFor();
  await page.getByText("Цены показаны без скидок поставщика.").waitFor();
  assert.equal(
    await productList.getByText("Привязка к AROMA доступна").count(),
    0,
  );
  await assertNoSeriousA11y(page, "catalog list");
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const headingStyle = await productRows
      .first()
      .getByRole("heading", { name: "Капучино" })
      .evaluate((node) => {
        const style = getComputedStyle(node);
        return { fontSize: style.fontSize, margin: style.margin };
      });
    assert.deepEqual(headingStyle, { fontSize: "14px", margin: "0px" });
    const firstRow = await productRows.nth(0).boundingBox();
    const secondRow = await productRows.nth(1).boundingBox();
    assert.ok(
      firstRow &&
        secondRow &&
        Math.abs(firstRow.x - secondRow.x) <= 1 &&
        secondRow.y >= firstRow.y + firstRow.height,
      `catalog ${width}px rows: ${JSON.stringify([firstRow, secondRow])}`,
    );
    if (width === 1280) {
      for (const selector of [".product-prices", '[data-slot="field"]']) {
        const first = await productRows.nth(0).locator(selector).boundingBox();
        const second = await productRows.nth(1).locator(selector).boundingBox();
        assert.ok(
          first && second && Math.abs(first.x - second.x) <= 1,
          `catalog ${selector} alignment: ${JSON.stringify([first, second])}`,
        );
      }
    }
    const size = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    assert.ok(
      size.scroll <= size.client + 1,
      `catalog ${width}px overflow: ${JSON.stringify(size)}`,
    );
    if (width === 375) {
      const availabilityBox = await productRows
        .first()
        .getByText("Доступен", { exact: true })
        .boundingBox();
      assert.ok(
        availabilityBox && availabilityBox.height <= 32,
        `catalog availability wraps: ${JSON.stringify(availabilityBox)}`,
      );
      const addButton = productRows
        .first()
        .getByRole("button", { name: "Добавить" });
      await addButton.scrollIntoViewIfNeeded();
      const box = await addButton.boundingBox();
      assert.ok(
        box && box.height >= 44 && box.x >= 0 && box.x + box.width <= width,
        `catalog primary action bounds: ${JSON.stringify(box)}`,
      );
      assert.equal(
        await addButton.evaluate(
          (node) =>
            document.elementFromPoint(
              node.getBoundingClientRect().x +
                node.getBoundingClientRect().width / 2,
              node.getBoundingClientRect().y +
                node.getBoundingClientRect().height / 2,
            ) === node ||
            node.contains(
              document.elementFromPoint(
                node.getBoundingClientRect().x +
                  node.getBoundingClientRect().width / 2,
                node.getBoundingClientRect().y +
                  node.getBoundingClientRect().height / 2,
              ),
            ),
        ),
        true,
      );
    }
    await capture(page, `catalog-${width}.png`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page
    .getByRole("textbox", { name: "Количество для Капучино" })
    .fill("2");
  await productRows.first().getByRole("button", { name: "Добавить" }).click();
  try {
    await page.getByText("Товар добавлен").waitFor({ timeout: 5_000 });
  } catch {
    throw new Error(
      `Товар не добавлен: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  assert.equal(telemetry.quoteRequests.length, 2);
  assert.equal(telemetry.putRequests.length, 2);
  const put = JSON.parse(telemetry.putRequests[1] ?? "{}") as {
    quoteHash?: string;
    quoteRef?: string;
  };
  assert.equal(put.quoteRef, quoteRef);
  assert.equal(put.quoteHash, hash);
  await page.getByRole("link", { name: "К заказу" }).first().click();
  await page.getByText("500,00 ₽").first().waitFor();
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  const deleteDialog = page.getByRole("dialog", { name: "Удалить позицию?" });
  await deleteDialog.waitFor();
  await deleteDialog.getByRole("button", { name: "Отмена" }).click();
  const confirmTrigger = page.getByRole("button", {
    name: "Подтвердить заказ",
  });
  await confirmTrigger.click();
  const confirmDialog = page.getByRole("dialog", {
    name: "Подтвердить заказ?",
  });
  const confirmCancel = confirmDialog.getByRole("button", { name: "Отмена" });
  assert.equal(
    await confirmCancel.evaluate((node) => node === document.activeElement),
    true,
  );
  await page.keyboard.press("Escape");
  await confirmDialog.waitFor({ state: "hidden" });
  assert.equal(
    await confirmTrigger.evaluate((node) => node === document.activeElement),
    true,
  );
  await confirmTrigger.click();
  await confirmDialog
    .getByRole("button", { name: "Подтвердить", exact: true })
    .click();
  await page.getByText("Подтверждён").waitFor();
  await page.getByText("Есть расхождение").waitFor();
  try {
    await page
      .getByRole("button", { name: "Запросить сверку AROMA" })
      .click({ timeout: 5_000 });
  } catch {
    throw new Error(
      `Действие сверки не появилось: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  const reconciliationDialog = page.getByRole("dialog", {
    name: "Запросить сверку AROMA?",
  });
  const reconciliationReason = reconciliationDialog.getByRole("textbox", {
    name: "Причина",
  });
  assert.equal(
    await reconciliationReason.evaluate(
      (node) => node === document.activeElement,
    ),
    true,
  );
  await reconciliationReason.fill("Проверка расхождения оператором");
  await page.keyboard.press("Escape");
  assert.equal(
    await reconciliationDialog.isVisible(),
    true,
    "dirty reconciliation dialog не должен закрываться по Escape",
  );
  await reconciliationDialog
    .getByRole("button", { name: "Отправить запрос" })
    .click();
  try {
    await reconciliationDialog.waitFor({ state: "hidden", timeout: 5_000 });
  } catch {
    throw new Error(
      `Диалог сверки не закрылся: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  assert.deepEqual(telemetry.reconciliationReasons, [
    "Проверка расхождения оператором",
  ]);
  await assertNoSeriousA11y(page, "happy path");
  for (const width of [375, 768, 800, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const size = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    assert.ok(
      size.scroll <= size.client + 1,
      `${width}px overflow: ${JSON.stringify(size)}`,
    );
    if (width === 375 || width === 800 || width === 1280)
      await capture(page, `order-${width}.png`);
  }
  const events = await browserTelemetry(page);
  assert.equal(
    telemetry.correlationFailures.length,
    0,
    `requests without valid X-Correlation-ID: ${telemetry.correlationFailures.join(", ")}`,
  );
  assert.equal(
    events.some((event) => event.name === "ui.query.result"),
    true,
  );
  assert.equal(
    events.some((event) => event.name === "ui.command.result"),
    true,
  );
  assert.equal(
    events.every(
      (event) =>
        correlationPattern.test(event.correlationId) && event.durationMs >= 0,
    ),
    true,
  );
  assert.equal(
    events.some((event) =>
      /\/(?:ord|itm|cus|prd|var|prq|pvr)_/u.test(
        `${event.endpoint}${event.route}`,
      ),
    ),
    false,
  );
  await page.close();
  const uncategorizedPage = await context.newPage();
  await installCommonMocks(uncategorizedPage, {
    catalogMappingUnavailable: true,
  });
  await uncategorizedPage.goto(`${origin}/app/catalog?orderRef=${orderRef}`, {
    waitUntil: "networkidle",
  });
  await uncategorizedPage.getByText("Категория: Не указана").waitFor();
  await uncategorizedPage.getByText("Цена поставщика / штука").waitFor();
  await uncategorizedPage.getByText("Цена продажи / штука").waitFor();
  await expect(uncategorizedPage.getByText("Недоступна")).toHaveCount(2);
  await uncategorizedPage.getByText("Нет привязки к AROMA").waitFor();
  assert.equal(
    await uncategorizedPage
      .getByRole("button", { name: "Добавить" })
      .isDisabled(),
    true,
  );
  await uncategorizedPage.close();
}

async function emptyComposerBlocksDraft(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
  const createDraftButton = page.getByRole("button", {
    name: "Создать черновик",
  });
  assert.equal(
    await createDraftButton.isDisabled(),
    true,
    "пустая подборка не должна разрешать создание черновика",
  );
  await page.waitForTimeout(250);
  assert.equal(telemetry.draftRequests.length, 0);
  await stageComposerProduct(page);
  assert.equal(
    await createDraftButton.isEnabled(),
    true,
    "после добавления позиции черновик должен создаваться",
  );
  await page.close();
}

async function directProductLinkWithoutReadShowsExplicitState(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page);
  await page.goto(
    `${origin}/app/orders/new?customerRef=${customerRef}&productRef=${puerProductRef}&variantRef=${puerVariantRef}`,
    { waitUntil: "networkidle" },
  );
  await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
  await page.getByText("Товар не найден", { exact: true }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Создать черновик" }).isDisabled(),
    true,
  );
  assert.equal(
    await page.getByRole("textbox", { name: "Количество Пуэр" }).count(),
    0,
    "нельзя подставлять похожий товар вместо выбранного варианта",
  );
  await page.close();
}

async function newOrderEmptyParity(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { referenceParity: true });
  await page.goto(`${origin}/app/orders/new`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
  await page
    .getByRole("combobox", { name: "Клиент" })
    .selectOption(customerRef);
  await page.getByText("Бразилия Сантос", { exact: true }).first().waitFor();
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture(page, "new-order-empty-1440.png", false);
  await page.setViewportSize({ width: 800, height: 900 });
  await capture(page, "new-order-empty-800.png", false);
  await page.close();
}

async function newOrderComposer(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  const mappedOnlyQueries: Array<string | null> = [];
  const catalogQueries: Array<URLSearchParams> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/client-v1/catalog/products") {
      mappedOnlyQueries.push(url.searchParams.get("mappedOnly"));
      catalogQueries.push(url.searchParams);
    }
  });
  const telemetry = await installCommonMocks(page, {
    multipleCatalogProducts: true,
    composerExcludesProduct: "Пуэр",
  });
  await page.goto(`${origin}/app/catalog`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Товары" }).waitFor();
  const registryRequest = catalogQueries[0];
  assert.ok(registryRequest);
  assert.equal(registryRequest.get("includeCounts"), "true");
  assert.equal(registryRequest.get("limit"), "50");
  assert.equal(registryRequest.has("availability"), false);
  assert.equal(registryRequest.has("supplierDiscountBasisPoints"), false);
  assert.equal(registryRequest.has("mappedOnly"), false);
  await page
    .getByRole("table", { name: "Товары" })
    .getByRole("row")
    .filter({ hasText: "Пуэр" })
    .click();
  await page.getByRole("button", { name: "Добавить в новый заказ" }).click();
  await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
  await page
    .getByRole("combobox", { name: "Клиент" })
    .selectOption(customerRef);
  await expect(page.getByText("Пуэр", { exact: true }).first()).toBeVisible();
  await expect.poll(() => mappedOnlyQueries.includes("true")).toBe(true);
  assert.equal(mappedOnlyQueries[0], null, "реестр не включает mappedOnly");
  assert.equal(
    await page.getByRole("button", { name: "Доступные", exact: true }).count(),
    0,
    "фильтр доступности заменён категориями",
  );
  const allFilter = page.getByRole("button", { name: "Все", exact: true });
  const coffeeFilter = page.getByRole("button", { name: "Кофе", exact: true });
  const teaFilter = page.getByRole("button", { name: "Чай", exact: true });
  assert.equal(await allFilter.getAttribute("aria-pressed"), "true");
  assert.equal(await coffeeFilter.isDisabled(), false);
  assert.equal(await teaFilter.isDisabled(), false);
  const quantity = page.getByRole("textbox", { name: "Количество Пуэр" });
  await expect(quantity).toHaveValue("1");
  await quantity.fill("3");
  await capture(page, "new-order-composer-1280.png");
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture(page, "new-order-composer-1440.png", false);
  await page.setViewportSize({ width: 800, height: 900 });
  await capture(page, "new-order-composer-800.png", false);
  await page.setViewportSize({ width: 1280, height: 900 });
  await assertNoSeriousA11y(page, "new-order-composer");

  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByRole("heading", { name: "Состав заказа" }).waitFor();
  assert.equal(telemetry.draftRequests.length, 1);
  const draftRequest = JSON.parse(telemetry.draftRequests[0]?.body ?? "{}");
  assert.equal(draftRequest.customerRef, customerRef);
  assert.equal(telemetry.quoteRequests.length, 1);
  assert.equal(telemetry.putRequests.length, 1);
  const quoteRequest = JSON.parse(telemetry.quoteRequests[0] ?? "{}");
  assert.equal(quoteRequest.lines[0].productRef, puerProductRef);
  assert.equal(quoteRequest.lines[0].variantRef, puerVariantRef);
  assert.equal(quoteRequest.lines[0].quantity, "3");
  const putRequest = JSON.parse(telemetry.putRequests[0] ?? "{}");
  assert.equal(putRequest.productRef, puerProductRef);
  assert.equal(putRequest.variantRef, puerVariantRef);
  assert.equal(putRequest.quantity, "3");
  await page.setViewportSize({ width: 375, height: 812 });
  const cardOverflow = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(
    cardOverflow.scrollWidth <= cardOverflow.clientWidth + 1,
    `Карточка с позицией переполняет 375px: ${JSON.stringify(cardOverflow)}`,
  );
  await page.close();
}

async function newOrderCategoryFilters(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  const catalogRequests: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      request.method() === "GET" &&
      url.pathname === "/api/client-v1/catalog/products"
    )
      catalogRequests.push(url);
  });
  await installCommonMocks(page, {
    catalogNextCursor: true,
    multipleCatalogProducts: true,
  });
  await page.goto(`${origin}/app/orders/new`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Капучино" }).waitFor();
  await page.getByRole("heading", { name: "Пуэр" }).waitFor();

  const picker = page.getByRole("combobox", { name: "Клиент" });
  await picker.selectOption(customerRef);
  const allFilter = page.getByRole("button", { name: "Все", exact: true });
  const coffeeFilter = page.getByRole("button", { name: "Кофе", exact: true });
  const teaFilter = page.getByRole("button", { name: "Чай", exact: true });
  assert.equal(await coffeeFilter.isDisabled(), false);
  assert.equal(await teaFilter.isDisabled(), false);
  const quantity = page.getByRole("textbox", { name: "Количество Пуэр" });
  await page.getByRole("button", { name: "Добавить Пуэр в заказ" }).click();
  await quantity.fill("3");

  const initialRequest = catalogRequests.find(
    (url) => !url.searchParams.has("cursor") && !url.searchParams.has("family"),
  );
  assert.ok(initialRequest, "Все должен читать каталог без family");
  const allSecondPage = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      request.method() === "GET" &&
      url.pathname === "/api/client-v1/catalog/products" &&
      url.searchParams.get("cursor") === "catalog-next-page" &&
      !url.searchParams.has("family")
    );
  });
  await page.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await allSecondPage;

  const coffeeResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.status() === 200 &&
      url.pathname === "/api/client-v1/catalog/products" &&
      url.searchParams.get("family") === coffeeFamily &&
      !url.searchParams.has("categoryCode") &&
      !url.searchParams.has("cursor")
    );
  });
  await coffeeFilter.click();
  await coffeeResponse;
  assert.equal(await allFilter.getAttribute("aria-pressed"), "false");
  assert.equal(await coffeeFilter.getAttribute("aria-pressed"), "true");
  assert.equal(await teaFilter.getAttribute("aria-pressed"), "false");
  await expect(page.getByRole("heading", { name: "Капучино" })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Пуэр" })).toHaveCount(0);
  await expect(picker).toHaveValue(customerRef);
  await expect(quantity).toHaveValue("3");

  const combinedSearch = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.status() === 200 &&
      url.pathname === "/api/client-v1/catalog/products" &&
      url.searchParams.get("query") === "капучино" &&
      url.searchParams.get("family") === coffeeFamily &&
      !url.searchParams.has("categoryCode") &&
      !url.searchParams.has("cursor")
    );
  });
  await page.getByRole("textbox", { name: "Поиск товара" }).fill("капучино");
  await combinedSearch;

  await page.getByRole("textbox", { name: "Поиск товара" }).fill("");
  await expect(page.getByRole("heading", { name: "Капучино" })).toHaveCount(1);

  const teaResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.status() === 200 &&
      url.pathname === "/api/client-v1/catalog/products" &&
      url.searchParams.get("family") === teaFamily &&
      !url.searchParams.has("categoryCode") &&
      !url.searchParams.has("cursor")
    );
  });
  await teaFilter.click();
  await teaResponse;
  assert.equal(await teaFilter.getAttribute("aria-pressed"), "true");
  await expect(page.getByRole("heading", { name: "Пуэр" })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Капучино" })).toHaveCount(0);
  await expect(quantity).toHaveValue("3");

  const teaSecondPage = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.status() === 200 &&
      url.pathname === "/api/client-v1/catalog/products" &&
      url.searchParams.get("family") === teaFamily &&
      !url.searchParams.has("categoryCode") &&
      url.searchParams.get("cursor") === "catalog-next-page"
    );
  });
  await page.getByRole("button", { name: "Показать ещё", exact: true }).click();
  await teaSecondPage;

  for (const url of catalogRequests) {
    assert.equal(url.searchParams.get("availability"), "Available");
    assert.equal(url.searchParams.get("mappedOnly"), "true");
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture(page, "after-category-filters-1440.png", false);
  await page.setViewportSize({ width: 800, height: 900 });
  await capture(page, "after-category-filters-800.png", false);
  await page.setViewportSize({ width: 375, height: 812 });
  await capture(page, "after-category-filters-375.png");
  await page.close();
}

async function composerCustomerPagination(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { composerCustomerPages: true });
  await page.goto(`${origin}/app/orders/new`);
  const picker = page.getByRole("combobox", { name: "Клиент" });
  const target = picker.getByRole("option", { name: "Наталья Миронова" });
  const next = page.getByRole("button", { name: "Показать ещё клиентов" });
  await expect(next).toBeVisible();
  await expect(target).toHaveCount(0);
  await next.click();
  await expect(target).toHaveCount(1);
  await picker.selectOption(paginatedCustomerRef);
  await expect(page).toHaveURL(
    new RegExp(`customerRef=${paginatedCustomerRef}$`),
  );
  await expect(picker).toHaveValue(paginatedCustomerRef);
  await page.close();
}

async function composerKeepsTwoGrinds(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    composerGrindOptions: true,
    incrementOrderVersions: true,
  });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`);
  await stageComposerProduct(page);
  const grind = page.getByRole("combobox", { name: "Помол для Капучино" });
  await grind.selectOption(replacementGrindHash);
  await stageComposerProduct(page);
  await expect(grind).toHaveCount(2);
  await expect(grind.nth(0)).toHaveValue(replacementGrindHash);
  await expect(grind.nth(1)).toHaveValue(grindHash);
  await stageComposerProduct(page);
  const quantity = page.getByRole("textbox", { name: "Количество Капучино" });
  await expect(quantity.nth(0)).toHaveValue("1");
  await expect(quantity.nth(1)).toHaveValue("2");
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await expect(page).toHaveURL(`${origin}/app/orders/${orderRef}`);
  await expect(
    page.getByRole("heading", { name: "Состав заказа" }),
  ).toBeVisible();
  assert.equal(telemetry.draftRequests.length, 1);
  assert.deepEqual(
    telemetry.quoteRequests.map(
      (request) => JSON.parse(request).lines[0].sourceGrindKeyHash,
    ),
    [replacementGrindHash, grindHash],
  );
  assert.deepEqual(
    telemetry.putRequests.map(
      (request) => JSON.parse(request).sourceGrindKeyHash,
    ),
    [replacementGrindHash, grindHash],
  );
  await page.close();
}

async function ambiguousRecovery(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  await captureBrowserTelemetry(page);
  const telemetry = await installCommonMocks(page, { abortFirstDraft: true });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  assert.equal(telemetry.draftRequests.length, 1);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText(/уже есть неподтверждённый результат/u).waitFor();
  assert.equal(
    telemetry.draftRequests.length,
    1,
    "повторное обычное создание черновика не должно отправляться",
  );
  await page
    .getByRole("button", { name: "Проверить результат команды" })
    .click();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  assert.equal(telemetry.draftRequests.length, 2);
  assert.equal(
    telemetry.draftRequests[0]?.key,
    telemetry.draftRequests[1]?.key,
  );
  assert.equal(telemetry.draftRequests[0]?.replayOnly, false);
  assert.equal(telemetry.draftRequests[1]?.replayOnly, true);
  assert.notEqual(telemetry.draftRequests[0]?.body, null);
  assert.equal(telemetry.draftRequests[1]?.body, null);
  assert.equal(new URL(page.url()).pathname, `/app/orders/${orderRef}`);
  assert.equal(await page.getByText("Исход команды неизвестен").count(), 0);
  assert.equal(
    (await browserTelemetry(page)).some(
      (event) =>
        event.name === "ui.recovery.result" && event.result === "http:201",
    ),
    true,
  );
  assert.equal(telemetry.correlationFailures.length, 0);
  await page.close();
}

async function actorSwitchBlocksRecovery(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, { abortFirstDraft: true });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  telemetry.switchActor();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("coffee:session-invalidated")),
  );
  await page.getByText("operator-2").waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/customers");
  await page.getByText("Восстановление прежней сессии недоступно").waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Проверить результат команды" })
      .count(),
    0,
  );
  assert.equal(telemetry.draftRequests.length, 1);
  await page.close();
}

async function replayFreshSessionBlocksActorConfusion(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, { abortFirstDraft: true });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  telemetry.switchActor();
  await page
    .getByRole("button", { name: "Проверить результат команды" })
    .click();
  await page.getByText("operator-2").waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/customers");
  assert.equal(
    telemetry.draftRequests.length,
    1,
    "replay lookup не должен уходить после server-side смены actor",
  );
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  await page.close();
}

async function replayRejectsTerminalFromAnotherOperation(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    abortFirstDraft: true,
    replayWrongTerminal: true,
  });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  await page
    .getByRole("button", { name: "Проверить результат команды" })
    .click();
  await page
    .getByText("Сохранённый ответ не соответствует команде создания заказа")
    .waitFor();
  assert.equal(telemetry.draftRequests.length, 2);
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    1,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Проверить результат команды" })
      .count(),
    1,
  );
  await page.close();
}

async function sameActorReauthPreservesExplicitRecovery(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, { abortFirstDraft: true });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  telemetry.setSessionAvailable(false);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("coffee:session-invalidated")),
  );
  await page.getByText("Требуется вход").waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    1,
  );
  telemetry.setSessionAvailable(true);
  await page.reload({ waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: "Проверить результат команды" })
    .waitFor();
  assert.equal(
    telemetry.draftRequests.length,
    1,
    "reauth не должен автоматически повторять команду или lookup",
  );
  await page
    .getByRole("button", { name: "Проверить результат команды" })
    .click();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  assert.equal(telemetry.draftRequests.length, 2);
  assert.equal(
    telemetry.draftRequests[0]?.key,
    telemetry.draftRequests[1]?.key,
  );
  assert.equal(telemetry.draftRequests[1]?.replayOnly, true);
  await page.close();
}

async function missingCsrfBlocksMutation(
  context: BrowserContext,
): Promise<void> {
  const browser = context.browser();
  assert.ok(browser, "Playwright browser is unavailable");
  const isolated = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await isolated.clearCookies();
  const page = await isolated.newPage();
  await captureBrowserTelemetry(page);
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  assert.equal(
    (await page.evaluate(() => document.cookie)).includes(
      "__Host-coffee-csrf=",
    ),
    false,
  );
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "CSRF-токен сессии отсутствует" });
  await alert.waitFor();
  assert.match(
    (await alert.textContent()) ?? "",
    /CSRF-токен сессии отсутствует/u,
  );
  assert.equal(telemetry.draftRequests.length, 0);
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  assert.equal(await page.getByText("Исход команды неизвестен").count(), 0);
  assert.equal(
    (await browserTelemetry(page)).some(
      (event) =>
        event.name === "ui.command.result" && event.result === "blocked:csrf",
    ),
    true,
  );
  await isolated.close();
}

async function freshSessionBlocksActorConfusion(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  telemetry.switchActor();
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("operator-2").waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/customers");
  assert.equal(
    telemetry.draftRequests.length,
    0,
    "смена server session перед командой не должна отправлять POST",
  );
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  await page.close();
}

async function csrfChangeDuringIntentPreparationBlocksMutation(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const scope = window as Window & { __coffeeCsrfInvalidated?: boolean };
    window.addEventListener(
      "coffee:session-invalidated",
      () => {
        scope.__coffeeCsrfInvalidated = true;
      },
      { once: true },
    );
    const original = Storage.prototype.setItem.bind(sessionStorage);
    let switched = false;
    Storage.prototype.setItem = function setItem(
      key: string,
      value: string,
    ): void {
      original(key, value);
      if (!switched && key.startsWith("coffee-platform:intent:v1:")) {
        switched = true;
        document.cookie =
          "__Host-coffee-csrf=switched-csrf-token; Path=/; Secure; SameSite=Strict";
      }
    };
  });
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.waitForFunction(() => {
    const scope = window as Window & { __coffeeCsrfInvalidated?: boolean };
    return (
      scope.__coffeeCsrfInvalidated === true &&
      Object.keys(sessionStorage).every(
        (key) => !key.startsWith("coffee-platform:intent:v1:"),
      )
    );
  });
  assert.equal(telemetry.draftRequests.length, 0);
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  await page.close();
  await context.addCookies([
    {
      domain: "localhost",
      name: "__Host-coffee-csrf",
      path: "/",
      secure: true,
      value: "test-csrf-token",
    },
  ]);
}

async function logoutDuringFingerprintDoesNotCreateIntent(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const scope = window as Window & {
      __coffeeDigestWaiting?: boolean;
      __coffeeReleaseDigest?: () => void;
    };
    const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    scope.__coffeeReleaseDigest = () => release();
    Object.defineProperty(crypto.subtle, "digest", {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto["digest"]>) => {
        scope.__coffeeDigestWaiting = true;
        await gate;
        return originalDigest(...args);
      },
    });
  });
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.waitForFunction(
    () =>
      (window as Window & { __coffeeDigestWaiting?: boolean })
        .__coffeeDigestWaiting === true,
  );
  await page.getByRole("button", { name: "Выйти" }).click();
  await page
    .getByRole("dialog", { name: "Выйти из операторской платформы?" })
    .getByRole("button", { name: "Завершить сессию" })
    .click();
  await page.getByText("Требуется вход").waitFor();
  await page.evaluate(() =>
    (
      window as Window & { __coffeeReleaseDigest?: () => void }
    ).__coffeeReleaseDigest?.(),
  );
  await page.waitForTimeout(50);
  assert.equal(telemetry.draftRequests.length, 0);
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  await page.close();
}

async function mismatchedProblemStatusRetainsIntent(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    draftStatusMismatch: true,
  });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText(/HTTP status 500 не совпадает/u).waitFor();
  await page.getByText("Исход команды неизвестен").waitFor();
  assert.equal(telemetry.draftRequests.length, 1);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText(/уже есть неподтверждённый результат/u).waitFor();
  assert.equal(
    telemetry.draftRequests.length,
    1,
    "несогласованный Problem Details не должен разблокировать новый эффект",
  );
  await page.close();
}

async function reconciliationAcceptanceCannotBeResubmitted(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    initialItem: true,
    reconciliationRefreshFails: true,
  });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  await page
    .getByRole("dialog", { name: "Подтвердить заказ?" })
    .getByRole("button", { name: "Подтвердить", exact: true })
    .click();
  await page.getByRole("button", { name: "Запросить сверку AROMA" }).click();
  const dialog = page.getByRole("dialog", { name: "Запросить сверку AROMA?" });
  await dialog
    .getByRole("textbox", { name: "Причина" })
    .fill("Проверка после подтверждения");
  await dialog.getByRole("button", { name: "Отправить запрос" }).click();
  await dialog.waitFor({ state: "hidden" });
  try {
    await page
      .getByText("Не удалось проверить актуальность карточки")
      .waitFor({ timeout: 10_000 });
  } catch {
    throw new Error(
      `Не показано предупреждение после принятой сверки и failed GET: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  assert.equal(
    await page.getByRole("heading", { name: "Иван Петров" }).count(),
    1,
    "503 refetch should keep the cached Card visible",
  );
  assert.deepEqual(telemetry.reconciliationReasons, [
    "Проверка после подтверждения",
  ]);
  assert.equal(
    await page.getByRole("button", { name: "Запросить сверку AROMA" }).count(),
    0,
  );
  await page.close();
}

async function reconciliationUnlocksAfterNewOwnerProjection(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    allowUnknownOutcomeReconciliation: true,
    aromaScenario: "UnknownOutcome",
  });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const trigger = page.getByRole("button", { name: "Запросить сверку AROMA" });
  await trigger.waitFor();
  assert.equal(await trigger.isDisabled(), false);

  await trigger.click();
  let dialog = page.getByRole("dialog", { name: "Запросить сверку AROMA?" });
  await dialog
    .getByRole("textbox", { name: "Причина" })
    .fill("Первая явная сверка");
  const sameSnapshotRefresh = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/client-v1/orders/${orderRef}`) &&
      response.request().method() === "GET",
  );
  await dialog.getByRole("button", { name: "Отправить запрос" }).click();
  const sameSnapshotResponse = await sameSnapshotRefresh;
  const sameSnapshotCard = (await sameSnapshotResponse.json()) as {
    projectionVersion: string;
  };
  assert.equal(sameSnapshotCard.projectionVersion, "5");
  await dialog.waitFor({ state: "hidden" });
  await expect.poll(() => trigger.isDisabled()).toBe(true);
  await page.getByText("Результат неизвестен", { exact: true }).waitFor();
  assert.deepEqual(telemetry.reconciliationReasons, ["Первая явная сверка"]);
  assert.deepEqual(telemetry.reconciliationExpectedVersions, ["5"]);

  telemetry.advanceReconciliationProjection();
  const newerSnapshot = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/client-v1/orders/${orderRef}`) &&
      response.request().method() === "GET",
  );
  await page.getByRole("button", { name: "Проверить состояние" }).click();
  const newerSnapshotResponse = await newerSnapshot;
  const newerCard = (await newerSnapshotResponse.json()) as {
    allowedActions: string[];
    aroma: { state: string };
    projectionVersion: string;
    version: string;
  };
  assert.equal(newerCard.projectionVersion, "6");
  assert.equal(
    newerCard.version,
    "5",
    "AROMA projection advancement must not change the Order business version",
  );
  assert.equal(newerCard.aroma.state, "OutOfSync");
  assert.ok(newerCard.allowedActions.includes("request-aroma-reconciliation"));
  await page.getByText("Есть расхождение", { exact: true }).waitFor();
  await expect.poll(() => trigger.isDisabled()).toBe(false);
  assert.deepEqual(
    telemetry.reconciliationReasons,
    ["Первая явная сверка"],
    "a fresh owner GET must not automatically submit another reconciliation",
  );

  await trigger.click();
  dialog = page.getByRole("dialog", { name: "Запросить сверку AROMA?" });
  await dialog
    .getByRole("textbox", { name: "Причина" })
    .fill("Вторая явная сверка");
  const repeatedSnapshotRefresh = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/client-v1/orders/${orderRef}`) &&
      response.request().method() === "GET",
  );
  await dialog.getByRole("button", { name: "Отправить запрос" }).click();
  await repeatedSnapshotRefresh;
  await dialog.waitFor({ state: "hidden" });
  await expect.poll(() => telemetry.reconciliationReasons.length).toBe(2);
  await expect.poll(() => trigger.isDisabled()).toBe(true);
  assert.deepEqual(telemetry.reconciliationReasons, [
    "Первая явная сверка",
    "Вторая явная сверка",
  ]);
  assert.deepEqual(
    telemetry.reconciliationExpectedVersions,
    ["5", "5"],
    "projection-only advancement must not change the command business version",
  );
  assert.ok(telemetry.reconciliationKeys[0]);
  assert.notEqual(
    telemetry.reconciliationKeys[1],
    telemetry.reconciliationKeys[0],
    "a new explicit reconciliation intent must use a new idempotency key",
  );
  await page.close();
}

async function reconciliationStaysBlockedDuringOwnerRefresh(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    holdReconciliationRefresh: true,
    initialItem: true,
  });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  await page
    .getByRole("dialog", { name: "Подтвердить заказ?" })
    .getByRole("button", { name: "Подтвердить", exact: true })
    .click();
  await page.getByRole("button", { name: "Запросить сверку AROMA" }).click();
  const dialog = page.getByRole("dialog", { name: "Запросить сверку AROMA?" });
  await dialog
    .getByRole("textbox", { name: "Причина" })
    .fill("Проверка блокировки повтора");
  await dialog.getByRole("button", { name: "Отправить запрос" }).click();
  await dialog.waitFor({ state: "hidden" });
  const trigger = page.getByRole("button", { name: "Запросить сверку AROMA" });
  await trigger.waitFor();
  assert.equal(await trigger.isDisabled(), true);
  assert.deepEqual(telemetry.reconciliationReasons, [
    "Проверка блокировки повтора",
  ]);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    assert.ok(
      geometry.scrollWidth <= geometry.clientWidth + 1,
      `${width}px reconciliation pending overflow: ${JSON.stringify(geometry)}`,
    );
    assert.equal(await trigger.isDisabled(), true);
    await capture(page, `reconciliation-pending-${width}.png`);
  }
  const violations = await new AxeBuilder({ page }).analyze();
  assert.equal(
    violations.violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ).length,
    0,
  );
  telemetry.releaseReconciliationRefresh();
  await page.waitForTimeout(50);
  await page.close();
}

async function replayDoesNotPublishHistoricalCard(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, {
    abortFirstDraft: true,
    orderUnavailable: true,
  });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  await page
    .getByRole("button", { name: "Проверить результат команды" })
    .click();
  try {
    await page
      .getByText("Результат найден, но текущая карточка недоступна")
      .waitFor({ timeout: 10_000 });
  } catch {
    throw new Error(
      `Не показана ошибка authoritative GET после replay: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  assert.equal(
    await page.getByRole("heading", { name: "Иван Петров" }).count(),
    0,
    "historical replay не должен становиться current Order Card",
  );
  await page.close();
}

async function replayVerificationUpdatesExactOrderQuery(
  context: BrowserContext,
): Promise<void> {
  for (const status of [403, 404, 503] as const) {
    const page = await context.newPage();
    const telemetry = await installCommonMocks(page, {
      abortFirstPut: true,
      initialItem: true,
      orderFailureOnRefetch: status,
    });
    const orderCardStatuses: number[] = [];
    page.on("response", (response) => {
      if (
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}` &&
        response.request().method() === "GET"
      ) {
        orderCardStatuses.push(response.status());
      }
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "networkidle",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    const initialOrderCardReads = orderCardStatuses.length;
    await page.getByRole("textbox", { name: "Количество Капучино" }).fill("3");
    await page.getByRole("button", { name: "Обновить", exact: true }).click();
    const pendingPut = async () =>
      page.evaluate(() =>
        Object.keys(sessionStorage)
          .filter((key) => key.startsWith("coffee-platform:intent:v1:"))
          .map(
            (key) =>
              JSON.parse(sessionStorage.getItem(key) ?? "null") as {
                kind?: string;
                state?: string;
              },
          )
          .find((intent) => intent?.kind === "put-item"),
      );
    await expect
      .poll(async () => (await pendingPut())?.state)
      .toBe("ambiguous");
    await expect.poll(() => telemetry.putRequests.length).toBe(1);
    assert.equal((await pendingPut())?.kind, "put-item");
    telemetry.armOrderFailure();
    await page
      .getByRole("button", { name: "Проверить результат команды" })
      .click();
    await page
      .getByText("Результат найден, но текущая карточка недоступна")
      .waitFor();
    const expectedStatuses = status === 503 ? [503, 503] : [status];
    await expect
      .poll(() => orderCardStatuses.slice(initialOrderCardReads))
      .toEqual(expectedStatuses);
    assert.equal(
      new URL(page.url()).pathname,
      `/app/orders/${orderRef}`,
      "verification stays on the same Order Card route",
    );
    assert.deepEqual(telemetry.putReplayOnly, [false, true]);
    assert.equal(
      telemetry.putRequests.length,
      2,
      "verification must not repeat the business mutation",
    );
    assert.equal(
      telemetry.putRequests[1],
      "",
      "replay lookup must be bodyless",
    );
    assert.equal(
      telemetry.putIntentKeys[0],
      telemetry.putIntentKeys[1],
      "replay must reuse the accepted command key",
    );

    if (status === 503) {
      await page
        .getByText("Не удалось проверить актуальность карточки", {
          exact: true,
        })
        .waitFor();
      await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
      await page.getByRole("heading", { name: "Капучино" }).waitFor();
      assert.equal(
        await page.getByRole("button", { name: "Подтвердить заказ" }).count(),
        1,
      );
    } else {
      await expect(
        page.getByRole("heading", { name: "Иван Петров" }),
      ).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Капучино" })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("button", { name: "Подтвердить заказ" }),
      ).toHaveCount(0);
    }
    await page.close();
  }
}

async function lateMutationCannotRestoreAfterFatalOwnerRead(
  context: BrowserContext,
): Promise<void> {
  for (const fatalStatus of [403, 404] as const) {
    const page = await context.newPage();
    const telemetry = await installCommonMocks(page, {
      holdFirstPut: true,
      initialItem: true,
      orderFailureSequence: [fatalStatus, 503, "divergent-200"],
    });
    const orderCardStatuses: number[] = [];
    page.on("response", (response) => {
      if (
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}` &&
        response.request().method() === "GET"
      ) {
        orderCardStatuses.push(response.status());
      }
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "networkidle",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    const quantity = page.getByRole("textbox", { name: "Количество Капучино" });
    await quantity.fill("3");
    await page.getByRole("button", { name: "Обновить", exact: true }).click();
    await expect.poll(() => telemetry.putRequests.length).toBe(1);
    telemetry.armOrderFailure();
    await page
      .getByRole("button", { name: "Проверить результат команды" })
      .click();
    await page
      .getByText(
        "Результат команды найден, но текущее состояние заказа проверить не удалось",
      )
      .waitFor();
    if (fatalStatus === 403)
      await page
        .locator("#route-content")
        .getByText("Недостаточно прав")
        .waitFor();
    else await page.getByRole("heading", { name: "Заказ не найден" }).waitFor();
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("heading", { name: "Капучино" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: "Подтвердить заказ" }).count(),
      0,
    );
    assert.deepEqual(telemetry.putReplayOnly, [false, true]);

    const latePutResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}/items/itm_01ARZ3NDEKTSV4RRFFQ69G5FAV` &&
        response.request().method() === "PUT" &&
        response.request().headers()["idempotency-replay-only"] !== "true",
    );
    telemetry.releaseFirstPut();
    assert.equal((await latePutResponse).status(), 200);
    await page.waitForTimeout(50);
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
      "late successful PUT cannot clear the fatal owner-read error",
    );
    assert.equal(
      await page.getByRole("heading", { name: "Капучино" }).count(),
      0,
    );
    assert.equal(
      telemetry.putRequests.length,
      2,
      "the recovery lookup does not repeat the business mutation",
    );

    // Keep one SPA document and QueryClient across refetch failures and explicit recovery.
    await page.evaluate((href) => {
      window.history.pushState(window.history.state, "", href);
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    }, "/app/customers");
    await page.getByRole("heading", { name: "Клиенты" }).waitFor();
    const unavailableRead = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}` &&
        response.request().method() === "GET" &&
        response.status() === 503,
    );
    await page.goBack({ waitUntil: "networkidle" });
    await unavailableRead;
    if (fatalStatus === 403)
      await page
        .locator("#route-content")
        .getByText("Недостаточно прав")
        .waitFor();
    else await page.getByRole("heading", { name: "Заказ не найден" }).waitFor();
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
      "a later 503 does not release the fatal barrier",
    );
    assert.equal(
      await page.getByRole("button", { name: "Подтвердить заказ" }).count(),
      0,
    );

    await page.evaluate((href) => {
      window.history.pushState(window.history.state, "", href);
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    }, "/app/customers");
    await page.getByRole("heading", { name: "Клиенты" }).waitFor();
    const divergentRead = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}` &&
        response.request().method() === "GET" &&
        response.status() === 200,
    );
    await page.goBack({ waitUntil: "networkidle" });
    const divergentCard = (await (await divergentRead).json()) as {
      projectionVersion: string;
      status: string;
    };
    assert.equal(divergentCard.projectionVersion, "2");
    assert.equal(divergentCard.status, "Confirmed");
    if (fatalStatus === 403)
      await page
        .locator("#route-content")
        .getByText("Недостаточно прав")
        .waitFor();
    else await page.getByRole("heading", { name: "Заказ не найден" }).waitFor();
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
      "a divergent equal-projection 200 does not replace the fatal read error",
    );
    assert.equal(
      await page.getByRole("heading", { name: "Капучино" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: "Подтвердить заказ" }).count(),
      0,
    );

    await page.evaluate((href) => {
      window.history.pushState(window.history.state, "", href);
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    }, "/app/customers");
    await page.getByRole("heading", { name: "Клиенты" }).waitFor();
    const successfulRead = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}` &&
        response.request().method() === "GET" &&
        response.status() === 200,
    );
    await page.goBack({ waitUntil: "networkidle" });
    const freshCard = (await (await successfulRead).json()) as {
      projectionVersion: string;
      status: string;
    };
    assert.equal(freshCard.projectionVersion, "3");
    assert.equal(freshCard.status, "Draft");
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    assert.deepEqual(telemetry.putReplayOnly, [false, true]);
    assert.deepEqual(orderCardStatuses.slice(-4), [fatalStatus, 503, 200, 200]);
    await page.close();
  }
}

async function explicitLogoutClearsRecovery(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, { abortFirstDraft: true });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`, {
    waitUntil: "networkidle",
  });
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText("Исход команды неизвестен").waitFor();
  await page.getByRole("button", { name: "Выйти" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Выйти из операторской платформы?",
  });
  await dialog.getByText("Есть незавершённые команды").waitFor();
  await dialog.getByRole("button", { name: "Завершить сессию" }).click();
  await page.getByText("Требуется вход").waitFor();
  assert.deepEqual(telemetry.logoutRequests, ["POST"]);
  assert.equal(telemetry.correlationFailures.length, 0);
  assert.equal(
    await page.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  assert.equal(
    await page.getByRole("heading", { name: "Новый заказ" }).count(),
    0,
  );
  await page.close();
}

async function expiredSessionHidesPrivateRoutes(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { expiredSession: true });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await page.getByText("Требуется вход").waitFor();
  assert.equal(await page.getByRole("heading", { name: "Клиенты" }).count(), 0);
  await page.close();
}

async function actorChangeClearsCustomerFormAfterPeriodicSessionCheck(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await page.clock.install();
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Новый клиент" }).click();
  const customerDialog = page.getByRole("dialog", { name: "Новый клиент" });
  await customerDialog
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Иван Петров");
  await customerDialog
    .getByRole("textbox", { name: "Телефон", exact: true })
    .fill("+79999994567");
  await customerDialog
    .getByRole("textbox", { name: "Email", exact: true })
    .fill("ivan@example.test");
  telemetry.switchActor();
  const switchedSession = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/auth/session",
  );
  await page.clock.fastForward(31_000);
  await switchedSession;
  await page.getByText("operator-2").waitFor();
  await customerDialog.waitFor({ state: "detached" });
  assert.equal(
    await page.getByRole("textbox", { name: "Имя", exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("textbox", { name: "Телефон", exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("textbox", { name: "Email", exact: true }).count(),
    0,
  );
  await page.close();
}

async function unavailableSessionHidesPrivateRoutes(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { sessionUnavailable: true });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await page.getByText("Не удалось проверить сессию").waitFor();
  assert.equal(await page.getByText("Session service unavailable").count(), 0);
  assert.equal(await page.getByText("AUTHORIZATION_UNAVAILABLE").count(), 0);
  assert.equal(await page.getByText(/Correlation ID/iu).count(), 0);
  const retry = page.getByRole("button", { name: "Повторить проверку" });
  await retry.waitFor();
  assert.equal(
    await page
      .getByRole("link", { name: "Войти через защищённый контур" })
      .count(),
    0,
  );
  assert.equal(await page.getByRole("heading", { name: "Клиенты" }).count(), 0);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const size = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    assert.ok(
      size.scroll <= size.client + 1,
      `${width}px auth-unavailable overflow: ${JSON.stringify(size)}`,
    );
    const retryBox = await retry.boundingBox();
    assert.ok(
      retryBox && retryBox.height >= 44,
      `${width}px auth retry target must be at least 44px high`,
    );
    await capture(page, `auth-unavailable-${width}.png`);
  }
  const violations = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.violations.filter((item) =>
      ["serious", "critical"].includes(item.impact ?? ""),
    ),
    [],
  );
  await retry.click();
  await page.getByText("Не удалось проверить сессию").waitFor();
  await page.close();
}

async function forbiddenResourceKeepsSessionAndShowsRightsError(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { forbiddenCustomers: true });
  await page.goto(`${origin}/app/customers?q=иван`, {
    waitUntil: "networkidle",
  });
  await page.getByText("Недостаточно прав").waitFor();
  await page.getByText("СЕССИЯ АКТИВНА").waitFor();
  assert.equal(await page.getByText("Actor cannot read customers").count(), 0);
  assert.equal(await page.getByText("AUTHORIZATION_FORBIDDEN").count(), 0);
  assert.equal(await page.getByText(/Correlation ID/iu).count(), 0);
  assert.equal(await page.getByText("Требуется вход").count(), 0);
  assert.equal(
    await page.getByRole("button", { name: "Обновить данные" }).count(),
    0,
  );
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const size = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    assert.ok(
      size.scroll <= size.client + 1,
      `${width}px forbidden overflow: ${JSON.stringify(size)}`,
    );
    await capture(page, `customers-forbidden-${width}.png`);
  }
  const violations = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(
    violations.violations.filter((item) =>
      ["serious", "critical"].includes(item.impact ?? ""),
    ),
    [],
  );
  await page.close();
}

async function cachedCustomersAreHiddenAfterForbiddenRefetch(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await page.clock.install();
  const telemetry = await installCommonMocks(page, {
    customerNextCursor: true,
    customerRefetchFailureSequence: { query: "иван", statuses: [403, 503] },
  });
  const customerStatuses: number[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (
      url.pathname === "/api/client-v1/customers" &&
      url.searchParams.get("query") === "иван"
    )
      customerStatuses.push(response.status());
  });
  await page.goto(`${origin}/app/customers?q=иван`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByText("+799••••4567").waitFor();
  await page.getByRole("row", { name: /Иван Петров/u }).waitFor();
  await page.getByRole("button", { name: "Следующая страница" }).waitFor();
  const baselineReads = customerStatuses.length;

  const pushOrderRoute = async (): Promise<void> => {
    await page.evaluate((href) => {
      window.history.pushState(window.history.state, "", href);
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    }, `/app/orders/${orderRef}`);
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  };
  const backToCustomerWithStatus = async (
    status: 200 | 403 | 503,
  ): Promise<void> => {
    const response = page.waitForResponse((candidate) => {
      const url = new URL(candidate.url());
      return (
        url.pathname === "/api/client-v1/customers" &&
        url.searchParams.get("query") === "иван" &&
        candidate.status() === status
      );
    });
    await page.goBack({ waitUntil: "domcontentloaded" });
    await response;
  };
  const assertCustomerSearchHidden = async (): Promise<void> => {
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
      `cached customer remained visible; GET statuses=${JSON.stringify(customerStatuses.slice(baselineReads))}`,
    );
    assert.equal(await page.getByText("+799••••4567").count(), 0);
    assert.equal(await page.getByText(customerRef).count(), 0);
    assert.equal(
      await page.getByRole("row", { name: /Иван Петров/u }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: "Следующая страница" }).count(),
      0,
    );
  };

  telemetry.armCustomerFailure();
  await pushOrderRoute();
  await page.clock.fastForward(31_000);
  await backToCustomerWithStatus(403);
  await page.getByText("Недостаточно прав").waitFor();
  await assertCustomerSearchHidden();

  await pushOrderRoute();
  await backToCustomerWithStatus(503);
  await page.clock.fastForward(500);
  await page.waitForTimeout(50);
  await assertCustomerSearchHidden();
  telemetry.clearSearchFailures();

  await pushOrderRoute();
  await backToCustomerWithStatus(200);
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByText("+799••••4567").waitFor();
  await page.getByText(customerRef).waitFor();
  await page.getByRole("row", { name: /Иван Петров/u }).waitFor();
  await page.getByRole("button", { name: "Следующая страница" }).waitFor();

  await page.clock.fastForward(31_000);
  telemetry.armCustomerFailure();
  await pushOrderRoute();
  const firstUnavailable = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/client-v1/customers" &&
      new URL(response.url()).searchParams.get("query") === "иван" &&
      response.status() === 503,
  );
  await page.goBack({ waitUntil: "domcontentloaded" });
  await firstUnavailable;
  const retryUnavailable = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/client-v1/customers" &&
      new URL(response.url()).searchParams.get("query") === "иван" &&
      response.status() === 503,
  );
  await page.clock.fastForward(500);
  await retryUnavailable;
  await page.getByText("Сервис временно недоступен").waitFor();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByText("+799••••4567").waitFor();
  await page.getByRole("row", { name: /Иван Петров/u }).waitFor();
  await page.getByRole("button", { name: "Следующая страница" }).waitFor();
  assert.deepEqual(
    customerStatuses.slice(baselineReads),
    [403, 503, 200, 503, 503],
  );
  assert.equal(
    await page.getByRole("button", { name: "Обновить данные" }).count(),
    1,
    "ordinary 503 retains its explicit retry",
  );
  await page.close();
}

async function customersRegistryAndDetails(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const requests: URL[] = [];
  await installCommonMocks(page, {});
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.startsWith("/api/client-v1/"))
      requests.push(url);
  });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
  assert.equal(await page.getByText("Контакты / 01").count(), 1);
  assert.equal(
    await page
      .getByText("Контакты, история и новый заказ без лишних переходов.")
      .count(),
    1,
  );
  await page.getByRole("button", { name: "Новый клиент" }).waitFor();
  const search = page.getByRole("textbox", { name: "Поиск клиента" });
  assert.equal(
    await search.getAttribute("placeholder"),
    "Имя, телефон или email",
  );
  assert.equal(await page.getByText("Найти", { exact: true }).count(), 0);
  assert.equal(
    await page.getByText("Ctrl K", { exact: true }).count(),
    2,
    "Ctrl K is expected both in the shell hint and in the registry search",
  );
  const headers = page.locator(".entity-registry thead th");
  assert.equal(await headers.count(), 7);
  assert.deepEqual(await headers.allTextContents(), [
    "Клиент",
    "Телефон",
    "Email",
    "Заказы",
    "Сумма заказов",
    "Последний заказ",
    "",
  ]);
  assert.equal(await page.getByText("1 клиентов · демоданные").count(), 1);
  assert.equal(await page.getByText("Все изменения локальные").count(), 1);
  const defaultViewport = page.viewportSize() ?? { width: 1280, height: 900 };
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture(page, "customers-registry-1440.png");
  const wideCustomers = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(
    wideCustomers.scrollWidth <= wideCustomers.clientWidth + 1,
    `customers page expands at 1440px: ${JSON.stringify(wideCustomers)}`,
  );
  await page.setViewportSize({ width: 800, height: 900 });
  const narrowCustomers = await page.evaluate(() => {
    const tableScroll = document.querySelector(".customers-table-scroll");
    return {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      tableClientWidth: tableScroll?.clientWidth ?? 0,
      tableScrollWidth: tableScroll?.scrollWidth ?? 0,
    };
  });
  assert.ok(
    narrowCustomers.scrollWidth <= narrowCustomers.clientWidth + 1,
    `customers page expands at 800px: ${JSON.stringify(narrowCustomers)}`,
  );
  assert.ok(
    narrowCustomers.tableScrollWidth > narrowCustomers.tableClientWidth,
    `customers table must scroll inside at 800px: ${JSON.stringify(narrowCustomers)}`,
  );
  await capture(page, "customers-registry-800.png");
  await page.setViewportSize(defaultViewport);
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  assert.equal(await page.getByText("+799••••4567").count(), 1);
  await page.getByText(customerRef, { exact: true }).waitFor();
  await page.getByText("28.09.26").waitFor();
  await page.getByText("1 500,00 ₽").waitFor();
  const statsRequests = requests.filter(
    (url) => url.pathname === "/api/client-v1/orders/customer-stats",
  );
  assert.equal(
    statsRequests.length,
    1,
    `customer-stats must be one batch call: ${JSON.stringify(statsRequests.map((url) => url.search))}`,
  );
  assert.deepEqual(statsRequests[0]?.searchParams.getAll("customerRef"), [
    customerRef,
  ]);
  assert.equal(
    requests.filter((url) => url.pathname === "/api/client-v1/orders").length,
    0,
    "closed customer row must not pull order history",
  );
  assert.equal(
    await page.getByRole("button", { name: /История заказов/u }).count(),
    0,
    "row expansion must not be a separate chevron button",
  );
  const row = page.getByRole("row", { name: /Иван Петров/u });
  assert.equal(await row.getAttribute("tabindex"), "0");
  assert.equal(await row.getAttribute("aria-expanded"), "false");
  await row.click();
  await page.getByText("История и суммы — тестовые данные.").waitFor();
  const historyRequests = requests.filter(
    (url) => url.pathname === "/api/client-v1/orders",
  );
  assert.equal(historyRequests.length, 1);
  assert.equal(
    historyRequests[0]?.searchParams.get("customerRef"),
    customerRef,
  );
  assert.equal(historyRequests[0]?.searchParams.get("limit"), "50");
  assert.equal(historyRequests[0]?.searchParams.get("status"), null);
  await page.locator(".inline-detail .detail-layout").waitFor();
  await page.locator(".inline-detail .bigmoney").waitFor();
  await page.getByRole("button", { name: "Карточка" }).waitFor();
  await page.getByText(`№ ${orderRef} →`).waitFor();
  assert.equal(await page.getByText("Черновик", { exact: true }).count(), 1);
  assert.equal(await page.getByText("Подтверждён", { exact: true }).count(), 1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await capture(page, "customers-detail-1440.png");
  await page.setViewportSize({ width: 800, height: 900 });
  await capture(page, "customers-detail-800.png");
  await page.setViewportSize(defaultViewport);
  await page.getByRole("button", { name: "Новый заказ" }).click();
  await page
    .getByRole("heading", { name: "Новый заказ", exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/orders/new");
  assert.equal(
    new URL(page.url()).searchParams.get("customerRef"),
    customerRef,
  );
  await page.close();
}

async function customersEmptySearchAndCreateConflict(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const requests: URL[] = [];
  const createResponses: number[] = [];
  await installCommonMocks(page, {
    customerCreateConflict: "phone",
    customersEmpty: true,
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin) return;
    requests.push(url);
    if (
      url.pathname === "/api/client-v1/customers" &&
      request.method() === "POST"
    )
      createResponses.push(1);
  });
  await page.goto(`${origin}/app/customers?q=я`, { waitUntil: "networkidle" });
  await page.getByText("Введите не менее двух символов").waitFor();
  await page.getByText("Клиенты не найдены").waitFor();
  await page.getByText("Измените запрос или создайте клиента.").waitFor();
  assert.equal(
    requests.some(
      (url) =>
        url.pathname === "/api/client-v1/customers" &&
        url.searchParams.get("query") === "я",
    ),
    false,
    "short query must not reach the server",
  );
  assert.equal(
    await page.getByRole("button", { name: "Обновить данные" }).count(),
    0,
  );

  await page.getByRole("button", { name: "Новый клиент" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый клиент" });
  await dialog
    .getByRole("textbox", { name: "Имя", exact: true })
    .fill("Новый клиент");
  const phone = dialog.getByRole("textbox", { name: "Телефон", exact: true });
  await phone.fill("+79999994567");
  await dialog.getByRole("button", { name: "Создать" }).click();
  await dialog.getByText("Телефон уже зарегистрирован").waitFor();
  await dialog.getByText("Клиент не создан").waitFor();
  await page.waitForTimeout(200);
  assert.equal(createResponses.length, 1, "conflict must not duplicate POST");
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await phone.inputValue(), "+79999994567");
  assert.equal(await page.getByText("CUSTOMER_PHONE_CONFLICT").count(), 0);
  assert.equal(await dialog.getByText("Клиент не создан").count(), 1);
  await page.close();
}

async function customersStatsUnavailable(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const statsRequests: URL[] = [];
  await installCommonMocks(page, { customerStatsUnavailable: true });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === origin &&
      url.pathname === "/api/client-v1/orders/customer-stats"
    )
      statsRequests.push(url);
  });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  const row = page.getByRole("row", { name: /Иван Петров/u });
  await row.waitFor();
  await page
    .getByText("Сводные данные по заказам временно недоступны.")
    .waitFor();
  const cells = await row.locator("td").allTextContents();
  assert.deepEqual(
    cells.slice(3, 6),
    ["—", "—", "—"],
    `aggregate cells must fall back to dashes: ${JSON.stringify(cells)}`,
  );
  const initialStatsRequests = statsRequests.length;
  assert.ok(initialStatsRequests >= 1, "customer-stats must be requested");
  await page.getByRole("button", { name: "Повторить" }).click();
  await page.waitForTimeout(300);
  assert.ok(
    statsRequests.length > initialStatsRequests,
    `retry must refetch customer aggregates: ${initialStatsRequests} -> ${statsRequests.length}`,
  );
  await page.close();
}

async function customersShortQueryTypedHint(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const requests: URL[] = [];
  await installCommonMocks(page, {});
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.startsWith("/api/client-v1/"))
      requests.push(url);
  });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
  const search = page.getByRole("textbox", { name: "Поиск клиента" });
  await search.click();
  await search.pressSequentially("я", { delay: 40 });
  // PRD §3.3: 1 символ в поле — подсказка, запроса нет, общий список.
  await page
    .getByText("Введите не менее двух символов")
    .waitFor({ timeout: 5_000 });
  await page.getByText("Показываем общий список клиентов.").waitFor();
  assert.equal(await search.inputValue(), "я");
  assert.equal(await page.getByText("Иван Петров").count(), 1);
  assert.equal(
    requests.some(
      (url) =>
        url.pathname === "/api/client-v1/customers" &&
        url.searchParams.get("query") === "я",
    ),
    false,
    "1-char query must not reach the server",
  );
  // Второй символ уходит на сервер и убирает подсказку.
  await search.pressSequentially("я", { delay: 40 });
  await page
    .getByText("Введите не менее двух символов")
    .waitFor({ state: "hidden", timeout: 5_000 });
  assert.equal(await search.inputValue(), "яя");
  await expect
    .poll(
      () =>
        requests.some(
          (url) =>
            url.pathname === "/api/client-v1/customers" &&
            url.searchParams.get("query") === "яя",
        ),
      { timeout: 5_000 },
    )
    .toBe(true);
  await page.close();
}

async function cachedCatalogRefetchKeepsAccessAndAvailabilitySeparate(
  context: BrowserContext,
): Promise<void> {
  for (const status of [403, 503] as const) {
    const page = await context.newPage();
    await page.clock.install();
    const telemetry = await installCommonMocks(page, {
      catalogNextCursor: true,
      ...(status === 403
        ? {
            catalogRefetchFailureSequence: {
              query: "капучино",
              statuses: [403, 503],
            },
          }
        : { catalogRefetchFailure: { query: "капучино", status } }),
    });
    await page.goto(`${origin}/app/catalog?orderRef=${orderRef}&q=капучино`, {
      waitUntil: "networkidle",
    });
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    await page
      .getByRole("textbox", { name: "Количество для Капучино" })
      .waitFor();
    await page.getByRole("combobox", { name: "Помол для Капучино" }).waitFor();
    await page.getByRole("button", { name: "Добавить" }).waitFor();
    await page.getByRole("button", { name: "Следующая страница" }).waitFor();

    // SPA-переход сохраняет один QueryClient: обычный UI Link перезагружает документ.
    await page.evaluate((href) => {
      window.history.pushState(window.history.state, "", href);
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    }, `/app/orders/${orderRef}`);
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await page.getByRole("link", { name: "Открыть каталог" }).waitFor();
    await page.getByText("operator-1").waitFor();
    telemetry.armCatalogFailure();
    await page.clock.fastForward(31_000);

    const catalogStatuses: number[] = [];
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (
        url.pathname === "/api/client-v1/catalog/products" &&
        url.searchParams.get("query") === "капучино"
      )
        catalogStatuses.push(response.status());
    });
    const firstFailure = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          "/api/client-v1/catalog/products" &&
        new URL(response.url()).searchParams.get("query") === "капучино" &&
        response.status() === status,
    );
    const catalogRefetch = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return (
        url.pathname === "/api/client-v1/catalog/products" &&
        url.searchParams.get("query") === "капучино"
      );
    });
    await page.goBack({ waitUntil: "domcontentloaded" });
    await catalogRefetch;
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    await page
      .getByRole("textbox", { name: "Количество для Капучино" })
      .waitFor();
    await page.getByRole("combobox", { name: "Помол для Капучино" }).waitFor();
    await page.getByRole("button", { name: "Добавить" }).waitFor();
    await page.getByRole("button", { name: "Следующая страница" }).waitFor();
    assert.deepEqual(
      catalogStatuses,
      [],
      "the armed refetch stays pending while cached product fields are verified",
    );
    telemetry.releaseCatalogRefetch();
    await firstFailure;
    if (status === 503) {
      const retryFailure = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            "/api/client-v1/catalog/products" &&
          new URL(response.url()).searchParams.get("query") === "капучино" &&
          response.status() === 503,
      );
      await page.clock.fastForward(500);
      await retryFailure;
    }
    await page
      .getByText(
        status === 403 ? "Недостаточно прав" : "Сервис временно недоступен",
      )
      .waitFor();
    await page.getByText("operator-1").waitFor();
    assert.deepEqual(catalogStatuses, status === 403 ? [403] : [503, 503]);
    assert.equal(
      await page.getByRole("textbox", { name: "Название товара" }).inputValue(),
      "капучино",
    );
    if (status === 403) {
      assert.equal(
        await page.getByRole("heading", { name: "Капучино" }).count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("textbox", { name: "Количество для Капучино" })
          .count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("combobox", { name: "Помол для Капучино" })
          .count(),
        0,
      );
      assert.equal(
        await page.getByRole("button", { name: "Добавить" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("button", { name: "Следующая страница" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("button", { name: "Обновить данные" }).count(),
        0,
      );
      assert.deepEqual(catalogStatuses, [403]);

      await page.evaluate((href) => {
        window.history.pushState(window.history.state, "", href);
        window.dispatchEvent(
          new PopStateEvent("popstate", { state: window.history.state }),
        );
      }, `/app/orders/${orderRef}`);
      await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
      const unavailableAfterForbidden = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            "/api/client-v1/catalog/products" &&
          new URL(response.url()).searchParams.get("query") === "капучино" &&
          response.status() === 503,
      );
      await page.goBack({ waitUntil: "domcontentloaded" });
      await unavailableAfterForbidden;
      await page.clock.fastForward(500);
      await page.waitForTimeout(50);
      assert.equal(
        await page.getByRole("heading", { name: "Капучино" }).count(),
        0,
        `403 remains sticky after a later 503; GET statuses=${JSON.stringify(catalogStatuses)}`,
      );
      assert.equal(
        await page
          .getByRole("textbox", { name: "Количество для Капучино" })
          .count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("combobox", { name: "Помол для Капучино" })
          .count(),
        0,
      );
      assert.equal(
        await page.getByRole("button", { name: "Добавить" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("button", { name: "Следующая страница" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("button", { name: "Обновить данные" }).count(),
        0,
      );
      telemetry.clearSearchFailures();

      await page.evaluate((href) => {
        window.history.pushState(window.history.state, "", href);
        window.dispatchEvent(
          new PopStateEvent("popstate", { state: window.history.state }),
        );
      }, `/app/orders/${orderRef}`);
      await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
      const successfulCatalogRead = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            "/api/client-v1/catalog/products" &&
          new URL(response.url()).searchParams.get("query") === "капучино" &&
          response.status() === 200,
      );
      await page.goBack({ waitUntil: "domcontentloaded" });
      await successfulCatalogRead;
      await page.getByRole("heading", { name: "Капучино" }).waitFor();
      await page
        .getByRole("textbox", { name: "Количество для Капучино" })
        .waitFor();
      await page
        .getByRole("combobox", { name: "Помол для Капучино" })
        .waitFor();
      await page.getByRole("button", { name: "Добавить" }).waitFor();
      await page.getByRole("button", { name: "Следующая страница" }).waitFor();
      assert.deepEqual(catalogStatuses, [403, 503, 200]);
    } else {
      await page.getByRole("heading", { name: "Капучино" }).waitFor();
      assert.equal(
        await page
          .getByRole("textbox", { name: "Количество для Капучино" })
          .count(),
        1,
      );
      assert.equal(
        await page
          .getByRole("combobox", { name: "Помол для Капучино" })
          .count(),
        1,
      );
      assert.equal(
        await page.getByRole("button", { name: "Добавить" }).count(),
        1,
      );
      assert.equal(
        await page.getByRole("button", { name: "Следующая страница" }).count(),
        1,
      );
    }
    await page.close();
  }
}

async function unavailableDependenciesPreserveOperatorContext(
  context: BrowserContext,
): Promise<void> {
  const customersPage = await context.newPage();
  await installCommonMocks(customersPage, { customersUnavailable: true });
  await customersPage.goto(`${origin}/app/customers?q=иван`, {
    waitUntil: "networkidle",
  });
  await customersPage.getByText("Сервис временно недоступен").waitFor();
  assert.equal(
    await customersPage
      .getByRole("textbox", { name: "Поиск клиента" })
      .inputValue(),
    "иван",
  );
  await customersPage
    .getByRole("button", { name: "Обновить данные" })
    .waitFor();
  await customersPage.close();

  const catalogPage = await context.newPage();
  const catalog = await installCommonMocks(catalogPage, {
    catalogRefetchFailure: { query: "капучино", status: 503 },
  });
  const catalogReads: Array<{
    query: string | null;
    availability: string | null;
    status: number;
  }> = [];
  catalogPage.on("response", (response) => {
    const url = new URL(response.url());
    if (
      url.pathname === "/api/client-v1/catalog/products" &&
      response.request().method() === "GET"
    ) {
      catalogReads.push({
        query: url.searchParams.get("query"),
        availability: url.searchParams.get("availability"),
        status: response.status(),
      });
    }
  });
  catalog.armCatalogFailure();
  catalog.releaseCatalogRefetch();
  await catalogPage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  await catalogPage.getByText("Сервис временно недоступен").waitFor();
  assert.equal(
    await catalogPage
      .getByRole("textbox", { name: "Название товара" })
      .inputValue(),
    "капучино",
  );
  assert.equal(
    await catalogPage.getByRole("button", { name: "Обновить данные" }).count(),
    1,
  );
  assert.equal(
    await catalogPage.getByRole("heading", { name: "Капучино" }).count(),
    0,
  );
  assert.deepEqual(catalogReads, [
    { query: "капучино", availability: "Available", status: 503 },
    { query: "капучино", availability: "Available", status: 503 },
  ]);

  catalog.clearSearchFailures();
  const recoveredCatalog = catalogPage.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/client-v1/catalog/products" &&
      response.request().method() === "GET" &&
      url.searchParams.get("query") === "капучино" &&
      url.searchParams.get("availability") === "Available" &&
      response.status() === 200
    );
  });
  await catalogPage.getByRole("button", { name: "Обновить данные" }).click();
  await recoveredCatalog;
  await catalogPage.getByRole("heading", { name: "Капучино" }).waitFor();
  await catalogPage
    .getByRole("textbox", { name: "Количество для Капучино" })
    .waitFor();
  await catalogPage
    .getByRole("combobox", { name: "Помол для Капучино" })
    .waitFor();
  await catalogPage.getByRole("button", { name: "Добавить" }).waitFor();
  assert.deepEqual(catalogReads, [
    { query: "капучино", availability: "Available", status: 503 },
    { query: "капучино", availability: "Available", status: 503 },
    { query: "капучино", availability: "Available", status: 200 },
  ]);
  const recoveredUrl = new URL(catalogPage.url());
  assert.equal(recoveredUrl.pathname, "/app/catalog");
  assert.equal(recoveredUrl.searchParams.get("orderRef"), orderRef);
  assert.equal(recoveredUrl.searchParams.get("q"), "капучино");
  assert.equal(recoveredUrl.searchParams.has("availability"), false);
  assert.equal(catalog.quoteRequests.length, 0);
  assert.equal(catalog.putRequests.length, 0);
  await catalogPage.close();

  const pricingPage = await context.newPage();
  await installCommonMocks(pricingPage, { pricingUnavailable: true });
  await pricingPage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  const quantity = pricingPage.getByRole("textbox", {
    name: "Количество для Капучино",
  });
  await quantity.fill("2");
  await pricingPage.getByRole("button", { name: "Добавить" }).click();
  await pricingPage.getByText("Сервис временно недоступен").waitFor();
  assert.equal(await quantity.inputValue(), "2");
  await pricingPage.close();
}

async function aromaBlockedAndUnknownOutcomeUseOwnerActions(
  context: BrowserContext,
): Promise<void> {
  const unknownPage = await context.newPage();
  await installCommonMocks(unknownPage, { aromaScenario: "UnknownOutcome" });
  await unknownPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await unknownPage.getByText("Результат неизвестен").waitFor();
  await unknownPage.getByText("Исход AROMA неизвестен").waitFor();
  await unknownPage
    .getByRole("button", { name: "Проверить состояние" })
    .waitFor();
  assert.equal(
    await unknownPage
      .getByRole("button", { name: "Запросить сверку AROMA" })
      .count(),
    0,
  );
  await unknownPage.close();

  const blockedPage = await context.newPage();
  await installCommonMocks(blockedPage, {
    aromaBlocker: "AROMA_QUANTITY_NOT_SUPPORTED",
    aromaScenario: "Blocked",
  });
  await blockedPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await blockedPage.getByText("Заблокировано").waitFor();
  await blockedPage
    .getByText("Количество нельзя безопасно передать в AROMA")
    .waitFor();
  assert.equal(
    await blockedPage
      .getByRole("button", { name: "Запросить сверку AROMA" })
      .count(),
    0,
  );
  await blockedPage.close();
}

async function grindSelectionFlows(context: BrowserContext): Promise<void> {
  const selectedPage = await context.newPage();
  const selected = await installCommonMocks(selectedPage);
  await selectedPage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  await selectedPage
    .getByRole("combobox", { name: "Помол для Капучино" })
    .selectOption(grindHash);
  await selectedPage.getByRole("button", { name: "Добавить" }).click();
  await selectedPage.getByText("Товар добавлен").waitFor();
  assert.equal(
    JSON.parse(selected.quoteRequests[0] ?? "{}").lines[0].sourceGrindKeyHash,
    grindHash,
  );
  assert.equal(
    JSON.parse(selected.putRequests[0] ?? "{}").sourceGrindKeyHash,
    grindHash,
  );
  await selectedPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await selectedPage.getByText("Помол: Мелкий помол").waitFor();
  await selectedPage.close();

  const unselectedPage = await context.newPage();
  const unselected = await installCommonMocks(unselectedPage);
  await unselectedPage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  assert.equal(
    await unselectedPage
      .getByRole("combobox", { name: "Помол для Капучино" })
      .inputValue(),
    "",
  );
  await unselectedPage.getByRole("button", { name: "Добавить" }).click();
  await unselectedPage.getByText("Товар добавлен").waitFor();
  assert.equal(
    "sourceGrindKeyHash" in
      JSON.parse(unselected.quoteRequests[0] ?? "{}").lines[0],
    false,
  );
  assert.equal(
    "sourceGrindKeyHash" in JSON.parse(unselected.putRequests[0] ?? "{}"),
    false,
  );
  await unselectedPage.close();

  const refreshedPage = await context.newPage();
  const refreshed = await installCommonMocks(refreshedPage, {
    grindSelectionRefresh: true,
  });
  await refreshedPage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  const grindSelect = refreshedPage.getByRole("combobox", {
    name: "Помол для Капучино",
  });
  await grindSelect.selectOption(grindHash);
  const searchFor = async (query: string): Promise<void> => {
    const response = refreshedPage.waitForResponse((candidate) => {
      const url = new URL(candidate.url());
      return (
        url.pathname === "/api/client-v1/catalog/products" &&
        url.searchParams.get("query") === query
      );
    });
    await refreshedPage
      .getByRole("textbox", { name: "Название товара" })
      .fill(query);
    await refreshedPage.getByRole("button", { name: "Найти" }).click();
    await response;
  };
  await searchFor("кофе");
  const unavailableOption = refreshedPage.getByRole("option", {
    name: "Выбранный помол недоступен",
  });
  await unavailableOption.waitFor({ state: "attached" });
  assert.equal(await grindSelect.inputValue(), grindHash);
  assert.notEqual(await unavailableOption.getAttribute("disabled"), null);
  await grindSelect.selectOption("");
  await grindSelect.waitFor({ state: "detached" });
  assert.equal(
    await grindSelect.count(),
    0,
    "явное отсутствие выбора должно сбрасывать устаревший hash",
  );
  const clearedQuoteResponse = refreshedPage.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-v1/pricing/quotes") &&
      response.request().method() === "POST",
  );
  const clearedPutResponse = refreshedPage.waitForResponse(
    (response) =>
      /\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
        new URL(response.url()).pathname,
      ) && response.request().method() === "PUT",
  );
  await refreshedPage.getByRole("button", { name: "Добавить" }).click();
  await Promise.all([clearedQuoteResponse, clearedPutResponse]);
  assert.equal(
    "sourceGrindKeyHash" in
      JSON.parse(refreshed.quoteRequests[0] ?? "{}").lines[0],
    false,
  );
  assert.equal(
    "sourceGrindKeyHash" in JSON.parse(refreshed.putRequests[0] ?? "{}"),
    false,
  );
  await searchFor("кофе b");
  await grindSelect.selectOption(replacementGrindHash);
  const replacementQuoteResponse = refreshedPage.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-v1/pricing/quotes") &&
      response.request().method() === "POST",
  );
  const replacementPutResponse = refreshedPage.waitForResponse(
    (response) =>
      /\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
        new URL(response.url()).pathname,
      ) && response.request().method() === "PUT",
  );
  await refreshedPage.getByRole("button", { name: "Добавить" }).click();
  await Promise.all([replacementQuoteResponse, replacementPutResponse]);
  assert.equal(
    JSON.parse(refreshed.quoteRequests[1] ?? "{}").lines[0].sourceGrindKeyHash,
    replacementGrindHash,
  );
  assert.equal(
    JSON.parse(refreshed.putRequests[1] ?? "{}").sourceGrindKeyHash,
    replacementGrindHash,
  );
  await refreshedPage.close();

  const unavailablePage = await context.newPage();
  const unavailable = await installCommonMocks(unavailablePage, {
    staleGrind: true,
  });
  await unavailablePage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  await unavailablePage
    .getByRole("combobox", { name: "Помол для Капучино" })
    .selectOption(grindHash);
  await unavailablePage.getByRole("button", { name: "Добавить" }).click();
  await unavailablePage
    .getByText("Помол недоступен", { exact: true })
    .waitFor();
  assert.equal(unavailable.quoteRequests.length, 1);
  assert.equal(
    JSON.parse(unavailable.quoteRequests[0] ?? "{}").lines[0]
      .sourceGrindKeyHash,
    grindHash,
  );
  assert.equal(unavailable.putRequests.length, 0);
  assert.equal(
    await unavailablePage
      .getByRole("region", { name: "Восстановление команд" })
      .count(),
    0,
  );
  assert.equal(
    await unavailablePage.evaluate(
      () =>
        Object.keys(sessionStorage).filter((key) =>
          key.startsWith("coffee-platform:intent:v1:"),
        ).length,
    ),
    0,
  );
  await unavailablePage.close();

  const quantityPage = await context.newPage();
  const quantity = await installCommonMocks(quantityPage, {
    initialItem: true,
    initialItemGrind: true,
  });
  await quantityPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await quantityPage.getByText("Помол: Мелкий помол").waitFor();
  await quantityPage
    .getByRole("textbox", { name: "Количество Капучино" })
    .fill("3");
  const quoteResponse = quantityPage.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-v1/pricing/quotes") &&
      response.request().method() === "POST",
  );
  const putResponse = quantityPage.waitForResponse(
    (response) =>
      /\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
        new URL(response.url()).pathname,
      ) && response.request().method() === "PUT",
  );
  await quantityPage.getByRole("button", { name: "Обновить" }).click();
  await Promise.all([quoteResponse, putResponse]);
  assert.equal(
    JSON.parse(quantity.quoteRequests[0] ?? "{}").lines[0].sourceGrindKeyHash,
    grindHash,
  );
  assert.equal(
    JSON.parse(quantity.putRequests[0] ?? "{}").sourceGrindKeyHash,
    grindHash,
  );
  await quantityPage.close();
}

async function quoteUsesCanonicalQuantity(
  context: BrowserContext,
): Promise<void> {
  for (const [requested, canonical] of [
    ["2.0", "2"],
    ["2.500", "2.5"],
  ] as const) {
    const page = await context.newPage();
    const telemetry = await installCommonMocks(page);
    await page.goto(`${origin}/app/catalog?orderRef=${orderRef}&q=капучино`, {
      waitUntil: "networkidle",
    });
    const quantity = page.getByRole("textbox", {
      name: "Количество для Капучино",
    });
    await quantity.fill(requested);
    const quoteResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/client-v1/pricing/quotes") &&
        response.request().method() === "POST",
    );
    const putResponse = page.waitForResponse(
      (response) =>
        /\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
          new URL(response.url()).pathname,
        ) && response.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "Добавить" }).click();
    const [, putResult] = await Promise.all([quoteResponse, putResponse]);
    const quote = JSON.parse(telemetry.quoteRequests[0] ?? "{}") as {
      lines?: Array<{ quantity?: string }>;
    };
    const put = JSON.parse(telemetry.putRequests[0] ?? "{}") as {
      quantity?: string;
    };
    assert.equal(quote.lines?.[0]?.quantity, requested);
    assert.equal(
      putResult.status(),
      200,
      "the fixture accepts only a PUT matching the selected quote quantity",
    );
    assert.equal(put.quantity, canonical);
    await page.close();
  }

  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, { initialItem: true });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await page
    .getByRole("textbox", { name: "Количество Капучино" })
    .fill("0.010");
  const quoteResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-v1/pricing/quotes") &&
      response.request().method() === "POST",
  );
  const putResponse = page.waitForResponse(
    (response) =>
      /\/api\/client-v1\/orders\/ord_[^/]+\/items\/itm_[^/]+$/u.test(
        new URL(response.url()).pathname,
      ) && response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  const [, putResult] = await Promise.all([quoteResponse, putResponse]);
  const quote = JSON.parse(telemetry.quoteRequests[0] ?? "{}") as {
    lines?: Array<{ quantity?: string }>;
  };
  const put = JSON.parse(telemetry.putRequests[0] ?? "{}") as {
    quantity?: string;
  };
  assert.equal(quote.lines?.[0]?.quantity, "0.010");
  assert.equal(
    putResult.status(),
    200,
    "the fixture accepts only a PUT matching the selected quote quantity",
  );
  assert.equal(put.quantity, "0.01");
  await page.close();
}

async function malformedResponse(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { malformedCustomers: true });
  await page.goto(`${origin}/app/customers?q=иван`, {
    waitUntil: "networkidle",
  });
  await page.getByText(/ответ не прошёл runtime validation/u).waitFor();
  await page.close();
}

async function serverValidationIsAssociated(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { customerValidationError: true });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Новый клиент" }).click();
  const displayName = page.getByRole("textbox", { name: "Имя", exact: true });
  await displayName.fill("Некорректное имя");
  await page
    .getByRole("textbox", { name: "Телефон", exact: true })
    .fill("+79999994567");
  await page.getByRole("button", { name: "Создать" }).click();
  await page.getByText("Исправьте имя клиента").first().waitFor();
  assert.equal(await displayName.getAttribute("aria-invalid"), "true");
  assert.equal(
    await displayName.evaluate((node) => node === document.activeElement),
    true,
  );
  await page.close();
}

async function ordersCatalogFiltersAndCardReturn(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    Reflect.deleteProperty(globalThis, "Temporal");
  });
  await installCommonMocks(page, {
    initialItem: true,
    orderListNextCursor: true,
  });
  const listRequests: URL[] = [];
  const cardRequests: string[] = [];
  const registryPaths: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.includes("order-registry"))
      registryPaths.push(url.pathname);
    if (url.pathname === "/api/client-v1/orders") listRequests.push(url);
    if (
      /^\/api\/client-v1\/orders\/ord_[0-9A-HJKMNP-TV-Z]{26}$/u.test(
        url.pathname,
      )
    )
      cardRequests.push(url.pathname);
  });
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${origin}/app/orders`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Заказы", exact: true }).waitFor();

  // a4: 11 колонок, легенда эталона 4.7 и переключатель режимов.
  const headers = await page
    .locator("table.registry thead th")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.textContent?.trim() ?? ""),
    );
  assert.equal(headers.length, 11);
  assert.equal(headers[0], "Счёт / заказ ↓");
  assert.equal(
    await page
      .getByRole("button", { name: "Список", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    await page
      .getByRole("button", { name: "По счетам", exact: true })
      .getAttribute("aria-disabled"),
    "true",
  );
  await expect(page.getByPlaceholder("Номер заказа")).toBeVisible();
  // a4: в списке нет выдуманной AROMA — поле отсутствует в контракте.
  await expect(page.locator(".registry-row .registry-state-warn")).toHaveCount(
    0,
  );
  await expect(page.locator("table.registry")).not.toContainText(
    "Исход неизвестен",
  );
  for (const text of [
    "Нажмите счёт — откроются заказы. Нажмите заказ — откроются товары.",
    "Поз. / шт. — разные позиции / количество упаковок",
    "Счета, даты, фасовка, суммы и отметки оплаты — демо · оплата: нет API",
  ])
    assert.equal(await page.getByText(text, { exact: true }).count(), 1);

  // «Список» читает реальный GET /api/client-v1/orders; карточка не тянется.
  assert.equal(listRequests.length, 1);
  assert.equal(listRequests[0]?.searchParams.get("limit"), "20");
  assert.equal(listRequests[0]?.searchParams.has("status"), false);
  assert.equal(listRequests[0]?.searchParams.has("sort"), false);
  assert.equal(cardRequests.length, 0, "закрытые строки не тянут карточку");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
    "1440: страница не переполняется по горизонтали",
  );
  await capture(page, "orders-registry-invoices-1440.png");

  // «По счетам» отключён без HTTP до серверной проекции #423.
  const listBeforeInvoiceMode = listRequests.length;
  await page
    .getByRole("button", { name: "По счетам", exact: true })
    .dispatchEvent("click");
  await page
    .getByText("Серверная проекция счетов появится вместе с W2", {
      exact: true,
    })
    .waitFor();
  assert.equal(listRequests.length, listBeforeInvoiceMode);
  assert.equal(cardRequests.length, 0);

  // a1: строка заказа раскрывается до позиций без перехода в карточку.
  await page.getByRole("button", { name: `№ ${orderRef}` }).click();
  await page.getByText("Состав заказа", { exact: true }).first().waitFor();
  await page.getByText("Капучино", { exact: true }).first().waitFor();
  await page.getByRole("link", { name: "Карточка" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/orders");
  // a2: getOrderCard ровно один раз — для открытого заказа.
  await expect.poll(() => cardRequests.length).toBe(1);
  assert.equal(cardRequests[0], `/api/client-v1/orders/${orderRef}`);
  assert.equal(listRequests.length, listBeforeInvoiceMode);

  // a4/P1-2: геометрия эталона 4.7 проверяется computed-стилями.
  const style = (locator: Locator, property: string): Promise<string> =>
    locator.evaluate(
      (node, name) => getComputedStyle(node).getPropertyValue(name),
      property,
    );
  const assertHeight = async (
    locator: Locator,
    expected: number,
  ): Promise<void> => {
    const height = Number.parseFloat(await style(locator, "height"));
    assert.ok(
      Math.abs(height - expected) <= 0.6,
      `высота строки ${height}px не совпадает с эталоном ${expected}px`,
    );
  };
  await assertHeight(page.locator("tr.registry-row").first(), 46.75);
  const composition = page.locator("tr.registry-row td.composition").first();
  assert.equal(await style(composition, "white-space"), "normal");
  assert.equal(await style(composition, "max-width"), "260px");
  const detailCell = page.locator("td.detail-cell").first();
  for (const property of [
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
  ])
    assert.equal(await style(detailCell, property), "0px");
  assert.equal(await style(detailCell, "white-space"), "normal");
  await capture(page, "orders-registry-expanded-invoices-1440.png");
  await page.setViewportSize({ height: 900, width: 800 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
    "800: страница не переполняется по горизонтали",
  );
  await capture(page, "orders-registry-expanded-invoices-800.png");
  await page.setViewportSize({ height: 900, width: 1440 });

  // a3: закрытая строка не тянет карточку повторно.
  await page.getByRole("button", { name: `№ ${orderRef}` }).click();
  await expect(page.locator(".registry-detail")).toHaveCount(0);
  assert.equal(cardRequests.length, 1);

  // Сортировка меняет только направление уже полученной страницы.
  const listBeforeSort = listRequests.length;
  await page.getByRole("button", { name: "Счёт / заказ ↓" }).click();
  await page.getByRole("button", { name: "Счёт / заказ ↑" }).waitFor();
  assert.equal(listRequests.length, listBeforeSort);
  assert.match(
    await page.locator("button.registry-order-toggle").first().innerText(),
    new RegExp(confirmedOrderRef, "u"),
  );

  // Фильтры и поиск уходят в listOrders без курсора.
  await page.getByLabel("Создан по (UTC)").fill("2026-12-31");
  await expect
    .poll(() => listRequests.at(-1)?.searchParams.get("createdTo"))
    .toBe("2027-01-01T00:00:00.000000Z");
  await page.getByRole("button", { name: "Подтверждены", exact: true }).click();
  await expect
    .poll(() => listRequests.at(-1)?.searchParams.get("status"))
    .toBe("Confirmed");
  assert.equal(listRequests.at(-1)?.searchParams.has("cursor"), false);
  await page.getByRole("button", { name: `№ ${confirmedOrderRef}` }).waitFor();
  assert.equal(
    await page.getByRole("button", { name: `№ ${orderRef}` }).count(),
    0,
  );
  await page.getByLabel("Номер заказа").fill(confirmedOrderRef);
  await page.getByRole("button", { name: "Найти" }).click();
  await expect
    .poll(() => listRequests.at(-1)?.searchParams.get("orderRef"))
    .toBe(confirmedOrderRef);
  await page.getByRole("button", { name: "Сбросить фильтры" }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.has("status"))
    .toBe(false);
  assert.equal(new URL(page.url()).searchParams.has("orderRef"), false);
  await page.getByRole("button", { name: `№ ${orderRef}` }).waitFor();

  // Курсор — реальный nextCursor из контракта списка.
  await page.getByRole("button", { name: "Следующая страница" }).click();
  await expect
    .poll(() => listRequests.at(-1)?.searchParams.get("cursor"))
    .toBe("orders-next-page");

  // «Карточка» — единственный переход на отдельный маршрут.
  await page.getByRole("button", { name: `№ ${orderRef}` }).click();
  await page.getByRole("link", { name: "Карточка" }).click();
  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe(`/app/orders/${orderRef}`);

  // Ни один запрос не ушёл на несуществующий order-registry.
  assert.deepEqual(registryPaths, []);

  const forbiddenPage = await context.newPage();
  await installCommonMocks(forbiddenPage, { forbiddenOrders: true });
  await forbiddenPage.goto(`${origin}/app/orders`, {
    waitUntil: "networkidle",
  });
  await forbiddenPage.getByText("Недостаточно прав", { exact: true }).waitFor();
  assert.equal(
    await forbiddenPage.locator("tr.registry-row").count(),
    0,
    "403 не подменяется строками",
  );
  await forbiddenPage.close();
  await page.close();
}

async function ordersListStates(context: BrowserContext): Promise<void> {
  {
    const page = await context.newPage();
    await installCommonMocks(page, { orderListEmpty: true });
    await page.goto(`${origin}/app/orders`, { waitUntil: "networkidle" });
    await page.getByText("Заказов пока нет", { exact: true }).waitFor();
    assert.equal(
      await page.getByText("Заказы не найдены", { exact: true }).count(),
      0,
    );
    await page.getByLabel("Номер заказа").fill(orderRef);
    await page.getByRole("button", { name: "Найти" }).click();
    await page.getByText("Заказы не найдены", { exact: true }).waitFor();
    await page.close();
  }
  {
    const page = await context.newPage();
    await installCommonMocks(page, { orderListFailureCount: 2 });
    await page.goto(`${origin}/app/orders`, { waitUntil: "networkidle" });
    await page
      .getByText("Реестр заказов недоступен", { exact: true })
      .waitFor();
    assert.equal(await page.locator(".registry-status").count(), 1);
    assert.equal(await page.locator("table.registry").count(), 0);
    await page.getByRole("button", { name: "Повторить" }).click();
    await page.locator("tr.registry-row").first().waitFor();
    assert.equal(await page.locator("table.registry").count(), 1);
    await page.close();
  }
}

async function routeSemantics(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    customerNextCursor: true,
  });
  const requests: Array<{ method: string; url: URL }> = [];
  page.on("request", (request) =>
    requests.push({ method: request.method(), url: new URL(request.url()) }),
  );
  const listResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/client-v1/customers" &&
      !url.searchParams.has("query") &&
      response.status() === 200
    );
  });
  await page.goto(`${origin}/app/customers`, { waitUntil: "networkidle" });
  await listResponse;
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();

  // Односимвольный q не запускает поиск: показывается общий список, поэтому
  // его пагинация должна использовать cursor list-режима.
  await page.goto(`${origin}/app/customers?q=я`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await page.getByRole("button", { name: "Следующая страница" }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("q") === "я" &&
      url.searchParams.get("cursor") === "customer-next-page",
  );
  await expect
    .poll(() =>
      requests.some(
        (request) =>
          request.url.pathname === "/api/client-v1/customers" &&
          !request.url.searchParams.has("query") &&
          request.url.searchParams.get("cursor") === "customer-next-page",
      ),
    )
    .toBe(true);

  await page.goto(`${origin}/app/customers?q=%20иван%20`, {
    waitUntil: "networkidle",
  });
  try {
    await page
      .getByRole("heading", { name: "Иван Петров" })
      .waitFor({ timeout: 10_000 });
  } catch {
    throw new Error(
      `Нормализованный Customer deep link не показал результат: ${(await page.locator("body").textContent()) ?? ""}`,
    );
  }
  assert.equal(new URL(page.url()).searchParams.get("q"), "иван");
  await page.getByText("+799••••4567").waitFor();
  assert.equal(
    await page.getByText("+79999994567", { exact: true }).count(),
    0,
  );

  await page.goto(`${origin}/app/orders/new?customerRef=invalid`, {
    waitUntil: "networkidle",
  });
  await page.getByText(/корректный идентификатор клиента/u).waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Создать черновик" }).count(),
    0,
  );
  assert.equal(telemetry.draftRequests.length, 0);

  const browseStart = requests.length;
  await page.goto(`${origin}/app/catalog`, { waitUntil: "networkidle" });
  const registryTable = page.getByRole("table", { name: "Товары" });
  await registryTable.getByText("Капучино").first().waitFor();
  const browse = requests.slice(browseStart);
  const registryPages = browse.filter(
    (request) => request.url.pathname === "/api/client-v1/catalog/products",
  );
  const firstPage = registryPages[0];
  assert.ok(firstPage, "реестр обязан запросить каталог");
  assert.equal(firstPage.url.searchParams.get("includeCounts"), "true");
  assert.equal(firstPage.url.searchParams.get("limit"), "50");
  assert.equal(firstPage.url.searchParams.has("query"), false);
  assert.equal(firstPage.url.searchParams.has("availability"), false);
  assert.equal(firstPage.url.searchParams.has("mappedOnly"), false);
  assert.equal(
    browse.some((request) =>
      request.url.pathname.startsWith("/api/client-v1/orders"),
    ),
    false,
  );
  assert.equal(
    browse.some((request) => request.method !== "GET"),
    false,
  );
  const registryHeaders = (
    await registryTable.getByRole("columnheader").allTextContents()
  ).map((text) => text.trim());
  assert.deepEqual(registryHeaders, [
    "Товар",
    "Доступность",
    "Фасовка",
    "Закупка",
    "Продажа",
    "Варианты помола",
    "Связь AROMA / скидка",
    "",
  ]);
  for (const legacyControl of [
    "Доступные",
    "Следующая страница",
    "Добавить",
    "Найти",
  ]) {
    assert.equal(
      await page
        .getByRole("button", { name: legacyControl, exact: true })
        .count(),
      0,
      `реестр не должен показывать legacy-контрол ${legacyControl}`,
    );
  }
  assert.equal(await page.getByLabel("Скидка поставщика").count(), 0);
  assert.equal(await page.getByLabel("Доступность").count(), 0);
  assert.equal(await page.getByLabel("Количество для Капучино").count(), 0);
  assert.equal(await page.getByLabel("Помол для Капучино").count(), 0);
  assert.equal(
    await page
      .getByRole("link", { name: "Выбрать клиента и создать заказ" })
      .count(),
    0,
  );

  const registrySearch = page.getByRole("textbox", {
    name: "Название или категория",
  });
  await registrySearch.fill("кофе");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "кофе");
  await expect
    .poll(() =>
      requests.some(
        (request) =>
          request.url.pathname === "/api/client-v1/catalog/products" &&
          request.url.searchParams.get("query") === "кофе" &&
          request.url.searchParams.get("includeCounts") === "true" &&
          request.url.searchParams.get("limit") === "50",
      ),
    )
    .toBe(true);

  const singleCharacterStart = requests.length;
  await registrySearch.fill("к");
  await page.getByText("Введите не менее двух символов.").waitFor();
  await page.waitForTimeout(500);
  assert.equal(
    requests
      .slice(singleCharacterStart)
      .filter(
        (request) => request.url.pathname === "/api/client-v1/catalog/products",
      ).length,
    0,
    "один символ не должен запускать запрос",
  );

  await registrySearch.fill("");
  await expect(page).toHaveURL((url) => !url.searchParams.has("q"));
  await page.getByRole("button", { name: "Кофе", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("family") === "coffee",
  );
  await expect
    .poll(() =>
      requests.some(
        (request) =>
          request.url.pathname === "/api/client-v1/catalog/products" &&
          request.url.searchParams.get("family") === "coffee",
      ),
    )
    .toBe(true);
  assert.equal(
    await page
      .getByRole("button", { name: "Кофе", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  await page.getByRole("button", { name: "Все", exact: true }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("family"));

  // изменения q не плодят записи истории: реестр заменяет запись, а не пушит
  const historyLength = await page.evaluate(() => window.history.length);
  await registrySearch.fill("кофе");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "кофе");
  assert.equal(
    await page.evaluate(() => window.history.length),
    historyLength,
    "поиск не должен добавлять записи истории",
  );
  await page.goBack({ waitUntil: "networkidle" });
  await expect(page).toHaveURL((url) => url.pathname === "/app/orders/new");
  await page.goForward({ waitUntil: "networkidle" });
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "кофе");
  await expect(registrySearch).toHaveValue("кофе");
  await registrySearch.fill("");
  await expect(page).toHaveURL((url) => !url.searchParams.has("q"));
  assert.equal(telemetry.quoteRequests.length, 0);
  assert.equal(telemetry.putRequests.length, 0);

  for (const invalid of ["invalid", ""]) {
    const invalidPage = await context.newPage();
    const invalidRequests: string[] = [];
    await installCommonMocks(invalidPage);
    invalidPage.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/client-v1/"))
        invalidRequests.push(
          `${request.method()} ${url.pathname}${url.search}`,
        );
    });
    await invalidPage.goto(`${origin}/app/catalog?orderRef=${invalid}`, {
      waitUntil: "networkidle",
    });
    await invalidPage.getByText("Не удалось открыть каталог заказа").waitFor();
    assert.deepEqual(invalidRequests, []);
    await invalidPage.close();
  }

  await page.goto(`${origin}/app/catalog?orderRef=${orderRef}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("heading", { name: "Капучино" }).waitFor();
  assert.equal(telemetry.quoteRequests.length, 0);
  assert.equal(telemetry.putRequests.length, 0);
  assert.equal(
    new URL(page.url()).searchParams.has("availability"),
    false,
    "default Available should stay implicit in the URL",
  );
  await page.getByLabel("Доступность").selectOption("");
  await page.getByRole("button", { name: "Найти" }).click();
  assert.equal(
    new URL(page.url()).searchParams.has("availability"),
    true,
    "All should be explicit in the URL",
  );
  assert.equal(new URL(page.url()).searchParams.get("availability"), "");
  const availabilityFilter = page.getByLabel("Доступность");
  const waitForCatalogRequest = (query: string, availability?: string) =>
    page.waitForRequest((request) => {
      const url = new URL(request.url());
      return (
        url.pathname === "/api/client-v1/catalog/products" &&
        url.searchParams.get("query") === query &&
        (availability === undefined
          ? !url.searchParams.has("availability")
          : url.searchParams.get("availability") === availability)
      );
    });
  const initialAllRequest = waitForCatalogRequest("капучино");
  await page.getByRole("textbox", { name: "Название товара" }).fill("капучино");
  await initialAllRequest;
  await page.getByLabel("Доступность").selectOption("Stopped");
  const stoppedRequest = waitForCatalogRequest("капучино", "Stopped");
  await page.getByRole("button", { name: "Найти" }).click();
  await stoppedRequest;
  assert.equal(
    new URL(page.url()).searchParams.get("availability"),
    "Stopped",
    "Stopped should be committed before history navigation",
  );
  await page.goBack({ waitUntil: "networkidle" });
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("availability") === "",
  );
  assert.equal(
    new URL(page.url()).searchParams.get("availability"),
    "",
    "Back should restore All in the URL",
  );
  await expect(
    availabilityFilter,
    "Back should restore All in the filter",
  ).toHaveValue("");
  await page.goForward({ waitUntil: "networkidle" });
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("availability") === "Stopped",
  );
  await expect(
    availabilityFilter,
    "Forward should restore the committed filter",
  ).toHaveValue("Stopped");
  await page.goBack({ waitUntil: "networkidle" });
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("availability") === "",
  );
  const debounceAllRequest = waitForCatalogRequest("латте");
  await page.getByRole("textbox", { name: "Название товара" }).fill("латте");
  await debounceAllRequest;
  await page.getByRole("heading", { name: "Капучино" }).waitFor();
  assert.equal(
    new URL(page.url()).searchParams.get("availability"),
    "",
    "debounced search must preserve All",
  );
  assert.equal(new URL(page.url()).searchParams.get("q"), "латте");

  await page.goto(`${origin}/app/orders/invalid`, { waitUntil: "networkidle" });
  await page.getByText(/Некорректный orderRef/u).waitFor();

  await page.goto(`${origin}/app/unknown`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Маршрут не найден" }).waitFor();
  await page.close();
}

async function catalogRegistryAndProductCard(
  context: BrowserContext,
): Promise<void> {
  const target = process.env.CATALOG_ASSERT ?? "all";
  const wants = (key: string) => target === "all" || target === key;
  const page = await context.newPage();
  await installCommonMocks(page, {
    catalogManyGrinds: true,
    multipleCatalogProducts: true,
  });
  const registryRequests: Array<URLSearchParams> = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/client-v1/catalog/products")
      registryRequests.push(url.searchParams);
  });
  await page.goto(`${origin}/app/catalog`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Товары", exact: true }).waitFor();
  const table = page.getByRole("table", { name: "Товары" });
  const coffeeRow = table
    .getByRole("row")
    .filter({ hasText: "Капучино" })
    .first();
  await coffeeRow.waitFor();
  const ensureExpanded = async (): Promise<void> => {
    if ((await coffeeRow.getAttribute("aria-expanded")) !== "true")
      await coffeeRow.click();
  };

  if (wants("a1")) {
    // счётчик вариантов и первые два названия с +N
    await expect(
      coffeeRow.getByText("10 вариантов", { exact: true }),
    ).toBeVisible();
    await expect(
      coffeeRow.getByText("Помол 1 · Помол 2 · +8", { exact: true }),
    ).toBeVisible();
    await ensureExpanded();
    await expect(coffeeRow).toHaveAttribute("aria-expanded", "true");
    const grindList = table.getByRole("list", {
      name: "Доступные варианты помола",
    });
    await expect(grindList.getByRole("listitem")).toHaveCount(10);
    await expect(grindList.getByText("Помол 1", { exact: true })).toBeVisible();
    await expect(
      grindList.getByText("Помол 10", { exact: true }),
    ).toBeVisible();
    assert.equal(
      await table.getByRole("combobox").count(),
      0,
      "раскрытие не использует выпадающий список помола",
    );
  }

  if (wants("a2")) {
    // доступность, фасовка, закупка/продажа и скидки — из серверного ответа
    await expect(
      coffeeRow.getByText("Доступен", { exact: true }),
    ).toBeVisible();
    await expect(
      coffeeRow.getByText("180,15 ₽", { exact: true }),
    ).toBeVisible();
    await expect(
      coffeeRow.getByText("235,90 ₽", { exact: true }),
    ).toBeVisible();
    await expect(
      coffeeRow.getByText("Есть привязка", { exact: true }),
    ).toBeVisible();
    await expect(
      coffeeRow.getByText("Скидка 35% / 12,34% · есть условия", {
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      await page.getByRole("combobox", { name: /Помол/u }).count(),
      0,
      "реестр не показывает выпадающий список помола",
    );

    // сводка — серверный countsByAvailability, а не длина загруженной страницы
    const summaryMetric = (label: string) =>
      page
        .locator(".page-summary-metric")
        .filter({ hasText: label })
        .locator("strong");
    await expect(summaryMetric("Вариантов")).toHaveText("6");
    await expect(summaryMetric("Доступно")).toHaveText("5");

    // плотность — общий контрол оболочки, строки реестра сжимаются
    const standardBox = await coffeeRow.boundingBox();
    assert.ok(standardBox);
    await page
      .getByRole("group", { name: "Плотность реестров" })
      .getByRole("button", { name: "Плотная", exact: true })
      .click();
    const tightBox = await coffeeRow.boundingBox();
    assert.ok(tightBox);
    assert.ok(
      tightBox.height < standardBox.height,
      `плотная строка должна быть ниже: ${tightBox.height} < ${standardBox.height}`,
    );
    await page
      .getByRole("group", { name: "Плотность реестров" })
      .getByRole("button", { name: "Обычная", exact: true })
      .click();

    // B1: один символ — подсказка, но реестр не сбрасывается в Loading и 0/0
    const requestsBeforeShortQuery = registryRequests.length;
    await page
      .getByRole("textbox", { name: "Название или категория" })
      .fill("к");
    await expect(
      page.getByText("Введите не менее двух символов."),
    ).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("q"))
      .toBe("к");
    assert.equal(
      await page.getByText("Загружаем каталог").count(),
      0,
      "короткий запрос не должен показывать загрузку",
    );
    await expect(summaryMetric("Вариантов")).toHaveText("6");
    await expect(summaryMetric("Доступно")).toHaveText("5");
    await expect(coffeeRow).toBeVisible();
    assert.equal(
      registryRequests
        .slice(requestsBeforeShortQuery)
        .some((params) => params.get("query") === "к"),
      false,
      "запрос с одним символом не отправляется",
    );

    // поиск и чипы меняют серверный запрос, сводка пересчитывается по фильтру
    await page
      .getByRole("textbox", { name: "Название или категория" })
      .fill("кап");
    await expect
      .poll(() =>
        registryRequests.some(
          (params) =>
            params.get("query") === "кап" &&
            params.get("includeCounts") === "true" &&
            params.get("limit") === "50",
        ),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Кофе", exact: true }).click();
    await expect
      .poll(() =>
        registryRequests.some((params) => params.get("family") === "coffee"),
      )
      .toBe(true);
    await expect(summaryMetric("Вариантов")).toHaveText("4");
    await expect(summaryMetric("Доступно")).toHaveText("3");
    await page.getByRole("button", { name: "Все", exact: true }).click();
    await expect(summaryMetric("Вариантов")).toHaveText("6");
    await expect(summaryMetric("Доступно")).toHaveText("5");
  }

  if (wants("a4")) {
    await ensureExpanded();
    // 1440x900 и 800x900, страница не скроллится по горизонтали
    for (const width of [1440, 800]) {
      await page.setViewportSize({ width, height: 900 });
      const geometry = await page.evaluate(() => {
        const scroll = document.querySelector(".catalog-table-scroll");
        return {
          clientWidth: document.documentElement.clientWidth,
          pageScrollWidth: document.documentElement.scrollWidth,
          tableClientWidth: scroll?.clientWidth ?? 0,
          tableScrollWidth: scroll?.scrollWidth ?? 0,
          detailColumns: getComputedStyle(
            document.querySelector(".product-detail") as Element,
          ).gridTemplateColumns,
        };
      });
      assert.ok(
        geometry.pageScrollWidth <= geometry.clientWidth + 1,
        `${width}px: страница не должна расширяться ${JSON.stringify(geometry)}`,
      );
      if (width === 800) {
        assert.ok(
          geometry.tableScrollWidth > geometry.tableClientWidth,
          `800px: горизонтальный скролл остаётся внутри таблицы ${JSON.stringify(geometry)}`,
        );
        assert.equal(
          geometry.detailColumns.split(" ").length,
          1,
          `800px: раскрытие в одну колонку (${geometry.detailColumns})`,
        );
      } else {
        assert.ok(
          geometry.tableScrollWidth <= geometry.tableClientWidth + 1,
          `1440px: таблица помещается без внутреннего скролла ${JSON.stringify(geometry)}`,
        );
      }
      await capture(page, `catalog-registry-${width}.png`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  if (wants("a3")) {
    await ensureExpanded();
    // карточка товара по deep-link и все помолы сеткой
    await page.getByRole("button", { name: "Карточка", exact: true }).click();
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    assert.equal(
      new URL(page.url()).pathname,
      `/app/catalog/${productRef}/${variantRef}`,
    );
    const cardGrinds = page.getByRole("list", {
      name: "Доступные варианты помола",
    });
    await expect(cardGrinds.getByRole("listitem")).toHaveCount(10);
    await expect(
      cardGrinds.getByText("Помол 1", { exact: true }),
    ).toBeVisible();
    assert.equal(await page.getByRole("combobox").count(), 0);

    // «Добавить в новый заказ» передаёт товар и вариант конструктору #419
    await page
      .getByRole("button", { name: "Добавить в новый заказ", exact: true })
      .click();
    await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
    const composerUrl = new URL(page.url());
    assert.equal(composerUrl.pathname, "/app/orders/new");
    assert.equal(composerUrl.searchParams.get("productRef"), productRef);
    assert.equal(composerUrl.searchParams.get("variantRef"), variantRef);
    await page.getByRole("textbox", { name: "Количество Капучино" }).waitFor();

    // «Вернуться к списку» с карточки ведёт в реестр
    await page.goBack({ waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Вернуться к списку" }).click();
    await page.getByRole("heading", { name: "Товары", exact: true }).waitFor();
  }

  console.log(`catalog-registry ${target}: PASS`);
  await page.close();
}

async function missingOrderUsesRouteRecovery(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { orderNotFound: true });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const heading = page.getByRole("heading", { name: "Заказ не найден" });
  const recoveryLink = page.getByRole("link", { name: "Перейти к клиентам" });
  await heading.waitFor();
  await recoveryLink.waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Обновить данные" }).count(),
    0,
  );
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    assert.ok(
      geometry.scrollWidth <= geometry.clientWidth + 1,
      `${width}px missing order overflow: ${JSON.stringify(geometry)}`,
    );
    const headingBox = await heading.boundingBox();
    assert.ok(
      headingBox &&
        headingBox.x >= 0 &&
        headingBox.x + headingBox.width <= width,
      `${width}px missing order heading clipped`,
    );
    await capture(page, `order-not-found-${width}.png`);
  }
  const violations = await new AxeBuilder({ page }).analyze();
  assert.equal(
    violations.violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ).length,
    0,
  );
  await page.close();
}

async function fatalOrderRefetchHidesCachedCard(
  context: BrowserContext,
): Promise<void> {
  for (const status of [403, 404] as const) {
    const page = await context.newPage();
    const telemetry = await installCommonMocks(page, {
      aromaScenario: "UnknownOutcome",
      orderFailureOnRefetch: status,
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "networkidle",
    });
    try {
      await page
        .getByRole("heading", { name: "Иван Петров" })
        .waitFor({ timeout: 5_000 });
    } catch {
      throw new Error(
        `Initial Order Card missing for refetch ${status}: ${(await page.locator("body").textContent()) ?? ""}`,
      );
    }
    telemetry.armOrderFailure();
    await page.getByRole("button", { name: "Проверить состояние" }).click();
    if (status === 403) await page.getByText("Недостаточно прав").waitFor();
    else await page.getByRole("heading", { name: "Заказ не найден" }).waitFor();
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
    );
    assert.equal(
      await page.getByRole("button", { name: "Проверить состояние" }).count(),
      0,
    );
    assert.equal(
      await page
        .getByRole("button", { name: "Запросить сверку AROMA" })
        .count(),
      0,
    );
    await page.close();
  }
}

async function browserBackDoesNotRepeatDraft(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page);
  await page.goto(`${origin}/app/customers?q=иван`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("row", { name: /Иван Петров/u }).click();
  await page.getByRole("button", { name: "Новый заказ" }).click();
  await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
  await stageComposerProduct(page);
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  assert.equal(new URL(page.url()).pathname, `/app/orders/${orderRef}`);
  assert.equal(telemetry.draftRequests.length, 1);
  await page.goBack({ waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/app/customers");
  assert.equal(
    telemetry.draftRequests.length,
    1,
    "Browser Back не должен повторять POST создания Draft",
  );
  await page.close();
}

async function staleQuoteAndConcurrentChange(
  context: BrowserContext,
): Promise<void> {
  const stalePage = await context.newPage();
  await installCommonMocks(stalePage, { initialItem: true, stalePut: true });
  await stalePage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  await stalePage.getByRole("heading", { name: "Капучино" }).waitFor();
  const addQuantity = stalePage.getByRole("textbox", {
    name: "Количество для Капучино",
  });
  await addQuantity.fill("2");
  await stalePage.getByRole("button", { name: "Добавить" }).click();
  await stalePage.getByText("Цена устарела").waitFor();
  assert.equal(await addQuantity.inputValue(), "2");
  await stalePage.close();

  const conflictPage = await context.newPage();
  const conflict = await installCommonMocks(conflictPage, {
    conflictPut: true,
    initialItem: true,
    orderRefetchUnavailableAfterConflict: true,
  });
  const orderCardStatuses: number[] = [];
  conflictPage.on("response", (response) => {
    if (
      new URL(response.url()).pathname ===
        `/api/client-v1/orders/${orderRef}` &&
      response.request().method() === "GET"
    )
      orderCardStatuses.push(response.status());
  });
  await conflictPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const baselineOrderCardStatusCount = orderCardStatuses.length;
  const updateQuantity = conflictPage.getByRole("textbox", {
    name: "Количество Капучино",
  });
  await updateQuantity.fill("3");
  await conflictPage.getByRole("button", { name: "Обновить" }).click();
  const failedConflictStatus = conflictPage
    .getByRole("status")
    .filter({ hasText: "Заказ изменился на сервере" });
  await failedConflictStatus
    .getByText("Не удалось перечитать карточку", { exact: false })
    .waitFor();
  assert.equal(await updateQuantity.inputValue(), "3");
  assert.deepEqual(
    orderCardStatuses.slice(baselineOrderCardStatusCount),
    [503],
    "a failed post-conflict read is attempted once and is not retried automatically",
  );
  assert.equal(
    conflict.putRequests.length,
    1,
    "failed refresh must not retry the PUT",
  );
  assert.equal(
    conflict.quoteRequests.length,
    1,
    "failed refresh must not create another quote",
  );
  assert.equal(
    await conflictPage
      .getByRole("dialog", { name: "Заказ изменился на сервере" })
      .count(),
    0,
    "conflict is a non-modal status, not a dialog",
  );
  assert.equal(
    await conflictPage
      .getByRole("button", { name: "Обновить", exact: true })
      .isDisabled(),
    true,
    "failed refresh keeps stale-version writes blocked",
  );
  await conflictPage.close();

  const recoveredConflictPage = await context.newPage();
  const recoveredConflict = await installCommonMocks(recoveredConflictPage, {
    conflictPut: true,
    initialItem: true,
  });
  const recoveredStatuses: number[] = [];
  recoveredConflictPage.on("response", (response) => {
    if (
      new URL(response.url()).pathname ===
        `/api/client-v1/orders/${orderRef}` &&
      response.request().method() === "GET"
    )
      recoveredStatuses.push(response.status());
  });
  await recoveredConflictPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const recoveredStatusBaseline = recoveredStatuses.length;
  const recoveredQuantity = recoveredConflictPage.getByRole("textbox", {
    name: "Количество Капучино",
  });
  await recoveredQuantity.fill("3");
  await recoveredConflictPage
    .getByRole("button", { name: "Обновить", exact: true })
    .click();
  const recoveredConflictStatus = recoveredConflictPage
    .getByRole("status")
    .filter({ hasText: "Заказ изменился на сервере" });
  await recoveredConflictStatus
    .getByText("Карточка перечитана с сервера", { exact: false })
    .waitFor();
  assert.deepEqual(
    recoveredStatuses.slice(recoveredStatusBaseline),
    [200],
    "one fresh GET is issued after a version conflict",
  );
  await recoveredConflictPage
    .getByText("Версия заказа")
    .locator("..")
    .getByText("4", { exact: true })
    .waitFor();
  assert.equal(await recoveredQuantity.inputValue(), "3");
  await recoveredConflictPage.setViewportSize({ width: 1440, height: 900 });
  await capture(recoveredConflictPage, "order-conflict-status-1440.png", false);
  await recoveredConflictPage.setViewportSize({ width: 800, height: 900 });
  await capture(recoveredConflictPage, "order-conflict-status-800.png", false);
  await recoveredConflictPage.setViewportSize({ width: 1280, height: 900 });
  assert.equal(
    recoveredConflict.putRequests.length,
    1,
    "fresh GET must not automatically retry the PUT",
  );
  assert.equal(
    recoveredConflict.quoteRequests.length,
    1,
    "fresh GET must not automatically create another quote",
  );
  await recoveredConflictPage
    .getByRole("button", { name: "Обновить", exact: true })
    .click();
  await recoveredConflictPage
    .getByText("Версия заказа")
    .locator("..")
    .getByText("5", { exact: true })
    .waitFor();
  assert.equal(
    recoveredConflict.putRequests.length,
    2,
    "only the explicit update after successful GET sends another PUT",
  );
  const recoveredPut = JSON.parse(recoveredConflict.putRequests[1] ?? "{}") as {
    expectedVersion?: string;
    quantity?: string;
  };
  assert.equal(recoveredPut.expectedVersion, "4");
  assert.equal(recoveredPut.quantity, "3");
  assert.notEqual(
    recoveredConflict.putIntentKeys[1],
    recoveredConflict.putIntentKeys[0],
    "explicit recovery must use a fresh idempotency key",
  );
  await recoveredConflictPage.close();

  const catalogConflictPage = await context.newPage();
  const catalogConflict = await installCommonMocks(catalogConflictPage, {
    conflictPut: true,
    initialItem: true,
  });
  await catalogConflictPage.goto(
    `${origin}/app/catalog?orderRef=${orderRef}&q=капучино`,
    { waitUntil: "networkidle" },
  );
  const catalogQuantity = catalogConflictPage.getByRole("textbox", {
    name: "Количество для Капучино",
  });
  const catalogGrind = catalogConflictPage.getByRole("combobox", {
    name: "Помол для Капучино",
  });
  await catalogQuantity.fill("3");
  await catalogGrind.selectOption(grindHash);
  await catalogConflictPage.getByRole("button", { name: "Добавить" }).click();
  const catalogConflictDialog = catalogConflictPage.getByRole("dialog", {
    name: "Заказ изменился на сервере",
  });
  await catalogConflictDialog.waitFor();
  assert.equal(catalogConflict.putRequests.length, 1);
  const firstCatalogPut = JSON.parse(
    catalogConflict.putRequests[0] ?? "{}",
  ) as {
    expectedVersion?: string;
    quantity?: string;
    sourceGrindKeyHash?: string;
  };
  assert.equal(firstCatalogPut.expectedVersion, "1");
  assert.equal(firstCatalogPut.quantity, "3");
  assert.equal(firstCatalogPut.sourceGrindKeyHash, grindHash);
  assert.ok(catalogConflict.putIntentKeys[0]);
  await catalogConflictDialog
    .getByRole("button", { name: "Обновить карточку" })
    .click();
  await catalogConflictDialog.waitFor({ state: "hidden" });
  assert.equal(
    catalogConflict.putRequests.length,
    1,
    "fresh GET must not automatically retry the failed PUT",
  );
  assert.equal(
    catalogConflict.quoteRequests.length,
    1,
    "fresh GET must not automatically create another quote",
  );
  assert.equal(await catalogQuantity.inputValue(), "3");
  assert.equal(await catalogGrind.inputValue(), grindHash);
  await catalogConflictPage.getByRole("button", { name: "Добавить" }).click();
  await catalogConflictPage.getByText("Товар добавлен").waitFor();
  assert.equal(
    catalogConflict.putRequests.length,
    2,
    "only an explicit Add starts another PUT",
  );
  const refreshedCatalogPut = JSON.parse(
    catalogConflict.putRequests[1] ?? "{}",
  ) as {
    expectedVersion?: string;
    quantity?: string;
    sourceGrindKeyHash?: string;
  };
  assert.equal(refreshedCatalogPut.expectedVersion, "4");
  assert.equal(refreshedCatalogPut.quantity, "3");
  assert.equal(refreshedCatalogPut.sourceGrindKeyHash, grindHash);
  assert.notEqual(
    catalogConflict.putIntentKeys[1],
    catalogConflict.putIntentKeys[0],
    "manual retry must use a fresh idempotency key",
  );
  await catalogConflictPage.close();
}

async function confirmAndEditorConflictShareWriteGuard(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, {
    confirmConflict: true,
    initialItem: true,
    orderRefetchUnavailableAfterConflict: true,
  });
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" || request.method() === "DELETE")
      writes.push(request.method());
  });
  await page.goto(`${origin}/app/orders/${orderRef}`);
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  const confirmDialog = page.getByRole("dialog", {
    name: "Подтвердить заказ?",
  });
  await confirmDialog
    .getByRole("button", { name: "Подтвердить", exact: true })
    .click();
  await expect(confirmDialog).toBeHidden();
  await page.getByText("Не удалось перечитать карточку").waitFor();
  await expect(page.getByRole("button", { name: "Обновить" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Удалить", exact: true }),
  ).toBeDisabled();
  assert.deepEqual(writes, []);
  await page.close();

  const editorPage = await context.newPage();
  const editorTelemetry = await installCommonMocks(editorPage, {
    conflictPut: true,
    initialItem: true,
    orderRefetchUnavailableAfterConflict: true,
  });
  await editorPage.goto(`${origin}/app/orders/${orderRef}`);
  await editorPage.getByRole("button", { name: "Обновить" }).click();
  await editorPage.getByText("Не удалось перечитать карточку").waitFor();
  await expect(
    editorPage.getByRole("button", { name: "Подтвердить заказ" }),
  ).toBeDisabled();
  await editorPage.waitForTimeout(300);
  assert.equal(editorTelemetry.putRequests.length, 1);
  await editorPage.close();
}

async function staleConflictReadKeepsWritesBlocked(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    initialItem: true,
    initialOrderVersion: "4",
    staleConflictRead: true,
  });
  await page.goto(`${origin}/app/orders/${orderRef}`);
  const putRequest = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      new URL(request.url()).pathname ===
        `/api/client-v1/orders/${orderRef}/items/itm_01ARZ3NDEKTSV4RRFFQ69G5FAV`,
  );
  await page.getByRole("button", { name: "Обновить" }).click();
  await putRequest;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  await page.getByText(/версия представления 5/u).waitFor();
  await page.getByText("Не удалось перечитать карточку").waitFor();
  await expect(page.getByRole("button", { name: "Обновить" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Удалить", exact: true }),
  ).toBeDisabled();
  assert.equal(telemetry.putRequests.length, 1);
  assert.deepEqual(telemetry.orderReadVersions.slice(-3), ["4", "5", "4"]);
  await page.waitForTimeout(300);
  assert.equal(telemetry.putRequests.length, 1);
  await page.close();
}

async function staleProjectionAcceptanceKeepsWritesBlocked(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    initialItem: true,
    initialOrderVersion: "4",
    initialOrderProjectionVersion: "4",
    staleProjectionConflict: true,
  });
  await page.goto(`${origin}/app/orders/${orderRef}`);
  const putRequest = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      new URL(request.url()).pathname ===
        `/api/client-v1/orders/${orderRef}/items/itm_01ARZ3NDEKTSV4RRFFQ69G5FAV`,
  );
  await page.getByRole("button", { name: "Обновить" }).click();
  await putRequest;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  await page.getByText(/версия представления 7/u).waitFor();
  await page.getByText("Не удалось перечитать карточку").waitFor();
  await expect(page.getByRole("button", { name: "Обновить" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Удалить", exact: true }),
  ).toBeDisabled();
  assert.equal(telemetry.putRequests.length, 1);
  assert.deepEqual(telemetry.orderReadVersions.slice(-3), ["4", "5", "5"]);
  assert.deepEqual(telemetry.orderReadProjectionVersions.slice(-3), [
    "4",
    "7",
    "6",
  ]);
  await page.waitForTimeout(300);
  assert.equal(telemetry.putRequests.length, 1);
  await page.close();
}

async function stagedBatchConflictReadsDraftOnce(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    composerGrindOptions: true,
    conflictPutAt: 2,
    multipleCatalogProducts: true,
  });
  const orderReadStatuses: number[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (
      url.pathname === `/api/client-v1/orders/${orderRef}` &&
      response.request().method() === "GET"
    )
      orderReadStatuses.push(response.status());
  });
  await page.goto(`${origin}/app/orders/new?customerRef=${customerRef}`);
  await stageComposerProduct(page);
  await page
    .getByRole("combobox", { name: "Помол для Капучино" })
    .selectOption(replacementGrindHash);
  await stageComposerProduct(page);
  await page
    .getByRole("button", { name: "Добавить Пуэр в заказ", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Новый заказ" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Создать черновик" }).click();
  await page.getByText(/Добавлено 1 из 3/u).waitFor();
  await expect(
    page.getByRole("heading", { name: "Новый заказ" }),
  ).toBeVisible();
  assert.equal(telemetry.quoteRequests.length, 2);
  assert.equal(telemetry.putRequests.length, 2);
  assert.deepEqual(orderReadStatuses, [200]);
  assert.equal(
    await page.getByRole("textbox", { name: /Количество /u }).count(),
    3,
  );
  await page.waitForTimeout(300);
  assert.equal(telemetry.putRequests.length, 2);
  assert.deepEqual(orderReadStatuses, [200]);
  await page.close();
}

async function confirmConflictClosesDialog(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { confirmConflict: true, initialItem: true });
  let confirmRequests = 0;
  const cardStatuses: number[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname ===
        `/api/client-v1/orders/${orderRef}/commands/confirm`
    )
      confirmRequests += 1;
  });
  page.on("response", (response) => {
    if (
      new URL(response.url()).pathname ===
        `/api/client-v1/orders/${orderRef}` &&
      response.request().method() === "GET"
    )
      cardStatuses.push(response.status());
  });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const baseline = cardStatuses.length;
  await page.getByRole("button", { name: "Подтвердить заказ" }).click();
  const confirmDialog = page.getByRole("dialog", {
    name: "Подтвердить заказ?",
  });
  await confirmDialog
    .getByRole("button", { name: "Подтвердить", exact: true })
    .click();
  await confirmDialog.waitFor({ state: "hidden" });
  await page
    .getByRole("status")
    .filter({ hasText: "Заказ изменился на сервере" })
    .getByText("Карточка перечитана с сервера", { exact: false })
    .waitFor();
  assert.equal(confirmRequests, 1, "confirm is not retried automatically");
  assert.deepEqual(cardStatuses.slice(baseline), [200]);
  assert.equal(
    await page
      .getByRole("dialog", { name: "Заказ изменился на сервере" })
      .count(),
    0,
  );
  await page.close();
}

async function expiredQuoteCanBeRefreshedAtSameQuantity(
  context: BrowserContext,
): Promise<void> {
  const itemRef = "itm_01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const page = await context.newPage();
  const telemetry = await installCommonMocks(page, {
    expiredDraftQuote: true,
    initialItem: true,
    initialItemGrind: true,
  });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const confirm = page.getByRole("button", {
    name: "Подтвердить заказ",
    exact: true,
  });
  const update = page.getByRole("button", { name: "Обновить", exact: true });
  const quantity = page.getByRole("textbox", { name: "Количество Капучино" });
  await expect(quantity).toHaveValue("2");
  assert.equal(
    await confirm.count(),
    0,
    "the reopened owner Draft allows editing but does not allow Confirm",
  );
  assert.equal(telemetry.quoteRequests.length, 0);
  assert.equal(telemetry.putRequests.length, 0);

  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
  await expect(quantity).toHaveValue("2");
  assert.equal(await confirm.count(), 0);
  assert.equal(
    telemetry.quoteRequests.length,
    0,
    "mount/refetch must not silently request a new quote",
  );
  assert.equal(
    telemetry.putRequests.length,
    0,
    "mount/refetch must not silently update the item",
  );
  await expect(update).toBeEnabled();

  const quoteResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/client-v1/pricing/quotes") &&
      response.request().method() === "POST",
  );
  const putResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/api/client-v1/orders/${orderRef}/items/${itemRef}` &&
      response.request().method() === "PUT",
  );
  await update.click();
  const [quote, put] = await Promise.all([quoteResponse, putResponse]);
  assert.equal(quote.status(), 201);
  assert.equal(put.status(), 200);
  const quoteRequest = JSON.parse(telemetry.quoteRequests[0] ?? "{}") as {
    lines?: Array<{ quantity?: string; sourceGrindKeyHash?: string }>;
  };
  const putRequest = JSON.parse(telemetry.putRequests[0] ?? "{}") as {
    expectedVersion?: string;
    quantity?: string;
    sourceGrindKeyHash?: string;
  };
  assert.equal(quoteRequest.lines?.[0]?.quantity, "2");
  assert.equal(quoteRequest.lines?.[0]?.sourceGrindKeyHash, grindHash);
  assert.equal(putRequest.expectedVersion, "2");
  assert.equal(putRequest.quantity, "2");
  assert.equal(putRequest.sourceGrindKeyHash, grindHash);
  await confirm.waitFor();
  assert.equal(
    telemetry.quoteRequests.length,
    1,
    "only the explicit Update requested a fresh quote",
  );
  assert.equal(
    telemetry.putRequests.length,
    1,
    "only the explicit Update sent the item PUT",
  );
  await page.close();
}

async function orderCardConfirmationRequiresSavedQuantities(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { initialItem: true });
  let confirmPosts = 0;
  page.on("request", (request) => {
    if (
      request
        .url()
        .endsWith(`/api/client-v1/orders/${orderRef}/commands/confirm`) &&
      request.method() === "POST"
    )
      confirmPosts += 1;
  });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const quantity = page.getByRole("textbox", { name: "Количество Капучино" });
  const confirmTrigger = page.getByRole("button", {
    name: "Подтвердить заказ",
  });
  await quantity.fill("5");
  const unsavedWarning = page.getByText(
    "Сначала сохраните изменения количества",
    { exact: true },
  );
  await unsavedWarning.waitFor();
  assert.equal(await confirmTrigger.isDisabled(), true);
  assert.equal(
    confirmPosts,
    0,
    "unsaved quantity must not send a Confirm command",
  );
  await quantity.fill("2");
  await unsavedWarning.waitFor({ state: "detached" });
  assert.equal(
    await confirmTrigger.isDisabled(),
    false,
    "restoring the server quantity permits confirmation",
  );

  await quantity.fill("2.0");
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await expect(quantity).toHaveValue("2");
  await unsavedWarning.waitFor({ state: "detached" });
  await confirmTrigger.click();
  const confirmDialog = page.getByRole("dialog", {
    name: "Подтвердить заказ?",
  });
  const confirmButton = confirmDialog.getByRole("button", {
    name: "Подтвердить",
    exact: true,
  });
  assert.equal(await confirmButton.isDisabled(), false);
  await confirmButton.click();
  await page.getByText("Подтверждён").waitFor();
  assert.equal(confirmPosts, 1);
  await page.close();

  const confirmedPage = await context.newPage();
  await installCommonMocks(confirmedPage, {
    conflictPut: true,
    conflictRefetchConfirmed: true,
    initialItem: true,
  });
  await confirmedPage.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  const confirmedQuantity = confirmedPage.getByRole("textbox", {
    name: "Количество Капучино",
  });
  await confirmedQuantity.fill("5");
  await confirmedPage
    .getByRole("button", { name: "Обновить", exact: true })
    .click();
  await confirmedPage
    .getByRole("status")
    .filter({ hasText: "Заказ изменился на сервере" })
    .getByText("Карточка перечитана с сервера", { exact: false })
    .waitFor();
  await confirmedPage.getByText("Подтверждён").waitFor();
  assert.equal(
    await confirmedPage
      .getByRole("dialog", { name: "Заказ изменился на сервере" })
      .count(),
    0,
    "a version conflict on confirm is not a dialog",
  );
  assert.equal(
    await confirmedQuantity.inputValue(),
    "2",
    "a fresh non-editable card displays its server quantity",
  );
  assert.equal(await confirmedQuantity.isDisabled(), true);
  assert.equal(
    await confirmedPage
      .getByText("Сначала сохраните изменения количества", { exact: true })
      .count(),
    0,
  );
  await confirmedPage.close();
}

async function deleteItemReturnsFocusToItemsHeading(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  await installCommonMocks(page, { initialItem: true });
  await page.goto(`${origin}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Удалить позицию?" });
  const cancel = dialog.getByRole("button", { name: "Отмена" });
  assert.equal(
    await cancel.evaluate((node) => node === document.activeElement),
    true,
  );
  await dialog.getByRole("button", { name: "Удалить", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: "Черновик пока пуст" }).waitFor();
  const itemsHeading = page.getByRole("heading", { name: "Состав заказа" });
  const itemsHeadingHandle = await itemsHeading.elementHandle();
  assert.ok(itemsHeadingHandle);
  await page.waitForFunction(
    (node) => node === document.activeElement,
    itemsHeadingHandle,
  );
  await page.close();
}

async function orderRouteDialogsResetOnBrowserBack(
  context: BrowserContext,
): Promise<void> {
  const alternateOrderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAW";
  const scenarios = [
    {
      options: { initialItem: true },
      alternateCard: orderCard("7", "Draft", true),
      dialogName: "Подтвердить заказ?",
      openDialog: (page: Page) =>
        page.getByRole("button", { name: "Подтвердить заказ" }).click(),
      prepareDialog: undefined,
      submitDialog: (page: Page) =>
        page
          .getByRole("dialog", { name: "Подтвердить заказ?" })
          .getByRole("button", { name: "Подтвердить", exact: true })
          .click(),
      commandMethod: "POST",
      commandPath: `/api/client-v1/orders/${orderRef}/commands/confirm`,
      expectedVersion: "2",
      responseStatus: 200,
    },
    {
      options: { initialItem: true },
      alternateCard: orderCard("7", "Draft", true),
      dialogName: "Удалить позицию?",
      openDialog: (page: Page) =>
        page.getByRole("button", { name: "Удалить", exact: true }).click(),
      prepareDialog: undefined,
      submitDialog: (page: Page) =>
        page
          .getByRole("dialog", { name: "Удалить позицию?" })
          .getByRole("button", { name: "Удалить", exact: true })
          .click(),
      commandMethod: "DELETE",
      commandPath: `/api/client-v1/orders/${orderRef}/items/itm_01ARZ3NDEKTSV4RRFFQ69G5FAV`,
      expectedVersion: "2",
      responseStatus: 200,
    },
    {
      options: {
        aromaScenario: "UnknownOutcome" as const,
        allowUnknownOutcomeReconciliation: true,
      },
      alternateCard: {
        ...orderCard("7", "Confirmed", true, "UnknownOutcome"),
        allowedActions: ["request-aroma-reconciliation"],
      },
      dialogName: "Запросить сверку AROMA?",
      openDialog: (page: Page) =>
        page.getByRole("button", { name: "Запросить сверку AROMA" }).click(),
      prepareDialog: async (page: Page, routeOrder: "A" | "B") => {
        const reason = page
          .getByRole("dialog", { name: "Запросить сверку AROMA?" })
          .getByRole("textbox", { name: "Причина" });
        if (routeOrder === "A")
          assert.equal(
            await reason.inputValue(),
            "",
            "reconciliation reason from B must be discarded on route change",
          );
        await reason.fill(
          routeOrder === "B" ? "Причина сверки B" : "Причина сверки A",
        );
      },
      submitDialog: (page: Page) =>
        page
          .getByRole("dialog", { name: "Запросить сверку AROMA?" })
          .getByRole("button", { name: "Отправить запрос" })
          .click(),
      commandMethod: "POST",
      commandPath: `/api/client-v1/orders/${orderRef}/commands/request-aroma-reconciliation`,
      expectedVersion: "5",
      responseStatus: 202,
    },
  ];

  for (const scenario of scenarios) {
    const page = await context.newPage();
    const telemetry = await installCommonMocks(page, scenario.options);
    const commandRequests: Array<{ method: string; path: string }> = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        path.includes("/commands/") ||
        (request.method() === "DELETE" && path.includes("/items/"))
      ) {
        commandRequests.push({ method: request.method(), path });
      }
    });
    await page.route(
      `**/api/client-v1/orders/${alternateOrderRef}`,
      async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        await fulfillJson(route, {
          ...scenario.alternateCard,
          orderRef: alternateOrderRef,
        });
      },
    );

    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "networkidle",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    const alternateCardRead = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${alternateOrderRef}` &&
        response.request().method() === "GET",
    );
    await page.evaluate((href) => {
      window.history.pushState(window.history.state, "", href);
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: window.history.state }),
      );
    }, `/app/orders/${alternateOrderRef}`);
    await alternateCardRead;
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await scenario.openDialog(page);
    if (scenario.prepareDialog) await scenario.prepareDialog(page, "B");
    const dialog = page.getByRole("dialog", { name: scenario.dialogName });
    await dialog.waitFor();

    const ownerCardRead = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/client-v1/orders/${orderRef}` &&
        response.request().method() === "GET",
    );
    await page.goBack({ waitUntil: "domcontentloaded" });
    await ownerCardRead;
    await expect(dialog).toHaveCount(0);
    assert.equal(new URL(page.url()).pathname, `/app/orders/${orderRef}`);
    assert.deepEqual(
      commandRequests,
      [],
      `${scenario.dialogName} on B must not submit a command while returning to A`,
    );

    await scenario.openDialog(page);
    await page.getByRole("dialog", { name: scenario.dialogName }).waitFor();
    if (scenario.prepareDialog) await scenario.prepareDialog(page, "A");
    const expectedCommand = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === scenario.commandPath &&
        response.request().method() === scenario.commandMethod,
    );
    await scenario.submitDialog(page);
    const commandResponse = await expectedCommand;
    assert.equal(commandResponse.status(), scenario.responseStatus);
    if (scenario.commandMethod === "DELETE") {
      assert.equal(
        commandResponse.request().headers()["if-match-version"],
        scenario.expectedVersion,
      );
    } else {
      assert.equal(
        (
          commandResponse.request().postDataJSON() as {
            expectedVersion: string;
          }
        ).expectedVersion,
        scenario.expectedVersion,
      );
    }
    assert.deepEqual(commandRequests, [
      { method: scenario.commandMethod, path: scenario.commandPath },
    ]);
    if (scenario.dialogName === "Запросить сверку AROMA?") {
      assert.deepEqual(telemetry.reconciliationReasons, ["Причина сверки A"]);
      assert.deepEqual(telemetry.reconciliationExpectedVersions, ["5"]);
    }
    await page.close();
  }
}

function realtimeFixture() {
  const streams = new Set<ServerResponse>();
  const requests: IncomingMessage[] = [];
  let deny = false;
  return {
    streams,
    requests,
    deny(value: boolean) {
      deny = value;
    },
    handler(this: void, request: IncomingMessage, response: ServerResponse) {
      requests.push(request);
      if (deny) {
        response.writeHead(503, { "Content-Type": "application/problem+json" });
        response.end("{}");
        return;
      }
      response.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
      });
      response.write(": fixture native stream\nretry: 100\n\n");
      streams.add(response);
      response.on("close", () => streams.delete(response));
    },
    frame(name: string, data: unknown, id?: string) {
      const text = typeof data === "string" ? data : JSON.stringify(data);
      for (const response of streams)
        response.write(
          `${id ? `id: ${id}\n` : ""}event: ${name}\ndata: ${text}\n\n`,
        );
    },
    drop() {
      for (const response of streams) response.end();
    },
  };
}
type RealtimeFixture = ReturnType<typeof realtimeFixture>;
const readyFrame = {
  connectionId: "00000000-0000-4000-8000-000000000012",
  connectedAt: timestamp,
};
function hintFrame(version: string, ref = orderRef) {
  return {
    subjectType: "order",
    subjectRef: ref,
    ownerVersion: version,
    reason: "OrderChanged",
    correlationId: "00000000-0000-4000-8000-000000000012",
  };
}

async function auditNativeStreams(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const Native = window.EventSource;
    const audit: Array<{
      source: EventSource;
      url: string;
      closed: boolean;
      listeners: Set<EventListenerOrEventListenerObject>;
    }> = [];
    (window as Window & { __realtimeAudit?: typeof audit }).__realtimeAudit =
      audit;
    window.EventSource = class extends Native {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options);
        const record = {
          source: this,
          url: String(url),
          closed: false,
          listeners: new Set<EventListenerOrEventListenerObject>(),
        };
        audit.push(record);
        const add = this.addEventListener.bind(this);
        const remove = this.removeEventListener.bind(this);
        this.addEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          record.listeners.add(listener);
          add(type, listener);
        }) as typeof this.addEventListener;
        this.removeEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          record.listeners.delete(listener);
          remove(type, listener);
        }) as typeof this.removeEventListener;
        this.close = () => {
          record.closed = true;
          Native.prototype.close.call(this);
        };
      }
    };
  });
}
async function nativeAudit(page: Page) {
  return page.evaluate(() =>
    (
      (
        window as Window & {
          __realtimeAudit?: Array<{
            url: string;
            closed: boolean;
            listeners: Set<unknown>;
          }>;
        }
      ).__realtimeAudit ?? []
    ).map((record) => ({
      url: record.url,
      closed: record.closed,
      listeners: record.listeners.size,
    })),
  );
}
async function waitStream(fixture: RealtimeFixture): Promise<void> {
  await expect.poll(() => fixture.streams.size).toBe(1);
}
async function closeRealtimePage(
  page: Page,
  fixture: RealtimeFixture,
): Promise<void> {
  await page.close();
  await expect.poll(() => fixture.streams.size).toBe(0);
}

async function realtimeScenarios(
  context: BrowserContext,
  fixture: RealtimeFixture,
): Promise<number> {
  let executed = 0;
  const passed = (name: string) => {
    executed += 1;
    console.log(`realtime PASS ${executed}: ${name}`);
  };
  const orderPath = `**/api/client-v1/orders/${orderRef}`;
  // Actual native EventSource and first-ready GET/stream opening window.
  for (const inflight of [false, true]) {
    const page = await context.newPage();
    await auditNativeStreams(page);
    await installCommonMocks(page, { nativeRealtime: true });
    let reads = 0;
    let card = orderCard();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(orderPath, async (route) => {
      reads += 1;
      const body = structuredClone(card);
      if (inflight && reads === 1) await gate;
      await fulfillJson(route, body);
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await waitStream(fixture);
    await expect.poll(() => reads).toBe(1);
    if (!inflight)
      await page
        .getByText("версия представления 1", { exact: false })
        .waitFor();
    card = orderCard("2");
    fixture.frame("stream-ready.v1", readyFrame);
    release();
    await page.getByText("версия представления 2", { exact: false }).waitFor();
    assert.equal(reads, 2);
    await page
      .getByLabel("Соединение обновлений")
      .getByText("Подключено", { exact: true })
      .waitFor();
    const audit = await nativeAudit(page);
    assert.equal(
      audit.length,
      1,
      "one native constructor, not a reconnect loop",
    );
    assert.deepEqual(
      audit.map((r) => r.url),
      ["/events"],
    );
    assert.ok(
      fixture.requests
        .at(-1)
        ?.headers.cookie?.includes("__Host-coffee-csrf=test-csrf-token"),
    );
    for (const header of [
      "authorization",
      "x-actor-ref",
      "x-user-id",
      "x-correlation-id",
    ])
      assert.equal(fixture.requests.at(-1)?.headers[header], undefined);
    passed(
      inflight
        ? "first-ready-during-initial-get-race"
        : "first-ready-refetches-missed-owner-change-native-cookie",
    );
    await closeRealtimePage(page, fixture);
  }
  // Strict runtime wire validation, exact query/version semantics and monotonic GET.
  {
    const page = await context.newPage();
    await captureBrowserTelemetry(page);
    await installCommonMocks(page, { nativeRealtime: true });
    let reads = 0;
    const correlationIds: string[] = [];
    let card = { ...orderCard("3"), version: "999" };
    await page.route(orderPath, (route) => {
      reads += 1;
      correlationIds.push(route.request().headers()["x-correlation-id"] ?? "");
      return fulfillJson(route, card);
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    for (const data of [
      "not JSON",
      "null",
      "[]",
      { ...hintFrame("4"), ownerVersion: 4 },
      { ...hintFrame("4"), ownerVersion: "04" },
      { ...hintFrame("4"), subjectRef: customerRef },
      { ...hintFrame("4"), subjectType: "customer" },
      { ...hintFrame("4"), reason: "Paid" },
      { ...hintFrame("4"), correlationId: "bad" },
      { ...hintFrame("4"), items: [] },
      { ...hintFrame("4"), allowedActions: ["confirm"] },
      { ...hintFrame("4"), customer: { displayName: "Injected" } },
      "x".repeat(2049),
    ])
      fixture.frame("resource-invalidated.v1", data);
    fixture.frame("stream-ready.v1", { ...readyFrame, items: [] });
    fixture.frame("stream-reset.v1", { reason: "OTHER" });
    fixture.frame("stream-ready.v1", {
      ...readyFrame,
      connectedAt: "2026-02-30T00:00:00Z",
    });
    fixture.frame("unknown.v1", hintFrame("4"));
    fixture.frame("resource-invalidated.v1", hintFrame("3"));
    fixture.frame("resource-invalidated.v1", hintFrame("2"));
    await page.waitForTimeout(200);
    assert.equal(
      reads,
      1,
      "malformed/business fields/covered versions cannot trigger an owner GET",
    );
    assert.equal(await page.getByText("Injected").count(), 0);
    card = { ...orderCard("4"), version: "999" };
    fixture.frame("resource-invalidated.v1", hintFrame("4"));
    await page.getByText("версия представления 4", { exact: false }).waitFor();
    assert.equal(
      reads,
      2,
      "dedup uses projectionVersion, not Order.version=999",
    );
    assert.equal(correlationIds[1], hintFrame("4").correlationId);
    assert.notEqual(correlationIds[0], correlationIds[1]);
    const events = await page.evaluate(
      () =>
        (window as Window & { __coffeeTelemetry?: BrowserTelemetryEvent[] })
          .__coffeeTelemetry ?? [],
    );
    assert.ok(
      events.some(
        (event) =>
          event.name === "ui.query.result" &&
          event.correlationId === correlationIds[1],
      ),
    );
    fixture.frame("resource-invalidated.v1", hintFrame("4"));
    fixture.frame("resource-invalidated.v1", hintFrame("3"));
    await page.waitForTimeout(150);
    assert.equal(reads, 2);
    card = { ...orderCard("2"), version: "999" };
    fixture.frame("resource-invalidated.v1", hintFrame("5"));
    await expect.poll(() => reads).toBe(3);
    await page.waitForTimeout(150);
    await page.getByText("версия представления 4", { exact: false }).waitFor();
    passed(
      "strict-metadata-schema-no-cache-patch-projection-only-dedup-monotonic-get",
    );
    await closeRealtimePage(page, fixture);
  }
  // Populate inactive details and Customer/Catalog queries through real routes.
  {
    const page = await context.newPage();
    await installCommonMocks(page, { nativeRealtime: true });
    const other = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAW";
    let reads = 0,
      otherReads = 0,
      searchReads = 0;
    page.on("request", (request) => {
      if (/\/(customers|catalog\/products)(?:\?|$)/u.test(request.url()))
        searchReads += 1;
    });
    await page.route(orderPath, (route) => {
      reads += 1;
      return fulfillJson(route, orderCard());
    });
    await page.route(`**/api/client-v1/orders/${other}`, (route) => {
      otherReads += 1;
      return fulfillJson(route, { ...orderCard(), orderRef: other });
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    await page
      .getByRole("link", { name: "Клиенты", exact: true })
      .first()
      .click();
    await page.getByRole("textbox", { name: "Поиск клиента" }).fill("Иван");
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await page.evaluate((ref) => {
      history.pushState(null, "", `/app/catalog?orderRef=${ref}&q=coffee`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, orderRef);
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    const catalogReads = searchReads;
    const activeReads = reads;
    fixture.frame("stream-ready.v1", readyFrame);
    await expect.poll(() => reads).toBe(activeReads + 1);
    await page.waitForTimeout(100);
    assert.equal(
      searchReads,
      catalogReads,
      "ready cannot invalidate active Catalog or cached Customer search",
    );
    await page
      .getByRole("link", { name: "Клиенты", exact: true })
      .first()
      .click();
    await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
    const inactiveReads = reads;
    fixture.frame("stream-ready.v1", readyFrame);
    fixture.frame("stream-reset.v1", { reason: "REPLAY_UNAVAILABLE" });
    fixture.frame("resource-invalidated.v1", hintFrame("2"));
    await page.waitForTimeout(200);
    assert.equal(reads, inactiveReads, "inactive Order must not eagerly fetch");
    const beforeSearch = searchReads;
    fixture.frame("stream-reset.v1", { reason: "REPLAY_UNAVAILABLE" });
    await page.waitForTimeout(100);
    assert.equal(searchReads, beforeSearch);
    // Native history navigation, not full reload, keeps one stream and existing cache.
    await page.evaluate((ref) => {
      history.pushState(null, "", `/app/orders/${ref}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, other);
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await expect.poll(() => otherReads).toBe(1);
    fixture.frame("resource-invalidated.v1", hintFrame("2"));
    fixture.frame(
      "resource-invalidated.v1",
      hintFrame("2", "ord_01ARZ3NDEKTSV4RRFFQ69G5FAX"),
    );
    await page.waitForTimeout(100);
    assert.equal(otherReads, 1);
    assert.equal(reads, inactiveReads);
    fixture.frame("stream-reset.v1", { reason: "REPLAY_UNAVAILABLE" });
    await expect.poll(() => otherReads).toBe(2);
    assert.equal(reads, inactiveReads);
    assert.equal(searchReads, beforeSearch);
    passed(
      "reset-existing-detail-prefix-exact-hint-isolation-no-inactive-fetch",
    );
    await closeRealtimePage(page, fixture);
  }
  // SSE owner reads preserve fatal barriers; older/divergent successful HTTP is not recovery.
  for (const fatal of [403, 404] as const) {
    const page = await context.newPage();
    await installCommonMocks(page, { nativeRealtime: true });
    let reads = 0;
    let mode: number | "older" | "divergent" = 200;
    await page.route(orderPath, (route) => {
      reads += 1;
      if (mode === "older") return fulfillJson(route, orderCard("1"));
      if (mode === "divergent")
        return fulfillJson(route, {
          ...orderCard("3"),
          customer: { customerRef, displayName: "Injected private" },
        });
      if (mode === 200) return fulfillJson(route, orderCard("3"));
      return fulfillJson(
        route,
        {
          type: "about:blank",
          title: "Denied",
          status: mode,
          code: mode === 404 ? "ORDER_NOT_FOUND" : "PERMISSION_DENIED",
          detail: "Denied",
          instance: `/api/client-v1/orders/${orderRef}`,
          correlationId: readyFrame.connectionId,
          errors: [],
        },
        mode,
      );
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    mode = fatal;
    fixture.frame("resource-invalidated.v1", hintFrame("4"));
    await expect
      .poll(async () =>
        page.getByRole("heading", { name: "Иван Петров" }).count(),
      )
      .toBe(0);
    for (const next of ["older", "divergent", 503] as const) {
      mode = next;
      const before = reads;
      fixture.frame("resource-invalidated.v1", hintFrame("4"));
      await expect.poll(() => reads).toBeGreaterThan(before);
      await page.waitForTimeout(650);
      assert.equal(
        await page.getByRole("heading", { name: "Иван Петров" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("heading", { name: "Injected private" }).count(),
        0,
      );
    }
    mode = 200;
    fixture.frame("resource-invalidated.v1", hintFrame("4"));
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    passed(
      `fatal-${fatal}-older-divergent-unavailable-privacy-barrier-accepted-owner-recovery`,
    );
    await closeRealtimePage(page, fixture);
  }
  // Malformed owner success and equal-version divergence hide old private data;
  // only an accepted current owner response clears that protocol barrier.
  {
    const page = await context.newPage();
    await installCommonMocks(page, { nativeRealtime: true });
    let reads = 0;
    let mode: "current" | "malformed" | "older" | "divergent" | "newer" =
      "current";
    await page.route(orderPath, (route) => {
      reads += 1;
      if (mode === "malformed")
        return fulfillJson(route, {
          ...orderCard("3"),
          allowedActions: "confirm",
        });
      if (mode === "older") return fulfillJson(route, orderCard("1"));
      if (mode === "divergent")
        return fulfillJson(route, {
          ...orderCard("3"),
          customer: { customerRef, displayName: "Injected private" },
        });
      return fulfillJson(route, orderCard(mode === "newer" ? "4" : "3"));
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    mode = "malformed";
    fixture.frame("resource-invalidated.v1", hintFrame("4"));
    await expect
      .poll(async () =>
        page.getByRole("heading", { name: "Иван Петров" }).count(),
      )
      .toBe(0);
    for (const next of ["older", "divergent"] as const) {
      mode = next;
      const before = reads;
      fixture.frame("resource-invalidated.v1", hintFrame("4"));
      await expect.poll(() => reads).toBeGreaterThan(before);
      await page.waitForTimeout(100);
      assert.equal(
        await page.getByRole("heading", { name: "Иван Петров" }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("heading", { name: "Injected private" }).count(),
        0,
      );
    }
    mode = "current";
    fixture.frame("stream-reset.v1", { reason: "REPLAY_UNAVAILABLE" });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    mode = "divergent";
    fixture.frame("resource-invalidated.v1", hintFrame("4"));
    await expect
      .poll(async () =>
        page.getByRole("heading", { name: "Иван Петров" }).count(),
      )
      .toBe(0);
    mode = "newer";
    fixture.frame("stream-ready.v1", readyFrame);
    await page.getByText("версия представления 4", { exact: false }).waitFor();
    passed(
      "fatal-owner-protocol-malformed-divergent-private-data-hidden-accepted-recovery",
    );
    await closeRealtimePage(page, fixture);
  }
  {
    const page = await context.newPage();
    await auditNativeStreams(page);
    const controls = await installCommonMocks(page, { nativeRealtime: true });
    let expired = false;
    await page.route(orderPath, (route) =>
      expired
        ? fulfillJson(
            route,
            {
              type: "about:blank",
              title: "Expired",
              status: 401,
              code: "AUTHENTICATION_REQUIRED",
              detail: "Session ended",
              instance: `/api/client-v1/orders/${orderRef}`,
              correlationId: readyFrame.connectionId,
              errors: [],
            },
            401,
          )
        : fulfillJson(route, orderCard()),
    );
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    controls.setSessionAvailable(false);
    expired = true;
    fixture.frame("resource-invalidated.v1", hintFrame("2"));
    await page.getByText("Требуется вход", { exact: true }).waitFor();
    await expect
      .poll(
        async () => (await nativeAudit(page)).filter((r) => !r.closed).length,
      )
      .toBe(0);
    assert.ok((await nativeAudit(page)).every((r) => r.listeners === 0));
    assert.equal(
      await page.getByRole("heading", { name: "Иван Петров" }).count(),
      0,
    );
    passed(
      "owner-401-invalidates-session-closes-stream-and-hides-private-card",
    );
    await closeRealtimePage(page, fixture);
  }
  // Session switch while SSE-driven owner GET is in flight, stale frame, and logout.
  {
    const page = await context.newPage();
    await auditNativeStreams(page);
    await page.clock.install();
    const controls = await installCommonMocks(page, { nativeRealtime: true });
    let reads = 0,
      held = false,
      release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(orderPath, async (route) => {
      reads += 1;
      const stale = held && reads === 2;
      if (stale) await gate;
      await fulfillJson(route, orderCard(stale ? "9" : "1"));
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    held = true;
    fixture.frame("resource-invalidated.v1", hintFrame("9"));
    await expect.poll(() => reads).toBe(2);
    await page
      .getByLabel("Соединение обновлений")
      .getByText("Обновление состояния")
      .waitFor();
    await page.setViewportSize({ width: 375, height: 900 });
    const width = await page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }));
    assert.ok(
      width.scroll <= width.client + 1,
      `realtime status must reflow at 375px: ${JSON.stringify(width)}`,
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    controls.switchActor();
    await page.clock.fastForward(31_000);
    await page.getByText("operator-2", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
    release();
    await page.clock.fastForward(500);
    const audit = await nativeAudit(page);
    assert.equal(audit.length, 2);
    assert.equal(audit[0]?.closed, true);
    assert.equal(audit[0]?.listeners, 0);
    assert.equal(audit[1]?.closed, false);
    const readsAfterSwitch = reads;
    await page.evaluate((data) => {
      const audit = (
        window as Window & { __realtimeAudit?: Array<{ source: EventSource }> }
      ).__realtimeAudit;
      audit?.[0]?.source.dispatchEvent(
        new MessageEvent("resource-invalidated.v1", {
          data: JSON.stringify(data),
        }),
      );
    }, hintFrame("10"));
    await page.clock.fastForward(500);
    assert.equal(reads, readsAfterSwitch);
    assert.equal(
      await page.getByText("версия представления 9", { exact: false }).count(),
      0,
    );
    // Экран клиентов после смены actor показывает список, поэтому карточку
    // заказа проверяем по её собственному заголовку состава.
    assert.equal(
      await page.getByRole("heading", { name: "Состав заказа" }).count(),
      0,
    );
    await page.getByRole("button", { name: "Выйти", exact: true }).click();
    await page
      .getByRole("button", { name: "Завершить сессию", exact: true })
      .click();
    await page.getByText("Требуется вход", { exact: true }).waitFor();
    await expect
      .poll(
        async () => (await nativeAudit(page)).filter((r) => !r.closed).length,
      )
      .toBe(0);
    assert.ok((await nativeAudit(page)).every((r) => r.listeners === 0));
    await page.clock.fastForward(31_000);
    assert.equal(
      await page
        .getByText("Автоматические обновления недоступны", { exact: true })
        .count(),
      0,
    );
    passed(
      "session-switch-aborts-old-refetch-removes-listeners-stale-frames-logout-cleans-timer",
    );
    await closeRealtimePage(page, fixture);
  }
  // Native retry + Last-Event-ID, then 30-second transport banner/manual safe owner GET.
  {
    const page = await context.newPage();
    await auditNativeStreams(page);
    await page.clock.install();
    await installCommonMocks(page, { nativeRealtime: true });
    let reads = 0,
      posts = 0;
    page.on("request", (request) => {
      if (request.method() !== "GET") posts += 1;
    });
    await page.route(orderPath, (route) => {
      reads += 1;
      return fulfillJson(route, orderCard());
    });
    await page.goto(`${origin}/app/orders/${orderRef}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await waitStream(fixture);
    const msg = "msg_01ARZ3NDEKTSV4RRFFQ69G5FAV";
    fixture.frame("resource-invalidated.v1", hintFrame("1"), msg);
    await page.waitForTimeout(150);
    const requestCount = fixture.requests.length;
    fixture.drop();
    await expect
      .poll(() => fixture.requests.length)
      .toBeGreaterThan(requestCount);
    await waitStream(fixture);
    assert.equal(fixture.requests.at(-1)?.headers["last-event-id"], msg);
    assert.equal(
      (await nativeAudit(page)).length,
      1,
      "native reconnect reuses the same EventSource",
    );
    fixture.frame("stream-ready.v1", readyFrame);
    await expect.poll(() => reads).toBe(2);
    await page.clock.pauseAt(
      await page.evaluate(() =>
        Math.ceil(performance.timeOrigin + performance.now()),
      ),
    );
    fixture.deny(true);
    fixture.drop();
    await page
      .getByLabel("Соединение обновлений")
      .getByText("Переподключение")
      .waitFor();
    await page.clock.fastForward(29_999);
    assert.equal(
      await page
        .getByText("Автоматические обновления недоступны", { exact: true })
        .count(),
      0,
    );
    await page.clock.fastForward(1);
    await page
      .getByText("Автоматические обновления недоступны", { exact: true })
      .waitFor();
    const before = reads;
    await page
      .getByRole("button", { name: "Проверить данные заказов" })
      .click();
    await expect.poll(() => reads).toBe(before + 1);
    assert.equal(posts, 0, "manual fallback never resubmits commands");
    await page.getByText("Черновик", { exact: true }).waitFor();
    assert.equal((await nativeAudit(page)).length, 1);
    passed(
      "native-retry-last-event-id-30s-banner-manual-owner-get-not-business-state",
    );
    // Clock is context-wide: subsequent non-realtime pages need running timers.
    await page.clock.resume();
    await closeRealtimePage(page, fixture);
    fixture.deny(false);
  }
  assert.ok(executed >= 8, "realtime group cannot report a vacuous pass");
  // Realtime инвалидирует список заказов; закрытая строка не тянет карточку.
  {
    const page = await context.newPage();
    await installCommonMocks(page, { nativeRealtime: true });
    const listReads: string[] = [];
    const cardReads: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/client-v1/orders")
        listReads.push(url.pathname);
      if (url.pathname.startsWith("/api/client-v1/orders/ord_"))
        cardReads.push(url.pathname);
    });
    await page.goto(`${origin}/app/orders`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: `№ ${orderRef}` }).waitFor();
    await waitStream(fixture);
    await expect.poll(() => listReads.length).toBeGreaterThan(0);
    assert.equal(cardReads.length, 0);
    const baseline = listReads.length;
    fixture.frame("resource-invalidated.v1", hintFrame("2"));
    await expect.poll(() => listReads.length).toBeGreaterThan(baseline);
    await page.getByRole("button", { name: `№ ${orderRef}` }).waitFor();
    assert.equal(cardReads.length, 0, "закрытая строка не тянет карточку");
    const afterListRefresh = listReads.length;
    await page.getByRole("button", { name: `№ ${orderRef}` }).click();
    await expect.poll(() => cardReads.length).toBe(1);
    fixture.frame("resource-invalidated.v1", hintFrame("3"));
    await expect.poll(() => listReads.length).toBeGreaterThan(afterListRefresh);
    await expect.poll(() => cardReads.length).toBe(2);
    passed("list-invalidation-refreshes-list-without-closed-card-reads");
    await closeRealtimePage(page, fixture);
  }
  return executed;
}

async function main(): Promise<void> {
  const fixture = realtimeFixture();
  const server: PreviewServer = await preview({
    configFile: resolve(appRoot, "vite.config.ts"),
    preview: { host: "127.0.0.1", port, strictPort: true },
    root: appRoot,
    plugins: [
      {
        name: "native-realtime-fixture",
        configurePreviewServer(server) {
          server.middlewares.use("/events", fixture.handler);
        },
      },
    ],
  });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    const browserErrors: string[] = [];
    const externalRequests: string[] = [];
    context.on("page", (page) => {
      page.on("console", (message) => {
        if (
          message.type() === "error" &&
          !message.text().includes("Failed to load resource")
        )
          browserErrors.push(message.text());
      });
      page.on("pageerror", (error) => browserErrors.push(error.message));
      page.on("request", (request) => {
        const requestUrl = new URL(request.url());
        if (requestUrl.origin !== origin) externalRequests.push(request.url());
      });
    });
    await context.addCookies([
      {
        domain: "localhost",
        name: "__Host-coffee-csrf",
        path: "/",
        secure: true,
        value: "test-csrf-token",
      },
    ]);
    const group = process.env.WEB_TEST_GROUP ?? "all";
    // Точечный выбор сценария нужен QA для адресуемых утверждений по
    // acceptance criteria: один запуск — один сценарий и один exit code.
    const selectedScenarios = process.env.WEB_TEST_SCENARIO?.split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
    let scenariosExecuted = 0;
    const scenario = async (
      name: string,
      run: () => Promise<void>,
    ): Promise<void> => {
      if (selectedScenarios && !selectedScenarios.includes(name)) return;
      await run();
      scenariosExecuted += 1;
      console.log(`scenario PASS ${name}`);
    };
    if (["all", "realtime"].includes(group)) {
      const executed = await realtimeScenarios(context, fixture);
      console.log(`realtime: executed ${executed} scenarios`);
    }
    if (["all", "accessibility", "routes"].includes(group))
      await happyPath(context);
    if (["all", "routes", "registry"].includes(group))
      await ordersCatalogFiltersAndCardReturn(context);
    if (["all", "routes", "registry"].includes(group))
      await ordersListStates(context);

    if (["all", "routes"].includes(group)) {
      await scenario("newOrderEmptyParity", () => newOrderEmptyParity(context));
      await scenario("newOrderComposer", () => newOrderComposer(context));
      await scenario("newOrderCategoryFilters", () =>
        newOrderCategoryFilters(context),
      );
      await scenario("catalogRegistryAndProductCard", () =>
        catalogRegistryAndProductCard(context),
      );
      await scenario("emptyComposerBlocksDraft", () =>
        emptyComposerBlocksDraft(context),
      );
      await scenario("directProductLinkWithoutReadShowsExplicitState", () =>
        directProductLinkWithoutReadShowsExplicitState(context),
      );
      await scenario("composerCustomerPagination", () =>
        composerCustomerPagination(context),
      );
      await scenario("composerKeepsTwoGrinds", () =>
        composerKeepsTwoGrinds(context),
      );
      await scenario("orderRouteDialogsResetOnBrowserBack", () =>
        orderRouteDialogsResetOnBrowserBack(context),
      );
      await scenario("ordersCatalogFiltersAndCardReturn", () =>
        ordersCatalogFiltersAndCardReturn(context),
      );
      await scenario("routeSemantics", () => routeSemantics(context));
      await scenario("customersRegistryAndDetails", () =>
        customersRegistryAndDetails(context),
      );
      await scenario("customersEmptySearchAndCreateConflict", () =>
        customersEmptySearchAndCreateConflict(context),
      );
      await scenario("customersStatsUnavailable", () =>
        customersStatsUnavailable(context),
      );
      await scenario("customersShortQueryTypedHint", () =>
        customersShortQueryTypedHint(context),
      );
      await scenario("missingOrderUsesRouteRecovery", () =>
        missingOrderUsesRouteRecovery(context),
      );
      await scenario("fatalOrderRefetchHidesCachedCard", () =>
        fatalOrderRefetchHidesCachedCard(context),
      );
      await scenario("browserBackDoesNotRepeatDraft", () =>
        browserBackDoesNotRepeatDraft(context),
      );
      await scenario("staleQuoteAndConcurrentChange", () =>
        staleQuoteAndConcurrentChange(context),
      );
      await scenario("confirmConflictClosesDialog", () =>
        confirmConflictClosesDialog(context),
      );
      await scenario("confirmAndEditorConflictShareWriteGuard", () =>
        confirmAndEditorConflictShareWriteGuard(context),
      );
      await scenario("staleConflictReadKeepsWritesBlocked", () =>
        staleConflictReadKeepsWritesBlocked(context),
      );
      await scenario("staleProjectionAcceptanceKeepsWritesBlocked", () =>
        staleProjectionAcceptanceKeepsWritesBlocked(context),
      );
      await scenario("stagedBatchConflictReadsDraftOnce", () =>
        stagedBatchConflictReadsDraftOnce(context),
      );
      await scenario("expiredQuoteCanBeRefreshedAtSameQuantity", () =>
        expiredQuoteCanBeRefreshedAtSameQuantity(context),
      );
      await scenario("quoteUsesCanonicalQuantity", () =>
        quoteUsesCanonicalQuantity(context),
      );
      await scenario("orderCardConfirmationRequiresSavedQuantities", () =>
        orderCardConfirmationRequiresSavedQuantities(context),
      );
      await scenario("deleteItemReturnsFocusToItemsHeading", () =>
        deleteItemReturnsFocusToItemsHeading(context),
      );
      await scenario(
        "actorChangeClearsCustomerFormAfterPeriodicSessionCheck",
        () => actorChangeClearsCustomerFormAfterPeriodicSessionCheck(context),
      );
      await scenario("unavailableSessionHidesPrivateRoutes", () =>
        unavailableSessionHidesPrivateRoutes(context),
      );
      await scenario("forbiddenResourceKeepsSessionAndShowsRightsError", () =>
        forbiddenResourceKeepsSessionAndShowsRightsError(context),
      );
      await scenario("cachedCustomersAreHiddenAfterForbiddenRefetch", () =>
        cachedCustomersAreHiddenAfterForbiddenRefetch(context),
      );
      await scenario(
        "cachedCatalogRefetchKeepsAccessAndAvailabilitySeparate",
        () => cachedCatalogRefetchKeepsAccessAndAvailabilitySeparate(context),
      );
      await scenario("unavailableDependenciesPreserveOperatorContext", () =>
        unavailableDependenciesPreserveOperatorContext(context),
      );
      await scenario("grindSelectionFlows", () => grindSelectionFlows(context));
      await scenario("aromaBlockedAndUnknownOutcomeUseOwnerActions", () =>
        aromaBlockedAndUnknownOutcomeUseOwnerActions(context),
      );
      await scenario("malformedResponse", () => malformedResponse(context));
    }
    if (["all", "idempotency"].includes(group)) {
      await scenario("ambiguousRecovery", () => ambiguousRecovery(context));
      await scenario("actorSwitchBlocksRecovery", () =>
        actorSwitchBlocksRecovery(context),
      );
      await scenario("replayFreshSessionBlocksActorConfusion", () =>
        replayFreshSessionBlocksActorConfusion(context),
      );
      await scenario("replayRejectsTerminalFromAnotherOperation", () =>
        replayRejectsTerminalFromAnotherOperation(context),
      );
      await scenario("sameActorReauthPreservesExplicitRecovery", () =>
        sameActorReauthPreservesExplicitRecovery(context),
      );
      await scenario("missingCsrfBlocksMutation", () =>
        missingCsrfBlocksMutation(context),
      );
      await scenario("freshSessionBlocksActorConfusion", () =>
        freshSessionBlocksActorConfusion(context),
      );
      await scenario("csrfChangeDuringIntentPreparationBlocksMutation", () =>
        csrfChangeDuringIntentPreparationBlocksMutation(context),
      );
      await scenario("logoutDuringFingerprintDoesNotCreateIntent", () =>
        logoutDuringFingerprintDoesNotCreateIntent(context),
      );
      await scenario("mismatchedProblemStatusRetainsIntent", () =>
        mismatchedProblemStatusRetainsIntent(context),
      );
      await scenario("reconciliationAcceptanceCannotBeResubmitted", () =>
        reconciliationAcceptanceCannotBeResubmitted(context),
      );
      await scenario("reconciliationUnlocksAfterNewOwnerProjection", () =>
        reconciliationUnlocksAfterNewOwnerProjection(context),
      );
      await scenario("reconciliationStaysBlockedDuringOwnerRefresh", () =>
        reconciliationStaysBlockedDuringOwnerRefresh(context),
      );
      await scenario("replayDoesNotPublishHistoricalCard", () =>
        replayDoesNotPublishHistoricalCard(context),
      );
      await scenario("replayVerificationUpdatesExactOrderQuery", () =>
        replayVerificationUpdatesExactOrderQuery(context),
      );
      await scenario("lateMutationCannotRestoreAfterFatalOwnerRead", () =>
        lateMutationCannotRestoreAfterFatalOwnerRead(context),
      );
      await scenario("explicitLogoutClearsRecovery", () =>
        explicitLogoutClearsRecovery(context),
      );
      await scenario("expiredSessionHidesPrivateRoutes", () =>
        expiredSessionHidesPrivateRoutes(context),
      );
    }
    if (selectedScenarios && scenariosExecuted !== selectedScenarios.length)
      throw new Error(
        `WEB_TEST_SCENARIO=${selectedScenarios.join(",")}: выполнено ${scenariosExecuted} из ${selectedScenarios.length} сценариев группы ${group}`,
      );
    if (["all", "accessibility"].includes(group))
      await serverValidationIsAssociated(context);
    assert.deepEqual(
      browserErrors,
      [],
      `unexpected browser errors: ${browserErrors.join(" | ")}`,
    );
    assert.deepEqual(
      externalRequests,
      [],
      `unexpected external requests: ${externalRequests.join(" | ")}`,
    );
    await context.close();
  } finally {
    await browser?.close();
    await server.close();
  }
}

type ServedControls = {
  actor: (actorRef: string, permissions?: string[]) => void;
  failures: (next: Record<string, number>) => void;
  reset: () => void;
  conflict: () => void;
  divergentProjection: () => void;
  olderProjection: () => void;
  hold: () => void;
  release: () => void;
  records: () => Array<{ operation?: string; method?: string }>;
  expiry: () => Promise<void>;
  expire: () => void;
};

export async function runServedBrowser(
  context: BrowserContext,
  base: string,
  evidence: string,
  controls: ServedControls,
): Promise<void> {
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const network: Array<{ method: string; path: string; status: number }> = [];
  page.on("response", (response) =>
    network.push({
      method: response.request().method(),
      path: new URL(response.url()).pathname,
      status: response.status(),
    }),
  );
  try {
    const absent = await context.request.get(`${base}/auth/session`);
    assert.equal(absent.status(), 401);
    const login = await context.request.get(
      `${base}/auth/login?returnTo=/app/customers`,
      { maxRedirects: 0 },
    );
    assert.equal(login.status(), 303);
    const authorization = new URL(login.headers()["location"] ?? "");
    const state = authorization.searchParams.get("state");
    assert.ok(state);
    await page.goto(
      `${base}/auth/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(state)}`,
    );
    const cookies = await context.cookies(base);
    for (const [name, httpOnly] of [
      ["__Host-coffee-session", true],
      ["__Host-coffee-csrf", false],
    ] as const) {
      const cookie = cookies.find((entry) => entry.name === name);
      assert.ok(cookie);
      assert.equal(cookie.secure, true);
      assert.equal(cookie.httpOnly, httpOnly);
      assert.equal(cookie.path, "/");
      assert.equal(cookie.sameSite, "Lax");
    }
    const session = await context.request.get(`${base}/auth/session`);
    network.push({
      method: "GET",
      path: "/auth/session",
      status: session.status(),
    });
    assert.equal(
      session.status(),
      200,
      "actual production session must be available after successful OIDC callback",
    );
    await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
    for (const [route, heading] of [
      ["/app/customers", "Клиенты"],
      ["/app/catalog", "Товары"],
      ["/app/orders", "Заказы"],
      ["/app/orders/new", "Новый заказ"],
      [`/app/orders/${orderRef}`, "Иван Петров"],
    ]) {
      assert.equal((await page.goto(`${base}${route}`))?.status(), 200);
      await page.getByText(heading!, { exact: true }).first().waitFor();
      if (route === "/app/catalog")
        await page.getByRole("table", { name: "Товары" }).waitFor();
      assert.equal((await page.reload())?.status(), 200);
      await page.getByText(heading!, { exact: true }).first().waitFor();
    }
    const assetPaths = [
      ...new Set(
        network
          .filter(
            (r) => r.path.startsWith("/assets/") && /\.(js|css)$/u.test(r.path),
          )
          .map((r) => r.path),
      ),
    ];
    assert.ok(
      assetPaths.some((p) => p.endsWith(".js")) &&
        assetPaths.some((p) => p.endsWith(".css")),
    );
    for (const assetPath of assetPaths) {
      assert.match(assetPath, /-[A-Za-z0-9_-]{8,}\.(js|css)$/u);
      const asset = await context.request.get(`${base}${assetPath}`);
      assert.equal(asset.status(), 200);
      assert.match(asset.headers()["cache-control"] ?? "", /immutable/u);
      assert.ok((await asset.body()).length > 0);
    }
    for (const route of [
      "/assets/missing.js",
      "/api/client-v1/missing",
      "/events/missing",
    ]) {
      const response = await context.request.get(`${base}${route}`);
      assert.equal(response.status(), 404);
      assert.equal((await response.text()).includes('<div id="root">'), false);
    }
    await page.goto(`${base}/`);
    await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
    const tabTo = async (
      locator: ReturnType<Page["getByRole"]>,
    ): Promise<void> => {
      await locator.waitFor({ state: "visible" });
      for (let i = 0; i < 100; i += 1) {
        if (
          await locator.evaluate(
            (node) =>
              node === document.activeElement ||
              node.contains(document.activeElement),
          )
        )
          return;
        await page.keyboard.press("Tab");
      }
      assert.fail(`Keyboard focus could not reach ${String(locator)}`);
    };
    const press = async (
      locator: ReturnType<Page["getByRole"]>,
    ): Promise<void> => {
      await tabTo(locator);
      await page.keyboard.press("Enter");
    };
    const type = async (
      locator: ReturnType<Page["getByRole"]>,
      value: string,
    ): Promise<void> => {
      await tabTo(locator);
      await page.keyboard.press("Control+A");
      await page.keyboard.type(value);
    };
    await press(page.getByRole("button", { name: "Новый клиент" }));
    const dialog = page.getByRole("dialog", { name: "Новый клиент" });
    await type(
      dialog.getByRole("textbox", { name: "Имя", exact: true }),
      "Иван Петров",
    );
    await type(
      dialog.getByRole("textbox", { name: "Телефон", exact: true }),
      "+79991234567",
    );
    await press(dialog.getByRole("button", { name: "Создать" }));
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await press(page.getByRole("button", { name: "Новый заказ" }));
    await page.getByRole("heading", { name: "Новый заказ" }).waitFor();
    await press(
      page.getByRole("button", { name: /^Добавить .+ в заказ$/u }).first(),
    );
    await press(page.getByRole("button", { name: "Создать черновик" }));
    await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
    await press(page.getByRole("link", { name: "Открыть каталог" }));
    await page.getByRole("heading", { name: "Поиск товаров" }).waitFor();
    await type(
      page.getByRole("textbox", { name: "Название товара" }),
      "капучино",
    );
    await press(page.getByRole("button", { name: "Найти" }));
    await page.getByRole("heading", { name: "Капучино" }).waitFor();
    await type(
      page.getByRole("textbox", { name: "Количество для Капучино" }),
      "2",
    );
    await press(page.getByRole("button", { name: "Добавить" }));
    await page.getByText("Товар добавлен", { exact: true }).waitFor();
    await press(page.getByRole("link", { name: "К заказу" }).first());
    await page.getByText("500,00 ₽").first().waitFor();
    await press(page.getByRole("button", { name: "Подтвердить заказ" }));
    await press(
      page
        .getByRole("dialog", { name: "Подтвердить заказ?" })
        .getByRole("button", { name: "Подтвердить", exact: true }),
    );
    await page.getByText("Подтверждён").waitFor();
    await page.screenshot({
      path: resolve(evidence, "served-happy-path.png"),
      fullPage: true,
    });
    await press(page.getByRole("button", { name: "Запросить сверку AROMA" }));
    const reconciliation = page.getByRole("dialog", {
      name: "Запросить сверку AROMA?",
    });
    await type(
      reconciliation.getByRole("textbox", { name: "Причина" }),
      "Проверка isolated fixture",
    );
    await press(
      reconciliation.getByRole("button", { name: "Отправить запрос" }),
    );
    await reconciliation.waitFor({ state: "hidden" });
    const scenarios: Array<{
      name: string;
      status: string;
      boundary?: string;
    }> = [
      "default-clock-crypto-login-keyboard-happy-path",
      "four-deep-links-and-reload-render-ui",
      "fresh-built-hashed-assets-immutable",
      "missing-assets-api-events-no-spa-fallback",
      "absent-session-native-401",
      "root-navigation",
    ].map((name) => ({ name, status: "pass" }));
    const { writeFile } = await import("node:fs/promises");
    const passed = async (name: string, boundary?: string): Promise<void> => {
      scenarios.push({
        name,
        status: "pass",
        ...(boundary ? { boundary } : {}),
      });
      await page.screenshot({
        path: resolve(evidence, `${name}.png`),
        fullPage: true,
      });
      await writeFile(
        resolve(evidence, "scenarios.json"),
        JSON.stringify(scenarios, null, 2),
      );
    };
    const loginWithoutNavigation = async (): Promise<void> => {
      const start = await context.request.get(
        `${base}/auth/login?returnTo=/app/customers`,
        { maxRedirects: 0 },
      );
      assert.equal(start.status(), 303);
      const value = new URL(start.headers()["location"] ?? "").searchParams.get(
        "state",
      );
      assert.ok(value);
      const callback = await context.request.get(
        `${base}/auth/callback?state=${encodeURIComponent(value)}&code=${encodeURIComponent(value)}`,
        { maxRedirects: 0 },
      );
      assert.equal(callback.status(), 303);
      assert.equal(
        (await context.request.get(`${base}/auth/session`)).status(),
        200,
      );
    };
    const nav = (name: string) =>
      page
        .getByRole("navigation", { name: "Основная навигация" })
        .getByRole("link", { name, exact: true });
    await page.clock.install();
    // Native UI links and browser Back, not history injection or browser interception.
    for (const resource of ["customers", "catalog"] as const) {
      controls.reset();
      controls.actor("served-operator");
      await loginWithoutNavigation();
      const path =
        resource === "customers"
          ? "/app/customers?q=иван"
          : `/app/catalog?orderRef=${orderRef}&q=капучино`;
      const heading = resource === "customers" ? "Иван Петров" : "Капучино";
      const operation =
        resource === "customers" ? "searchCustomers" : "searchCatalogProducts";
      for (const status of [403, 503] as const) {
        controls.failures({});
        await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
        await page.getByRole("heading", { name: heading }).waitFor();
        await press(nav("Новый заказ"));
        await page
          .getByRole("heading", { name: "Новый заказ", exact: true })
          .waitFor();
        if (status === 403) {
          controls.actor("served-operator", []);
          await loginWithoutNavigation();
        } else controls.failures({ [operation]: 503 });
        await page.clock.fastForward(31_000);
        const failed = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname ===
              (resource === "customers"
                ? "/api/client-v1/customers"
                : "/api/client-v1/catalog/products") && r.status() === status,
        );
        await page.goBack();
        await failed;
        if (status === 403) {
          await page.getByText("Недостаточно прав", { exact: true }).waitFor();
          assert.equal(
            await page.getByRole("heading", { name: heading }).count(),
            0,
          );
          if (resource === "customers") {
            assert.equal(await page.getByText("+799••••4567").count(), 0);
            assert.equal(
              await page.getByText(customerRef, { exact: true }).count(),
              0,
            );
            assert.equal(
              await page.getByRole("row", { name: /Иван Петров/u }).count(),
              0,
            );
          } else {
            assert.equal(
              await page
                .getByRole("button", { name: "Добавить", exact: true })
                .count(),
              0,
            );
            assert.equal(
              await page
                .getByRole("textbox", { name: "Количество для Капучино" })
                .count(),
              0,
            );
          }
          assert.equal(
            (await context.request.get(`${base}/auth/session`)).status(),
            200,
          );
          await passed(`${resource}-native-back-real-permission-403`);
          // A following 503 cannot resurrect the already denied cache.
          controls.actor("served-operator");
          await loginWithoutNavigation();
          await page.clock.fastForward(31_000);
          controls.failures({ [operation]: 503 });
          await press(nav("Новый заказ"));
          await page
            .getByRole("heading", { name: "Новый заказ", exact: true })
            .waitFor();
          const unavailable = page.waitForResponse(
            (r) =>
              new URL(r.url()).pathname.includes(
                resource === "customers" ? "/customers" : "/catalog/products",
              ) && r.status() === 503,
          );
          await page.goBack();
          await unavailable;
          assert.equal(
            await page.getByRole("heading", { name: heading }).count(),
            0,
          );
          if (resource === "customers") {
            assert.equal(await page.getByText("+799••••4567").count(), 0);
            assert.equal(
              await page.getByText(customerRef, { exact: true }).count(),
              0,
            );
            assert.equal(
              await page.getByRole("row", { name: /Иван Петров/u }).count(),
              0,
            );
          } else {
            assert.equal(
              await page
                .getByRole("button", { name: "Добавить", exact: true })
                .count(),
              0,
            );
            assert.equal(
              await page
                .getByRole("textbox", { name: "Количество для Капучино" })
                .count(),
              0,
            );
          }
          await passed(`${resource}-denial-then-503-no-resurrection`);
        } else {
          await page.clock.fastForward(600);
          await page
            .getByText("Сервис временно недоступен", { exact: true })
            .waitFor();
          await page.getByRole("heading", { name: heading }).waitFor();
          await passed(
            `${resource}-native-back-temporary-503-retains-authorized-cache`,
          );
        }
        controls.actor("served-operator");
        controls.failures({});
        await loginWithoutNavigation();
      }
    }
    controls.reset();
    await page.goto(`${base}/app/orders/${orderRef}`, {
      waitUntil: "networkidle",
    });
    controls.conflict();
    await page.getByRole("textbox", { name: "Количество Капучино" }).fill("3");
    const commandsBefore = controls
      .records()
      .filter((r) => r.operation === "upsertOrderItem").length;
    const readsBefore = controls
      .records()
      .filter((r) => r.operation === "getOrderCard").length;
    await press(page.getByRole("button", { name: "Обновить", exact: true }));
    await page
      .getByRole("status")
      .filter({ hasText: "Заказ изменился на сервере" })
      .getByText("Карточка перечитана с сервера", { exact: false })
      .waitFor();
    assert.ok(
      controls.records().filter((r) => r.operation === "getOrderCard").length >
        readsBefore,
    );
    assert.equal(
      controls.records().filter((r) => r.operation === "upsertOrderItem")
        .length,
      commandsBefore,
    );
    assert.equal(
      await page
        .getByRole("dialog", { name: "Заказ изменился на сервере" })
        .count(),
      0,
    );
    await passed("conflict-explicit-owner-get-no-resubmit");
    for (const fatalStatus of [403, 404] as const) {
      controls.reset();
      await page.goto(`${base}/app/orders/${orderRef}`, {
        waitUntil: "networkidle",
      });
      controls.hold();
      await page
        .getByRole("textbox", { name: "Количество Капучино" })
        .fill("3");
      const before = controls
        .records()
        .filter((r) => r.operation === "upsertOrderItem").length;
      await press(page.getByRole("button", { name: "Обновить", exact: true }));
      await expect
        .poll(
          () =>
            controls.records().filter((r) => r.operation === "upsertOrderItem")
              .length,
        )
        .toBe(before + 1);
      await press(nav("Новый заказ"));
      await page
        .getByRole("heading", { name: "Новый заказ", exact: true })
        .waitFor();
      await page.clock.fastForward(31_000);
      controls.failures({ getOrderCard: fatalStatus });
      const denied = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/client-v1/orders/${orderRef}` &&
          r.status() === fatalStatus,
      );
      await page.goBack();
      await denied;
      await page
        .getByText(
          fatalStatus === 403 ? "Недостаточно прав" : "Заказ не найден",
          { exact: true },
        )
        .first()
        .waitFor();
      const lateResponse = page.waitForResponse(
        (r) => r.request().method() === "PUT" && r.status() === 200,
      );
      controls.release();
      await lateResponse;
      await page.clock.fastForward(500);
      assert.equal(
        await page.getByRole("heading", { name: "Иван Петров" }).count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("textbox", { name: "Количество Капучино" })
          .count(),
        0,
      );
      await passed(
        `late-mutation-fatal-owner-get-${fatalStatus}-no-resurrection`,
      );
      for (const laterStatus of [503, 200] as const) {
        await press(nav("Новый заказ"));
        await page
          .getByRole("heading", { name: "Новый заказ", exact: true })
          .waitFor();
        if (laterStatus === 503) controls.failures({ getOrderCard: 503 });
        else controls.divergentProjection();
        await page.clock.fastForward(31_000);
        const laterRead = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === `/api/client-v1/orders/${orderRef}` &&
            r.status() === laterStatus,
        );
        await page.goBack();
        await laterRead;
        if (laterStatus === 503) await page.clock.fastForward(600);
        assert.equal(
          await page.getByRole("heading", { name: "Иван Петров" }).count(),
          0,
        );
        assert.equal(
          await page
            .getByRole("textbox", { name: "Количество Капучино" })
            .count(),
          0,
        );
        await passed(
          `fatal-${fatalStatus}-then-${laterStatus === 200 ? "equal-divergent-projection-200" : "503"}-no-resurrection`,
        );
      }
      await press(nav("Новый заказ"));
      await page
        .getByRole("heading", { name: "Новый заказ", exact: true })
        .waitFor();
      controls.olderProjection();
      await page.clock.fastForward(31_000);
      const olderRead = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/client-v1/orders/${orderRef}` &&
          r.status() === 200,
      );
      await page.goBack();
      const olderResponse = await olderRead;
      assert.equal((await olderResponse.json()).projectionVersion, "1");
      await page
        .getByText(
          fatalStatus === 403 ? "Недостаточно прав" : "Заказ не найден",
          { exact: true },
        )
        .first()
        .waitFor();
      assert.equal(
        await page.getByRole("heading", { name: "Иван Петров" }).count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("textbox", { name: "Количество Капучино" })
          .count(),
        0,
      );
      assert.equal(
        controls.records().filter((r) => r.operation === "upsertOrderItem")
          .length,
        before + 1,
      );
      await passed(
        `fatal-${fatalStatus}-then-older-projection-200-no-resurrection`,
      );
      await press(nav("Новый заказ"));
      await page
        .getByRole("heading", { name: "Новый заказ", exact: true })
        .waitFor();
      controls.reset();
      await page.clock.fastForward(31_000);
      const acceptedRead = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/client-v1/orders/${orderRef}` &&
          r.status() === 200,
      );
      await page.goBack();
      assert.equal((await (await acceptedRead).json()).projectionVersion, "2");
      await page.getByRole("heading", { name: "Иван Петров" }).waitFor();
      await page
        .getByRole("textbox", { name: "Количество Капучино" })
        .waitFor();
      assert.equal(
        controls.records().filter((r) => r.operation === "upsertOrderItem")
          .length,
        before + 1,
      );
      await passed(
        `fatal-${fatalStatus}-then-accepted-equal-projection-200-restores-card`,
      );
    }
    controls.reset();
    await page.goto(`${base}/app/customers`, { waitUntil: "networkidle" });
    await press(page.getByRole("button", { name: "Новый клиент" }));
    await page
      .getByRole("dialog", { name: "Новый клиент" })
      .getByRole("textbox", { name: "Имя", exact: true })
      .fill("Old actor private draft");
    const mutationsBefore = controls
      .records()
      .filter((r) => r.method === "POST").length;
    controls.actor("served-operator-2");
    await loginWithoutNavigation();
    await page.clock.fastForward(31_000);
    await page.getByText("served-operator-2", { exact: true }).waitFor();
    assert.equal(
      await page.getByRole("dialog", { name: "Новый клиент" }).count(),
      0,
    );
    assert.equal(
      controls.records().filter((r) => r.method === "POST").length,
      mutationsBefore,
    );
    await passed("session-switch-fences-old-form-and-commands");
    await press(page.getByRole("button", { name: "Выйти", exact: true }));
    await press(
      page.getByRole("button", { name: "Завершить сессию", exact: true }),
    );
    await page.getByText("Требуется вход", { exact: true }).waitFor();
    assert.equal(
      (await context.request.get(`${base}/auth/session`)).status(),
      401,
    );
    await passed("real-logout-csrf-401-private-ui-hidden");
    await controls.expiry();
    await loginWithoutNavigation();
    await page.goto(`${base}/app/customers`, { waitUntil: "networkidle" });
    controls.expire();
    assert.equal(
      (await context.request.get(`${base}/auth/session`)).status(),
      401,
    );
    await page.reload();
    await page.getByText("Требуется вход", { exact: true }).waitFor();
    assert.equal(
      await page.getByRole("heading", { name: "Клиенты", exact: true }).count(),
      0,
    );
    await passed(
      "authority-clock-absolute-expiry-native-401",
      "Distinct injectable authority now fixture; not wall-clock or live IdP expiry",
    );
  } finally {
    controls.release();
    await page.screenshot({
      path: resolve(evidence, "served-last-state.png"),
      fullPage: true,
    });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      resolve(evidence, "browser-network.json"),
      JSON.stringify(network, null, 2),
    );
    await page.close();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
