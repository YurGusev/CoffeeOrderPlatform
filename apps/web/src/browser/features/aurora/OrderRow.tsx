import type { ReactElement } from "react";
import { formatMoney, formatOrderCreatedAt } from "../../api/format.js";
import {
  aromaLabel,
  aromaTone,
  firstInvoiceLabel,
  type RegistryRow,
} from "./registry-model.js";

const statusLabels = {
  Confirmed: "Подтверждён",
  Draft: "Черновик",
} as const;

function stateToneClass(tone: "neutral" | "success" | "warning"): string {
  if (tone === "success") return " registry-state-ok";
  if (tone === "warning") return " registry-state-warn";
  return "";
}

export function OrderRow({
  flat,
  isExpanded,
  onToggleOrder,
  row,
}: Readonly<{
  flat: boolean;
  isExpanded: boolean;
  onToggleOrder: (orderRef: string) => void;
  row: RegistryRow;
}>): ReactElement {
  const [date, time] = formatOrderCreatedAt(row.createdAt).split(", ");
  const invoice = firstInvoiceLabel(row.invoiceRefs);
  const compositionSize = row.composition?.firstItemSize ?? null;
  const extra = row.composition?.extraCount ?? 0;
  return (
    <tr className={`registry-row${flat ? "" : " registry-row-nested"}`}>
      <td className="orderno">
        <button
          aria-expanded={isExpanded}
          className="registry-order-toggle"
          onClick={() => onToggleOrder(row.orderRef)}
          type="button"
        >
          <span aria-hidden="true" className="disclosure">
            {isExpanded ? "⌄" : "›"}
          </span>
          <span>№ {row.orderRef}</span>
        </button>
        {flat ? (
          <span className="registry-sub">
            {row.invoiceRefs.length === 0
              ? "Счёт н/д"
              : `${invoice.label}${invoice.extra > 0 ? ` +${invoice.extra}` : ""}`}
          </span>
        ) : null}
      </td>
      <td className="date">
        {date}
        <span className="registry-sub">{time ?? "—"}</span>
      </td>
      <td className="orderclient">
        <span className="registry-name">{row.customer.displayName}</span>
        <span className="registry-sub">{row.customer.contactLabel ?? "—"}</span>
      </td>
      <td className="composition">
        <span className="registry-name">
          {row.composition?.firstItemName ?? "—"}
        </span>
        <span className="registry-sub">
          {compositionSize ?? "—"}
          {extra > 0 ? ` · + ещё ${extra}` : ""}
        </span>
      </td>
      <td className="itemqty">
        {row.linePositionCount === null || row.unitCount === null
          ? "—"
          : `${row.linePositionCount} / ${row.unitCount}`}
      </td>
      <td className="right">{row.weightLabel ?? "—"}</td>
      <td>
        <span
          className={`registry-state${row.status === "Confirmed" ? " registry-state-ok" : ""}`}
        >
          {statusLabels[row.status]}
        </span>
      </td>
      <td>
        {row.aroma === null ? (
          "—"
        ) : (
          <span
            className={`registry-state${stateToneClass(aromaTone(row.aroma.state))}`}
          >
            {aromaLabel(row.aroma.state)}
          </span>
        )}
      </td>
      <td className="pay">—</td>
      <td className="right money">
        {row.totalMinor === null
          ? "—"
          : formatMoney(row.totalMinor, row.currency)}
      </td>
      <td className="actions">—</td>
    </tr>
  );
}
