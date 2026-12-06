import { Fragment, type ReactElement } from "react";
import type {
  OrderRegistryRow,
  OrderRegistrySort,
  OrdersRegistryResponse,
} from "../../api/order-registry.js";
import { InvoiceGroupRow } from "./InvoiceGroupRow.js";
import { OrderExpansion } from "./OrderExpansion.js";
import { OrderRow } from "./OrderRow.js";

const columns = [
  "Счёт / заказ",
  "Дата / время",
  "Клиент / контакт",
  "Состав заказа",
  "Поз. / шт.",
  "Вес",
  "Статус заказа",
  "AROMA",
  "Оплата заказа",
  "Сумма",
  "Действия",
] as const;

function OrderRowWithExpansion({
  actorRef,
  expandedOrder,
  flat,
  onToggleOrder,
  row,
}: Readonly<{
  actorRef: string;
  expandedOrder: string | null;
  flat: boolean;
  onToggleOrder: (orderRef: string) => void;
  row: OrderRegistryRow;
}>): ReactElement {
  return (
    <>
      <OrderRow
        flat={flat}
        isExpanded={expandedOrder === row.orderRef}
        onToggleOrder={onToggleOrder}
        row={row}
      />
      {expandedOrder === row.orderRef ? (
        <tr className="registry-detail-row">
          <td className="detail-cell" colSpan={11}>
            <OrderExpansion actorRef={actorRef} orderRef={row.orderRef} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function OrdersRegistry({
  actorRef,
  data,
  emptyTitle,
  expandedGroups,
  expandedOrder,
  onSort,
  onToggleGroup,
  onToggleOrder,
  sort,
}: Readonly<{
  actorRef: string;
  data: OrdersRegistryResponse;
  emptyTitle: string;
  expandedGroups: ReadonlySet<string>;
  expandedOrder: string | null;
  onSort: () => void;
  onToggleGroup: (groupRef: string) => void;
  onToggleOrder: (orderRef: string) => void;
  sort: OrderRegistrySort;
}>): ReactElement {
  // Отстающая проекция не даёт права утверждать, что заказ «без счёта»:
  // такая группа скрывается, а не показывается пустой (решение #423).
  const groups =
    data.mode === "invoices"
      ? data.groups.filter(
          (group) =>
            group.invoiceRef !== null || data.projection.state !== "lagging",
        )
      : [];
  const items = data.mode === "list" ? data.items : [];
  const isEmpty =
    data.mode === "invoices" ? groups.length === 0 : items.length === 0;

  return (
    <div className="registry-scroll">
      <table aria-label="Реестр заказов" className="registry">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th
                className={
                  index === 4 || index === 5 || index === 9
                    ? "right"
                    : undefined
                }
                key={column}
                scope="col"
              >
                {index === 0 ? (
                  <button
                    className="registry-sort"
                    onClick={onSort}
                    type="button"
                  >
                    {column} {sort === "createdAt:desc" ? "↓" : "↑"}
                  </button>
                ) : (
                  column
                )}
              </th>
            ))}
          </tr>
        </thead>
        {data.mode === "invoices"
          ? groups.map((group) => (
              <tbody
                id={`registry-group-${group.groupRef}`}
                key={group.groupRef}
              >
                <InvoiceGroupRow
                  expanded={expandedGroups.has(group.groupRef)}
                  group={group}
                  onToggle={onToggleGroup}
                />
                {expandedGroups.has(group.groupRef)
                  ? group.orders.map((row) => (
                      <Fragment key={`${group.groupRef}:${row.orderRef}`}>
                        <OrderRowWithExpansion
                          actorRef={actorRef}
                          expandedOrder={expandedOrder}
                          flat={false}
                          onToggleOrder={onToggleOrder}
                          row={row}
                        />
                      </Fragment>
                    ))
                  : null}
              </tbody>
            ))
          : null}
        {data.mode === "list" ? (
          <tbody>
            {items.map((row) => (
              <Fragment key={row.orderRef}>
                <OrderRowWithExpansion
                  actorRef={actorRef}
                  expandedOrder={expandedOrder}
                  flat
                  onToggleOrder={onToggleOrder}
                  row={row}
                />
              </Fragment>
            ))}
          </tbody>
        ) : null}
      </table>
      {isEmpty ? (
        <div className="empty" role="status">
          {emptyTitle}
        </div>
      ) : null}
    </div>
  );
}
