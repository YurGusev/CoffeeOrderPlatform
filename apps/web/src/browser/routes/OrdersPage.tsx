import { useEffect, useState, type ReactElement } from "react";
import { Badge, Button, Empty, Field, Loading } from "@coffee-platform/ui";
import type { OrderListResponse } from "@coffee-platform/generated-client-v1";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, type OrderListQuery } from "../api/client.js";
import { formatMoney, formatOrderCreatedAt } from "../api/format.js";
import { ProblemAlert } from "../api/problem.js";
import { useOrderList } from "../api/remote.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";

declare const Temporal: {
  PlainDate: {
    from: (value: string) => {
      add: (duration: { days: number }) => { toString: () => string };
      toString: () => string;
    };
  };
};

type OrderSummary = OrderListResponse["items"][number];

const statusLabels: Readonly<Record<OrderSummary["status"], string>> = {
  Confirmed: "Подтверждён",
  Draft: "Черновик",
};
const statusTones = {
  Confirmed: "success",
  Draft: "info",
} as const;

function dayStart(value: string | undefined): string | undefined {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return undefined;
  return `${value}T00:00:00.000000Z`;
}

function dayAfter(value: string | undefined): string | undefined {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
    return undefined;
  try {
    return `${Temporal.PlainDate.from(value).add({ days: 1 }).toString()}T00:00:00.000000Z`;
  } catch {
    return undefined;
  }
}

function OrderRow({ order }: Readonly<{ order: OrderSummary }>): ReactElement {
  const status = statusLabels[order.status];
  return (
    <article className="result-card">
      <div>
        <h2>
          <Link className="order-link" to={`/app/orders/${order.orderRef}`}>
            {order.orderRef}
          </Link>
        </h2>
        <p>{order.customer.displayName}</p>
        <small>
          {formatOrderCreatedAt(order.createdAt)} · {status}
        </small>
      </div>
      <div className="orders-row-side">
        <Badge tone={statusTones[order.status]}>{status}</Badge>
        <strong>
          {order.totalMinor === null ? "—" : formatMoney(order.totalMinor)}
        </strong>
      </div>
    </article>
  );
}

export function OrdersPage(): ReactElement {
  const session = useSession();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? undefined;
  const createdFrom = params.get("createdFrom") ?? undefined;
  const createdTo = params.get("createdTo") ?? undefined;
  const orderRef = params.get("orderRef") ?? undefined;
  const customerRef = params.get("customerRef") ?? undefined;
  const cursor = params.get("cursor") ?? undefined;
  const [draftOrderRef, setDraftOrderRef] = useState(orderRef ?? "");
  useEffect(() => {
    setDraftOrderRef(orderRef ?? "");
  }, [orderRef]);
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
  const orders = useOrderList(session.actorRef, query);
  const items = orders.data?.items ?? [];
  const accessDenied =
    orders.error instanceof ApiError && orders.error.problem.status === 403;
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

  return (
    <>
      <PageHeader
        description="Заказы оператора: черновики и подтверждённые заказы в одном списке."
        eyebrow="РАБОТА С ЗАКАЗАМИ"
      >
        Заказы
      </PageHeader>
      <section className="surface search-surface">
        <div className="orders-filters">
          <Field
            aria-label="Номер заказа"
            label="Номер заказа"
            maxLength={30}
            onChange={setDraftOrderRef}
            value={draftOrderRef}
          />
          <Button onPress={submitOrderRef}>Найти</Button>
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
              <Badge tone="neutral">Клиент: {customerRef}</Badge>
              <Button
                onPress={() => update({ customerRef: undefined })}
                size="compact"
                variant="quiet"
              >
                Сбросить клиента
              </Button>
            </div>
          )}
        </div>
        {hasFilters ? (
          <Button onPress={() => setParams({})} size="compact" variant="quiet">
            Сбросить фильтры
          </Button>
        ) : null}
        {orders.isPending ? <Loading label="Загружаем заказы" /> : null}
        {orders.isError ? (
          <ProblemAlert
            error={orders.error}
            {...(accessDenied
              ? {}
              : { onRefresh: () => void orders.refetch() })}
          />
        ) : null}
        {orders.isSuccess && items.length === 0 ? (
          <Empty
            description={
              hasFilters
                ? "Измените фильтры или найдите другой номер заказа."
                : "Создайте первый заказ из раздела «Новый заказ»."
            }
            title={hasFilters ? "Заказы не найдены" : "Заказов пока нет"}
          />
        ) : null}
        {!accessDenied ? (
          <div className="result-list">
            {items.map((order) => (
              <OrderRow key={order.orderRef} order={order} />
            ))}
          </div>
        ) : null}
        {!accessDenied && orders.data?.nextCursor ? (
          <Button
            onPress={() => {
              const next = new URLSearchParams(params);
              next.set("cursor", orders.data?.nextCursor ?? "");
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
