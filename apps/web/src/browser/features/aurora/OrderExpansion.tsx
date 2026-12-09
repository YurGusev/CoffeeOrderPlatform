import type { ReactElement } from "react";
import { Alert, Button, Loading } from "@coffee-platform/ui";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client.js";
import { useOrderCard } from "../../api/remote.js";
import { OrderItemsEditor } from "./OrderItemsEditor.js";

/**
 * Раскрытие заказа. Монтируется только пока строка открыта: закрытие
 * размонтирует компонент, и запрос карточки не остаётся в наблюдателях.
 */
export function OrderExpansion({
  actorRef,
  orderRef,
}: Readonly<{ actorRef: string; orderRef: string }>): ReactElement {
  const card = useOrderCard(actorRef, orderRef, { staleTime: 30_000 });
  const forbidden =
    card.error instanceof ApiError && card.error.problem.status === 403;
  return (
    <div className="registry-detail">
      <div className="registry-detail-head">
        <p className="eyebrow">ЗАКАЗ {orderRef}</p>
        <Link className="registry-card-link" to={`/app/orders/${orderRef}`}>
          Карточка
        </Link>
      </div>
      {card.isPending ? <Loading label="Загружаем состав заказа" /> : null}
      {card.isError ? (
        forbidden ? (
          <Alert title="Недостаточно прав" tone="danger">
            <p>У текущего оператора нет доступа к карточке заказа.</p>
          </Alert>
        ) : (
          <Alert title="Не удалось загрузить состав заказа" tone="danger">
            <p>
              Состав не получен. Реестр показывает только серверные строки;
              повторите загрузку.
            </p>
            <Button onPress={() => void card.refetch()} variant="secondary">
              Повторить
            </Button>
          </Alert>
        )
      ) : null}
      {card.data ? (
        <OrderItemsEditor actorRef={actorRef} card={card.data} />
      ) : null}
    </div>
  );
}
