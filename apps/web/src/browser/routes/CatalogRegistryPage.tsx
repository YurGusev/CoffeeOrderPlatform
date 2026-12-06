import type { CatalogProductSummary } from "@coffee-platform/generated-client-v1";
import { Empty, Field, Icon, Loading } from "@coffee-platform/ui";
import {
  Fragment,
  useCallback,
  useEffect,
  useState,
  type ReactElement,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { ProblemAlert } from "../api/problem.js";
import { useCatalogRegistry } from "../api/remote.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";
import { ProductDetails } from "../features/aurora/ProductDetails.js";
import {
  aromaLinkLabel,
  catalogAvailabilityLabels,
  catalogUnitLabels,
  grindSummary,
  supplierDiscountsText,
  tablePrice,
  variantsNoun,
} from "../features/aurora/product-view.js";

type Family = "coffee" | "tea";

const familyChips: ReadonlyArray<{ label: string; value: Family | undefined }> =
  [
    { label: "Все", value: undefined },
    { label: "Кофе", value: "coffee" },
    { label: "Чай", value: "tea" },
  ];

function familyOf(value: string | null): Family | undefined {
  return value === "coffee" || value === "tea" ? value : undefined;
}

function rowKey(product: CatalogProductSummary): string {
  return `${product.productRef}:${product.variantRef}`;
}

function querySuffix(params: URLSearchParams): string {
  const next = new URLSearchParams();
  const q = params.get("q");
  const family = params.get("family");
  if (q) next.set("q", q);
  if (family) next.set("family", family);
  const value = next.toString();
  return value ? `?${value}` : "";
}

export function CatalogRegistryPage(): ReactElement {
  const session = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const family = familyOf(params.get("family"));
  const [draft, setDraft] = useState(q);
  const [expanded, setExpanded] = useState<string | null>(null);
  const registry = useCatalogRegistry(
    session.actorRef,
    { ...(family ? { family } : {}), q },
    q.length !== 1,
  );

  useEffect(() => {
    setDraft(q);
  }, [q]);

  useEffect(() => {
    setExpanded(null);
  }, [family, q]);

  const updateParams = useCallback(
    (changes: Readonly<{ family?: Family | null; q?: string | null }>) => {
      const next = new URLSearchParams(params);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === undefined || value === "")
          next.delete(key);
        else next.set(key, value);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  useEffect(() => {
    if (draft === q) return;
    const timer = window.setTimeout(() => {
      updateParams({ q: draft });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft, q, updateParams]);

  const counts = registry.data?.countsByAvailability;
  const items = registry.data?.items ?? [];
  const shortQueryWithoutData = q.length === 1 && registry.data === undefined;
  const variantsTotal = counts
    ? counts.Available + counts.Unavailable + counts.Stopped
    : items.length;
  const availableTotal = counts
    ? counts.Available
    : items.filter((item) => item.availability === "Available").length;
  const suffix = querySuffix(params);

  const openCard = (product: CatalogProductSummary) => {
    void navigate(
      `/app/catalog/${product.productRef}/${product.variantRef}${suffix}`,
    );
  };
  const addToOrder = (product: CatalogProductSummary) => {
    void navigate(
      `/app/orders/new?productRef=${product.productRef}&variantRef=${product.variantRef}`,
      { state: { selectedProduct: product } },
    );
  };

  return (
    <>
      <PageHeader
        description="Варианты, цены и доступность."
        eyebrow="Каталог / 02"
        summary={
          registry.data ? (
            <>
              <div className="page-summary-metric">
                <strong>{variantsTotal}</strong>
                <span>Вариантов</span>
              </div>
              <div className="page-summary-metric">
                <strong>{availableTotal}</strong>
                <span>Доступно</span>
              </div>
            </>
          ) : undefined
        }
      >
        Товары
      </PageHeader>

      <div className="catalog-canvas">
        <div className="catalog-toolbar">
          <div className="catalog-search">
            <Field
              aria-label="Название или категория"
              data-registry-search="true"
              label="Название или категория"
              maxLength={200}
              onChange={setDraft}
              value={draft}
            />
            <span aria-hidden="true" className="catalog-search-hint">
              Ctrl K
            </span>
          </div>
          <div aria-label="Семейство товаров" className="catalog-filters">
            {familyChips.map((chip) => (
              <button
                aria-pressed={family === chip.value}
                className="catalog-filter"
                key={chip.label}
                onClick={() => updateParams({ family: chip.value ?? null })}
                type="button"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {q.length === 1 ? (
          <p className="catalog-search-note" role="status">
            Введите не менее двух символов.
          </p>
        ) : null}

        {shortQueryWithoutData ? null : registry.isPending ? (
          <div className="catalog-empty">
            <Loading label="Загружаем каталог" />
          </div>
        ) : registry.isError ? (
          <div className="catalog-empty">
            <ProblemAlert
              error={registry.error}
              {...(!(registry.error instanceof ApiError) ||
              registry.error.problem.status !== 403
                ? { onRefresh: () => void registry.refetch() }
                : {})}
            />
          </div>
        ) : items.length === 0 ? (
          <div className="catalog-empty">
            <Empty
              description="Измените запрос или выберите «Все»."
              title="Товары не найдены"
            />
          </div>
        ) : (
          <>
            <div className="catalog-table-scroll">
              <table aria-label="Товары" className="catalog-registry">
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th>Доступность</th>
                    <th>Фасовка</th>
                    <th className="right">Закупка</th>
                    <th className="right">Продажа</th>
                    <th>Варианты помола</th>
                    <th>Связь AROMA / скидка</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((product) => {
                    const key = rowKey(product);
                    const open = expanded === key;
                    const summary = grindSummary(product);
                    return (
                      <Fragment key={key}>
                        <tr
                          aria-expanded={open}
                          className="catalog-row"
                          onClick={() => setExpanded(open ? null : key)}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ")
                              return;
                            event.preventDefault();
                            setExpanded(open ? null : key);
                          }}
                          tabIndex={0}
                        >
                          <td>
                            <div className="catalog-name">
                              <span>{product.displayName}</span>
                              <span className="sub">
                                {product.categoryName ?? "Без категории"} ·{" "}
                                {product.productRef}
                              </span>
                            </div>
                          </td>
                          <td>
                            <span
                              className="catalog-status"
                              data-state={product.availability}
                            >
                              {catalogAvailabilityLabels[product.availability]}
                            </span>
                          </td>
                          <td>{catalogUnitLabels[product.unit]}</td>
                          <td className="right">
                            {tablePrice(product, "supplierUnitMinor")}
                          </td>
                          <td className="right">
                            {tablePrice(product, "saleUnitMinor")}
                          </td>
                          <td>
                            {summary.count ? (
                              <>
                                <span className="grind-count">
                                  {summary.countLabel}
                                </span>
                                <span className="sub grind-preview">
                                  {summary.preview}
                                </span>
                              </>
                            ) : (
                              <span className="sub">Не указаны</span>
                            )}
                          </td>
                          <td>
                            <span>{aromaLinkLabel(product)}</span>
                            <span className="sub">
                              {supplierDiscountsText(product)}
                            </span>
                          </td>
                          <td className="catalog-arrow-cell">
                            <span
                              aria-hidden="true"
                              className="catalog-chevron"
                            >
                              <Icon name="chevron" size={14} />
                            </span>
                          </td>
                        </tr>
                        {open ? (
                          <tr>
                            <td className="catalog-detail-cell" colSpan={8}>
                              <div className="catalog-inline">
                                <ProductDetails
                                  mode="inline"
                                  onAddToOrder={() => addToOrder(product)}
                                  onOpenCard={() => openCard(product)}
                                  product={product}
                                />
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="catalog-foot">
              <span>
                {String(items.length)} {variantsNoun(items.length)} · демоданные
              </span>
              <span>
                {registry.data?.truncated
                  ? "Показаны первые 500 · демоданные"
                  : "Все изменения локальные"}
              </span>
            </div>
          </>
        )}
      </div>
    </>
  );
}
