import { useEffect, useState, type ReactElement } from "react";
import { Button, Field, Loading } from "@coffee-platform/ui";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client.js";
import type { OrderListQuery } from "../api/client.js";
import { useOrderList } from "../api/remote.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";
import { OrdersRegistry } from "../features/aurora/OrdersRegistry.js";
import {
  registryRowsFromOrderList,
  type RegistrySort,
} from "../features/aurora/registry-model.js";

import { nextUtcCalendarDay } from "../../shared/time.js";

const statusFilters = [
  { label: "Все", value: undefined },
  { label: "Черновики", value: "Draft" },
  { label: "Подтверждены", value: "Confirmed" },
] as const;

const invoiceProjectionPending =
  "Серверная проекция счетов появится вместе с W2";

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
  const cursor = params.get("cursor") ?? undefined;
  const [draftOrderRef, setDraftOrderRef] = useState(orderRef ?? "");
  const [sort, setSort] = useState<RegistrySort>("createdAt:desc");
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);
  const [invoiceNotice, setInvoiceNotice] = useState(false);

  useEffect(() => {
    setDraftOrderRef(orderRef ?? "");
  }, [orderRef]);

  useEffect(() => {
    setExpandedOrder(null);
  }, [params, sort]);

  const createdFromInstant = dayStart(createdFrom);
  const createdToInstant = dayAfter(createdTo);
  const query: OrderListQuery = {
    ...(status === "Draft" || status === "Confirmed" ? { status } : {}),
    ...(createdFromInstant === undefined
      ? {}
      : { createdFrom: createdFromInstant }),
    ...(createdToInstant === undefined ? {} : { createdTo: createdToInstant }),
    ...(orderRef === undefined ? {} : { orderRef }),
    ...(customerRef === undefined ? {} : { customerRef }),
    ...(cursor === undefined ? {} : { cursor }),
  };
  const list = useOrderList(session.actorRef, query);
  const pageRows = list.data
    ? registryRowsFromOrderList(list.data.items)
    : undefined;
  // Контракт списка не поддерживает направление сортировки: переворачиваем
  // только уже полученную страницу, не меняя набор и не запрашивая данные.
  const rows =
    pageRows === undefined
      ? undefined
      : sort === "createdAt:desc"
        ? pageRows
        : [...pageRows].reverse();
  const accessDenied =
    list.error instanceof ApiError && list.error.problem.status === 403;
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

  const toggleSort = (): void => {
    setSort((current) =>
      current === "createdAt:desc" ? "createdAt:asc" : "createdAt:desc",
    );
  };

  const toggleOrder = (orderRef_: string): void => {
    setExpandedOrder((current) => (current === orderRef_ ? null : orderRef_));
  };

  return (
    <>
      <PageHeader
        description="Счёт → заказ клиента → товары"
        eyebrow="РАБОТА С ЗАКАЗАМИ"
        summary={
          <>
            <div className="page-summary-metric">
              <strong>—</strong>
              <span>Всего заказов</span>
            </div>
            <div className="page-summary-metric">
              <strong>—</strong>
              <span>Черновики</span>
            </div>
            <div className="page-summary-metric">
              <strong>—</strong>
              <span>Подтверждены</span>
            </div>
            <div className="page-summary-metric">
              <strong>—</strong>
              <span>AROMA: проверка</span>
            </div>
            <div className="page-summary-metric">
              <strong>—</strong>
              <span>Сумма заказов</span>
            </div>
          </>
        }
      >
        Заказы
      </PageHeader>
      <section
        aria-busy={list.isFetching}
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
              aria-disabled="true"
              aria-pressed={false}
              className="registry-mode"
              onClick={() => setInvoiceNotice(true)}
              title={invoiceProjectionPending}
              type="button"
            >
              По счетам
            </button>
            <button
              aria-pressed
              className="registry-mode is-active"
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
        {invoiceNotice ? (
          <p className="registry-invoice-note" role="status">
            {invoiceProjectionPending}
          </p>
        ) : null}
        {list.isPending ? <Loading label="Загружаем реестр заказов" /> : null}
        {accessDenied ? (
          <div className="registry-status" role="alert">
            <span className="registry-status-title">Недостаточно прав</span>
            <p>У текущего оператора нет доступа к разделу «Заказы».</p>
          </div>
        ) : list.isError ? (
          <div className="registry-status" role="alert">
            <span className="registry-status-title">
              Реестр заказов недоступен
            </span>
            <p>Сервер не вернул список заказов. Повторите запрос.</p>
            <div className="registry-status-actions">
              <Button onPress={() => void list.refetch()} variant="secondary">
                Повторить
              </Button>
            </div>
          </div>
        ) : null}
        {accessDenied || rows === undefined ? null : (
          <OrdersRegistry
            actorRef={session.actorRef}
            emptyTitle={hasFilters ? "Заказы не найдены" : "Заказов пока нет"}
            expandedOrder={expandedOrder}
            items={rows}
            onSort={toggleSort}
            onToggleOrder={toggleOrder}
            sort={sort}
          />
        )}
        {accessDenied || rows === undefined ? null : (
          <div className="reg-bottom">
            <span>
              — поз. · — уп. · <strong>—</strong>
            </span>
          </div>
        )}
        {accessDenied ? null : list.data?.nextCursor ? (
          <Button
            onPress={() => {
              const next = new URLSearchParams(params);
              next.set("cursor", list.data?.nextCursor ?? "");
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
