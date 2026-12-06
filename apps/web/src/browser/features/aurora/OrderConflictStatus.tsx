import type { ReactElement } from "react";
import { Alert } from "@coffee-platform/ui";
import type { OrderConflictReadState } from "../../api/remote.js";

const messages: Readonly<Record<OrderConflictReadState, string>> = {
  idle: "Проверяем актуальную версию заказа…",
  refreshing: "Проверяем актуальную версию заказа…",
  refreshed:
    "Карточка перечитана с сервера. Проверьте состав и явно повторите действие. Если позиция или действие стали недоступны, локальная правка не применена.",
  failed:
    "Не удалось перечитать карточку. Действия заблокированы до успешного обновления; введённые значения сохранены.",
};

export function OrderConflictStatus({
  correlationId,
  state,
}: Readonly<{
  correlationId: string;
  state: OrderConflictReadState;
}>): ReactElement {
  return (
    <Alert title="Заказ изменился на сервере" tone="warning">
      <p>{messages[state]}</p>
      <p className="problem-field">Correlation ID: {correlationId}</p>
    </Alert>
  );
}
