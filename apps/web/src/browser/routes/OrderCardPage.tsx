import { useEffect, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Field,
  Link,
  Loading,
} from "@coffee-platform/ui";
import type { OrderCardResponse } from "@coffee-platform/generated-client-v1";
import { useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { isFatalOrderCardReadError } from "../api/order-card.js";
import { compareDecimalVersion, formatMoney } from "../api/format.js";
import { ProblemAlert, problemFieldError } from "../api/problem.js";
import {
  useConfirmOrder,
  useOrderCard,
  attemptedVersion,
  useOrderConflictRefresh,
  useRequestReconciliation,
} from "../api/remote.js";
import { OrderConflictStatus } from "../features/aurora/OrderConflictStatus.js";
import { OrderItemsEditor } from "../features/aurora/OrderItemsEditor.js";
import { PageHeader } from "../app/PageHeader.js";
import { queryKeys } from "../app/query-keys.js";
import { useSession } from "../app/session.js";

function toneForAroma(
  state: OrderCardResponse["aroma"]["state"],
): "danger" | "info" | "neutral" | "success" | "warning" {
  if (state === "InSync") return "success";
  if (state === "Blocked" || state === "UnknownOutcome") return "danger";
  if (state === "Converging" || state === "PendingObservation") return "info";
  return state === "OutOfSync" ? "warning" : "neutral";
}

const aromaLabels: Readonly<
  Record<OrderCardResponse["aroma"]["state"], string>
> = {
  Blocked: "Заблокировано",
  Converging: "Синхронизация",
  InSync: "Синхронизировано",
  NotRequested: "Не запрошена",
  OutOfSync: "Есть расхождение",
  PendingObservation: "Ожидает наблюдения",
  UnknownOutcome: "Результат неизвестен",
};

function isConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && error.problem.code === "ORDER_VERSION_CONFLICT"
  );
}

export function OrderCardPage(): ReactElement {
  const { orderRef = "" } = useParams();
  return <OrderCardContent key={orderRef} orderRef={orderRef} />;
}

function OrderCardContent({
  orderRef,
}: Readonly<{ orderRef: string }>): ReactElement {
  const session = useSession();
  const queryClient = useQueryClient();
  const [routeParams] = useSearchParams();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [itemsDirty, setItemsDirty] = useState(false);
  const [itemsPending, setItemsPending] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [reconcileReason, setReconcileReason] = useState("");
  const [reconciliationProjectionVersion, setReconciliationProjectionVersion] =
    useState<string>();
  const dialogReturnFocusRef = useRef<HTMLButtonElement>(null);
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  const settledConflictRef = useRef<unknown>(undefined);
  const reconcileReasonRef = useRef<HTMLInputElement>(null);
  const orderKey = queryKeys.orderDetail(orderRef);
  const order = useOrderCard(session.actorRef, orderRef);
  const confirmOrder = useConfirmOrder(session.actorRef, orderRef, () =>
    setConfirmOpen(false),
  );
  const reconcile = useRequestReconciliation(session.actorRef, orderRef, () => {
    setReconciliationProjectionVersion(
      queryClient.getQueryData<OrderCardResponse>(orderKey)?.projectionVersion,
    );
    setReconcileOpen(false);
    setReconcileReason("");
  });
  const { settle: settleConflict, state: conflictReadState } =
    useOrderConflictRefresh(session.actorRef, orderRef);
  const mutationErrors = [confirmOrder.error, reconcile.error];
  const conflictError = mutationErrors.find(isConflict);
  const currentError = mutationErrors.find(
    (error) => error && !isConflict(error),
  );
  const conflictPending = conflictReadState === "refreshing";
  const conflictBlocked =
    Boolean(conflictError) && conflictReadState !== "refreshed";
  const pending =
    itemsPending ||
    confirmOrder.isPending ||
    reconcile.isPending ||
    conflictPending;
  const reconcileReasonError = problemFieldError(reconcile.error, "reason");

  useEffect(() => {
    if (!conflictError) {
      settledConflictRef.current = undefined;
      return;
    }
    if (settledConflictRef.current === conflictError) return;
    settledConflictRef.current = conflictError;
    setConfirmOpen(false);
    setReconcileOpen(false);
    void settleConflict(attemptedVersion(conflictError));
  }, [conflictError, settleConflict]);

  useEffect(() => {
    if (reconcile.isError && reconcileReasonError)
      reconcileReasonRef.current?.focus();
  }, [reconcile.isError, reconcileReasonError]);

  const closeReconcileDialog = (): void => {
    if (reconcile.isPending) return;
    setReconcileOpen(false);
    setReconcileReason("");
    reconcile.reset();
  };

  if (!/^ord_[0-9A-HJKMNP-TV-Z]{26}$/u.test(orderRef))
    return (
      <ProblemAlert error={new Error("Некорректный orderRef в deep link")} />
    );
  if (order.isPending) return <Loading label="Загружаем Order Card" />;
  if (
    order.isError &&
    order.error instanceof ApiError &&
    order.error.problem.status === 404
  )
    return (
      <>
        <PageHeader
          description="Карточка не найдена или больше недоступна текущему оператору."
          eyebrow="ЗАКАЗ"
        >
          Заказ не найден
        </PageHeader>
        <Alert title="Заказ не найден" tone="warning">
          Вернитесь к клиентам и начните создание заказа заново.{" "}
          <Link href="/app/customers">Перейти к клиентам</Link>
        </Alert>
      </>
    );
  if (
    order.isError &&
    order.error instanceof ApiError &&
    order.error.problem.status === 403
  )
    return <ProblemAlert error={order.error} />;
  if (order.isError && (isFatalOrderCardReadError(order.error) || !order.data))
    return (
      <ProblemAlert
        error={order.error}
        onRefresh={() => void order.refetch()}
      />
    );
  if (!order.data) return <Loading label="Загружаем Order Card" />;
  const card = order.data;
  const editable =
    card.status === "Draft" && card.allowedActions.includes("edit-items");
  const confirmable = card.allowedActions.includes("confirm");
  const hasUnsavedQuantities = itemsDirty;
  const waitingForReconciliationRefresh =
    reconcile.isSuccess &&
    (reconciliationProjectionVersion === undefined ||
      compareDecimalVersion(
        card.projectionVersion,
        reconciliationProjectionVersion,
      ) <= 0);
  const canReconcile =
    card.status === "Confirmed" &&
    !order.isError &&
    ["OutOfSync", "Blocked", "UnknownOutcome"].includes(card.aroma.state) &&
    card.allowedActions.includes("request-aroma-reconciliation");

  const hasOrderActions =
    confirmable || canReconcile || card.aroma.state === "UnknownOutcome";
  const actionPanel = hasOrderActions ? (
    <section className="surface command-bar">
      <div>
        <strong>Действия заказа</strong>
        <p>Доступны только действия, разрешённые текущим состоянием заказа.</p>
      </div>
      <div className="command-actions">
        {confirmable ? (
          <Button
            isDisabled={
              pending ||
              conflictBlocked ||
              hasUnsavedQuantities ||
              card.items.length === 0
            }
            onPress={(event) => {
              dialogReturnFocusRef.current = event.target as HTMLButtonElement;
              setConfirmOpen(true);
            }}
          >
            Подтвердить заказ
          </Button>
        ) : null}
        {card.aroma.state === "UnknownOutcome" ? (
          <Button
            isDisabled={order.isFetching}
            onPress={() => void order.refetch()}
            variant="secondary"
          >
            Проверить состояние
          </Button>
        ) : null}
        {canReconcile ? (
          <Button
            isDisabled={
              pending ||
              conflictBlocked ||
              order.isFetching ||
              waitingForReconciliationRefresh
            }
            onPress={(event) => {
              dialogReturnFocusRef.current = event.target as HTMLButtonElement;
              setReconcileOpen(true);
            }}
            variant="secondary"
          >
            Запросить сверку AROMA
          </Button>
        ) : null}
      </div>
    </section>
  ) : null;

  return (
    <>
      <PageHeader
        description={`Заказ ${card.orderRef} · версия представления ${card.projectionVersion}`}
        eyebrow="КАРТОЧКА ЗАКАЗА"
      >
        {card.customer.displayName}
      </PageHeader>
      <section className="order-summary surface">
        <div>
          <span>Статус</span>
          <Badge tone={card.status === "Draft" ? "info" : "success"}>
            {card.status === "Draft" ? "Черновик" : "Подтверждён"}
          </Badge>
        </div>
        <div>
          <span>Версия заказа</span>
          <strong>{card.version}</strong>
        </div>
        <div>
          <span>AROMA</span>
          <Badge tone={toneForAroma(card.aroma.state)}>
            {aromaLabels[card.aroma.state]}
          </Badge>
        </div>
        <div>
          <span>Итого</span>
          <strong>
            {card.pricing
              ? formatMoney(card.pricing.totalMinor, card.pricing.currency)
              : "—"}
          </strong>
        </div>
      </section>

      {order.isError ? (
        <Alert
          title="Не удалось проверить актуальность карточки"
          tone="warning"
        >
          Сохранённая карточка остаётся доступной. Перед следующей командой
          обновите данные.
        </Alert>
      ) : null}
      {hasUnsavedQuantities ? (
        <Alert title="Сначала сохраните изменения количества" tone="warning">
          Обновите позиции или верните сохранённые значения перед подтверждением
          заказа.
        </Alert>
      ) : null}
      {card.aroma.state === "UnknownOutcome" ? (
        <Alert title="Исход AROMA неизвестен" tone="danger">
          Не отправляйте команду повторно. Обновите карточку заказа или
          используйте доступное действие.
        </Alert>
      ) : null}
      {routeParams.get("notice") === "catalog-unavailable" ? (
        <Alert title="Каталог недоступен" tone="warning">
          Изменение состава этого заказа больше не разрешено сервером.
        </Alert>
      ) : null}
      {card.aroma.blockers.map((blocker) => (
        <Alert
          key={`${blocker.code}:${blocker.productRef ?? "order"}`}
          title={blocker.code}
          tone="warning"
        >
          {blocker.message}
        </Alert>
      ))}
      {currentError ? <ProblemAlert error={currentError} /> : null}
      {conflictError instanceof ApiError ? (
        <OrderConflictStatus
          correlationId={conflictError.problem.correlationId}
          state={conflictReadState}
        />
      ) : null}
      {card.status === "Confirmed" ? actionPanel : null}

      <OrderItemsEditor
        actorRef={session.actorRef}
        card={card}
        onDirtyChange={setItemsDirty}
        onPendingChange={setItemsPending}
        writeBlocked={conflictBlocked}
      />

      {editable ? (
        <section className="surface command-bar">
          <div>
            <strong>Добавить товар</strong>
            <p>Поиск и получение цены выполняются в каталоге этого заказа.</p>
          </div>
          <Link
            href={`/app/catalog?orderRef=${encodeURIComponent(card.orderRef)}`}
          >
            Открыть каталог
          </Link>
        </section>
      ) : null}

      {card.status === "Draft" ? actionPanel : null}

      <Dialog
        description={`Будет подтверждена версия заказа ${card.version}. После подтверждения состав нельзя изменить в этом сценарии.`}
        footer={
          <>
            <Button
              onPress={() => setConfirmOpen(false)}
              ref={confirmCancelRef}
              variant="quiet"
            >
              Отмена
            </Button>
            <Button
              isDisabled={pending || conflictBlocked || hasUnsavedQuantities}
              isPending={confirmOrder.isPending}
              onPress={() => {
                if (!pending && !conflictBlocked && !hasUnsavedQuantities)
                  confirmOrder.mutate();
              }}
            >
              Подтвердить
            </Button>
          </>
        }
        initialFocusRef={confirmCancelRef}
        isKeyboardDismissDisabled={confirmOrder.isPending}
        isOpen={confirmOpen}
        onOpenChange={(open) => {
          if (open || !confirmOrder.isPending) setConfirmOpen(open);
        }}
        onRequestClose={() => !confirmOrder.isPending}
        returnFocusRef={dialogReturnFocusRef}
        title="Подтвердить заказ?"
      >
        <p>Проверьте состав и итоговую сумму перед отправкой команды.</p>
      </Dialog>

      <Dialog
        description="Укажите причину ручной сверки. Она будет передана серверу без локальной интерпретации результата."
        footer={
          <>
            <Button onPress={closeReconcileDialog} variant="quiet">
              Отмена
            </Button>
            <Button
              isDisabled={
                pending ||
                conflictBlocked ||
                reconcileReason.trim().length < 1 ||
                reconcileReason.trim().length > 500
              }
              isPending={reconcile.isPending}
              onPress={() => {
                if (!pending && !conflictBlocked)
                  reconcile.mutate(reconcileReason.trim());
              }}
            >
              Отправить запрос
            </Button>
          </>
        }
        initialFocusRef={reconcileReasonRef}
        isKeyboardDismissDisabled={
          reconcile.isPending || reconcileReason.length > 0
        }
        isOpen={reconcileOpen}
        onOpenChange={(open) => {
          if (open) setReconcileOpen(true);
          else if (!reconcile.isPending && reconcileReason.length === 0)
            closeReconcileDialog();
        }}
        onRequestClose={() =>
          !reconcile.isPending && reconcileReason.length === 0
        }
        returnFocusRef={dialogReturnFocusRef}
        title="Запросить сверку AROMA?"
      >
        <Field
          {...(reconcileReasonError
            ? { errorMessage: reconcileReasonError }
            : {})}
          label="Причина"
          maxLength={500}
          onChange={setReconcileReason}
          ref={reconcileReasonRef}
          value={reconcileReason}
        />
      </Dialog>
    </>
  );
}
