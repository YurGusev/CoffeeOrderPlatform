import type { ReactElement } from "react";
import { Button, Icon, Loading } from "@coffee-platform/ui";
import type {
  CustomerOrderStatsItem,
  CustomerSummary,
  OrderSummary,
} from "@coffee-platform/generated-client-v1";
import { Link } from "react-router-dom";
import { formatMoney, formatPrivatePhone } from "../../api/format.js";

const statusLabels: Readonly<Record<OrderSummary["status"], string>> = {
  Confirmed: "Подтверждён",
  Draft: "Черновик",
};

const historyLimit = 50;

export function customerInitials(displayName: string): string {
  return displayName
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function OrderHistoryLine({
  order,
}: Readonly<{ order: OrderSummary }>): ReactElement {
  return (
    <div className="line">
      <Link className="history-order-link" to={`/app/orders/${order.orderRef}`}>
        № {order.orderRef} →
      </Link>
      <span
        className={`status ${order.status === "Confirmed" ? "ok" : "neutral"}`}
      >
        {statusLabels[order.status]}
      </span>
      <b className="money">
        {order.totalMinor === null ? "—" : formatMoney(order.totalMinor)}
      </b>
    </div>
  );
}

export type CustomerDetailsProps = Readonly<{
  customer: CustomerSummary;
  history: OrderSummary[] | undefined;
  historyState: "pending" | "error" | "ready";
  variant: "inline" | "full";
  onNewOrder: () => void;
  onOpenCard?: () => void;
  onRetryHistory: () => void;
  stats: CustomerOrderStatsItem | undefined;
}>;

export function CustomerDetails({
  customer,
  history,
  historyState,
  onNewOrder,
  onOpenCard,
  onRetryHistory,
  stats,
  variant,
}: CustomerDetailsProps): ReactElement {
  const orderCount = stats?.orderCount;
  return (
    <div className="detail-layout">
      <section>
        <div className="detail-h">
          <h3 className="detail-title">История заказов</h3>
          {variant === "inline" && onOpenCard ? (
            <Button onPress={onOpenCard} variant="quiet">
              Карточка
            </Button>
          ) : null}
        </div>
        {historyState === "pending" ? (
          <Loading label="Загружаем историю заказов" />
        ) : historyState === "error" ? (
          <div className="customers-inline-error" role="alert">
            <p>История заказов временно недоступна.</p>
            <Button onPress={onRetryHistory} variant="quiet">
              Повторить
            </Button>
          </div>
        ) : history && history.length > 0 ? (
          <div className="history-lines">
            {history.map((order) => (
              <OrderHistoryLine key={order.orderRef} order={order} />
            ))}
          </div>
        ) : (
          <div className="notice">Нет заказов</div>
        )}
        {history && history.length === historyLimit ? (
          <p className="notice">
            {orderCount !== undefined && orderCount > historyLimit
              ? `Показаны последние ${historyLimit} из ${orderCount}`
              : `Показаны последние ${historyLimit}`}
          </p>
        ) : null}
        <p className="notice">История и суммы — тестовые данные.</p>
      </section>
      <section>
        <div className="who">
          <span aria-hidden="true" className="avatar">
            {customerInitials(customer.displayName)}
          </span>
          <div>
            <b>{customer.displayName}</b>
            <span className="sub">{customer.customerRef}</span>
          </div>
        </div>
        <div className="line">
          <span className="label">Телефон</span>
          <span>
            {customer.phone ? formatPrivatePhone(customer.phone) : "—"}
          </span>
        </div>
        <div className="line">
          <span className="label">Email</span>
          <span>{customer.email ?? "—"}</span>
        </div>
        <div className="total">
          <span className="smallcaps">Сумма заказов</span>
          <span className="bigmoney">
            {stats && stats.orderTotals.length > 0
              ? stats.orderTotals.map((total) => (
                  <span key={total.currency}>
                    {formatMoney(total.totalMinor, total.currency)}
                  </span>
                ))
              : "—"}
          </span>
        </div>
        <Button
          onPress={onNewOrder}
          startIcon={<Icon name="add" size={14} />}
          variant="primary"
        >
          Новый заказ
        </Button>
      </section>
    </div>
  );
}
