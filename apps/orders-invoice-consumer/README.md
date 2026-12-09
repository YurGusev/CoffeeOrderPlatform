# orders-invoice-consumer

Durable consumer событий Invoices: `InvoiceOrderAllocationsChanged.v1/v2` из
`coffee.invoices.events.v1` заменяет owner-проекцию Orders по `invoiceRef`
целиком и инвалидирует карточки заказов через `RealtimeInvalidated.v1`.

## Что пишет

- `orders.invoice_projection` — текущий снимок счёта (`last_source_sequence`,
  `payload_hash`, `allocation_count`);
- `orders.invoice_projection_allocation` — состав, replace-set по `invoiceRef`;
- `orders.invoice_projection_status` — `last_applied_sequence`, heartbeat
  `last_poll_at`, лаг `lag_messages`;
- `orders.outbox_messages` — `RealtimeInvalidated.v1` после sanctioned bump
  `orders.write_card_projection` (карточку двигает только эта функция).

Сирота (`orderRef` вне `orders.orders`) и tombstone (`deleted_at IS NOT NULL`)
проекцию записывают, но карточку и outbox не двигают — транзакция не падает.

## Готовность (ready/lag)

Реестр отдаёт данные только при `state=ready`: ready-факт и `lag=0`, и свежий
heartbeat (`last_poll_at`). Лаг приходит из `DurableBinding.onLag` (платформа
считает его из статистики Kafka), поэтому backlog скрывает группу «Без счёта»
до догона.

Ready-факт ставится не consumer'ом, а оператором после backfill p6:

```sql
-- выполняется ролью coffee_orders_migrator; принимается только метка,
-- уже применённая потребителем (иначе 23514)
SELECT orders.activate_invoice_projection(42);
-- откат: снять ready перед остановкой producer
SELECT orders.deactivate_invoice_projection();
```

Пока p6 не публикует `InvoiceProjectionReady.v1`, это единственный путь включить
реестр; готовность не выводится из «давно нет сообщений», чтобы пустая проекция
не выглядела полной.

## Активация runtime

Код и контракты готовы, но сервис ещё не объявлен в `config/platform.yaml`,
`config/service-catalog.json`, compose и wave-2 профиле. Добавление 16-го
deployable — решение владельца платформы (#77, ADR-0030): launch/W2-профили
фиксируют точные наборы runtime, поэтому регистрация делается отдельным
платформенным изменением, а не этой карточкой. До него consumer собирается как
`apps/orders-invoice-consumer` и проверяется unit/live-тестами; роль
`coffee_orders_invoice_rw` уже создаётся `db-bootstrap` из role map.
