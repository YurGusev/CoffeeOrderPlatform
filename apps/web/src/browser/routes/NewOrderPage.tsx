import { useEffect, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Empty,
  Field,
  Icon,
  Link,
  Loading,
} from "@coffee-platform/ui";
import type {
  CatalogProductSummary,
  CustomerSummary,
} from "@coffee-platform/generated-client-v1";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { formatMoney } from "../api/format.js";
import { storeAcceptedOrderCard } from "../api/order-card.js";
import { ProblemAlert } from "../api/problem.js";
import { newUlidRef } from "../api/ulid.js";
import {
  attemptedVersion,
  useCatalogSearch,
  useCreateDraft,
  useCustomerSearch,
  useOrderConflictRefresh,
  useQuoteAndPutItem,
} from "../api/remote.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";

const quantityPattern =
  /^(?:[1-9][0-9]{0,5})(?:\.[0-9]{1,3})?$|^0\.(?!0{1,3}$)[0-9]{1,3}$/u;
const customerRefPattern = /^cus_[0-9A-HJKMNP-TV-Z]{26}$/u;
type CatalogFamily = "coffee" | "tea";

function isConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && error.problem.code === "ORDER_VERSION_CONFLICT"
  );
}

const unitLabels: Readonly<Record<CatalogProductSummary["unit"], string>> = {
  gram: "грамм",
  kilogram: "килограмм",
  piece: "штука",
};

type StagedLine = Readonly<{
  itemRef: string;
  product: CatalogProductSummary;
  quantity: string;
  sourceGrindKeyHash?: string;
}>;

function addProduct(
  current: readonly StagedLine[],
  product: CatalogProductSummary,
  itemRef: string,
): StagedLine[] {
  const sourceGrindKeyHash = product.grindOptions?.[0]?.sourceGrindKeyHash;
  const existing = current.find(
    (line) =>
      line.product.productRef === product.productRef &&
      line.product.variantRef === product.variantRef &&
      line.sourceGrindKeyHash === sourceGrindKeyHash,
  );
  if (existing)
    return current.map((line) =>
      line.itemRef === existing.itemRef
        ? {
            ...line,
            quantity: stepQuantity(line.quantity, 1, line.product.unit),
          }
        : line,
    );
  return [
    ...current,
    {
      itemRef,
      product,
      quantity: "1",
      ...(sourceGrindKeyHash ? { sourceGrindKeyHash } : {}),
    },
  ];
}

function stepQuantity(
  value: string,
  delta: number,
  unit: CatalogProductSummary["unit"],
): string {
  const parsed = Number(value);
  const base = Number.isFinite(parsed) ? parsed : 1;
  if (unit === "piece") return String(Math.max(1, Math.round(base + delta)));
  const next = Math.min(
    999_999,
    Math.max(0.001, Math.round((base + delta) * 1000) / 1000),
  );
  return String(next);
}

function isValidQuantity(line: StagedLine): boolean {
  return (
    quantityPattern.test(line.quantity.trim()) &&
    (line.product.unit !== "piece" || Number.isInteger(Number(line.quantity)))
  );
}

function lineTotalMinor(line: StagedLine): number {
  const price = Number(line.product.prices?.saleUnitMinor ?? 0);
  const quantity = Number(line.quantity);
  if (!Number.isFinite(price) || !Number.isFinite(quantity)) return 0;
  return Math.round(price * quantity);
}

function initials(name: string | undefined): string {
  const parts = name?.trim().split(/\s+/u).filter(Boolean).slice(0, 2) ?? [];
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("");
}

export function NewOrderPage(): ReactElement {
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const customerRef = params.get("customerRef") ?? "";
  const validCustomerRef = customerRefPattern.test(customerRef);
  const invalidCustomerRef = customerRef !== "" && !validCustomerRef;
  const productRefParam = params.get("productRef") ?? "";
  const variantRefParam = params.get("variantRef") ?? "";
  const routeState = location.state as {
    customerRef?: string;
    customerName?: string;
    selectedProduct?: CatalogProductSummary;
  } | null;
  const routeCustomerName =
    routeState?.customerRef === customerRef
      ? routeState.customerName
      : undefined;
  const routeSelectedProduct =
    routeState?.selectedProduct?.productRef === productRefParam &&
    routeState.selectedProduct.variantRef === variantRefParam
      ? routeState.selectedProduct
      : undefined;
  const [query, setQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [family, setFamily] = useState<CatalogFamily>();
  const [cursor, setCursor] = useState<string>();
  const [loadedProducts, setLoadedProducts] = useState<CatalogProductSummary[]>(
    [],
  );
  const loadedPageKey = useRef<string | undefined>(undefined);
  const [lines, setLines] = useState<StagedLine[]>([]);
  const [draftRef, setDraftRef] = useState<string>();
  const [phase, setPhase] = useState<"idle" | "creating" | "applying">("idle");
  const [appliedCount, setAppliedCount] = useState(0);
  const [applyError, setApplyError] = useState<unknown>();
  const preaddedProduct = useRef<string | undefined>(undefined);
  const stagedLines = useRef(lines);
  stagedLines.current = lines;
  const createDraft = useCreateDraft(session.actorRef);
  const quoteAndPut = useQuoteAndPutItem(session.actorRef, draftRef ?? "");
  const quoteAndPutRef = useRef(quoteAndPut);
  quoteAndPutRef.current = quoteAndPut;
  const { settle: settleConflict, state: conflictReadState } =
    useOrderConflictRefresh(session.actorRef, draftRef ?? "");
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerSearch, setCustomerSearch] = useState<{
    query: string;
    cursor?: string;
  }>({ query: "" });
  const [previousCustomers, setPreviousCustomers] = useState<CustomerSummary[]>(
    [],
  );
  const [pickedCustomer, setPickedCustomer] = useState<CustomerSummary>();
  const customers = useCustomerSearch(
    session.actorRef,
    customerSearch.query,
    customerSearch.cursor,
  );
  const catalog = useCatalogSearch(
    session.actorRef,
    {
      availability: "Available",
      ...(family ? { family } : {}),
      ...(cursor ? { cursor } : {}),
      mappedOnly: true,
      orderRef: "",
      q: searchQuery,
    },
    searchQuery.length !== 1,
  );
  const customerOptions = [
    ...previousCustomers,
    ...(customers.data?.items ?? []).filter(
      (item) =>
        !previousCustomers.some(
          (previous) => previous.customerRef === item.customerRef,
        ),
    ),
  ];
  const selectedCustomer = validCustomerRef
    ? customerOptions.find((item) => item.customerRef === customerRef)
    : undefined;
  const selectedCustomerName =
    selectedCustomer?.displayName ??
    (pickedCustomer?.customerRef === customerRef
      ? pickedCustomer.displayName
      : routeCustomerName);
  const customerLabel =
    selectedCustomerName ??
    (validCustomerRef ? `Клиент ${customerRef}` : "Не выбран");
  const products = loadedProducts.filter(
    (product) =>
      product.availability === "Available" && product.mappingAvailable,
  );
  const pageKey = `${family ?? ""}\u0000${searchQuery}\u0000${cursor ?? ""}`;
  const missingSelectedProduct =
    Boolean(productRefParam && variantRefParam) &&
    !routeSelectedProduct &&
    catalog.isSuccess &&
    !catalog.isFetching &&
    !products.some(
      (item) =>
        item.productRef === productRefParam &&
        item.variantRef === variantRefParam,
    );
  const invalidLine = lines.find((line) => !isValidQuantity(line));
  const totalMinor = lines.reduce((sum, line) => sum + lineTotalMinor(line), 0);
  const totalUnits =
    Math.round(
      lines.reduce(
        (sum, line) =>
          sum +
          (Number.isFinite(Number(line.quantity)) ? Number(line.quantity) : 0),
        0,
      ) * 1000,
    ) / 1000;
  const currency =
    lines.find((line) => line.product.prices)?.product.prices?.currency ??
    "RUB";

  useEffect(() => {
    const normalized = customerQuery.trim();
    if (normalized === customerSearch.query || normalized.length === 1) return;
    const timer = window.setTimeout(() => {
      setPreviousCustomers([]);
      setCustomerSearch({ query: normalized });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [customerQuery, customerSearch.query]);

  useEffect(() => {
    const normalized = query.trim();
    if (normalized.length === 1 || normalized === searchQuery) return;
    const timer = window.setTimeout(() => {
      setCursor(undefined);
      loadedPageKey.current = undefined;
      setLoadedProducts([]);
      setSearchQuery(normalized);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, searchQuery]);

  const selectCategory = (nextFamily: CatalogFamily | undefined) => {
    if (nextFamily === family) return;
    setCursor(undefined);
    loadedPageKey.current = undefined;
    setLoadedProducts([]);
    setFamily(nextFamily);
  };

  useEffect(() => {
    if (!catalog.data || loadedPageKey.current === pageKey) return;
    const page = catalog.data.items;
    loadedPageKey.current = pageKey;
    setLoadedProducts((current) => (cursor ? [...current, ...page] : page));
  }, [catalog.data, cursor, pageKey]);

  useEffect(() => {
    if (!productRefParam || !variantRefParam) return;
    const product =
      routeSelectedProduct ??
      products.find(
        (item) =>
          item.productRef === productRefParam &&
          item.variantRef === variantRefParam,
      );
    if (!product) return;
    const key = `${productRefParam}:${variantRefParam}`;
    if (preaddedProduct.current === key) return;
    preaddedProduct.current = key;
    const itemRef = newUlidRef("itm");
    setLines((current) => addProduct(current, product, itemRef));
  }, [productRefParam, variantRefParam, products, routeSelectedProduct]);

  useEffect(() => {
    if (!draftRef || phase !== "applying") return;
    let cancelled = false;
    const target = draftRef;
    const pendingLines = stagedLines.current;
    const apply = async (): Promise<void> => {
      for (const [index, line] of pendingLines.entries()) {
        if (cancelled) return;
        try {
          await quoteAndPutRef.current.mutateAsync({
            itemRef: line.itemRef,
            product: line.product,
            quantity: line.quantity.trim(),
            ...(line.sourceGrindKeyHash
              ? { sourceGrindKeyHash: line.sourceGrindKeyHash }
              : {}),
          });
          if (!cancelled) setAppliedCount(index + 1);
        } catch (error) {
          if (cancelled) return;
          if (isConflict(error)) void settleConflict(attemptedVersion(error));
          setApplyError(error);
          setPhase("idle");
          return;
        }
      }
      if (!cancelled)
        void navigate(`/app/orders/${encodeURIComponent(target)}`, {
          replace: true,
        });
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [draftRef, phase, navigate, settleConflict]);

  const selectCustomer = (value: string): void => {
    setPickedCustomer(
      customerOptions.find((customer) => customer.customerRef === value),
    );
    const next = new URLSearchParams(params);
    if (value) next.set("customerRef", value);
    else next.delete("customerRef");
    setParams(next, { replace: true });
  };

  const updateLine = (
    itemRef: string,
    update: (line: StagedLine) => StagedLine,
  ): void => {
    setLines((current) =>
      current.map((line) => (line.itemRef === itemRef ? update(line) : line)),
    );
  };

  const submit = (): void => {
    if (
      !validCustomerRef ||
      lines.length === 0 ||
      invalidLine ||
      draftRef ||
      phase !== "idle"
    )
      return;
    setApplyError(undefined);
    setAppliedCount(0);
    setPhase("creating");
    createDraft.mutate(customerRef, {
      onSuccess: (card) => {
        storeAcceptedOrderCard(queryClient, card);
        setDraftRef(card.orderRef);
        setPhase("applying");
      },
      onError: () => setPhase("idle"),
    });
  };

  const busy = phase === "creating" || phase === "applying";

  return (
    <>
      <PageHeader
        description="Выберите клиента, соберите заказ и проверьте сумму."
        eyebrow="КОНСТРУКТОР / 04"
        summary={
          <>
            <div className="page-summary-metric">
              <strong>{totalUnits}</strong>
              <span>Единиц товара</span>
            </div>
            <div className="page-summary-metric">
              <strong>{formatMoney(String(totalMinor), currency)}</strong>
              <span>Текущая сумма</span>
            </div>
          </>
        }
      >
        Новый заказ
      </PageHeader>

      <div className="composer">
        <div className="composer-client">
          <div className="composer-client-id">
            <span aria-hidden="true" className="composer-avatar">
              {initials(customerLabel) || "—"}
            </span>
            <div>
              <p className="eyebrow">Клиент заказа</p>
              <strong>{customerLabel}</strong>
            </div>
          </div>
          <div className="composer-customer-select">
            <Field
              aria-label="Поиск клиента"
              isDisabled={busy}
              label="Найти клиента"
              maxLength={200}
              onChange={setCustomerQuery}
              value={customerQuery}
            />
            <label className="select-field">
              <span className="sr-only">Клиент</span>
              <select
                aria-label="Клиент"
                disabled={customers.isPending || busy}
                onChange={(event) => selectCustomer(event.target.value)}
                value={validCustomerRef ? customerRef : ""}
              >
                <option value="">Выберите клиента</option>
                {validCustomerRef && !selectedCustomer ? (
                  <option value={customerRef}>{customerLabel}</option>
                ) : null}
                {customerOptions.map((customer) => (
                  <option
                    key={customer.customerRef}
                    value={customer.customerRef}
                  >
                    {customer.displayName}
                  </option>
                ))}
              </select>
            </label>
            {customers.data?.nextCursor ? (
              <Button
                isDisabled={busy || customers.isFetching}
                onPress={() => {
                  const nextCursor = customers.data?.nextCursor;
                  if (!nextCursor) return;
                  setPreviousCustomers(customerOptions);
                  setCustomerSearch({
                    query: customerSearch.query,
                    cursor: nextCursor,
                  });
                }}
                size="compact"
                variant="quiet"
              >
                Показать ещё клиентов
              </Button>
            ) : null}
          </div>
        </div>

        <section aria-label="Каталог товаров" className="composer-catalog">
          <div className="composer-filter-panel">
            <div className="composer-search">
              <Field
                aria-label="Поиск товара"
                data-registry-search="true"
                label="Найти товар"
                onChange={setQuery}
                value={query}
              />
              <span className="composer-shortcut" aria-hidden="true">
                Ctrl K
              </span>
            </div>
            <div
              aria-label="Фильтр по категории"
              className="composer-filters"
              role="group"
            >
              <button
                aria-pressed={family === undefined}
                className={`composer-filter${family === undefined ? " is-active" : ""}`}
                onClick={() => selectCategory(undefined)}
                type="button"
              >
                Все
              </button>
              <button
                aria-pressed={family === "coffee"}
                className={`composer-filter${family === "coffee" ? " is-active" : ""}`}
                onClick={() => selectCategory("coffee")}
                type="button"
              >
                Кофе
              </button>
              <button
                aria-pressed={family === "tea"}
                className={`composer-filter${family === "tea" ? " is-active" : ""}`}
                onClick={() => selectCategory("tea")}
                type="button"
              >
                Чай
              </button>
            </div>
          </div>
          {searchQuery.length === 0 ? (
            <p className="composer-hint">
              Введите название товара или выберите из списка.
            </p>
          ) : searchQuery.length === 1 ? (
            <p className="composer-hint">Введите не менее двух символов.</p>
          ) : null}
          {catalog.isPending && searchQuery.length !== 1 ? (
            <Loading label="Загружаем каталог" />
          ) : null}
          {catalog.isError ? (
            <ProblemAlert
              error={catalog.error}
              onRefresh={() => void catalog.refetch()}
            />
          ) : null}
          {missingSelectedProduct ? (
            <Alert title="Товар не найден" tone="warning">
              Точное чтение варианта вне загруженной страницы каталога пока не
              поддержано — это зафиксировано в #423. Откройте{" "}
              <Link href="/app/catalog">каталог</Link> и выберите товар заново.
            </Alert>
          ) : null}
          {catalog.isSuccess && products.length === 0 ? (
            <Empty
              description="Измените запрос. В каталоге нет доступных товаров с привязкой к AROMA."
              title="Товары не найдены"
            />
          ) : null}
          <div className="composer-products">
            {products.map((product) => (
              <article
                className="composer-product"
                key={`${product.productRef}:${product.variantRef}`}
              >
                <div>
                  <h3 className="composer-product-name">
                    {product.displayName}
                  </h3>
                  <p className="composer-product-meta">
                    {product.categoryName ?? "Без категории"} ·{" "}
                    {unitLabels[product.unit]}
                  </p>
                </div>
                <div className="composer-product-actions">
                  <span className="composer-product-price">
                    {product.prices
                      ? formatMoney(
                          product.prices.saleUnitMinor,
                          product.prices.currency,
                        )
                      : "Цена по запросу"}
                  </span>
                  <Button
                    aria-label={`Добавить ${product.displayName} в заказ`}
                    className="composer-add"
                    isDisabled={busy}
                    onPress={() => {
                      const itemRef = newUlidRef("itm");
                      setLines((current) =>
                        addProduct(current, product, itemRef),
                      );
                    }}
                    size="compact"
                    variant="secondary"
                  >
                    <Icon name="add" size={14} />
                  </Button>
                </div>
              </article>
            ))}
          </div>
          {catalog.data?.nextCursor ? (
            <Button
              className="composer-more"
              isDisabled={catalog.isFetching}
              onPress={() => setCursor(catalog.data?.nextCursor ?? undefined)}
              size="compact"
              variant="secondary"
            >
              Показать ещё
            </Button>
          ) : null}
        </section>

        <aside aria-label="Состав заказа" className="composer-cart">
          <p className="eyebrow">Подборка / {lines.length} поз.</p>
          <h2 className="composer-cart-title">Состав заказа</h2>
          {lines.length === 0 ? (
            <p className="composer-cart-empty">
              Добавьте товар из списка слева
            </p>
          ) : (
            <div className="composer-lines">
              {lines.map((line) => (
                <div className="composer-line" key={line.itemRef}>
                  <div className="composer-line-head">
                    <span className="composer-line-name">
                      {line.product.displayName}
                    </span>
                    <span className="composer-line-price">
                      {formatMoney(
                        String(lineTotalMinor(line)),
                        line.product.prices?.currency ?? "RUB",
                      )}
                    </span>
                  </div>
                  <div className="composer-line-controls">
                    <span className="composer-line-meta">
                      {unitLabels[line.product.unit]}
                    </span>
                    {line.product.grindOptions?.length ? (
                      <label className="composer-grind">
                        <span className="sr-only">
                          Помол для {line.product.displayName}
                        </span>
                        <select
                          aria-label={`Помол для ${line.product.displayName}`}
                          disabled={busy}
                          onChange={(event) => {
                            const sourceGrindKeyHash = event.target.value;
                            updateLine(line.itemRef, (current) => ({
                              ...current,
                              ...(sourceGrindKeyHash
                                ? { sourceGrindKeyHash }
                                : {}),
                            }));
                          }}
                          value={line.sourceGrindKeyHash ?? ""}
                        >
                          {line.product.grindOptions.map((grind) => (
                            <option
                              key={grind.sourceGrindKeyHash}
                              value={grind.sourceGrindKeyHash}
                            >
                              {grind.displayName}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <div className="qty-stepper">
                      <button
                        aria-label={`Уменьшить количество ${line.product.displayName}`}
                        disabled={busy}
                        onClick={() =>
                          updateLine(line.itemRef, (current) => ({
                            ...current,
                            quantity: stepQuantity(
                              current.quantity,
                              -1,
                              current.product.unit,
                            ),
                          }))
                        }
                        type="button"
                      >
                        −
                      </button>
                      <input
                        aria-invalid={
                          quantityPattern.test(line.quantity.trim())
                            ? undefined
                            : true
                        }
                        aria-label={`Количество ${line.product.displayName}`}
                        disabled={busy}
                        inputMode="decimal"
                        onChange={(event) =>
                          updateLine(line.itemRef, (current) => ({
                            ...current,
                            quantity: event.target.value,
                          }))
                        }
                        value={line.quantity}
                      />
                      <button
                        aria-label={`Увеличить количество ${line.product.displayName}`}
                        disabled={busy}
                        onClick={() =>
                          updateLine(line.itemRef, (current) => ({
                            ...current,
                            quantity: stepQuantity(
                              current.quantity,
                              1,
                              current.product.unit,
                            ),
                          }))
                        }
                        type="button"
                      >
                        +
                      </button>
                    </div>
                    <button
                      aria-label={`Убрать ${line.product.displayName} из заказа`}
                      className="composer-line-remove"
                      disabled={busy}
                      onClick={() =>
                        setLines((current) =>
                          current.filter(
                            (item) => item.itemRef !== line.itemRef,
                          ),
                        )
                      }
                      type="button"
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="composer-total">
            <span>Итого</span>
            <strong>{formatMoney(String(totalMinor), currency)}</strong>
          </div>
          {invalidLine ? (
            <p className="composer-line-error" role="alert">
              Количество: целое для штучных товаров, до трёх знаков после
              запятой для весовых.
            </p>
          ) : null}
          {invalidCustomerRef ? null : (
            <Button
              className="composer-submit"
              endIcon={<Icon name="chevron" size={14} />}
              isDisabled={
                !validCustomerRef ||
                lines.length === 0 ||
                busy ||
                Boolean(invalidLine) ||
                Boolean(draftRef)
              }
              isPending={busy}
              onPress={submit}
            >
              {phase === "applying"
                ? `Добавляем позиции ${appliedCount}/${lines.length}`
                : "Создать черновик"}
            </Button>
          )}
          {invalidCustomerRef ? (
            <Alert title="Некорректный клиент" tone="warning">
              Укажите корректный идентификатор клиента или выберите клиента из
              реестра. <Link href="/app/customers">Выбрать клиента</Link>
            </Alert>
          ) : null}
          {createDraft.isError ? (
            <ProblemAlert error={createDraft.error} />
          ) : null}
          <p className="composer-notice">
            {applyError
              ? "Черновик создан, но не все позиции удалось добавить."
              : "Черновик создаётся на сервере, позиции добавляются по одной."}
          </p>
          {applyError && draftRef ? (
            <Alert title="Добавление остановлено" tone="warning">
              <ProblemAlert error={applyError} />
              {isConflict(applyError) ? (
                <p>
                  {conflictReadState === "idle" ||
                  conflictReadState === "refreshing"
                    ? "Перечитываем черновик с сервера…"
                    : conflictReadState === "failed"
                      ? "Не удалось перечитать черновик. Автоматического повтора нет; строки сохранены."
                      : `Черновик перечитан с сервера. Добавлено ${appliedCount} из ${lines.length}; отклонённая и оставшиеся строки сохранены, автоматического повтора нет.`}
                </p>
              ) : null}
              <Link href={`/app/orders/${encodeURIComponent(draftRef)}`}>
                Открыть черновик
              </Link>
            </Alert>
          ) : null}
        </aside>
      </div>

      {customers.isError ? <ProblemAlert error={customers.error} /> : null}
    </>
  );
}
