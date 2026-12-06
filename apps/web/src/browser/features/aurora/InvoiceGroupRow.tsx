import type { ReactElement } from "react";
import { formatMoney } from "../../api/format.js";
import {
  invoiceGroupSummary,
  type InvoiceGroup,
} from "../../api/order-registry.js";

export function InvoiceGroupRow({
  expanded,
  group,
  onToggle,
}: Readonly<{
  expanded: boolean;
  group: InvoiceGroup;
  onToggle: (groupRef: string) => void;
}>): ReactElement {
  const summary = invoiceGroupSummary(group);
  const label =
    group.invoiceRef === null ? "Без счёта" : `Счёт № ${group.invoiceRef}`;
  return (
    <tr
      aria-controls={`registry-group-${group.groupRef}`}
      aria-expanded={expanded}
      className="registry-group"
      onClick={() => onToggle(group.groupRef)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onToggle(group.groupRef);
      }}
      tabIndex={0}
    >
      <td colSpan={2}>
        <span className="groupname">
          <span aria-hidden="true" className="registry-chevron">
            {expanded ? "⌄" : "›"}
          </span>{" "}
          {label}
        </span>
      </td>
      <td>{group.clientCount} клиент(а)</td>
      <td>
        {group.orderCount} заказ(а) · {group.draftCount} чернов.
      </td>
      <td className="right">
        {group.totals.positionCount} / {group.totals.unitCount}
      </td>
      <td className="right">—</td>
      <td>—</td>
      <td>
        <span
          className={`registry-state${summary.tone === "success" ? " registry-state-ok" : summary.tone === "warning" ? " registry-state-warn" : ""}`}
        >
          {summary.label}
        </span>
      </td>
      <td className="pay">—</td>
      <td className="right money">
        {formatMoney(group.totals.totalMinor, group.totals.currency)}
      </td>
      <td className="actions">—</td>
    </tr>
  );
}
