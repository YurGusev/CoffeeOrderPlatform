import { useEffect, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Dialog, Empty } from "@coffee-platform/ui";
import type {
  OrderCardResponse,
  OrderItem,
} from "@coffee-platform/generated-client-v1";
import { ApiError } from "../../api/client.js";
import { formatMoney } from "../../api/format.js";
import { ProblemAlert } from "../../api/problem.js";
import { useDeleteOrderItem, useQuoteAndPutItem } from "../../api/remote.js";
import { queryKeys } from "../../app/query-keys.js";

const unitLabels: Readonly<Record<OrderItem["unit"], string>> = {
  gram: "грамм",
  kilogram: "килограмм",
  piece: "штука",
};

function isConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && error.problem.code === "ORDER_VERSION_CONFLICT"
  );
}

function isStaleQuote(error: unknown): boolean {
  return (
    error instanceof ApiError && error.problem.code === "ORDER_QUOTE_STALE"
  );
}

function stepQuantity(
  value: string,
  delta: number,
  unit: OrderItem["unit"],
): string {
  const parsed = Number(value);
  const base = Number.isFinite(parsed) ? parsed : 1;
  if (unit === "piece") return String(Math.max(1, Math.round(base + delta)));
  const next = Math.min(
    999_999,
    Math.max(0.001, Math.round((base + delta) * 1000) / 1000),
  );
  return String(next);
}

export function OrderItemsEditor({
  actorRef,
  card,
  onDirtyChange,
  onPendingChange,
}: Readonly<{
  actorRef: string;
  card: OrderCardResponse;
  onDirtyChange?: (dirty: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
}>): ReactElement {
  const queryClient = useQueryClient();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<OrderItem>();
  const [refreshing, setRefreshing] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const dialogReturnFocusRef = useRef<HTMLButtonElement>(null);
  const orderKey = queryKeys.orderDetail(card.orderRef);
  const quoteAndPut = useQuoteAndPutItem(actorRef, card.orderRef);
  const removeItem = useDeleteOrderItem(actorRef, card.orderRef, () => {
    setDeleteTarget(undefined);
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => headingRef.current?.focus()),
    );
  });
  const editable =
    card.status === "Draft" && card.allowedActions.includes("edit-items");
  const pending = quoteAndPut.isPending || removeItem.isPending;
  const errors = [quoteAndPut.error, removeItem.error];
  const conflictError = errors.find(isConflict);
  const currentError = errors.find((error) => error && !isConflict(error));
  const hasUnsavedQuantities =
    editable &&
    card.items.some((item) => {
      const quantity = quantities[item.itemRef];
      return quantity !== undefined && quantity !== item.quantity;
    });

  useEffect(() => {
    onDirtyChange?.(hasUnsavedQuantities);
    return () => onDirtyChange?.(false);
  }, [hasUnsavedQuantities, onDirtyChange]);

  useEffect(() => {
    if (editable) return;
    setQuantities(
      Object.fromEntries(
        card.items.map((item) => [item.itemRef, item.quantity]),
      ),
    );
  }, [card.items, editable]);

  useEffect(() => {
    onPendingChange?.(pending);
    return () => onPendingChange?.(false);
  }, [pending, onPendingChange]);

  const updateItem = (item: OrderItem): void => {
    const quantity = quantities[item.itemRef] ?? item.quantity;
    quoteAndPut.mutate(
      {
        itemRef: item.itemRef,
        product: {
          productRef: item.productRef,
          variantRef: item.variantRef,
        },
        quantity,
        ...(item.sourceGrindKeyHash
          ? { sourceGrindKeyHash: item.sourceGrindKeyHash }
          : {}),
      },
      {
        onSuccess: () =>
          setQuantities((current) => {
            const next = { ...current };
            delete next[item.itemRef];
            return next;
          }),
      },
    );
  };

  const refreshCard = (): void => {
    setRefreshing(true);
    void queryClient
      .invalidateQueries({
        exact: true,
        queryKey: orderKey,
        refetchType: "none",
      })
      .then(() =>
        queryClient.refetchQueries({
          exact: true,
          queryKey: orderKey,
          type: "active",
        }),
      )
      .then(() => {
        if (queryClient.getQueryState(orderKey)?.status === "success") {
          quoteAndPut.reset();
          removeItem.reset();
        }
      })
      .finally(() => setRefreshing(false));
  };

  return (
    <section
      aria-labelledby={`items-title-${card.orderRef}`}
      className="surface items-editor"
    >
      <div className="section-heading">
        <div>
          <p className="eyebrow">ПОЗИЦИИ</p>
          <h2
            id={`items-title-${card.orderRef}`}
            ref={headingRef}
            tabIndex={-1}
          >
            Состав заказа
          </h2>
        </div>
        <span>{card.items.length}</span>
      </div>
      {card.status === "Draft" ? (
        <p className="items-editor-draft">Редактирование доступно · черновик</p>
      ) : (
        <p className="items-editor-hint">
          Состав зафиксирован. Изменение состава доступно только в черновике.
        </p>
      )}
      {card.items.length === 0 ? (
        <Empty
          description="Откройте каталог и добавьте первый товар."
          title="Черновик пока пуст"
        />
      ) : (
        <div
          aria-label="Таблица состава заказа"
          className="items-table-scroll"
          role="region"
          tabIndex={0}
        >
          <table className="items-table">
            <thead>
              <tr>
                <th scope="col">Товар</th>
                <th scope="col">Единица</th>
                <th scope="col">Помол</th>
                <th className="is-numeric" scope="col">
                  Цена / уп.
                </th>
                <th scope="col">Количество</th>
                <th className="is-numeric" scope="col">
                  Сумма
                </th>
                {editable ? (
                  <th scope="col">
                    <span className="sr-only">Действие</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {card.items.map((item) => {
                const quantity = quantities[item.itemRef] ?? item.quantity;
                return (
                  <tr key={item.itemRef}>
                    <td>
                      <h3 className="item-name">{item.displayName}</h3>
                      <span className="item-sub">
                        Позиция {item.linePosition}
                      </span>
                    </td>
                    <td>{unitLabels[item.unit]}</td>
                    <td>
                      {item.grindDisplayName
                        ? `Помол: ${item.grindDisplayName}`
                        : "—"}
                    </td>
                    <td className="is-numeric">
                      {formatMoney(item.unitMinor, card.pricing?.currency)}
                    </td>
                    <td>
                      <div className="qty-stepper">
                        {editable ? (
                          <button
                            aria-label={`Уменьшить количество ${item.displayName}`}
                            disabled={pending}
                            onClick={() =>
                              setQuantities((current) => ({
                                ...current,
                                [item.itemRef]: stepQuantity(
                                  quantity,
                                  -1,
                                  item.unit,
                                ),
                              }))
                            }
                            type="button"
                          >
                            −
                          </button>
                        ) : null}
                        <input
                          aria-label={`Количество ${item.displayName}`}
                          className="items-qty-input"
                          disabled={!editable || pending}
                          inputMode="decimal"
                          onChange={(event) =>
                            setQuantities((current) => ({
                              ...current,
                              [item.itemRef]: event.target.value,
                            }))
                          }
                          value={quantity}
                        />
                        {editable ? (
                          <button
                            aria-label={`Увеличить количество ${item.displayName}`}
                            disabled={pending}
                            onClick={() =>
                              setQuantities((current) => ({
                                ...current,
                                [item.itemRef]: stepQuantity(
                                  quantity,
                                  1,
                                  item.unit,
                                ),
                              }))
                            }
                            type="button"
                          >
                            +
                          </button>
                        ) : null}
                      </div>
                    </td>
                    <td className="is-numeric">
                      {formatMoney(item.lineTotalMinor, card.pricing?.currency)}
                    </td>
                    {editable ? (
                      <td>
                        <div className="item-actions">
                          <Button
                            isDisabled={pending}
                            onPress={() => updateItem(item)}
                            size="compact"
                            variant="secondary"
                          >
                            Обновить
                          </Button>
                          <Button
                            isDisabled={pending}
                            onPress={(event) => {
                              dialogReturnFocusRef.current =
                                event.target as HTMLButtonElement;
                              setDeleteTarget(item);
                            }}
                            size="compact"
                            variant="danger"
                          >
                            Удалить
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="items-editor-note">
        AROMA подтверждает состав всего заказа, а не отдельные позиции. API не
        возвращает отдельный факт по позиции.
      </p>
      {currentError ? <ProblemAlert error={currentError} /> : null}
      {isStaleQuote(currentError) ? (
        <Alert title="Цена устарела" tone="warning">
          Данные формы сохранены. Нажмите действие товара ещё раз, чтобы
          получить новую цену.
        </Alert>
      ) : null}

      <Dialog
        {...(deleteTarget
          ? {
              description: `Позиция «${deleteTarget.displayName}» будет удалена из текущего черновика.`,
            }
          : {})}
        footer={
          <>
            <Button
              onPress={() => setDeleteTarget(undefined)}
              ref={deleteCancelRef}
              variant="quiet"
            >
              Отмена
            </Button>
            <Button
              isPending={removeItem.isPending}
              onPress={() => {
                if (deleteTarget) removeItem.mutate(deleteTarget.itemRef);
              }}
              variant="danger"
            >
              Удалить
            </Button>
          </>
        }
        initialFocusRef={deleteCancelRef}
        isKeyboardDismissDisabled={removeItem.isPending}
        isOpen={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !removeItem.isPending) setDeleteTarget(undefined);
        }}
        onRequestClose={() => !removeItem.isPending}
        returnFocusRef={dialogReturnFocusRef}
        title="Удалить позицию?"
      >
        <p>
          После успешной команды итоговая сумма будет взята из обновлённой
          карточки заказа.
        </p>
      </Dialog>

      <Dialog
        {...(conflictError instanceof ApiError
          ? {
              description: `Correlation ID: ${conflictError.problem.correlationId}`,
            }
          : {})}
        footer={
          <Button isDisabled={refreshing} onPress={refreshCard}>
            Обновить карточку
          </Button>
        }
        isKeyboardDismissDisabled
        isOpen={Boolean(conflictError)}
        onOpenChange={() => undefined}
        title="Заказ изменился на сервере"
      >
        <p>
          Введённое количество сохранено. После обновления снова проверьте заказ
          и явно повторите действие.
        </p>
      </Dialog>
    </section>
  );
}
