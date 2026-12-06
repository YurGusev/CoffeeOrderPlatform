import { useEffect, useState, type ReactElement } from "react";
import { Button, Field, Loading } from "@coffee-platform/ui";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { formatMoney } from "../api/format.js";
import type {
  OrderRegistryMode,
  OrderRegistryQuery,
  OrderRegistrySort,
} from "../api/order-registry.js";
import { useOrdersRegistry } from "../api/remote.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";
import { OrdersRegistry } from "../features/aurora/OrdersRegistry.js";

import { nextUtcCalendarDay } from "../../shared/time.js";

const statusFilters = [
  { label: "Все", value: undefined },
  { label: "Черновики", value: "Draft" },
  { label: "Подтверждены", value: "Confirmed" },
] as const;

function dayStart(value: string | undefined): string | undefined {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return undefined;
  return `${value}T00:00:00.000000Z`;
}

function dayAfter(value: string | undefined): string | undefined {
  const next = value === undefined ? undefined : nextUtcCalendarDay(value);
  return next === undefined ? undefined : `${next}T00:00:00.000000Z`;
}

export function OrdersPage(): ReactElement {
  const session = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? undefined;
  const createdFrom = params.get("createdFrom") ?? undefined;
  const createdTo = params.get("createdTo") ?? undefined;
  const orderRef = params.get("orderRef") ?? undefined;
  const customerRef = params.get("customerRef") ?? undefined;
  const segmentParam = params.get("segment");
  const cursor = params.get("cursor") ?? undefined;
  const [draftOrderRef, setDraftOrderRef] = useState(orderRef ?? "");
  const [mode, setMode] = useState<OrderRegistryMode>("invoices");
  const [sort, setSort] = useState<OrderRegistrySort>("createdAt:desc");
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);

  useEffect(() => {
    setDraftOrderRef(orderRef ?? "");
  }, [orderRef]);

  useEffect(() => {
    setExpandedGroups(new Set());
    setExpandedOrder(null);
  }, [params, mode, sort]);

  const createdFromInstant = dayStart(createdFrom);
  const createdToInstant = dayAfter(createdTo);
  const segment =
    segmentParam === "cart" || segmentParam === "review"
      ? segmentParam
      : undefined;
  const query: OrderRegistryQuery = {
    ...(status === "Draft" || status === "Confirmed" ? { status } : {}),
    ...(segment === undefined ? {} : { segment }),
    ...(createdFromInstant === undefined
      ? {}
      : { createdFrom: createdFromInstant }),
    ...(createdToInstant === undefined ? {} : { createdTo: createdToInstant }),
    ...(orderRef === undefined ? {} : { orderRef }),
    ...(customerRef === undefined ? {} : { customerRef }),
    ...(cursor === undefined ? {} : { cursor }),
    sort,
  };
  const registry = useOrdersRegistry(session.actorRef, mode, query);
  const data = registry.data;
  const groups = data?.mode === "invoices" ? data.groups : [];
  const accessDenied =
    registry.error instanceof ApiError && registry.error.problem.status === 403;
  const hasFilters =
    status !== undefined ||
    createdFrom !== undefined ||
    createdTo !== undefined ||
    orderRef !== undefined ||
    customerRef !== undefined;

  const update = (
    changes: Readonly<Record<string, string | undefined>>,
  ): void => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value === undefined || value === "") next.delete(name);
      else next.set(name, value);
    }
    next.delete("cursor");
    setParams(next);
  };

  const submitOrderRef = (): void => {
    update({ orderRef: draftOrderRef.trim() || undefined });
  };

  const changeMode = (next: OrderRegistryMode): void => {
    if (next === mode) return;
    setMode(next);
    const nextParams = new URLSearchParams(params);
    nextParams.delete("cursor");
    setParams(nextParams);
  };

  const toggleSort = (): void => {
    setSort((current) =>
      current === "createdAt:desc" ? "createdAt:asc" : "createdAt:desc",
    );
    const nextParams = new URLSearchParams(params);
    nextParams.delete("cursor");
    setParams(nextParams);
  };

  const toggleGroup = (groupRef: string): void => {
    const wasExpanded = expandedGroups.has(groupRef);
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(groupRef)) next.delete(groupRef);
      else next.add(groupRef);
      return next;
    });
    if (!wasExpanded) return;
    const group = groups.find((item) => item.groupRef === groupRef);
    if (group?.orders.some((row) => row.orderRef === expandedOrder))
      setExpandedOrder(null);
  };

  const toggleOrder = (orderRef_: string): void => {
    setExpandedOrder((current) => (current === orderRef_ ? null : orderRef_));
  };

  const summary = data?.summary;
  return (
    <>
      <PageHeader
        description="Счёт → заказ клиента → товары"
        eyebrow="РАБОТА С ЗАКАЗАМИ"
        summary={
          <>
            <div className="page-summary-metric">
              <strong>{summary?.ordersTotal ?? "—"}</strong>
              <span>Всего заказов</span>
            </div>
            <div className="page-summary-metric">
              <strong>{summary?.draftCount ?? "—"}</strong>
              <span>Черновики</span>
            </div>
            <div className="page-summary-metric">
              <strong>{summary?.confirmedCount ?? "—"}</strong>
              <span>Подтверждены</span>
            </div>
            <div className="page-summary-metric">
              <strong>{summary?.aromaReviewCount ?? "—"}</strong>
              <span>AROMA: проверка</span>
            </div>
            <div className="page-summary-metric">
              <strong>
                {summary === undefined
                  ? "—"
                  : formatMoney(summary.totalMinor, summary.currency)}
              </strong>
              <span>Сумма заказов</span>
            </div>
          </>
        }
      >
        Заказы
      </PageHeader>
      <section
        aria-busy={registry.isFetching}
        className="surface search-surface registry-surface"
      >
        <div className="registry-toolbar">
          <div className="search-row">
            <Field
              aria-label="Номер заказа"
              data-registry-search="true"
              label="Номер заказа"
              maxLength={64}
              onChange={setDraftOrderRef}
              placeholder="№, клиент, телефон, счёт, товар"
              value={draftOrderRef}
            />
            <Button onPress={submitOrderRef}>Найти</Button>
          </div>
          <div
            aria-label="Фильтр по статусу"
            className="registry-chips"
            role="group"
          >
            {statusFilters.map((filter) => {
              const active = (status ?? undefined) === filter.value;
              return (
                <button
                  aria-pressed={active}
                  className={`registry-chip${active ? " is-active" : ""}`}
                  key={filter.label}
                  onClick={() => update({ status: filter.value })}
                  type="button"
                >
                  {filter.label}
                </button>
              );
            })}
            <button
              className="registry-chip"
              disabled
              title="Фильтр появится вместе с серверной семантикой #423"
              type="button"
            >
              В корзине
            </button>
            <button
              className="registry-chip"
              disabled
              title="Фильтр появится вместе с серверной семантикой #423"
              type="button"
            >
              Проверка
            </button>
          </div>
          <div
            aria-label="Группировка заказов"
            className="registry-modes"
            role="group"
          >
            <button
              aria-pressed={mode === "invoices"}
              className={`registry-mode${mode === "invoices" ? " is-active" : ""}`}
              onClick={() => changeMode("invoices")}
              type="button"
            >
              По счетам
            </button>
            <button
              aria-pressed={mode === "list"}
              className={`registry-mode${mode === "list" ? " is-active" : ""}`}
              onClick={() => changeMode("list")}
              type="button"
            >
              Список
            </button>
          </div>
          <Button onPress={() => navigate("/app/orders/new")} variant="primary">
            Новый заказ
          </Button>
        </div>
        <div className="registry-filters">
          <label className="select-field">
            <span>Статус</span>
            <select
              aria-label="Статус заказа"
              onChange={(event) =>
                update({ status: event.target.value || undefined })
              }
              value={status ?? ""}
            >
              <option value="">Все</option>
              <option value="Draft">Черновик</option>
              <option value="Confirmed">Подтверждён</option>
            </select>
          </label>
          <Field
            aria-label="Создан с"
            label="Создан с (UTC)"
            onChange={(value) => update({ createdFrom: value })}
            type="date"
            value={createdFrom ?? ""}
          />
          <Field
            aria-label="Создан по"
            label="Создан по (UTC)"
            onChange={(value) => update({ createdTo: value })}
            type="date"
            value={createdTo ?? ""}
          />
          {customerRef === undefined ? null : (
            <div className="orders-active-filter">
              <span>Клиент: {customerRef}</span>
              <Button
                onPress={() => update({ customerRef: undefined })}
                size="compact"
                variant="quiet"
              >
                Сбросить клиента
              </Button>
            </div>
          )}
          {hasFilters ? (
            <Button
              onPress={() => setParams({})}
              size="compact"
              variant="quiet"
            >
              Сбросить фильтры
            </Button>
          ) : null}
        </div>
        <div className="reglegend">
          <span>
            Нажмите счёт — откроются заказы. Нажмите заказ — откроются товары.
          </span>
          <span>Поз. / шт. — разные позиции / количество упаковок</span>
          <span>
            Счета, даты, фасовка, суммы и отметки оплаты — демо · оплата: нет
            API
          </span>
        </div>
        {registry.isPending ? (
          <Loading label="Загружаем реестр заказов" />
        ) : null}
        {accessDenied ? (
          <div className="registry-status" role="alert">
            <span className="registry-status-title">Недостаточно прав</span>
            <p>У текущего оператора нет доступа к разделу «Заказы».</p>
          </div>
        ) : registry.isError ? (
          <div className="registry-status" role="alert">
            <span className="registry-status-title">
              Реестр заказов недоступен
            </span>
            <p>
              Серверная проекция счетов не получена. Заказы не подменяются
              локальной группировкой.
            </p>
            <div className="registry-status-actions">
              <Button
                onPress={() => void registry.refetch()}
                variant="secondary"
              >
                Повторить
              </Button>
            </div>
          </div>
        ) : null}
        {accessDenied || data === undefined ? null : (
          <OrdersRegistry
            actorRef={session.actorRef}
            data={data}
            emptyTitle={hasFilters ? "Заказы не найдены" : "Заказов пока нет"}
            expandedGroups={expandedGroups}
            expandedOrder={expandedOrder}
            onSort={toggleSort}
            onToggleGroup={toggleGroup}
            onToggleOrder={toggleOrder}
            sort={sort}
          />
        )}
        {accessDenied || data === undefined ? null : (
          <div className="reg-bottom">
            <span>
              {data.page.positionCount} поз. · {data.page.unitCount} уп. ·{" "}
              <strong>
                {formatMoney(data.page.totalMinor, data.page.currency)}
              </strong>
            </span>
          </div>
        )}
        {accessDenied ? null : data?.nextCursor ? (
          <Button
            onPress={() => {
              const next = new URLSearchParams(params);
              next.set("cursor", data.nextCursor ?? "");
              setParams(next);
            }}
            variant="quiet"
          >
            Следующая страница
          </Button>
        ) : null}
      </section>
    </>
  );
}
