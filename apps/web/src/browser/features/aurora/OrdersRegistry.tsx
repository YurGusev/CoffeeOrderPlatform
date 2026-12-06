import { Fragment, type ReactElement } from "react";
import { OrderExpansion } from "./OrderExpansion.js";
import { OrderRow } from "./OrderRow.js";
import type { RegistryRow, RegistrySort } from "./registry-model.js";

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
  onToggleOrder,
  row,
}: Readonly<{
  actorRef: string;
  expandedOrder: string | null;
  onToggleOrder: (orderRef: string) => void;
  row: RegistryRow;
}>): ReactElement {
  return (
    <>
      <OrderRow
        flat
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
  emptyTitle,
  expandedOrder,
  items,
  onSort,
  onToggleOrder,
  sort,
}: Readonly<{
  actorRef: string;
  emptyTitle: string;
  expandedOrder: string | null;
  items: readonly RegistryRow[];
  onSort: () => void;
  onToggleOrder: (orderRef: string) => void;
  sort: RegistrySort;
}>): ReactElement {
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
        <tbody>
          {items.map((row) => (
            <Fragment key={row.orderRef}>
              <OrderRowWithExpansion
                actorRef={actorRef}
                expandedOrder={expandedOrder}
                onToggleOrder={onToggleOrder}
                row={row}
              />
            </Fragment>
          ))}
        </tbody>
      </table>
      {items.length === 0 ? (
        <div className="empty" role="status">
          {emptyTitle}
        </div>
      ) : null}
    </div>
  );
}
