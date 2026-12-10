---
name: Реестр заказов по счетам и группа «Без счёта»
id: invoice-orders-registry-v1
version: 0.4.0
status: draft
language: ru
requirement: REQ-2026-001
point: p5
cards: [DEV-005]
depends_on: [REQ-2026-002 p6, card t-5c9d2130]
base: develop@54de073
checked_against: origin/develop@cc5a07a
visual_reference: docs/frontend/prototypes/invoice-orders-workspace/v1.1.0
---

# Реестр заказов по счетам и группа «Без счёта»

Документ описывает серверную часть среза 3: проекцию связей «заказ ↔ счёт» в Orders,
чтение `client-v1` для режима «По счетам» и группу «Без счёта». Экран SPA и его
визуальная приёмка остаются в #424/#425; здесь определяется только то, что экран
получает от сервера и при каких условиях это честно показывать.

## 0. Статус, блокер и границы

**Статус: draft, ред. 4, ожидает независимого ревью QA и p6.** Код и миграции в этой
карточке не меняются: карточка ждёт поставку `REQ-2026-002-06` (t-5c9d2130).
Ред. 2 исправил F1–F9 из отчёта QA `a2-fd1f`; ред. 3 — B1–B3 и R7 из ревью
`a3-5200`: явный v2-контракт пустого snapshot, sanctioned `write_card_projection`
и непрерывный outbox sequence, видимость tombstone `deleted_at`, номер миграции
`0027`. Ред. 4 исправляет B4/B5 и N1/N2 из ревью `a4-a22e`: B4 разобран с
контрдоводом — буквальная подстановка `orders.orders.version` в
`aggregate.version` при `owner_version = aggregate_sequence` невозможна из-за
`0006:41`, поэтому событие использует `owner_version = aggregate.version =
projection_version`, а `aggregate_sequence` остаётся transport-последовательностью
(§6.4); сирота allocation не абортит транзакцию consumer'а, outbox-инвалидация
идёт через `enqueue`, а `test:orders-concurrency` не выдаётся за конкурентный
тест. F1–F9 и B1–B3/R7 считаются закрытыми и в ред. 4 не переписываются.

Подтверждённые блокеры (описание карточки + проверка MCP/ADR-0033, 2026-12-06/07):

1. На базе `develop@54de073` нет `apps/invoices-*`, нет ссылок на `clientInvoiceRef`
   в `apps/`/`packages/`, нет invoice-операций в `contracts/openapi/internal-v1.yaml`.
   Событие `InvoiceOrderAllocationsChanged.v1` и ready-признак публиковать некому.
2. Нет канонического runtime `orders-invoice-consumer` (ADR-0033 D1): в `apps/`
   только docs, в `config/platform.yaml` нет service entry, роли
   `coffee_orders_invoice_rw` и secret `postgres.ordersInvoice`. Класть consumer в
   `orders-aroma-preparation`/`orders-service` запрещено (второй consumer).

Поэтому:

- до p6 нельзя проверить **реальный producer**, ready/backfill/replay и живой
  тестовый контур p6; после merge p1 (`a081fed`) consumer и HTTP можно проверить
  синтетическими p1-событиями и seed-строками (§13.3–13.4, F9);
- HTTP-контракт нельзя объявить «принятым» до подтверждения p6;
- карточка остаётся в «Проектировании» и блокируется, а не переводится в разработку.
  Если владелец ратифицирует вариант B §6.1, второй блокер снимается созданием
  канонической роли; если нет — нужен scaffold #77.

Границы этого документа:

- **входит:** модель проекции Orders, consumer, два серверных чтения `client-v1`,
  гейтинг «Без счёта», realtime-инвалидация, миграция, тест-план, порядок реализации;
- **не входит:** запись фактов (p6), экран SPA (#424), визуальная приёмка (#425),
  Invoices-сервис, AROMA, оплата, Customer/Catalog, миграция данных Invoices.

## 1. Вход, история и переиспользование

### 1.1. Что прочитано

- Требование `REQ-2026-001` (p5 #423) и его критерии a1–a4; зависимость
  `REQ-2026-002` p6 (t-5c9d2130) с критериями a1–a4.
- Принятый контракт факта p1: `contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json`,
  запись в `contracts/openapi/internal-v1.yaml` и `contracts/message-schema-registry.yml`
  (в базе `54de073` этих файлов ещё нет; они влиты PR #437, merge `a081fed`).
- Дизайн среза 3 `a2-9c8f` (дельта: `GET /orders/invoice-groups`, фильтры
  `?invoiceRef=`/`?withoutInvoice=true`, M:N через allocations, суммы из allocations,
  «Без счёта» только после ready-проекции) и addendum `a3-5f3e`.
- Решения владельца `c-5ccb6d`: M:N, группировка по `invoiceRef`, суммы группы и
  summary из allocations, «Без счёта» только при готовой проекции, без межвладельческого
  SQL, клиент не группирует.
- Соседний срез #420: одобренный дизайн `a2-af73` (два серверных чтения
  `/api/client-v1/order-registry/invoices` и `/api/client-v1/order-registry`) и PRD
  `doc6-ef11cf`. Важно: в #420 владелец затем **отменил** реализацию этих путей до
  появления проекции #423; сам контракт чтения при этом не отменён, а отложен до #424.
  Текущий код #420 (`9c78d11`) читает «Список» из `GET /api/client-v1/orders`, а
  «По счетам» отключён без HTTP.
- Прототип `docs/frontend/prototypes/invoice-orders-workspace/v1.1.0/`:
  `ACCEPTANCE.md` (INV-01…INV-08, REG-01…REG-08, VIS-01…VIS-15), `ui-contract.json`
  (`contractGaps.invoice-orders-registry-api`, `prohibited`: browser fan-out,
  cross-owner joins, browser-computed totals), `DESIGN.md`.
- Код и конфигурация: `apps/orders-service` (HTTP, домен списка, SQL, миграции),
  `apps/orders-aroma-preparation` (образец durable consumer с inbox/outbox; **не**
  место для invoice-consumer), канонический runtime `apps/orders-invoice-consumer`
  по ADR-0033 (в базе `54de073` ещё отсутствует), `apps/edge-gateway`
  (разрешение browser-операций), `config/platform.yaml`,
  `packages/platform-kafka-runtime` (lag/watermark).
- Прошлые решения по проекциям: `0009_create_catalog_mapping_projection.sql`
  (replace-set по ключу, guard ревизии, конфликт «та же ревизия — другое тело»),
  `0008_create_orders_inbox.sql` (идемпотентность и карантин).

### 1.2. Поиск по истории

`weknora_search`/`weknora_ask` в этой сессии не объявлены. Поиск выполнен доступными
средствами: память OpenViking (события/предпочтения), `studio_skill_list/get`,
`grep`/`read` по репозиторию и артефактам карточек.

Совпадения и решение:

| Найдено                      | Что берём                                                                        | Решение                                              |
| ---------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `a2-9c8f` (design среза 3)   | M:N, суммы из allocations, «Без счёта» после ready                               | переиспользуем как бизнес-инварианты                 |
| `a3-5f3e` (addendum)         | отдельное событие allocations, не расширять закрытый `InvoiceMaterialized.v1`    | переиспользуем                                       |
| `a2-af73` (#420, approved)   | путь `/order-registry/invoices`, форма ответа групп + страница заказов + summary | переиспользуем путь и форму; наполнение — это срез 3 |
| `c-5ccb6d` (owner decisions) | порядок групп, «Без счёта», summary, запрет клиентской группировки               | переиспользуем                                       |
| `0009` (catalog projection)  | guard ревизии, replace-set, конфликт тела                                        | переиспользуем как образец                           |
| `0008` (inbox)               | дедупликация и карантин                                                          | переиспользуем                                       |
| PRD #420 `doc6-ef11cf`       | 11 колонок, режимы, `lagging`/empty/503, summary                                 | переиспользуем как контракт экрана                   |
| Прототип `ACCEPTANCE.md`     | INV-05/06/07/08, REG-01/02/04/08                                                 | переиспользуем как инварианты                        |

Что **отменяем** для этого среза:

- `GET /orders?summary=true` и любые новые поля в `OrderListResponse` — форма ответа
  закрыта (`additionalProperties: false`), а summary живёт в отдельном ресурсе.
- `GET /orders/invoice-groups` (вложенный путь под `/orders/*`) — конфликтует с
  `/orders/{orderRef}` в edge-разрешении; обоснование в §7.1.
- Клиентскую группировку/суммирование и fan-out по карточкам — запрещены REG-01/D4.
- Расширение `InvoiceMaterialized.v1` полями состава — закрытая схема p3.
- Чтение таблиц Invoices или вызов `/invoice-documents` на каждый счёт — межвладельческий
  SQL/N+1.

### 1.3. Проверка по `coffee_context` MCP

По требованию владельца (комментарий `c-f96d7b`) поиск начат с локального MCP, а не с
`grep`. Индекс на момент проверки: `status=fresh`, `dirty=false`, revision
`cc5a07a55f14`, worktree `11b74f1e522c`, 13 832 опубликованных чанка.

Что вернул MCP и что из этого использовано:

| Вызов                                                        | Выдача                                                                                                                                                                                                                                               | Как использовано                                                                                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `context_pack(need=contract)`                                | primary `docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md:363-380` (`InvoiceAllocation`); evidence `docs/adr/ADR-0033-wave2-header-revenue-boundaries.md:25-50`, `docs/wave-2/02_RUNTIME_TOPOLOGY.md:55-99`                                                 | инвариант M:N и `null` для нераспределённой доли; **каноническая роль consumer** (§6.1)                     |
| `search_code(invoice allocations projection ...)`            | `contracts/fixtures/positive/events/invoice-order-allocations-changed.v1.json:1-39`, negative `...-applied-null-amount...`, `docs/wave-2/01...:229-245,446-457`                                                                                      | форма snapshot и negative-кейс `Applied` без суммы (§6.2); правило «consumer остаётся до drain» (§11.3)     |
| `search_code(order registry invoice groups list API cursor)` | `origin/develop@cc5a07a`: `apps/web/src/browser/features/aurora/registry-model.ts:53-68` (`InvoiceGroup`), `apps/web/src/browser/routes/OrdersPage.tsx:266-349` (в базе `54de073` этих двух файлов нет), `order-list.ts:21-24`, `query-keys.ts:1-35` | сверить форму с клиентской демо-моделью **на develop**; зафиксировать расхождение как риск R9 и работу #424 |
| `index_status()`                                             | `fresh`, `published_chunks=13832`, `source_revision=cc5a07a55f14`                                                                                                                                                                                    | промах «кода нет» не считать доказательством отсутствия; после выдачи — точечный `grep` по базе `54de073`   |

Что из этого **изменило решение**:

1. ADR-0033 D1 (`docs/adr/ADR-0033-wave2-header-revenue-boundaries.md:25-50`) и
   `docs/wave-2/01...:446-457` называют **единственную** роль
   `orders-invoice-consumer`, executable `apps/orders-invoice-consumer/src/main.ts`,
   principal `coffee_orders_invoice_rw`, pool 4; «второй consumer в orders-service»
   запрещён. Поэтому consumer **нельзя** добавлять в `orders-aroma-preparation`
   (первая редакция этого документа так делала — исправлено в §6.1). В базе
   `54de073` этого executable ещё нет: `ls apps` его не содержит, а
   `grep -rn "orders-invoice-consumer" apps` не находит кода (только docs). Это
   отдельный блокер/скоуп §6.1.
2. `docs/wave-2/01...:363-380` подтверждает: `allocatedMinor=null` для
   `Pending/Review` — не ноль; ноль означает доказанную нулевую долю. Это уже
   учтено в §6.2 и в `CHECK`.
3. `docs/wave-2/01...:446-457` требует, чтобы header handler писал
   `Orders Inbox + summary + OrderCard.projectionVersion + Orders Outbox
invalidation` одной транзакцией. Для allocation-события состав карточки не
   меняется (в `OrderCardResponse` нет invoice-полей), но `OrderCard.projectionVersion`
   двигается sanctioned-функцией `orders.write_card_projection` как read-model
   версия; две инвалидации одного заказа различаются и непрерывным
   `aggregate_sequence`, и `projection_version` (B2/B4, §5.3/§6.4). Header #81
   использует ту же функцию; подмены нет.
4. Клиентская демо-модель `InvoiceGroup` на `origin/develop@cc5a07a`
   (`apps/web/src/browser/features/aurora/registry-model.ts:53-68`; в базе
   `54de073` файла нет) содержит
   `totals:{positionCount,unitCount,totalMinor,currency}`, `aroma`, `orders[]` —
   это **не** серверный контракт. Серверный DTO §7.3 следует принятой форме
   `a2-af73` (`groupRows` + `ordersPage`); #424 обязан синхронизировать парсер, а
   не считать демо-тип контрактом (R9).
5. Negative-фикстура `applied-null-amount` доказывает, что `Applied` без суммы —
   невалидное сообщение, а не «ноль»; это постоянная ошибка → карантин (§6.2).

Ограничение: индекс собран по ревизии `cc5a07a55f14` (другой worktree), а не по
нашей базе `54de073`. Файлы p1 (`contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json`,
фикстуры) в нашей базе ещё отсутствуют; после merge p1 их нужно перечитать и
повторить `grep`/`search_code`, а не переносить выводы по памяти (см. §15.1).

## 2. Текущее состояние

### 2.1. Orders HTTP и список

- Базовый путь списка — `/api/client-v1/orders`
  ([`apps/orders-service/src/http/index.ts:150`](../../../apps/orders-service/src/http/index.ts#L150));
  право `orders:read:any` ([`:153-L154`](../../../apps/orders-service/src/http/index.ts#L153-L154)).
  Маршрут зарегистрирован в `registerOrdersRoutes` ([`:519`](../../../apps/orders-service/src/http/index.ts#L519)),
  список — [`:562`](../../../apps/orders-service/src/http/index.ts#L562).
- Домен списка: лимит 20/50 ([`order-list.ts:8-L9`](../../../apps/orders-service/src/domain/order-list.ts#L8-L9)),
  фильтры `status/createdFrom/createdTo/orderRef/customerRef`
  ([`:14`](../../../apps/orders-service/src/domain/order-list.ts#L14)), закрытый набор
  query-ключей ([`:69`](../../../apps/orders-service/src/domain/order-list.ts#L69)),
  `filterHash` ([`:97`](../../../apps/orders-service/src/domain/order-list.ts#L97)),
  разбор (`:112`), проверка ключей курсора `createdAt,filterHash,orderRef,v`
  ([`:201`](../../../apps/orders-service/src/domain/order-list.ts#L201)).
- SQL: `selectOrderList` — [`:449-L466`](../../../apps/orders-service/src/infrastructure/database/order-store.ts#L449-L466),
  `ORDER BY o.created_at DESC, o.order_ref DESC` ([`:466`](../../../apps/orders-service/src/infrastructure/database/order-store.ts#L466));
  `listOrders` — [`:1296`](../../../apps/orders-service/src/infrastructure/database/order-store.ts#L1296).
- Контракт: `GET /api/client-v1/orders` — [`:399`](../../../contracts/openapi/client-v1.yaml#L399);
  `OrderSummary` — [`:1916`](../../../contracts/openapi/client-v1.yaml#L1916);
  `OrderListResponse` — [`:1934`](../../../contracts/openapi/client-v1.yaml#L1934);
  ошибки `ErrorValidationFailed`/`ErrorInvalidCursor` — [`:2038`](../../../contracts/openapi/client-v1.yaml#L2038);
  `ProblemDetails` — [`:1298`](../../../contracts/openapi/client-v1.yaml#L1298).
- Порядок фиксирован; отдельного параметра сортировки нет. Клиентский «переворот»
  страницы в #420 — не сортировка, а известное ограничение.

### 2.2. База Orders

- `orders.orders` и права — [`0001_create_orders.sql:3`](../../../apps/orders-service/migrations/0001_create_orders.sql#L3),
  guard — [`:33`](../../../apps/orders-service/migrations/0001_create_orders.sql#L33),
  гранты — [`:69-L72`](../../../apps/orders-service/migrations/0001_create_orders.sql#L69-L72).
- `order_items`: PK `(order_ref,item_ref)`, позиции и суммы — [`0002`](../../../apps/orders-service/migrations/0002_create_order_items.sql).
- Inbox: [`0008_create_orders_inbox.sql:2`](../../../apps/orders-service/migrations/0008_create_orders_inbox.sql#L2),
  PK `(consumer_name,message_id)` ([`:23`](../../../apps/orders-service/migrations/0008_create_orders_inbox.sql#L23)),
  неизменяемость терминального состояния ([`:47`](../../../apps/orders-service/migrations/0008_create_orders_inbox.sql#L47)),
  гранты ([`:80-L87`](../../../apps/orders-service/migrations/0008_create_orders_inbox.sql#L80-L87)).
- Образец проекции: `catalog_mapping_projection` — [`0009:1`](../../../apps/orders-service/migrations/0009_create_catalog_mapping_projection.sql#L1),
  guard — [`:15-L35`](../../../apps/orders-service/migrations/0009_create_catalog_mapping_projection.sql#L15-L35),
  права — [`:39-L40`](../../../apps/orders-service/migrations/0009_create_catalog_mapping_projection.sql#L39-L40).
- Индекс списка — [`0025_orders_list_created_idx.sql:3-L4`](../../../apps/orders-service/migrations/0025_orders_list_created_idx.sql#L3-L4).

### 2.3. Edge и генерация

`resolveBrowserOperation` ищет первую подходящую операцию без сортировки по
специфичности: [`apps/edge-gateway/src/index.ts:51-L55`](../../../apps/edge-gateway/src/index.ts#L51-L55).
В сгенерированном списке `/orders/{orderRef}` идёт раньше `/orders`
([`client-operations.gen.ts:34`](../../../apps/edge-gateway/src/client-operations.gen.ts#L34),
[`:41`](../../../apps/edge-gateway/src/client-operations.gen.ts#L41)). Поэтому новый
статический путь под `/orders/*` рискует быть перехваченным параметрическим
маршрутом; это уже было P0 в ревью #420. Новые пути выносим из `/orders/*`.

### 2.4. Kafka runtime и готовность

- Метрика `messaging.kafka.consumer.lag` — [`index.ts:69`](../../../packages/platform-kafka-runtime/src/index.ts#L69),
  заполнение — [`:93`](../../../packages/platform-kafka-runtime/src/index.ts#L93), stats — [`:1364`](../../../packages/platform-kafka-runtime/src/index.ts#L1364).
- Публичного чтения lag/watermark у runtime нет; `getWatermarkOffsets` — внутренний
  вызов native-клиента ([`native.ts:249`](../../../packages/platform-kafka-runtime/src/native.ts#L249),
  [`:1635`](../../../packages/platform-kafka-runtime/src/native.ts#L1635)).
- `orders-service` не имеет consumers: [`config/platform.yaml:968`](../../../config/platform.yaml#L968).
  Durable consumer живёт в канонической роли `orders-invoice-consumer`
  ([ADR-0033 D1](../../../docs/adr/ADR-0033-wave2-header-revenue-boundaries.md#L25-L30)),
  а `orders-aroma-preparation` (цикл `recover → runOnce → relay`,
  [`config/platform.yaml:995`](../../../config/platform.yaml#L995)) — только образец
  реализации. В базе `54de073` `apps/orders-invoice-consumer` отсутствует; это
  отдельный блокер §6.1, а не повод класть второй consumer в чужой runtime.

### 2.5. Экран и прототип

`ui-contract.json` прямо запрещает браузерный fan-out, кросс-владельческие join и
вычисление авторитетных сумм; `contractGaps.invoice-orders-registry-api` требует
принятый owner-projection endpoint и cursor/filter schema. `ACCEPTANCE.md`
фиксирует INV-05 («Без счёта» — явное состояние проекции, не выдуманный `invoiceRef`),
INV-06 (поиск по номеру счёта), INV-07 (статус/оплата/итог счёта — из owner projection),
REG-01 (один серверный запрос реестра), REG-08 (stale cursor не превращается в offset).

## 3. Границы изменений

### 3.1. Меняется

| Слой              | Файл/артефакт                                                                                                                                                               | Что                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Миграция          | `apps/orders-service/migrations/0027_create_invoice_projection.sql`                                                                                                         | две таблицы проекции + status + guard + grants + `CREATE OR REPLACE write_card_projection`       |
| Контракт          | `contracts/openapi/client-v1.yaml`, `contracts/schemas/events/invoice-order-allocations-changed.v2.schema.json`, `contracts/message-schema-registry.yml`                    | новый путь реестра, фильтры `/orders`, `ErrorOrderProjectionUnavailable`, v2-событие             |
| Генерация         | `contracts/schemas/**` (p1), `packages/generated/*`                                                                                                                         | после merge p1; generated types только аддитивно                                                 |
| Orders HTTP       | `src/http/index.ts`                                                                                                                                                         | маршрут реестра, права, 503                                                                      |
| Orders домен      | `src/domain/order-registry.ts` (новый)                                                                                                                                      | параметры, DTO, группировка/агрегаты, ошибки                                                     |
| Orders применение | `src/application/list-order-registry.ts` (новый)                                                                                                                            | проверка готовности + чтение                                                                     |
| Orders SQL        | `src/infrastructure/database/order-registry-store.ts` (новый)                                                                                                               | page/groups/summary/status                                                                       |
| Orders список     | `src/domain/order-list.ts`, `.../database/order-store.ts`                                                                                                                   | фильтры `invoiceRef`/`withoutInvoice`, расширение `filterHash`                                   |
| Consumer          | `apps/orders-invoice-consumer/src/**` (канонический runtime ADR-0033)                                                                                                       | binding `orders-invoice-events`, маппинг события, replace-set, инвалидация                       |
| Конфиг/роль       | `config/platform.yaml`, `config/service-catalog.json`, `config/database-ownership.json`, `config/database-role-map.json`, `config/permissions/orders-invoice-consumer.json` | service entry, principal `coffee_orders_invoice_rw`, secret `postgres.ordersInvoice`, net/health |
| Контракт realtime | `contracts/schemas/events/realtime-invalidated.v1.schema.json`                                                                                                              | producer enum += `orders-invoice-consumer`                                                       |
| Тесты             | `tests/orders/*`, `apps/orders-invoice-consumer/test/*`                                                                                                                     | unit + live integration                                                                          |

### 3.2. Не меняется

- `apps/web/**`, экран «По счетам» и его визуальные правила — #424/#425.
- `apps/invoices-*`, `InvoiceMaterialized.v1`, публикация фактов — p6.
- `orders.orders`/`order_items` (кроме чтения и `projection_version` через
  `orders.write_card_projection`), `order-card`, команды, AROMA, оплата.
- `/api/client-v1/orders` форма ответа `OrderListResponse` и `OrderSummary`.
- `api-public`/`edge-gateway` логика, кроме регистрации нового пути в generated-операциях.
- Межвладельческие запросы: Invoices-таблицы не читаются.

## 4. Контракт факта, который должен поставить p6

### 4.1. Событие состава

Принятый p1 контракт (после merge `a081fed`):

- topic `coffee.invoices.events.v1`, key `invoiceRef`, consumer group
  `orders-invoice-events`;
- `messageType: InvoiceOrderAllocationsChanged.v1`, producer
  `invoices-command-handler`, aggregate `Invoice/invoiceRef/sequence`;
- payload: `{invoiceRef, sequence, allocations:[{orderRef, orderItemRef, allocationRef,
quantity, allocatedMinor, currency, allocationStatus}]}`;
- `sequence` — положительная десятичная строка, монотонная ревизия **одного** счёта
  (не Kafka offset и не глобальная);
- `Applied` требует `allocatedMinor`, `Pending`/`Review` — `null`;
- полный snapshot на ревизию, не дельта; удалённая связь отсутствует в новом snapshot.

p6 обязан обеспечить: Outbox-публикацию (атомарно с фактом), отсутствие дублей,
публикацию **только после** полного backfill/replay, монотонность в рамках счёта и
сохранение порядка по ключу. Схема p1 не запрещает дубликаты `orderRef/orderItemRef`
и частичный snapshot — это проверяет consumer (§6.2).

### 4.2. Ready-признак

Одного «нет фактов до backfill» недостаточно: потребитель не знает, что backfill
закончен. Нужен явный факт готовности. Предлагается (p6 добавляет в реестр контрактов):

- `InvoiceProjectionReady.v1`, topic `coffee.invoices.events.v1`, key `datasetRef`
  (`client-invoices-v1`), producer `invoices-command-handler`, consumer
  `orders-invoice-events`;
- payload: `{datasetRef, sourceSequence, publishedInvoices, readyAt}`;
- публикуется после полного backfill/replay, когда все allocation-факты уже
  опубликованы; до него allocation-факты не публикуются;
- идемпотентность `datasetRef+sourceSequence`, outbox, без PII.

Consumer включает «Без счёта» только при `ready=true`, `lag=0` и отсутствии карантина.
`lag=0` обязателен, потому что ready-факт и allocation-факты могут быть в разных
партициях: ready может прийти раньше части фактов.

Если p6 откажется вводить ready-факт, остаётся только операционный переключатель
(человек включает группу после проверки). Это не самопроверяемое состояние и не
удовлетворяет D6; такой вариант требует явного решения владельца.

### 4.3. Номер и статус счёта

В принятом факте есть только `invoiceRef`; номера счёта, статуса счёта и оплаты нет.
Следствия:

- сортировка групп «по номеру счёта» и поиск по номеру (INV-06) невыполнимы;
- бейдж статуса счёта и оплаты в строке группы невыполним;
- можно сортировать только по `invoiceRef` (стабильно, но не по-человечески).

Нужен либо `InvoiceHeaderChanged.v1` (topic тот же, key `invoiceRef`, payload
`{invoiceRef, invoiceNumber, status, paymentState}`), либо явная ратификация
отклонения: «группа сортируется по `invoiceRef`, номер/статус/оплата показываются
как н/д до отдельной карточки». Без этого a4 «один-в-один» по #425 недоказуем.

### 4.4. Пустой счёт и удаление связи

В v1 `allocations.minItems: 1`; счёт без связей в v1 непредставим. Выбираем
state-строку счёта с `allocation_count = 0`; пустой snapshot разрешён только
явным контрактом v2 (§4.5). Tombstone state-строки в этом срезе не используется.

- v2: `allocations: []` → consumer в той же транзакции удаляет все строки
  `invoice_projection_allocation` этого счёта, оставляет state-строку с
  `allocation_count=0`, обновляет `last_source_sequence`/`payload_hash`.
- v1: `allocations: []` отклоняется схемой (permanent/quarantine), state-строка
  не меняется.
- `DELETE` state-строки запрещён guard'ом; `allocation_count` проверяется как
  `>= 0`, а не `> 0`; `allocation_count = 0` — легальное состояние «счёт есть,
  связей нет».
- Если счёт удалён в Invoices целиком, это отдельный header/tombstone-контракт p6,
  вне этого среза; в Orders state-строка остаётся, пока не придёт явный
  removal-факт.

Тест: v2-событие `allocations: []` → 0 строк состава, state с `allocation_count=0`,
`DELETE` state → ошибка; v1-событие `[]` → карантин, проекция не меняется (§13.4).

### 4.5. Явный контракт v2 для пустого snapshot

p1 v1 закрыт: `payload.additionalProperties: false`, `required`
`[invoiceRef, sequence, allocations]`, `allocations.minItems: 1`; поля
`schemaVersion` в v1 нет. Поэтому пустой snapshot нельзя добавить в v1 без
ломающего изменения. Нужен отдельный message type:

- файл `contracts/schemas/events/invoice-order-allocations-changed.v2.schema.json`;
- `messageType: {"const": "InvoiceOrderAllocationsChanged.v2"}`;
- `producer: {"const": "invoices-command-handler"}`;
- `aggregate {type: "Invoice", ref: InvoiceRef, version: Sequence}` — как в v1;
- `payload.required: ["invoiceRef", "schemaVersion", "sequence", "allocations"]`,
  `additionalProperties: false`;
- `payload.schemaVersion: {"const": "2"}`; `sequence` — как в v1; элемент
  `allocations` и условие `Applied ⇒ allocatedMinor` — как в v1, но
  `allocations.minItems: 0`;
- запись в `contracts/message-schema-registry.yml` рядом с v1: тот же topic
  `coffee.invoices.events.v1`, key `invoiceRef`, consumers
  `orders-invoice-events`, `compatibility: versioned`, schema v2;
- p6 публикует v1 до ready-факта, затем переключает producer на v2; consumer
  принимает оба `messageType`, для v2 проверяет `payload.schemaVersion === "2"`
  и не выводит версию из отсутствующего поля v1;
- v1-событие с `allocations: []` после переключения не должно появляться; если
  появилось — карантин, а не тихое удаление состава.

Если p6 отказывается от v2, пустой счёт непредставим: продукт должен письменно
ратифицировать «счёт без связей не показывается/не поддерживается», а §6.2/§13.4
теряют v2-ветку. Без этого карточка остаётся blocked.

## 5. Модель данных и миграция

### 5.1. Таблицы

`orders.invoice_projection` — состояние счёта (одна строка на счёт):

| колонка                | тип                           | смысл                           |
| ---------------------- | ----------------------------- | ------------------------------- |
| `invoice_ref`          | `varchar(30) PK`              | `^inv_[0-9A-HJKMNP-TV-Z]{26}$`  |
| `last_source_sequence` | `bigint NOT NULL CHECK > 0`   | последняя применённая ревизия   |
| `payload_hash`         | `char(64) NOT NULL`           | sha256 канонического payload    |
| `source_message_id`    | `text NOT NULL`               | id последнего сообщения (аудит) |
| `allocation_count`     | `integer NOT NULL CHECK >= 0` | размер snapshot                 |
| `received_at`          | `timestamptz NOT NULL`        | время применения                |

`orders.invoice_projection_allocation` — строки snapshot:

| колонка             | тип                                                     | смысл                     |
| ------------------- | ------------------------------------------------------- | ------------------------- |
| `invoice_ref`       | `varchar(30) NOT NULL REFERENCES ... ON DELETE CASCADE` | счёт                      |
| `allocation_ref`    | `varchar(30) NOT NULL`                                  | `^alc_...`                |
| `order_ref`         | `varchar(30) NOT NULL`                                  | `^ord_...`                |
| `order_item_ref`    | `varchar(30) NOT NULL`                                  | `^itm_...`                |
| `quantity`          | `numeric(18,3) NOT NULL CHECK > 0`                      | количество                |
| `allocated_minor`   | `bigint NULL`                                           | сумма в минорных единицах |
| `currency`          | `char(3) NOT NULL CHECK = 'RUB'`                        | валюта                    |
| `allocation_status` | `varchar(16) NOT NULL CHECK IN (...)`                   | `Pending/Review/Applied`  |

PK `(invoice_ref, allocation_ref)`; индексы `(order_ref)` для anti-join и страницы;
`CHECK` согласованности суммы и статуса; `CHECK` форматов идентификаторов.

`orders.invoice_projection_status` — singleton:

| колонка                                 | смысл                        |
| --------------------------------------- | ---------------------------- |
| `id boolean PK DEFAULT true CHECK (id)` | одна строка                  |
| `dataset_ref text NOT NULL`             | `client-invoices-v1`         |
| `ready boolean NOT NULL DEFAULT false`  | ready-факт применён          |
| `ready_sequence bigint NULL`            | `sourceSequence` ready-факта |
| `ready_at timestamptz NULL`             | время ready-факта            |
| `last_applied_sequence bigint NULL`     | максимум применённых ревизий |
| `last_poll_at timestamptz NULL`         | последний цикл consumer      |
| `last_processed_at timestamptz NULL`    | последняя обработка          |
| `lag_messages bigint NULL`              | lag из runtime (см. §6.6)    |
| `updated_at timestamptz NOT NULL`       | обновление                   |

Почему две таблицы, а не одна с `allocations jsonb`: нужны anti-join
`withoutInvoice`, фильтр `invoiceRef` и агрегаты по `orderRef` на 100k+ строк.
JSONB-массив требует `jsonb_array_elements` на каждую строку и не даёт нормального
индекса по `orderRef`; нормализованные строки дают PK/индексы и проверяемые
ограничения. Полный snapshot при этом сохраняется: строки заменяются целиком в
одной транзакции, `payload_hash` фиксирует принятое тело.

### 5.2. Инварианты и guard

- Ревизия счёта не может регрессировать: `NEW.last_source_sequence < OLD` → ошибка.
- Та же ревизия с другим `payload_hash` → ошибка `23514` (образец —
  [`0009:26`](../../../apps/orders-service/migrations/0009_create_catalog_mapping_projection.sql#L26)).
- Удаление строки состояния запрещено (`BEFORE DELETE` → ошибка); удаление строк
  состава разрешено только в транзакции replace-set.
- `allocation_count >= 0`; `Applied ⇔ allocated_minor IS NOT NULL`.
  `allocation_count = 0` — легальный пустой snapshot (только v2, §4.4); state-строка
  при этом не удаляется.
- Один счёт — одна валюта (`RUB`); смешанные валюты в payload → конфликт.
- `orderRef/orderItemRef` не имеют FK на `orders`: факт Invoices может прийти
  раньше заказа или ссылаться на удалённый. Replace-set записывает состав всегда,
  но санкционированную функцию карточки consumer вызывает только для живого
  заказа, который она нашла под `FOR UPDATE`; сирота/удалённый заказ не абортит
  транзакцию и не попадает в выдачу (учитывается в ops-метрике). Это осознанный
  отказ от межвладельческого FK и от `23503` на orphan-пути (B5).

### 5.3. Транзакция replace-set

Одна транзакция на сообщение:

1. `INSERT ... ON CONFLICT (invoice_ref) DO UPDATE SET ... WHERE excluded.last_source_sequence
   > invoice_projection.last_source_sequence RETURNING ...` — CAS по ревизии.
2. Если `RETURNING` пуст: прочитать текущую строку; равная ревизия и тот же hash →
   no-op (duplicate); равная ревизия и другой hash → конфликт; меньшая → stale.
3. Определить затронутые `orderRef` как объединение старого и нового множества
   состава. Для каждого заказа в детерминированном порядке (`ORDER BY order_ref`)
   вызвать `SELECT projection_version FROM orders.write_card_projection($1)`:
   функция `SECURITY DEFINER` берёт `FOR UPDATE` на parent Order, проверяет
   вызывающую роль, увеличивает **только** `orders.orders.projection_version` и
   возвращает новую `projection_version`. В 0027 для invoice-ветки
   (`p_aroma IS NULL`) при отсутствии заказа или `deleted_at IS NOT NULL`
   функция возвращает **ноль строк** вместо `23503`/ошибки guard (B5); для
   остальных вызывающих поведение и `RAISE` сохраняются. Прямой
   `UPDATE orders.orders` запрещён (`0018:63`); таблица
   `orders.order_aroma_projections` не меняется. Это единственный санкционированный
   путь счётчика карточки; потребитель не читает `orders.orders.version` напрямую.
4. Для каждого заказа, где шаг 3 вернул строку: под уже взятым parent-локом
   вычислить `nextSequence = max(aggregate_sequence)+1` по
   `orders.outbox_messages` (паттерн `order-store.ts:613-620`) и отправить
   `RealtimeInvalidated.v1` через `outbox.enqueue(tx, message)`, а не прямым
   `INSERT`. В событии: `subjectType=order`, `subjectRef=orderRef`,
   `reason=OrderChanged`, `aggregate_sequence = nextSequence`,
   `owner_version = aggregate.version = projection_version` из шага 3.
   `aggregate.version` — **не** outbox sequence и **не** `orders.orders.version`:
   `0006:41` требует `envelope.aggregate.version = owner_version`, это же
   проверяет `validateMessage` (`platform-outbox/src/index.ts:369-375`), а
   контракт `RealtimeInvalidated.v1` определяет `ownerVersion` как версию
   видимой read-model (`docs/launch/17_ORDERS_IMPLEMENTATION_SPEC.md:361`), и
   именно так уже делает `orders-aroma-preparation`
   (`preparation-store.ts:480-486`).
   `orders.orders.version` остаётся бизнес-версией Order и в это событие не
   подставляется. `message_id` — детерминированный `msg_<26 Crockford>` из
   `sha256("invoice-projection|" + invoiceRef + "|" + sequence + "|" + orderRef)`
   (схема `MessageId` требует `^msg_[0-9A-HJKMNP-TV-Z]{26}$`; это не ULID, порядок
   задаёт `aggregate_sequence`). `enqueue` сам проверяет непрерывность и
   duplicate/conflict: `created` — продолжаем, `duplicate` — no-op,
   `conflict` — permanent/quarantine. Отдельная последовательность
   `invoice_projection_outbox_sequence` не создаётся и прямой `INSERT` не
   используется (N1).
5. `DELETE FROM invoice_projection_allocation WHERE invoice_ref=$1`; затем `INSERT`
   всех строк snapshot (для v2 пустой snapshot — ноль строк).
6. `UPDATE invoice_projection_status` (`last_applied_sequence`, `last_processed_at`).
7. Inbox-запись и результат — в той же транзакции (штатный `handle`).

Конкурентные consumer'ы одного счёта сериализуются на строке состояния: `ON CONFLICT
DO UPDATE` берёт блокировку; второй ждёт и видит новую ревизию. Два счёта одного
заказа сериализуются на parent Order: первый занимает `max+1`, второй видит его
sequence и берёт следующий; unique-ключи `0006` не конфликтуют. `DELETE`+`INSERT`
невидимы читателю до коммита; читатель видит либо старый, либо новый snapshot (MVCC).

Повторная доставка того же сообщения отсекается Inbox до handler'а. Дополнительно
handler до шага 3 проверяет outbox по детерминированному `message_id`: если строка
уже есть с тем же `owner_version` — no-op (не двигать `projection_version` и не
слать вторую инвалидацию); если `owner_version` отличается — `conflict`
(permanent/quarantine), потому что событие уже опубликовано с другой версией.
Поэтому `enqueue` в нормальном пути возвращает `created`, а `duplicate`/`conflict`
— диагностические ветки, не способ «продолжить с другим счётчиком».

### 5.4. Гранты

- `coffee_orders_service_rw` (HTTP): `SELECT` на три таблицы; `SELECT` на
  `orders.inbox_messages` для проверки карантина (в 0008 этого гранта нет —
  добавляется в 0027); `USAGE` на schema `orders`.
- `coffee_orders_invoice_rw` (канонический consumer ADR-0033, pool 4):
  `USAGE ON SCHEMA orders` — **обязательно**: `0008:80-88` даёт schema-USAGE только
  prepare/observer/convergence, без него consumer не прочитает и не запишет ни одну
  таблицу (F4); `SELECT/INSERT/UPDATE` на состояние, `SELECT/INSERT/DELETE` на
  состав, `SELECT/UPDATE` на status; `SELECT/INSERT/UPDATE` на
  `orders.inbox_messages` и `orders.outbox_messages`; `SELECT/INSERT` на
  `orders.inbox_quarantine`; `EXECUTE` на
  `orders.write_card_projection(text,jsonb)`; **никакого** `UPDATE` на
  `orders.orders` и никаких column-грантов на `projection_version` — счётчик
  двигает только функция `SECURITY DEFINER` (`0018:63`), иначе это второй writer
  (B2). Отдельная sequence и `USAGE` на неё не нужны: sequence outbox —
  существующий `max+1` под parent-локом (§5.3).
- В 0027 функция `orders.write_card_projection` пересоздаётся: в ветке
  `p_aroma IS NULL` разрешена роль `coffee_orders_invoice_rw`; при отсутствии
  заказа или `deleted_at IS NOT NULL` для invoice-роли возвращается **ноль строк**
  (B5), для остальных вызывающих сохраняются `23503`/guard. Ветка
  `p_aroma IS NOT NULL` для invoice-роли по-прежнему запрещена;
  `order_aroma_projections` не меняется.
- Проверка грантов в 0027/live:
  ```sql
  SELECT has_schema_privilege('coffee_orders_invoice_rw', 'orders', 'USAGE'),
         has_function_privilege('coffee_orders_invoice_rw',
           'orders.write_card_projection(text,jsonb)', 'EXECUTE');
  ```
  Negative-контроль: прямой `UPDATE orders.orders` под invoice-ролью →
  `permission denied`; `write_card_projection($1, '{}'::jsonb)` → `42501`.
- `PUBLIC` — ничего. Функция guard — `REVOKE ALL ... FROM PUBLIC`.
- Никаких грантов ролям Invoices: таблицы принадлежат Orders.
- Роль `coffee_orders_invoice_rw`, secret `postgres.ordersInvoice`, service entry
  и permissions manifest создаются в рамках §6.1 варианта B; без них consumer
  не сможет подключиться, даже если HTTP-часть готова.

### 5.5. Миграция и откат

- Файл `apps/orders-service/migrations/0027_create_invoice_projection.sql`. `0026`
  уже занят на `origin/develop@cc5a07a` tombstone-миграцией DEV-004 (#441);
  `0027` — следующий свободный номер, проверить его на `develop` при merge и не
  менять чужие файлы.
- Миграция аддитивная: таблицы, индексы, guard, grants, `CREATE OR REPLACE FUNCTION
orders.write_card_projection` (allowlist invoice-роли для `p_aroma IS NULL`,
  возврат нуля строк для отсутствующего/tombstone заказа на invoice-ветке),
  стартовая строка status (`ready=false`,
  `dataset_ref=client-invoices-v1`). Отдельной sequence нет; outbox-инвалидация
  пишется через штатный `enqueue` без нового DDL для sequence.
- Откат кода: убрать consumer из конфигурации и маршрут из edge; таблицы остаются,
  старый код их не читает. Инкременты `orders.projection_version` не откатываются:
  это монотонная read-model версия, SPA просто перечитает карточку.
  Откат данных: `TRUNCATE` проекции и сброс offset группы
  (runbook §11.3); destructive `DROP` — только отдельной миграцией после бэкапа.
- Совместимость со старыми данными: таблицы новые, существующие строки Orders не
  мигрируются; проекция наполняется replay'ем p6.

## 6. Consumer проекции

### 6.1. Размещение

Каноническое место — **`orders-invoice-consumer`**: ADR-0033 D1 фиксирует
единственную роль, executable `apps/orders-invoice-consumer/src/main.ts`, principal
`coffee_orders_invoice_rw`, pool 4; header/financial этапы расширяют тот же runtime,
а «второй consumer в orders-service» запрещён
([ADR-0033:25-50](../../../docs/adr/ADR-0033-wave2-header-revenue-boundaries.md#L25-L30),
[wave-2/01:446-457](../../../docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md#L446-L457)).
`orders-aroma-preparation` — образец цикла `bind/recover/runOnce/relay`, **не** место
для invoice-группы: складывать туда второй consumer значит нарушить единственную роль
и смешать blast radius AROMA с invoicing.

Состояние базы `54de073`: `apps/orders-invoice-consumer` отсутствует (`ls apps`), в
`config/platform.yaml` нет service entry, в `config/database-role-map.json` нет
`coffee_orders_invoice_rw`. Значит нужен один из вариантов:

- **A. Ждать scaffold #77** (ADR-0033: «#77 материализует выключенный scaffold и
  DB/network/Kafka bindings»). Плюс: не растим scope карточки. Минус: #77 нет в
  текущей зависимости карточки (только p6), и без него проекцию некому писать.
- **B. Создать минимальный канонический runtime в этой карточке** (рекомендуется):
  `apps/orders-invoice-consumer` с `main.ts`, composition, handler/store и тестами;
  service entry в `config/platform.yaml` (свободный порт 4206, health `*health`,
  deadline 5000, concurrency 16, replicas 1, dbPool max 4, database
  `coffee_platform_orders`, consumers `[{groupId: orders-invoice-events,
topics: [coffee.invoices.events.v1], processing: durable}]`, producers
  `[coffee.realtime.invalidate.v1]`, secretRefs `postgres.ordersInvoice`,
  `kafka.orders`, `security.serviceTransportKeys.orders-invoice-consumer`,
  `telemetry.exporterToken`); permissions manifest; role/secret/ownership entries;
  topic entry `coffee.invoices.events.v1` (partitions 12, retention 2160h, dlq);
  `RealtimeInvalidated.v1` producer enum. Это **не** второй consumer: это та самая
  единственная роль, просто материализованная здесь, а не в #77.

**Решение дизайна: B**, потому что иначе срез не имеет писателя проекции, а вариант
«в `orders-aroma-preparation`» прямо противоречит ADR-0033. B добавляет один
deployable к карточке и требует подтверждения владельца/платформы (это изменение
scope, §15.2); до подтверждения карточка остаётся blocked. Если #77 появится раньше,
B сводится к расширению готового scaffold без его дублирования.

Binding: `kafka.bind("orders-invoice-events", {processing:"durable", database,
inbox: createSqlInboxStore(...), decode, handle})` — по образцу
[`runtime-composition.ts`](../../../apps/orders-aroma-preparation/src/runtime-composition.ts),
но в собственном runtime.

### 6.2. Валидация

До записи:

- envelope `messageType`, `producer`, `aggregate.type=Invoice`,
  `aggregate.ref=payload.invoiceRef=source.key`;
- `sequence` по `^[1-9][0-9]*$`, влезает в `bigint`;
- версия схемы определяется **только** `messageType`:
  `InvoiceOrderAllocationsChanged.v1` — поля `schemaVersion` нет, `allocations`
  непуст; `InvoiceOrderAllocationsChanged.v2` — `payload.schemaVersion === "2"`,
  `allocations` может быть пустым (`minItems: 0`, §4.5). Нельзя выводить v2 из
  отсутствующего в v1 поля;
- все `orderRef/orderItemRef/allocationRef` валидны, `allocationRef` уникален,
  пара `(orderRef,orderItemRef)` не дублируется;
- `quantity > 0`; `currency` одна на счёт; `Applied` с суммой, иначе `null`;
- `allocatedMinor` — целое, влезает в `bigint`.

Ошибка валидации — permanent: сообщение в карантин, проекция не меняется, status
помечает деградацию (через карантин, §6.6).

### 6.3. Дубли, stale, конфликты

- Тот же `message_id` → inbox возвращает результат, handler не вызывается.
- Та же ревизия, тот же hash → no-op (идемпотентность `invoiceRef+sequence`).
- Меньшая ревизия → stale, no-op + метрика; это нормальный replay.
- Та же ревизия, другой hash → конфликт: карантин, старая проекция сохраняется,
  status деградирует; HTTP перестаёт отдавать реестр (fail closed).
- Пропуск ревизии (1 → 3) допустим: snapshot полный, ревизия 3 заменяет состав
  целиком. Дыра не означает потерю данных.
- Пустой snapshot: v1 schema не пропускает (карантин); v2 `allocations: []`
  заменяет состав на пустой, state остаётся с `allocation_count=0` (§4.5).

### 6.4. Realtime-инвалидация

После успешного commit — outbox `RealtimeInvalidated.v1` с `subjectType=order`,
`subjectRef=orderRef`, `reason=OrderChanged`,
`ownerVersion = aggregate.version = projection_version` (новая read-model версия из
шага 3 §5.3), `aggregate_sequence = nextSequence`. `OrderCard.projectionVersion`
инкрементируется вызовом `orders.write_card_projection` в той же транзакции;
`order_aroma_projections.projection_version` не меняется. Схема:
[`contracts/schemas/events/realtime-invalidated.v1.schema.json`](../../../contracts/schemas/events/realtime-invalidated.v1.schema.json)
(producer enum теперь должен включать `orders-invoice-consumer` — это аддитивное
изменение схемы и generated-типов в §3.1; без него outbox-сообщение не пройдёт
валидацию).

`orders.orders.version` в `aggregate.version` не подставляется: `0006:41` требует
`envelope.aggregate.version = owner_version`, а `validateMessage` в
[`platform-outbox/src/index.ts:369-375`](../../../packages/platform-outbox/src/index.ts#L369-L375)
дополнительно проверяет это в приложении. `RealtimeInvalidated.v1` определяет
`ownerVersion` как версию видимой read-model
([`17_ORDERS_IMPLEMENTATION_SPEC.md:361`](../../../docs/launch/17_ORDERS_IMPLEMENTATION_SPEC.md#L361)),
и именно так уже пишет `orders-aroma-preparation`
([`preparation-store.ts:480-486`](../../../apps/orders-aroma-preparation/src/infrastructure/preparation-store.ts#L480-L486)).
**B4 — обоснованное отклонение от буквальной формулировки:** подставить
`orders.orders.version` при `owner_version = aggregate_sequence` нельзя без
изменения `0006:41` и `validateMessage`; это сломало бы контракт SSE
(`ownerVersion = projectionVersion`) и потребовало бы отдельной карточки на
outbox-схему. Поэтому `owner_version = aggregate.version = projection_version`,
`aggregate_sequence` — transport-последовательность, `orders.orders.version` —
бизнес-версия Order (не меняется этим срезом). Если QA настаивает на буквальном
B4, это отдельная миграция `0006` + изменение `platform-outbox`, вне границ
DEV-005.

Инвалидации пишутся в той же транзакции через `outbox.enqueue(tx, message)`;
`message_id` детерминированный, `enqueue` возвращает `created`/`duplicate`/
`conflict`: `created` — ок, `duplicate` — no-op, `conflict` — permanent/quarantine
(не бросать транзакцию на duplicate). Два счёта одного заказа дают две инвалидации
с непрерывными `aggregate_sequence` (N и N+1) и разными `projection_version`
под parent Order lock; следующий lifecycle-событие берёт N+2 и не падает на
unique-ключах `0006`. Отдельной sequence нет. Для сирот (orderRef нет в Orders)
и tombstone (`deleted_at IS NOT NULL`) `write_card_projection` возвращает 0 строк,
инвалидация не пишется, счётчик карточки не двигается, транзакция consumer'а
продолжается без `23503` (B5). Во время backfill (`ready=false`) инвалидации не
пишутся: клиенты получают 503 и повторяют вручную; после ready — обычный поток.

`OrderCard.projectionVersion` инкрементируется функцией `SECURITY DEFINER`
(шаг 3 §5.3); прямой `UPDATE orders.orders` invoice-роли запрещён. Это read-model
версия, а не command `version`: optimistic-lock команд и `OrderCard.version` не
меняются, но SPA может перечитать карточку. В `OrderCardResponse` нет
invoice-полей, поэтому это осознанная цена; header-событие #81 тоже может
инкрементировать `projectionVersion` через ту же функцию — обе записи
сериализуются parent-локом, потери обновления нет (R14).

### 6.5. Почему не Kafka Streams/таблица

Проекция — обычная Postgres-таблица; Streams/KSQL добавили бы новую технологию без
названной гарантии. Outbox/Inbox уже дают exactly-once эффект.

### 6.6. Готовность и lag

`orders-service` не может прочитать lag consumer'а: runtime не отдаёт его наружу
(§2.4). Два варианта:

1. **Рекомендуемый:** добавить в `platform-kafka-runtime` аддитивный колбэк
   `onLag(groupId, lag)` в durable binding (тот же stats-цикл, `index.ts:1364`),
   consumer пишет `status.lag_messages`. Изменение общего пакета — отдельный шаг с
   ревью платформы; оно нужно только для D6/ready-гейта.
2. **Fallback без изменения платформы:** гейт по `ready=true` + свежести
   **`last_poll_at`** (≤30 с, heartbeat цикла, обновляется даже без сообщений) +
   отсутствию карантина; `last_processed_at` остаётся возрастом данных, но **не**
   гейтом. Lag неизвестен, поэтому допускается кратковременная неверная
   классификация новых заказов; это отклонение от D6 требует ратификации продукта.
   Тест: 60 с без сообщений → `state=ready`, «Без счёта» не скрыта ложно (F6).

Status обновляется каждый цикл (даже без сообщений): `last_poll_at=now()`;
`last_processed_at` меняется только при обработке сообщения. HTTP считает:

- `ready=false` → 503 `ORDER_PROJECTION_UNAVAILABLE`;
- `ready=true`, `lag>0` или `last_poll_at` старше `healthStaleMs` → `lagging`
  (группы счетов отдаются, «Без счёта» скрыта);
- `lag`/stale дольше `unavailableAfterMs` или есть карантин → 503;
- иначе `ready`.

Knobs: `invoiceProjection.healthStaleMs=30000`, `lagGraceMs=5000`,
`unavailableAfterMs=300000` в конфигурации orders-service (значения — стартовые,
не SLA).

## 7. HTTP-контракт `client-v1`

### 7.1. Пути и обоснование

Предлагается **`GET /api/client-v1/order-registry/invoices`** — путь из одобренного
дизайна #420 `a2-af73`, который #420 не реализовал только потому, что не было
проекции. Почему не `/orders/invoice-groups`:

1. Edge разрешает операции первым совпадением; статический путь под `/orders/*`
   может быть перехвачен `/orders/{orderRef}` (§2.3), это уже P0 ревью #420.
2. `/orders` — закрытая форма `OrderListResponse` (`additionalProperties:false`);
   группы имеют другую форму, смешивать их в одном пути нельзя без `oneOf` и
   ломающей клиентской логики.
3. `/order-registry` — это проекция Orders, а не Invoices API; имя не обещает
   межвладельческий join.
4. #424 уже знает этот путь по `a2-af73`; меньше расхождений при связывании.

Путь остаётся под `client-v1`, право `orders:read:any`, owner `orders-service`,
audience `api-public`, caller `edge-gateway`, deadline 2s, `cache-control: no-store`.

Для «Списка» отдельный путь не нужен: текущий `GET /api/client-v1/orders` уже
контрактный. В него добавляются только фильтры `invoiceRef`/`withoutInvoice`.

### 7.2. `GET /order-registry/invoices`

Query (все опциональны, кроме `limit`/`cursor` по умолчанию):

- `status` — `Draft|Confirmed`;
- `createdFrom`, `createdTo` — timestamp с `Z`, канонизация как в списке;
- `orderRef`, `customerRef` — точные;
- `limit` — 1..50, default 20;
- `cursor` — keyset `(createdAt, orderRef)` с `filterHash`;
- `sort` — `createdAt:desc` (default) | `createdAt:asc` — только направление,
  как в PRD #420;
- `invoiceRef`/`withoutInvoice` **не принимаются** здесь: группировка и есть разрез
  по счетам; вместе с `mode` это было бы двусмысленно.

Ответ 200:

```json
{
  "mode": "invoices",
  "groupRows": [
    {
      "groupRef": "inv_01J...",
      "invoiceRef": "inv_01J...",
      "invoiceNumber": null,
      "orderCount": 12,
      "draftCount": 3,
      "clientCount": 4,
      "totals": [{ "currency": "RUB", "minor": "123400" }],
      "partial": true
    },
    {
      "groupRef": "no-invoice",
      "invoiceRef": null,
      "invoiceNumber": null,
      "orderCount": 7,
      "draftCount": 1,
      "clientCount": 5,
      "totals": [{ "currency": "RUB", "minor": "98000" }],
      "partial": false
    }
  ],
  "ordersPage": {
    "items": [
      {
        "orderRef": "ord_01J...",
        "groupRef": "inv_01J...",
        "createdAt": "2026-12-07T09:10:00.000000Z",
        "status": "Draft",
        "customer": { "customerRef": "cus_01J...", "displayName": "Иван" },
        "invoiceRefs": ["inv_01J..."],
        "linePositionCount": 3,
        "unitCount": null,
        "weightLabel": null,
        "composition": {
          "firstItemName": "Латте",
          "firstItemSize": "0,3 л",
          "extraCount": 2
        },
        "totalMinor": "45000",
        "currency": "RUB",
        "contactLabel": null,
        "aroma": null,
        "payment": null,
        "allowedActions": null
      }
    ],
    "limit": 20,
    "nextCursor": null,
    "hasMore": false
  },
  "summary": {
    "orderCount": 19,
    "draftCount": 4,
    "confirmedCount": 15,
    "aromaReviewCount": null,
    "totals": [{ "currency": "RUB", "minor": "221400" }]
  },
  "projection": {
    "state": "ready",
    "datasetRef": "client-invoices-v1",
    "readyAt": "2026-12-07T09:00:00.000000Z",
    "lastAppliedSequence": "42",
    "asOf": "2026-12-07T09:10:01.000000Z",
    "reason": null
  },
  "sort": { "field": "createdAt", "direction": "desc" }
}
```

Правила:

- `groupRows` — только группы, у которых есть хотя бы один заказ на странице.
  `orderCount/draftCount/clientCount/totals` считаются по **полному** счёту,
  `partial=true`, если на странице не все заказы группы.
- «Без счёта» — `groupRef="no-invoice"`, `invoiceRef=null`; всегда последняя.
- Группы сортируются по `invoiceRef` (пока нет `invoiceNumber`); страница заказов —
  по выбранному направлению `createdAt`.
- `ordersPage.items` — ровно страница; группировка на клиенте по `groupRef`,
  без кросс-страничной склейки (D5).
- `summary` — по всему фильтрованному множеству, не по странице; считается на
  сервере из Orders. `aromaReviewCount=null` до #424 (нет источника в этой карточке).
- `totals` группы счёта — `SUM(allocated_minor)` по непустым суммам; `Pending/Review`
  дают `partial=true` (итог — нижняя граница). `totals` «Без счёта» — сумма
  `totalMinor` самих заказов, потому что allocations у них нет; это единственное
  исключение из «суммы из allocations», зафиксировано явно.
- `summary.totals` — сумма `totalMinor` заказов (индикатор «Сумма заказов»), не
  сумма allocation-ов; два разных показателя не смешивать.
- `invoiceNumber` пока `null` (§4.3).
- `contactLabel/unitCount/weightLabel/aroma/payment/allowedActions` — nullable-поля
  чужого владения; SPA показывает «—»; не выдумывать значения на сервере.
  `composition`/`linePositionCount` считаются из `order_items` (Orders-owned).
- `projection.state` — `ready|lagging|unavailable`; `reason` — `NOT_READY|LAG|
HEALTH_STALE|QUARANTINE|null`.

### 7.3. `GET /orders` — фильтры

Добавляются query-параметры:

- `invoiceRef` — `InvoiceRef`; возвращает заказы, у которых есть связь с этим счётом;
- `withoutInvoice` — строка `"true"`; возвращает заказы без связей;
- `invoiceRef` + `withoutInvoice=true` → `400 VALIDATION_FAILED` (до SQL);
- форма ответа `OrderListResponse` не меняется; `OrderSummary` не меняется.

Оба фильтра требуют **единого** предиката `ready && lag=0 && noQuarantine` (тот же,
что §8); иначе — `503 ORDER_PROJECTION_UNAVAILABLE`. Нельзя отдавать
`withoutInvoice=true` при `lag>0`: заказы, ещё не получившие факт, выглядели бы
«без счёта» (D6). `invoiceRef` использует тот же предикат; причину видно в
`projection.state` ответа `/order-registry/invoices`. Без этих параметров список
работает как раньше, включая `lag`.

`filterHash` расширяется полями `invoiceRef/withoutInvoice`; курсор, выпущенный до
деплоя, станет невалидным (`400 INVALID_CURSOR`) — SPA перезапрашивает первую
страницу. Это осознанная цена; версию курсора не поднимаем, пока нет внешних
потребителей.

### 7.4. Ошибки, аутентификация, кэш

| Код                                | Когда                                                     |
| ---------------------------------- | --------------------------------------------------------- |
| `400 VALIDATION_FAILED`            | параметры, `invoiceRef`+`withoutInvoice`, `sort`, `limit` |
| `400 INVALID_CURSOR`               | старый/битый курсор, `filterHash` не совпал               |
| `401 AUTHENTICATION_REQUIRED`      | нет/битый bearer                                          |
| `403 ACTOR_CONTEXT_INVALID`        | нет `orders:read:any`                                     |
| `503 ORDER_PROJECTION_UNAVAILABLE` | ready=false, lag>0, health stale, quarantine              |
| `500 INTERNAL_ERROR`               | прочее                                                    |

`503` добавляется как `ErrorOrderProjectionUnavailable` (allOf `ProblemDetails` +
`status:503` + `code:ORDER_PROJECTION_UNAVAILABLE`); `ProblemDetails` требует все
поля, включая `errors`, `correlationId`, `instance`. Ретраи: клиент делает один
ручной повтор (как в #420), сервер не ретраит Kafka/БД бесконечно; 503 не кэшируется.

### 7.5. Пагинация и сортировка

Курсор — существующий keyset по `(createdAt, orderRef)`; `sort` меняет только
направление. Группы собираются в пределах страницы; глобального порядка групп нет
(это соответствует D5 и accepted ограничению #420). `nextCursor` — из последней
строки страницы; `filterHash` включает фильтры и направление сортировки.

### 7.6. Примеры

`GET /order-registry/invoices?limit=20` → группы + страница + summary;
`GET /order-registry/invoices?status=Draft&sort=createdAt:asc` → только черновики,
старые сверху;
`GET /orders?invoiceRef=inv_01J...&limit=20` → плоский список заказов счёта;
`GET /orders?invoiceRef=...&withoutInvoice=true` → 400.

## 8. «Без счёта»: гейтинг и деградация

- **ready:** `projection.state=ready`; группа показывается, если в проекции нет
  связи для заказа. Сумма — из заказов (allocations отсутствуют).
- **lagging:** `ready=true`, но lag>0 или health stale; группы счетов отдаются,
  «Без счёта» **скрыта** (D6), `projection.state=lagging`. Заказы, которые ещё не
  получили факт, не показываются как «без счёта» — они просто отсутствуют в выдаче
  до следующего обновления.
- **unavailable:** ready=false, долгий lag/health или карантин; `503`; SPA показывает
  «Реестр заказов недоступен» + «Повторить», без пустого списка и без локальной
  группировки.
- **tombstone:** заказ с `deleted_at IS NOT NULL` не виден ни в одной группе, его
  allocations не входят в `orderCount/totals/summary`; если у счёта не осталось
  видимых заказов, группа не показывается, «Без счёта» для него тоже нет. Связь
  в проекции не удаляется физически (tombstone orders сохраняет items/history),
  фильтрация — на чтении (§9).
- **переход:** после ready-факта и `lag=0` state становится ready; SPA инвалидирует
  запрос по realtime-инвалидации или повтору. Во время backfill инвалидации не
  публикуются, поэтому экран не штормит.
- **новый заказ после ready:** до прихода его allocation-факта он может кратко
  попасть в «Без счёта». Это свойство eventual consistency p6; смягчение — `lag=0`
  и публикационный SLO p6; если продукт требует нулевой транзиентности, нужен
  grace-период (не проектируем без требования).

## 9. Конкурентность и согласованность

- Один счёт — один writer в моменте: CAS по строке состояния + блокировка строки.
- Читатель HTTP видит snapshot по MVCC; чтение status и данных — в одной транзакции
  (`REPEATABLE READ`) или одним CTE, чтобы `state` и данные были из одного snapshot.
- `orders` и проекция — одна база Orders; транзакция записи не делает сетевых
  вызовов (AROMA/Invoices не вызываются).
- Inbox/Outbox — в той же транзакции; duplicate delivery не меняет состояние.
- Карантин одного счёта не блокирует другие сообщения, но HTTP fail-closed для
  реестра, чтобы не показать неполную картину.
- Удаление заказа (tombstone DEV-004, `deleted_at`) не удаляет allocation; **все**
  запросы реестра, групп, состава и summary фильтруют `orders.orders.deleted_at IS
NULL`, как `selectOrderList` на `origin/develop@cc5a07a` (`order-store.ts:517`).
  Заказы с tombstone не входят в `orderCount/totals/summary`; если у счёта не
  осталось видимых заказов, группа не отдаётся. Allocation-строка остаётся в
  проекции для аудита, но не участвует в выдаче; отдельный признак tombstone
  в `invoice_projection_allocation` не добавляется. Повторная доставка факта
  deleted-заказа не пишет outbox и не двигает `projection_version` (функция
  возвращает ноль строк).

## 10. Производительность и ёмкость

Плановая (не SLA) нагрузка: 100k заказов, 20k счетов, ~150k allocation-строк,
20 read RPS, 2 command RPS. Бюджет списка — 2s (`x-deadline`), целевой p95 реестра
≤1s, p95 SQL ≤250ms.

- Страница: индекс `orders_created_order_idx` (0025) + фильтры; 50 строк.
- `invoiceRefs` для страницы: `invoice_projection_allocation(order_ref)` (50 lookup).
- Групповые агрегаты: PK `(invoice_ref, allocation_ref)` + join `orders` по `order_ref`.
- «Без счёта»: anti-join `NOT EXISTS` по `invoice_projection_allocation(order_ref)`;
  индекс обязателен, иначе 100k seq scan.
- Summary: count/sum по фильтрованному множеству; при 100k — десятки мс; при росте
  до 1M — отдельный rollup, не в этой карточке.
- Backfill: 20k сообщений; при 20 msg/s ~17 минут; p6 ограничивает burst; consumer
  батчит по сообщению (1–3 строки). 150k вставок суммарно — допустимо.
- Размер: allocation ~150k × 250B ≈ 37 МБ + индексы; state ~20k × 200B ≈ 4 МБ.
- Инвалидации во время backfill не публикуются; после ready — только изменённые
  заказы (outbox dedup по `(type, aggregate_ref, owner_version)`).
- Ограничения p1: payload ≤64 КиБ, ≤1 МиБ артефакт; сервер валидирует размер
  envelope и массива.

## 11. Совместимость, включение, откат

### 11.1. Совместимость

- Новый путь — аддитивный; старые клиенты его не вызывают.
- `/orders`: только новые query-параметры; форма ответа не меняется. Старые
  курсоры с прежним `filterHash` после деплоя станут невалидными — SPA начинает
  страницу заново; внешних потребителей нет.
- Сгенерированные типы обновляются `pnpm contracts:generate`; `contracts:breaking`
  должен подтвердить отсутствие ломающих изменений.
- `OrderSummary` не расширяется: подпись счёта в «Списке» остаётся «Счёт н/д» до
  #424; это видимое отклонение, а не выдуманное значение.
- p1-событие и его consumer group — общий контракт с p6; менять имя/ключ нельзя.

### 11.2. Порядок включения

1. Миграция 0027 (таблицы пустые, `ready=false`), плюс роль/гранты
   `coffee_orders_invoice_rw` и `EXECUTE` на `write_card_projection`.
2. Деплой `orders-invoice-consumer` с consumer `orders-invoice-events` (p6 ещё не
   публикует; lag=0, ready=false → HTTP 503).
3. Деплой orders-service с маршрутом и фильтрами (503, пока ready=false).
4. p6 публикует backfill, затем ready-факт; consumer доходит до `lag=0`;
   state=ready; реестр начинает отдавать данные.
5. Наблюдение: lag, quarantine, p95, число групп/заказов; только после этого #424
   подключает SPA.

Canary — порядок деплоя, а не процент трафика: `orders-invoice-consumer` и p6
включаются раньше чтения; при ошибке чтение остаётся 503. Отдельный feature-флаг
не нужен: ready — это и есть флаг.

### 11.3. Откат

- Остановить p6-публикацию; consumer дочитывает и останавливается; HTTP отдаёт 503
  по stale/ready.
- Убрать `orders-invoice-consumer` из конфигурации и перезапустить его; маршрут
  можно оставить — он вернёт 503.
- Данные: `TRUNCATE orders.invoice_projection_allocation, orders.invoice_projection;
UPDATE orders.invoice_projection_status SET ready=false, ...;` + сброс offset
  группы (`--to-earliest` или p6 replay). Runbook — в PR.
- DROP таблиц — только отдельной миграцией после подтверждения, не в откате.

## 12. Альтернативы и компромиссы

| Альтернатива                               | Почему нет                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `/orders/invoice-groups`                   | edge-перехват `/orders/{orderRef}`; закрытая форма списка                                  |
| Группировка на клиенте                     | REG-01/D4, суммы и курсор ломаются                                                         |
| Одна таблица `allocations jsonb`           | нет нормального anti-join/фильтра/агрегатов по `orderRef`                                  |
| Читать БД Invoices                         | межвладельческий SQL запрещён                                                              |
| `GET /invoice-documents/{ref}` на группу   | N+1, документ ≠ заголовок счёта                                                            |
| Consumer внутри orders-service             | HTTP-процесс сегодня без consumers; blast radius, readiness                                |
| Consumer внутри `orders-aroma-preparation` | ADR-0033: единственная роль `orders-invoice-consumer`; смешение групп и blast radius AROMA |
| Новый `orders-invoice-projection`          | дублирует каноническую роль ADR-0033; второй runtime без нужды                             |
| Kafka Streams/отдельный store              | новая технология без измеренной необходимости                                              |
| Глобальный snapshot всех счетов            | межвладельческая координация и блокировки; per-invoice + ready                             |
| Расширять `InvoiceMaterialized.v1`         | закрытая схема p3                                                                          |
| `OrderSummary.invoiceRefs` уже сейчас      | меняет канонический список; #424 решит отдельно                                            |

## 13. Тест-план

### 13.1. Пять входов #423 (p5 a1)

p5 a1 — **отдельная проверка уровня требования**, а не рантайм DEV-005: по каждому
из пяти входов нужны принятый контракт, место реализации и интеграционный
результат. Таблица ниже — доказательство для этой карточки; если владелец хочет
независимый трек, предлагаю отдельную карточку `TEST-…` после p6, но в объёме
DEV-005 a1 закрывается этой таблицей и review. Для входа 1 вердикт `blocked` — это
и есть p5 a3: репозиторий не менялся.

| Вход (что нужно #423)                                                                                               | Принятый контракт + commit                                                                                                                              | Место реализации                                                                                                                                                | Интеграционный результат                                        | Вердикт                                              |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| 1. Orders/Invoices: связь заказ↔счёт, «Без счёта», состав групп, сводка, фильтры/сортировка `groupRow/ordersPage`   | p1 `a081fed`: `contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json`, `contracts/message-schema-registry.yml:70,83`, `internal-v1` | эта карточка §5–§7 — **дизайн**; кода нет (p6 не поставлен)                                                                                                     | не выполнен: нет producer, ready-факта и канонического consumer | **blocked**: p6 t-5c9d2130 + runtime §6.1; см. §15.1 |
| 2. Orders/Payments: «В черновик» / «Удалить заказ» / «Оплачено» и последствия                                       | DEV-004 MR !436, merge `04dc85a`: `contracts/openapi/client-v1.yaml`, `contracts/schemas/events/order-deleted.v1.schema.json`                           | `apps/orders-service` (команды/история/outbox); `tests/orders/order-deletion-live.test.mjs`                                                                     | QA 7/7, MR !436, 13/13 checklist, product accepted              | **принят**                                           |
| 3. Catalog/Orders: помол по `productRef`+`variantRef`, сохранение `itemRef`, quote→PUT с одним `sourceGrindKeyHash` | DEV-001 MR !429 (`893bed1`): `contracts/openapi/client-v1.yaml`, `internal-v1.yaml`; p1 #419 (quote/PUT)                                                | `apps/catalog-service/src/application/search-catalog.ts`, `apps/orders-service` PUT; `tests/catalog/catalog-owner.test.mjs`, `tests/orders/owner-live.test.mjs` | QA DEV-001 8/8; p1 #419 11/13 (2 pending)                       | **принят**; 2 pending p1 — риск R13                  |
| 4. Customer/Orders: карточка, число/сумма, последний заказ, история                                                 | DEV-003 MR !431 (`13f9ca9`): `contracts/openapi/client-v1.yaml`                                                                                         | `apps/orders-service/src/application/get-customer-order-stats.ts`, `domain/order-customer-stats.ts`; `tests/orders/customer-stats-live.test.mjs`                | QA 10/10, card 3/3                                              | **принят**                                           |
| 5. Catalog: «Все/Кофе/Чай», счётчики «Вариантов»/«Доступно», цена/доступность                                       | DEV-002 MR !430 (`833d6bd`, `c0c354d`, `25ff5c2`): `contracts/openapi/client-v1.yaml`                                                                   | `apps/catalog-service` (search/repository/store); `tests/catalog/catalog-counts-live.test.mjs`                                                                  | QA 4/4; P3 #421 6/7 (1 pending)                                 | **принят**; 1 pending P3 — риск R13                  |

p5 a2 (нет подмены) доказывается не этой таблицей, а review + integration: серверные
поля из БД, 503 вместо пустого списка, отсутствие клиентской группировки. p5 a4:
unit/integration исполнимы, e2e не применим до #424 (обоснование — в
`studio_task_test_plan`).

### 13.2. Матрица критериев

| Критерий                                                          | Уровень                | Что проверяет                                                                    |
| ----------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------- |
| p5 a1: у каждого входа ссылка на контракт, место, результат       | contract + integration | таблица §13.1; для входа 1 — event schema + этот документ + live-прогон после p6 |
| p5 a2: нет подмены экраном/локальным расчётом/фиктивным успехом   | integration + review   | серверные поля из БД; 503 вместо пустого; клиент не группирует; e2e — после #424 |
| p5 a3: вход не готов → blocked, репозиторий не меняется           | process                | блок карточки, нулевой diff кода                                                 |
| p5 a4: unit/integration исполнимы, e2e не применим с обоснованием | test_plan              | unit + live integration; e2e — после #424, reason в test_plan                    |
| a1: счёт раскрывается до заказов/позиций; «Список» без навигации  | integration            | группа → заказы страницы; item rows в карточке (существующий путь)               |
| a2: серверная проекция, не фикстуры; только открываемая карточка  | integration            | данные из таблиц; 0 card-запросов до раскрытия                                   |
| a3: realtime-инвалидация обновляет список                         | integration            | outbox → realtime → повторный запрос                                             |
| a4: вид 4.7 и зелёные web-гейты                                   | e2e (#425)             | после #424; вне этой карточки                                                    |

### 13.3. Команды

- `pnpm contracts:lint`, `pnpm contracts:generate`, `pnpm contracts:check-generated`,
  `pnpm contracts:test` — контракт и генерация.
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`.
- Unit (без БД): `node --experimental-strip-types --test tests/orders/order-registry.test.mjs`
  (новый; регистрируется в `package.json` как `test:orders-registry` или включается
  в существующий orders-набор — решить при реализации, не плодить скрипты).
- Integration (live Postgres/Kafka): `COFFEE_DB_LIVE_PROOF=1 node --test
tests/orders/order-registry-live.test.mjs` + `pnpm test:orders-faults`.
  `pnpm test:orders-concurrency` — это `tsc -b` + `order-store-faults.test.mjs`
  (schema/faults), **не** конкурентный тест; не выдавать его за доказательство
  конкурентности. Два счёта одного заказа проверяются отдельным конкурентным
  кейсом в `order-registry-live.test.mjs` (две параллельные транзакции/сессии,
  непрерывные `aggregate_sequence`, разные `projection_version`).
- Consumer unit: `node --experimental-strip-types --test
apps/orders-invoice-consumer/test/*.test.ts` (или существующий runner приложения —
  уточнить при реализации; главное — не добавлять зависимость ради теста).
- Consumer live (Kafka+Postgres): `COFFEE_DB_LIVE_PROOF=1 node --test
tests/orders/invoice-consumer-live.test.mjs`; существующий
  `tests/orders/aroma-preparation-live.test.mjs` остаётся регрессией AROMA, а не
  местом для invoice-кейса.
- E2E после #424: `pnpm test:web-operator`, `pnpm test:web-realtime`; на этой карточке
  не запускаются, потому что SPA-путь ещё не подключён (обоснование для test_plan).

### 13.4. Кейсы для регистрации (pending)

1. Unit: mapping snapshot → replace-set; дубликат/старый/конфликт; `Applied` без суммы
   → permanent.
2. Integration: опубликовать 2 ревизии одного счёта в Kafka → в БД один snapshot,
   HTTP отдаёт группу, суммы из allocations.
3. Integration: `ready=false` → `/order-registry/invoices` 503, `/orders` без фильтра 200.
4. Integration: ready + lag=0 → «Без счёта» показана; lag>0 → скрыта, state=lagging.
5. Integration: `invoiceRef` + `withoutInvoice=true` → 400; старый курсор → 400.
6. Integration: duplicate delivery не меняет `received_at`/состав; stale ревизия
   не откатывает; конфликт → карантин и 503.
7. E2E (после #424): SPA «По счетам» раскрывает счёт и заказ, суммы серверные,
   закрытая строка не тянет карточку.
8. Integration (F2): v2-событие `allocations: []` → 0 строк состава, state
   `allocation_count=0`; `DELETE` state → ошибка; v1-событие `[]` → карантин,
   проекция не меняется.
9. Integration (F3): `ready=true`, `lag>0` → `GET /orders?withoutInvoice=true` и
   `?invoiceRef=...` возвращают 503 (не 200); `/order-registry/invoices` —
   `projection.state=lagging`, «Без счёта» скрыта.
10. Integration (F5/B4/N1): два счёта одного заказа → две проекции, два outbox
    `RealtimeInvalidated.v1` с непрерывными `aggregate_sequence` N и N+1;
    `ownerVersion = aggregate.version` = **разные** `projection_version`, а не
    `orders.orders.version` и не sequence; `orders.orders.version` не меняется;
    `enqueue` вернул `created` для обоих; следующий `OrderConfirmed.v1` берёт
    N+2 и публикуется; прямой `UPDATE orders.orders` под invoice-ролью →
    `permission denied`; повторная доставка не создаёт третий outbox.
11. Integration (F6): 60 с без сообщений → `last_poll_at` свежий, fallback
    `state=ready`, «Без счёта» не скрыта ложно.
12. Migration/live (F4/B2): `has_schema_privilege('coffee_orders_invoice_rw','orders',
'USAGE')`, `has_function_privilege(... 'orders.write_card_projection(text,jsonb)',
'EXECUTE')` = true; `has_column_privilege(... 'orders','projection_version','UPDATE')`
    = false; `UPDATE orders.orders` → `permission denied`; negative-контроль без
    schema-USAGE → `permission denied for schema orders`.
13. Integration (B3): заказ с allocation → tombstone (`deleted_at`), повторная
    доставка факта → заказ исчезает из `groupRows/ordersPage/summary`, группа без
    видимых заказов не отдаётся, «Без счёта» не показывает deleted, `orderCount/
totals` не меняются, outbox/`projection_version` не двигаются.
14. Unit (B1/B2/B4): v1 `allocations: []` → карантин; v2 `schemaVersion:"2"` +
    `allocations: []` → state `allocation_count=0`, 0 строк состава; v2 с
    `schemaVersion` отсутствующим/не "2" → permanent; `nextSequence` = max+1
    для двух счетов одного заказа и для lifecycle-события после них;
    `ownerVersion`/`aggregate.version` = `projection_version`, не sequence.
15. Integration (B5): allocation с `orderRef`, которого нет в `orders.orders` →
    replace-set записывает состав, `write_card_projection` возвращает 0 строк,
    outbox не пишется, `23503` нет, транзакция не откатывается; повторная
    доставка идемпотентна.

## 14. Порядок реализации для разработки

1. **Синхронизация:** merge `origin/develop` (p1 PR #437, `a081fed`) в ветку карточки;
   `pnpm contracts:lint` + `contracts:check-generated`; убедиться, что event schema
   есть. Проверка: `git merge-base --is-ancestor a081fed HEAD`.
2. **Контракт:** добавить путь/схемы/ошибку в `client-v1.yaml`, сгенерировать типы;
   прогнать `contracts:*`, `typecheck`. Проверка: generated diff только аддитивный.
3. **Миграция 0027:** таблицы, guard, grants, `CREATE OR REPLACE FUNCTION
orders.write_card_projection` (allowlist invoice-роли для `p_aroma IS NULL`,
   возврат 0 строк для missing/tombstone), status; обязательно
   `GRANT USAGE ON SCHEMA orders` и
   `GRANT EXECUTE ON FUNCTION orders.write_card_projection(text,jsonb)` роли
   `coffee_orders_invoice_rw` (F4/B2/B5); **никаких** `UPDATE` на `orders.orders`,
   column-грантов на `projection_version` и отдельных sequence. Прогнать миграцию
   на пустой БД и на копии orders; проверить `has_schema_privilege`/
   `has_function_privilege`, orphan→0 строк без `23503` и негативный контроль
   прямого UPDATE под ролями HTTP/consumer. `0026` занят DEV-004 — номер не
   переиспользовать.
4. **Runtime `orders-invoice-consumer`:** `main.ts`, composition, readiness,
   inbox/outbox, store; service entry `config/platform.yaml` (порт 4206), permissions
   manifest, role/secret в ownership/role-map; проверка — `curl /health/ready`,
   старт без Kafka даёт readiness false, но не падает; `pnpm lint`/`typecheck`.
5. **Домен/SQL:** `order-registry.ts`, `order-registry-store.ts`, фильтры списка;
   unit на парсинг/группировку/суммы; live SQL на 100k seed.
6. **HTTP:** маршрут, права, 503, `no-store`; integration-контрактные тесты;
   edge-registration проверить на коллизию с `/orders/{orderRef}`.
7. **Consumer-логика:** decode, replace-set (включая v2 пустой snapshot),
   вызов `write_card_projection` по каждому живому затронутому заказу (для
   orphan/tombstone — 0 строк, без `23503`), outbox через `enqueue` с
   непрерывным `aggregate_sequence` и `ownerVersion = aggregate.version =
projection_version` (B4/N1); duplicate/stale/conflict/backfill; live
   Kafka+Postgres в `tests/orders/invoice-consumer-live.test.mjs`, включая два
   счёта одного заказа, orphan и lifecycle-событие после них.
8. **Готовность:** platform `onLag` (или fallback), status, пороги; тест «ready=false →
   503; lag → скрыть».
9. **Наблюдаемость:** метрики `orders.invoice_projection.facts`,
   `.stale`, `.conflicts`, `.lag`, `.groups`, p95; алерт на quarantine.
10. **Документация:** runbook replay/rollback, обновить этот документ, карточку.

Риски по шагам: 3 — коллизия номера миграции; 4 — план запроса anti-join; 5 — edge
порядок; 6 — backfill burst; 7 — платформенное изменение.

## 15. Риски, открытые вопросы и что нужно от p6

### 15.1. Что нужно от p6 (блокирующее)

1. Публикация `InvoiceOrderAllocationsChanged.v1` по принятой схеме: topic/key,
   full snapshot, монотонная ревизия, Outbox, без дублей.
2. Ready-факт `InvoiceProjectionReady.v1` (§4.2) или письменный отказ + решение
   владельца об операционном переключателе.
3. Номер/статус/оплата счёта для a4: `InvoiceHeaderChanged.v1` или ратификация
   отклонения (§4.3).
4. Пустой snapshot/удаление связи: v2 `allocations: []` + state-строка с
   `allocation_count=0`; tombstone не нужен (§4.4–§4.5).
5. Replay: новый `datasetRef`/reset-факт или runbook с TRUNCATE + reset offsets;
   без этого «replay с нуля» не перезапишет живую проекцию (старые ревизии stale).
6. Тестовый контур: Kafka topic + ACL группы `orders-invoice-events`, способ
   опубликовать ready-факт и фикстуры; лимит скорости backfill (например, 20 msg/s).
7. Подтверждение consumer group `orders-invoice-events` и отсутствия PII.
8. Канонический runtime `orders-invoice-consumer`: либо scaffold #77 с
   principal `coffee_orders_invoice_rw`, secret `postgres.ordersInvoice`, service
   entry и permissions manifest; либо явное подтверждение варианта B §6.1 (создать
   эту роль в карточке DEV-005). Без этого у проекции нет писателя.
9. Аддитивное расширение `RealtimeInvalidated.v1` producer enum на
   `orders-invoice-consumer` и право `EXECUTE` на
   `orders.write_card_projection(text,jsonb)`; без этого инвалидации не проходят
   валидацию, а `projection_version` нельзя двигать (прямой `UPDATE` запрещён
   `0018:63`). В событии `ownerVersion = aggregate.version = projection_version`,
   `aggregate_sequence` — непрерывный `max+1` под parent-локом; отдельная sequence
   не нужна, `orders.orders.version` в событие не подставляется (B4, §6.4).
10. Явное разделение: header/`OrderCard.projectionVersion` — событие #81; этот
    срез двигает `projection_version` только sanctioned-функцией (чтобы SPA
    перечитала карточку), но invoice-полей в `OrderCard` не добавляет.

### 15.2. Что должен ратифицировать продукт

- Путь `/order-registry/invoices` вместо `/orders/invoice-groups` (§7.1).
- Сортировка групп по `invoiceRef` и отсутствие номера/статуса/оплаты счёта до
  header-контракта (§4.3) — иначе a4 #425 будет спорить.
- Группы и `partial` в пределах страницы, без глобального порядка (D5).
- `summary` считается по всему фильтрованному множеству, а не по загруженной
  странице; это отличается от «5 индикаторов по загруженной проекции» в PRD #420
  и требует явного «да».
- Транзиентная классификация новых заказов в «Без счёта» до их факта (§8).
- Nullable-поля чужого владения (`contactLabel/unitCount/weightLabel/aroma/payment/
allowedActions`) и «—» в SPA до #421/#422/#424.
- Вариант B §6.1: новый deployable `orders-invoice-consumer` в объёме этой карточки
  (единственная каноническая роль, но это рост scope и новый runtime-конфиг). Без
  ратификации карточка остаётся blocked; альтернатива A — ждать scaffold #77.

### 15.3. Риски

- **R1.** Нет ready-факта → «Без счёта» нельзя включать безопасно (D6).
- **R2.** Нет номера счёта → INV-06 и сортировка по номеру невыполнимы.
- **R3.** Replay со старыми ревизиями не перезапишет проекцию без reset.
- **R4.** Lag-колбэк в общем пакете — платформенное изменение; без него fallback
  с ложной классификацией.
- **R5.** Backfill burst 20k фактов → нагрузка на БД/outbox; нужен rate limit p6.
- **R6.** Сироты allocation (orderRef нет в Orders): replace-set их пишет, но
  `write_card_projection` возвращает 0 строк — `23503` нет, транзакция не
  абортится (B5); сироты требуют ops-метрики и решения о ретенции. Tombstone
  закрыт фильтром `deleted_at IS NULL` (§9).
- **R7.** Коллизия номера миграции: `0026` занят DEV-004 (#441), этот срез берёт
  `0027`; номер перепроверить на `develop` при merge и не менять чужие файлы.
- **R8.** Старые курсоры станут невалидными после деплоя.
- **R9.** `p2/#424` DTO может требовать не-null поля; нужна синхронизация парсера;
  демо-модель `InvoiceGroup` на `origin/develop@cc5a07a`
  (`apps/web/src/browser/features/aurora/registry-model.ts:53-68`) имеет другую
  форму, не является контрактом и в базе `54de073` отсутствует; фактический файл
  страницы — `apps/web/src/browser/routes/OrdersPage.tsx` (на develop 349 строк, в
  базе 219), не `features/aurora/OrdersPage.tsx` (F7).
- **R10.** Edge перехват, если всё же выбрать путь под `/orders/*`.
- **R11.** Канонической роли `orders-invoice-consumer` нет в базе; вариант B —
  новый deployable и платформенные файлы (config/permissions/secret/role), это
  отдельное подтверждение владельца, а не «ещё один consumer».
- **R12.** Producer enum `RealtimeInvalidated.v1` не содержит новую роль; без
  аддитивного изменения схемы инвалидации не пройдут валидацию.
- **R13.** p5 a1 опирается на уже принятые входы 2–5, но у p1 #419 2 pending-кейса и
  у P3 #421 1 pending; это не блокирует DEV-005, но должно быть закрыто до
  требования-приёмки #425 (см. §13.1).
- **R14.** Инкремент `projection_version` на allocation-событии вызывает лишний
  refetch открытой карточки (в ней нет invoice-полей); цена сознательная — SPA
  должна узнать, что read-model изменилась, хотя данные реестра приходят по
  другому запросу. Если #424 сможет инвалидировать список без `projectionVersion`,
  инкремент можно пересмотреть.
- **R15.** Инкремент `projection_version` во время backfill меняет карточки,
  которые клиент ещё не видит; realtime-инвалидаций нет, но при следующем открытии
  SPA перечитает карточку. Это допустимая цена; при жалобах — отдельный флаг
  «не двигать счётчик до ready» (потребует изменения функции `SECURITY DEFINER`).

### 15.4. Три предложения следующему этапу

1. **Делать:** после p6 — сначала контракт и миграцию, затем канонический
   `orders-invoice-consumer`, затем HTTP; доказать live Kafka+Postgres, а не
   unit-моками; e2e — только в #424/#425.
2. **Не делать:** не строить клиентскую группировку/суммы, не добавлять
   `invoiceRefs` в `OrderSummary` без отдельного решения, не читать БД Invoices,
   не класть invoice-consumer в `orders-aroma-preparation` или `orders-service`.
3. **Риски:** не включать «Без счёта» без `ready && lag=0`; не выдавать пустой
   список при 503; не считать суммы из заказов для группы счёта.

## 16. Ссылки

- [`apps/orders-service/src/http/index.ts`](../../../apps/orders-service/src/http/index.ts)
- [`apps/orders-service/src/domain/order-list.ts`](../../../apps/orders-service/src/domain/order-list.ts)
- [`apps/orders-service/src/infrastructure/database/order-store.ts`](../../../apps/orders-service/src/infrastructure/database/order-store.ts)
- [`contracts/openapi/client-v1.yaml`](../../../contracts/openapi/client-v1.yaml)
- `contracts/schemas/events/invoice-order-allocations-changed.v1.schema.json` —
  появляется после merge p1 (`a081fed`); в базе `54de073` файла нет.
- `contracts/message-schema-registry.yml` — запись v1 после merge p1.
- [`packages/platform-outbox/src/index.ts`](../../../packages/platform-outbox/src/index.ts)
- [`contracts/schemas/events/realtime-invalidated.v1.schema.json`](../../../contracts/schemas/events/realtime-invalidated.v1.schema.json)
- [`docs/launch/17_ORDERS_IMPLEMENTATION_SPEC.md`](../../../docs/launch/17_ORDERS_IMPLEMENTATION_SPEC.md)
- [`apps/edge-gateway/src/index.ts`](../../../apps/edge-gateway/src/index.ts)
- [`apps/edge-gateway/src/client-operations.gen.ts`](../../../apps/edge-gateway/src/client-operations.gen.ts)
- [`config/platform.yaml`](../../../config/platform.yaml)
- [`apps/orders-service/migrations/0001_create_orders.sql`](../../../apps/orders-service/migrations/0001_create_orders.sql)
- [`apps/orders-service/migrations/0008_create_orders_inbox.sql`](../../../apps/orders-service/migrations/0008_create_orders_inbox.sql)
- [`apps/orders-service/migrations/0009_create_catalog_mapping_projection.sql`](../../../apps/orders-service/migrations/0009_create_catalog_mapping_projection.sql)
- [`apps/orders-service/migrations/0018_guard_order_card_projection.sql`](../../../apps/orders-service/migrations/0018_guard_order_card_projection.sql)
- `apps/orders-service/migrations/0026_create_order_deletion.sql` — на
  `origin/develop@cc5a07a`; в базе `54de073` файла нет.
- [`apps/orders-service/migrations/0025_orders_list_created_idx.sql`](../../../apps/orders-service/migrations/0025_orders_list_created_idx.sql)
- [`packages/platform-kafka-runtime/src/index.ts`](../../../packages/platform-kafka-runtime/src/index.ts)
- [`docs/adr/ADR-0033-wave2-header-revenue-boundaries.md`](../../../docs/adr/ADR-0033-wave2-header-revenue-boundaries.md)
- [`docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md`](../../../docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md)
- [`apps/orders-aroma-preparation/src/runtime-composition.ts`](../../../apps/orders-aroma-preparation/src/runtime-composition.ts)
- [`docs/frontend/prototypes/invoice-orders-workspace/v1.1.0/ACCEPTANCE.md`](../prototypes/invoice-orders-workspace/v1.1.0/ACCEPTANCE.md)
- [`docs/frontend/prototypes/invoice-orders-workspace/v1.1.0/ui-contract.json`](../prototypes/invoice-orders-workspace/v1.1.0/ui-contract.json)
