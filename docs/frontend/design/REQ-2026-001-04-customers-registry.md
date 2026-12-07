# Технический дизайн P4 #422 «Клиенты, история и переход к новому заказу»

Статус: d-main, доработан по ревью продукта 2026-12-06 (changes_requested, 4 пункта); ожидает повторного независимого ревью (автор черновика не ревьюер).
Карточка: `t-941e7d7a` / `REQ-2026-001-04`. Требование: `req-33bc91` (`REQ-2026-001`). Функциональный пункт: `p4` (#422).
PRD этапа уточнения: `doc9-e4c137`, артефакт `a1-782d`.
База приёмки кода: `develop@54de073b3f3a37f289f43ac48d5e7b7b14e267ee`.
Эталон: `coffee-aurora-registry-v4.7.html`, SHA-256 `cfcd7fa725605cdf46eb231cf6554824169aa0472824a8a99c6d7d29fd5414a5` (путь: `/home/yurgusev/Documents/Obsidian Vault/Проекты/CoffeeOrderPlatform/Aurora Glass 4.7/Вложения/coffee-aurora-registry-v4.7.html`).

## 1. Основание, входы и поиск истории

### 1.1. Входы

- PRD P4 `doc9-e4c137` (решения D1–D19, риски 1–14) и handoff этапа уточнения.
- Ревью продукта 2026-12-06 (`changes_requested`), 4 пункта: (1) строка не фокусируема, клавиатура через `button` в `tr` — нарушает a1.9/4.7; (2) при 409 в диалоге виден серверный код вместо «Телефон уже зарегистрирован»/«Email уже зарегистрирован» (a3.1/2); (3) текст подсказки «Слишком короткий запрос» → «Введите не менее двух символов» (D8); (4) вернуть тексты 4.7: `Ctrl K` в поле поиска, подвал «N клиентов · демоданные»/«Все изменения локальные», notice «История и суммы — тестовые данные.» (§3.1.4/6 PRD). Все четыре закрыты в §5.1–§5.4 и §11–§14.
- Контракты `contracts/openapi/client-v1.yaml` на `54de073`: `searchCustomers` (стр. 158–200), `createCustomer` (стр. 78–157), `listOrders` (стр. 400–445), `CustomerSummary` (стр. 1356), `OrderSummary` (стр. 1907).
- Принятый контракт агрегатов клиента: DEV-003 (`t-cad38707`, MR #431) влит в `develop` (`ad42d34`): `GET /api/client-v1/orders/customer-stats` (`client-v1.yaml:518`), `CustomerStatsRefs` (`:1429`, повторяемый `customerRef` 1–50, explode), `CustomerOrderStatsResponse` (`:2400`); типы — `packages/generated/client-v1/src/types.gen.ts` (`CustomerOrderStatsItem:332`, `CustomerOrderStatsResponse:339`, `GetCustomerOrderStatsData:1139`).
- ADR-0029: клиенты принадлежат Customer, заказы и агрегаты — Orders; клиентский fan-out и клиентский join запрещены.
- `docs/launch/14_CUSTOMER_IMPLEMENTATION_SPEC.md`: уникальность `phone_e164`/`email_normalized`, typed `409 CUSTOMER_PHONE_CONFLICT`/`CUSTOMER_EMAIL_CONFLICT` в той же транзакции, идемпотентность команд.
- `docs/launch/17_ORDERS_IMPLEMENTATION_SPEC.md` §6b: агрегаты клиента считает Orders; история — `listOrders` с фильтром `customerRef`.
- Разделяемая CSS-база 4.7: в `develop` её нет; p2 #420 владеет `.registry*`, p3 #421 в своём дизайне (`docs/frontend/design/REQ-2026-001-03-catalog-registry.md`, стр. 26, 232–233) сознательно взял `.catalog-*`. Свободные имена `.entity-registry`, `.table-scroll`, `.detail-layout`, `.bigmoney` и т. п. принадлежат этой карточке.

### 1.2. Поиск истории (обязательный пункт этапа)

Инструментов `weknora_search` / `weknora_ask` в этой сессии нет (их нет в `tool_discover`, MCP-коннекторы не зарегистрированы) — это не «совпадений нет», а отсутствие инструмента. Использованы `coffee_context` (`index_status`: fresh, published revision `e3494ae`, 13 771 chunks; запросы по-английски), `git log`/`git grep` по `54de073`, `docs/adr`, `docs/launch`, доска Studio и документы требования.

Запросы: `customer registry details panel`, `customer aggregates order count total spend last order`, `search customers list active`, `customer create conflict duplicate phone email`, `listOrders customerRef history`, `customer stats batch endpoint`; grep: `CustomerDetails`, `customerRef`, `lastOrderAt`, `ordersCount`, `CUSTOMER_PHONE_CONFLICT`, `entity-registry`, `detail-layout`.

Совпадения и переиспользование:

| Источник | Что берём | Что отменяем |
|---|---|---|
| ADR-0029 | агрегаты и история только серверные, клиентский reduce/fan-out запрещён | — |
| `docs/launch/14` | уникальность телефона/email, typed 409 в транзакции, replay команд | дубликат-логику 4.7 `createCustomer()` (локальный `C-NNN`) |
| `docs/launch/17` §6b | агрегаты (кол-во, суммы по валютам, последний заказ) считает Orders | — |
| DEV-003 / MR #431 | точный контракт `customer-stats` (batch ≤50, `missingRefs`, `orderTotals[]`, `lastOrderAt`) | любые новые поля |
| PRD P2 `doc6-ef11cf`, P3 `doc8-0587bb` | общий контрол плотности #418, «карточка — вид того же экрана», пустые состояния 4.7, 1440×900 и 800×900 | карточный список, второй контрол плотности |
| p2 #420, p3 #421 (ветки) | наблюдение: общая CSS-база 4.7 отсутствует, каждый экран вводит свои scoped-классы | идея «общей» табличной базы |

Прямого совпадения «прошлый раз решали реестр клиентов 4.7» нет: на доске только `REQ-2026-001` и `REQ-2026-002`. Переиспользуются инварианты и контракты, экран проектируется заново.

## 2. Текущее состояние и границы изменений

### 2.1. Что есть в `54de073`

- `apps/web/src/browser/routes/CustomersPage.tsx` (290 строк) — карточный список #427: `PageHeader` (eyebrow «ШАГ 1 · КЛИЕНТ»), `section.surface.search-surface` с `Field` + кнопками «Найти» и «Новый клиент», `article.result-card` с h2 имени, маской телефона, ссылкой `customerRef` и кнопкой «Выбрать», `Empty` двух видов, кнопка «Следующая страница», диалог «Новый клиент» с кнопкой «Создать и выбрать», после 201 уходящий на `/app/orders/new?customerRef=…`.
- Поиск уже с debounce 300 мс и порогом ≥2 символов, `q`/`cursor` в URL, нормализацией `q` (trim, slice 200) и `Ctrl/Cmd+K` из `AppShell` (`#route-content [data-registry-search="true"] input`).
- `useCustomerSearch`, `useCreateCustomer` в `apps/web/src/browser/api/remote.ts`; `searchCustomers`, `createCustomer`, `listOrders` в `apps/web/src/browser/api/client.ts`; `queryKeys.customersSearch`/`ordersList` фиксируют `limit: 20` в ключе.
- Агрегатов клиента нет: `customer-stats` живёт только в ветке DEV-003. Запроса клиента по `customerRef` нет ни в контракте, ни в коде.
- CSS 4.7 для реестра/карточки отсутствует; в `styles.css` (1489 строк) нет `.entity-registry`, `.table-scroll`, `.detail-layout`, `.bigmoney`, `.inline-detail`, `.disclosure`, `.who`, `.avatar` (проверено grep, 0 совпадений). Есть `.surface`, `.search-surface`, `.result-card`, `.page-header` (28 px h1), `[data-density]`.
- Тесты зашиты на старый экран: `apps/web/test/operator-flow.spec.ts` — «Создать и выбрать» (1193, 3460, 5614), «Выбрать» (2644, 2680, 2708, 2733, 4012, 5758, 5810), `.result-card` в `ui-foundation.spec.ts:381,392`, `data-registry-search` и «Поиск клиента» там же (415+).
- Ошибки создания рендерит `ProblemAlert` по `problem.title`; сервер кладёт в `title` код (`apps/customer-service/src/http/index.ts:229-247`), `problem.detail` — английская строка политики (`packages/contracts/customer-v1/src/index.ts:254-261`: «The phone is already registered»), поэтому сейчас при 409 показывается `CUSTOMER_PHONE_CONFLICT`. В 4.7 поле поиска содержит `<span class="key">Ctrl K</span>`, под таблицей — `foot(n,'клиентов')` с «N клиентов · демоданные»/«Все изменения локальные», в карточке — `.notice` «История и суммы — тестовые данные.»; в текущем экране этих текстов нет.

### 2.2. Что меняем

| Файл | Изменение |
|---|---|
| `apps/web/src/browser/routes/CustomersPage.tsx` | реестр 4.7, раскрытие, полная карточка на локальном состоянии, диалог «Создать», состояния |
| `apps/web/src/browser/features/aurora/CustomerDetails.tsx` (новый) | презентационный компонент истории/данных/суммы/кнопок, без собственных запросов |
| `apps/web/src/browser/api/client.ts` | `getCustomerOrderStats`; `listOrders` начинает использовать `input.limit` |
| `apps/web/src/browser/api/remote.ts` | `useCustomerStats`, `useCustomerHistory` (session capture/assert как у остальных запросов) |
| `apps/web/src/browser/app/query-keys.ts` | `customerStats`, `customerHistory` |
| `apps/web/src/browser/api/format.ts` | `formatRegistryDate` (DD.MM.YY), `formatCustomerTotals` (суммы по валютам) |
| `apps/web/src/browser/api/problem.tsx` | `problemConflictMessage`: единственное место маппинга typed 409 `CUSTOMER_PHONE_CONFLICT`/`CUSTOMER_EMAIL_CONFLICT` → `{field, message}` с человеческими текстами |
| `apps/web/src/browser/styles.css` | scoped-секция реестра/карточки 4.7 и плотности |
| `apps/web/test/operator-flow.spec.ts` | обновление старых ожиданий + новые сценарии p4: `Enter`/`Space` на строке, `aria-expanded`, тексты 409, подвал/notice/подсказка `Ctrl K`, фокус-порядок |
| `apps/web/test/ui-foundation.spec.ts` | плотность на строках `.entity-registry` вместо `.result-card`; «Ctrl K» теперь в шапке и в поле поиска — проверка на 2 вхождения |
| `apps/web/test/format.test.ts` | unit-тесты новых форматтеров |
| `docs/frontend/design/REQ-2026-001-04-customers-registry.md`, `…-alternative.md` | этот дизайн и отвергнутые альтернативы |

### 2.3. Что явно не меняем

`NewOrderPage.tsx`, `OrderItemsEditor.tsx`, `OrderCardPage.tsx`, `CatalogPage.tsx`, `AppShell.tsx`, `PageHeader.tsx`, `packages/platform-ui/**`, `contracts/**`, сервисы, `AROMA`, `packages/generated/**` (кроме регенерации из контрактов), мобильная вёрстка (375×812), второй контрол плотности, новые зависимости.

## 3. Модель данных и миграция

- Серверных таблиц/полей/миграций нет: пункт не меняет контракты и владельцев данных. Агрегаты читаются из принятого `customer-stats`, история — из `listOrders`. Клиентского расчёта агрегатов нет (ADR-0029).
- Клиентская модель состояния (только память):
  - `draftQuery` — ввод поиска; `q`/`cursor` — URL (как сейчас);
  - `expandedRef: string | null` — одна раскрытая строка (как в 4.7);
  - `selectedCustomer: CustomerSummary | null` — полная карточка (вид того же экрана, без URL);
  - `createdCustomer: CustomerResponse | null` — затравка карточки после 201;
  - серверные данные: `CustomerSearchResponse`, `CustomerOrderStatsResponse`, `OrderListResponse`.
- Инвалидация: после успешного создания — `invalidateQueries({queryKey: ["customers"]})`; ключи статистики/истории привязаны к ref и не сбрасываются.
- Миграция типов: обязательное предусловие — merge MR #431 (DEV-003) в `develop`, затем в worktree `git merge origin/develop` и `pnpm contracts:generate` (скрипт `scripts/contracts-generate.mjs`), проверка `pnpm contracts:check-generated`. Руками `packages/generated/**` не править и не копировать из чужой ветки: расхождение контракта и генерата ловится `check-generated`.
- Откат: revert коммита карточки; данных для отката нет.

## 4. Контракты интерфейсов

Все вызовы — существующий `client-v1` (cookie-сессия оператора, `X-Correlation-ID`/traceparent как у остальных `request()`), новых trust surfaces нет.

| Операция | Метод и путь | Вход | Выход | Ошибки (контракт) | Право |
|---|---|---|---|---|---|
| `searchCustomers` (без изменений) | `GET /api/client-v1/customers` | `query` (2..200), `limit` (1..50, UI 20), `cursor` | `CustomerSearchResponse {items, nextCursor}` | 400 невалидный ввод/cursor, 401, 403, 500 | `customer:read` |
| `createCustomer` (без изменений) | `POST /api/client-v1/customers` + обязательный `Idempotency-Key` | `CustomerCreateRequest` (anyOf: `displayName`+`phone` или `displayName`+`email`) | 201 `CustomerResponse` | 400, 401, 403, 409 (`CUSTOMER_PHONE_CONFLICT`/`CUSTOMER_EMAIL_CONFLICT`/`IDEMPOTENCY_CONFLICT`/`IDEMPOTENCY_REQUEST_IN_PROGRESS`), 410, 500, 503 | `customer:create` |
| `listOrders` (расширяем клиент) | `GET /api/client-v1/orders` | `customerRef`, `limit` (1..50, для истории 50), без `cursor` | `OrderListResponse {items, nextCursor}`, newest first | 400, 401, 403, 500 | `orders:read:any` |
| `getCustomerOrderStats` (новый клиентский вызов принятого контракта) | `GET /api/client-v1/orders/customer-stats?customerRef=…&customerRef=…` (повтор параметра, explode) | 1..50 уникальных `customerRef` | `CustomerOrderStatsResponse {items:[{customerRef, orderCount, orderTotals:[{currency,totalMinor}], lastOrderAt}], missingRefs}`; порядок = порядку запроса | 400 (пусто/превышение/дубликаты), 401, 403, 404 `CUSTOMER_NOT_FOUND`, 500, 503 `CUSTOMER_UNAVAILABLE` | `orders:read:any`, deadline 2 s |

Клиентская реализация:

```ts
// client.ts
function customerStatsPath(refs: readonly string[]): string {
  const params = new URLSearchParams();
  for (const ref of [...refs].sort()) params.append("customerRef", ref);
  return `/api/client-v1/orders/customer-stats?${params.toString()}`;
}

getCustomerOrderStats: (
  customerRefs: readonly IdentifiersV1SchemaCustomerRef[],
  signal?: AbortSignal,
): Promise<CustomerOrderStatsResponse> =>
  request({
    expected: [200],
    method: "GET",
    path: customerStatsPath(customerRefs),
    schema: clientSchemas["CustomerOrderStatsResponse"],
    ...(signal ? { signal } : {}),
  }),
```

`api.listOrders` меняется одной строкой: `limit: String(input.limit ?? 20)` вместо жёсткого `"20"` (тип `ListOrdersData.query.limit` — `number`, `OrderListQuery = NonNullable<ListOrdersData["query"]>`).

Хуки:

```ts
// query-keys.ts
customerStats: (customerRefs: readonly string[]) =>
  ["orders", "customer-stats", [...customerRefs].sort()] as const,
customerHistory: (customerRef: string) => ["orders", "history", customerRef] as const,
```

```ts
// remote.ts — обе функции повторяют принятый паттерн captureApplicationSession/assertApplicationSession
useCustomerStats(actorRef, customerRefs): enabled = customerRefs.length > 0; staleTime 30_000
useCustomerHistory(actorRef, customerRef, enabled): staleTime 30_000
```

Маппинг ответа: `new Map(response.items.map((item) => [item.customerRef, item]))`; `missingRefs` и отсутствующий ref рендерятся как «—» (агрегат неизвестен), ошибка запроса — тоже «—», но с видимым `ProblemAlert`.

## 5. Экран: структура, поведение, состояния

Страница `/app/customers` получает два вида в одном маршруте: **реестр** (по умолчанию) и **полная карточка** (локальное состояние, без смены URL).

### 5.1. Реестр (4.7)

```
<div className="customers-page">
  <PageHeader eyebrow="Контакты / 01" description="Контакты, история и новый заказ без лишних переходов."
              action={<Button variant="primary" startIcon={<Icon name="add" />}>Новый клиент</Button>}>
    Клиенты
  </PageHeader>
  <section className="surface customers-canvas">
    <div className="customers-toolbar">
      <div className="customers-search" data-registry-search="true">
        <Icon name="search" size={14} />
        <input aria-label="Поиск клиента" placeholder="Имя, телефон или email" />
        <span className="customers-search-key" aria-hidden="true">Ctrl K</span>
      </div>
    </div>
    <div className="customers-table-scroll">
      <table className="entity-registry">
        <thead><tr><th>Клиент</th><th>Телефон</th><th>Email</th><th className="right">Заказы</th>
          <th className="right">Сумма заказов</th><th>Последний заказ</th><th /></tr></thead>
        <tbody>…строки и строка раскрытия…</tbody>
      </table>
    </div>
    <div className="customers-foot">
      <span>{items.length} клиентов · демоданные</span>
      <span>Все изменения локальные</span>
    </div>
  </section>
</div>
```

Строка — интерактивная единица (`<tr className="click">`, 7 ячеек). В 4.7 это `rowHandler('customer', id)`: `tabindex="0"`, `aria-expanded`, Enter/Space. Шеврон — декоративный `<span>`, не кнопка: иначе появляется лишняя точка фокуса и разметка расходится с 4.7.

```tsx
<tr
  className={`click${expandedRef === item.customerRef ? " selected" : ""}`}
  tabIndex={0}
  aria-expanded={expandedRef === item.customerRef}
  aria-controls={`customer-detail-${item.customerRef.replace(/[^A-Za-z0-9_-]/g, "")}`}
  onClick={() => setExpandedRef(expandedRef === item.customerRef ? undefined : item.customerRef)}
  onKeyDown={(event) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    setExpandedRef(expandedRef === item.customerRef ? undefined : item.customerRef);
  }}
>
  <td>
    <div className="who">
      <span className="avatar" aria-hidden="true">{инициалы}</span>
      <div><h2 className="name">{displayName}</h2><span className="sub">{customerRef}</span></div>
    </div>
  </td>
  <td>{formatPrivatePhone(phone) || "—"}</td>
  <td>{email || "—"}</td>
  <td className="right money">{orderCount ?? "—"}</td>
  <td className="right money">{formatCustomerTotals(orderTotals) || "—"}</td>
  <td>{lastOrderAt ? formatRegistryDate(lastOrderAt) : "—"}</td>
  <td><span className={`disclosure${expandedRef === item.customerRef ? " open" : ""}`} aria-hidden="true"><Icon name="chevron" /></span></td>
</tr>
```

Правила (закрывают замечание a1.9/4.7):

1. `tr` — единственный фокус-стоп строки: `tabIndex={0}`, нативной роли строки достаточно, внутри строки нет других фокусируемых элементов. `Enter`/`Space` переключают раскрытие только при `event.target === event.currentTarget`, поэтому клавиши в кнопках раскрытия (соседний `<tr>`) работают нативно и не всплывают в строку.
2. Шеврон — `<span className="disclosure" aria-hidden="true">` без `tabIndex`, `aria-label` и `onClick`: клик по нему всплывает на строку (вся строка — цель). `aria-expanded`/`aria-controls` — на `tr`; `aria-controls` ссылается на `<tr id="customer-detail-…">`.
3. Порядок фокуса (DOM): шапка `AppShell` (навигация, поиск раздела, плотность) → кнопка страницы «Новый клиент» → поле поиска клиентов → строки в порядке отображения → элементы раскрытой строки: кнопки заказов истории, «Карточка» (только inline), «Новый заказ» → следующая строка. Автопереноса фокуса при раскрытии нет (как в 4.7); повторный `Enter`/клик сворачивает строку, фокус остаётся на `tr`.
4. `tr.click:focus-visible { outline: 2px solid #c6e8ff; outline-offset: -2px; }` — значение из 4.7.
5. Выравнивание: `.right` только у «Заказы» и «Сумма заказов» (в 4.7 «Последний заказ» без `right`); `.money` — у числовых ячеек.
6. `h2.name` сохраняет навигацию по заголовкам и ожидания существующих тестов; в 4.7 `div.name` с `sub` внутри — визуально совпадает (осознанное отклонение разметки без изменения вида).
7. Телефон маскируется `formatPrivatePhone` (PII) — подтверждённое отклонение от 4.7.
8. Раскрытие — отдельный `<tr id="customer-detail-…"><td colSpan={7}>` c `.inline-detail`; закрытая строка карточку не тянет; `stopPropagation` не нужен, потому что кнопки раскрытия находятся в другом `<tr>`.

Полная карточка: кнопка `.detail-h` «Карточка» в раскрытии → `setSelectedCustomer(item)`; после 201 созданного → `setCreatedCustomer(response)` + инвалидация `["customers"]`. Полная карточка: кнопка «Вернуться к списку» (quiet) над hero, `PageHeader eyebrow="Карточка / <ref>" description="Клиент / <ref>"` с именем, затем `.surface.detail-wrap` с `CustomerDetails variant="full"`. URL не меняется; F5 возвращает реестр (подтверждённое отклонение, см. §14.1).

Пусто/загрузка/ошибка:
- пусто (`items.length === 0`, поиск или вообще) → внутри `tbody` одна строка `colSpan=7` с `<Empty title="Клиенты не найдены" description="Измените запрос или создайте клиента." />` — одно состояние, как в 4.7; второго «Клиентов пока нет» нет;
- загрузка → `<Loading>Ищем клиентов</Loading>` внутри канваса, таблица не мигает пустотой;
- ошибка поиска → `ProblemAlert` над таблицей с «Обновить данные»; 403 — `ProblemAlert` без повтора, кэшированный список скрыт (поведение `#411` сохраняем);
- 1 символ в поле: запрос не уходит (`enabled`), показывается общий список и `<Alert title="Введите не менее двух символов" tone="warning">`. Текст заменяет «Слишком короткий запрос» по D8; в 4.7 подсказки нет — осознанное отклонение, состояния пусто/результаты не затрагивает;
- пагинация: кнопка «Следующая страница» сохраняется под таблицей (контракт `nextCursor`), в 4.7 её нет — отклонение D-PAG;
- подвал: `<span>{items.length} клиентов · демоданные</span><span>Все изменения локальные</span>` — буквальные тексты 4.7 (`foot(n,'клиентов')`, §3.1.4 PRD). При пагинации `items.length` — число на текущей странице, а не всего (в 4.7 данные локальные и полные) — R11;
- подсказка `Ctrl K` в поле — декоративный `<span aria-hidden="true">` (значения `.key` из 4.7: 10 px, рамка, radius 5); глобальный `Ctrl/Cmd+K` из `AppShell` (`#route-content [data-registry-search="true"] input`) фокусирует поле и работает, когда фокус в любом месте маршрута — a1.2.

### 5.2. История (в раскрытии и в полной карточке)

`useCustomerHistory(actorRef, ref, isDetailVisible)` — `listOrders({customerRef: ref, limit: 50})`, newest first, только при видимом раскрытии/карточке.

- Строка истории: `Button variant="quiet"` «№ <короткий ref> →» (переход `/app/orders/<orderRef>`), `.status` с точкой и подписью `Draft → «Черновик»` (`.status.neutral`), `Confirmed → «Подтверждён»` (`.status.ok`), `<b className="money">{formatMoney(totalMinor)}</b>` или «—» при `totalMinor === null`.
- Пусто → `.notice` «Нет заказов».
- После списка (включая пустой) — `.notice` «История и суммы — тестовые данные.» — буквальный текст 4.7 `customerDetail()` (§3.1.6 PRD); воспроизводим в inline и full (R11).
- Если пришло 50 строк: `.notice` «Показаны последние 50 заказов»; если известен `orderCount` и он больше 50 — «Показаны последние 50 из {orderCount}». Догрузки нет (4.7 её не имеет; `nextCursor` не используем).
- Ошибка истории → `ProblemAlert` с повтором внутри раскрытия; остальные блоки карточки рендерятся.
- Валюта строки истории: `OrderSummary.totalMinor` не несёт валюту, поэтому `formatMoney` использует базовую (RUB). Мультивалютные заказы в строке истории не отражаются точно — ограничение R4 (колонка и `bigmoney` мультивалютность поддерживают).

### 5.3. Карточка (`CustomerDetails`)

Чистый компонент, без запросов:

```ts
type CustomerDetailsProps = {
  customer: Readonly<{ customerRef: string; displayName: string; phone?: string; email?: string }>;
  stats: CustomerOrderStatsItem | null;       // undefined -> «—»
  history: OrderSummary[] | undefined;         // undefined -> загрузка/ошибка через props
  historyState: "pending" | "error" | "ready";
  onRetryHistory: () => void;
  onOpenCard?: () => void;                     // только inline
  onNewOrder: () => void;
  variant: "inline" | "full";
};
```

Разметка: `.detail-layout` → левая `section` (`.detail-h` с `h3.detail-title` «История заказов» и кнопкой «Карточка» только в inline; список `.line`), правая `section` (`.who` с аватаром/именем/ref; `.line` «Телефон»/«Email»; `.smallcaps` «Сумма заказов» + `.bigmoney` по одной валюте на строку (одна валюта — одна строка); `Button variant="primary" startIcon={<Icon name="add" />}` «Новый заказ» → `/app/orders/new?customerRef=<ref>`). После списка истории — тот же `.notice` «История и суммы — тестовые данные.» (и в inline, и в full).

### 5.4. Диалог «Новый клиент»

Оставляем существующий `Dialog` (в UI-ките нет Drawer; #419/#427 уже используют Dialog) и его поведение: `title="Новый клиент"`, поля «Имя»/«Телефон»/«Email», `initialFocusRef` на «Имя», `returnFocusRef` на кнопку «Новый клиент», `isKeyboardDismissDisabled` при незавершённом вводе, `ProblemAlert` и field-level ошибки.

Изменения:
- подпись основной кнопки — «Создать» (вместо «Создать и выбрать»);
- onSuccess 201: закрыть диалог, сбросить форму, `invalidateQueries(["customers"])`, открыть полную карточку созданного (`createdCustomer`), а не конструктор;
- 409 `CUSTOMER_PHONE_CONFLICT` / `CUSTOMER_EMAIL_CONFLICT`: диалог открыт, ввод сохранён, дубль не создаётся. **Текст — не серверный `title`/`detail`:** сервер кладёт в `problem.title` код (`apps/customer-service/src/http/index.ts:229-247`), а `problem.detail` — английская строка политики (`packages/contracts/customer-v1/src/index.ts:254-261`: «The phone is already registered» / «The email is already registered»), поэтому `ProblemAlert` показал бы `CUSTOMER_PHONE_CONFLICT`. Маппинг живёт в одном месте — `apps/web/src/browser/api/problem.tsx`, рядом с `problemFieldError`:

  ```ts
  export function problemConflictMessage(
    error: unknown,
  ): Readonly<{ field: "phone" | "email"; message: string }> | undefined {
    if (!(error instanceof ApiError)) return undefined;
    switch (error.problem.code) {
      case "CUSTOMER_PHONE_CONFLICT":
        return { field: "phone", message: "Телефон уже зарегистрирован" };
      case "CUSTOMER_EMAIL_CONFLICT":
        return { field: "email", message: "Email уже зарегистрирован" };
      default:
        return undefined;
    }
  }
  ```

  В `CustomersPage`: `const conflict = problemConflictMessage(createCustomer.error)`; `phoneError`/`emailError` получают `conflict.message` (после `problemFieldError`, чтобы серверные field-ошибки имели приоритет), существующий эффект фокусирует поле; вместо `ProblemAlert` в диалоге выводится `<Alert title="Клиент не создан" tone="danger">` с `conflict.message`; код `CUSTOMER_*` в DOM не появляется. Автоматического повтора нет; локальной вставки строки нет;
- остальные 409/410 (`IDEMPOTENCY_*`): `<Alert title="Клиент не создан" tone="danger">` с `problem.detail` (без кода в заголовке), повтор разрешён только явной кнопкой (та же команда идемпотентна), дубль не создаётся;
- 400: `problemFieldError` по `/displayName`/`/phone` (как сейчас), фокус на первое ошибочное поле;
- 403: `ProblemAlert` без повтора; 503: `ProblemAlert` с повтором.

## 6. Отказы, повторные попытки, откат

| Сбой | Поведение UI | Повтор | Данные |
|---|---|---|---|
| поиск 503/500 | `ProblemAlert` «Сервис временно недоступен», ввод сохранён | кнопка «Обновить данные» | кэш скрыт, строк нет |
| поиск 403 | `ProblemAlert` «Недостаточно прав» | нет | кэш скрыт (pinning как сейчас) |
| статистика 503/500 | колонки «Заказы/Сумма/Последний заказ» = «—», `ProblemAlert` под таблицей | «Обновить данные» → `refetch` | строки остаются |
| статистика 403 | «—» + `ProblemAlert` без повтора | нет | строки остаются |
| статистика 404/`missingRefs` | «—» без ошибки | нет | ref считается без агрегатов |
| история 503/500 | `ProblemAlert` внутри раскрытия, карточка и кнопки работают | «Обновить данные» | — |
| создание 409 phone/email | диалог открыт, ввод сохранён; текст из `problemConflictMessage` («Телефон уже зарегистрирован»/«Email уже зарегистрирован»), фокус на поле; код `CUSTOMER_*` в UI не выводится | пользователь правит и жмёт «Создать» | дубль невозможен: unique-индексы Customer + typed 409 в той же транзакции |
| создание: потерянный ответ | command replay с тем же `Idempotency-Key` (`Idempotency-Replay-Only`), кнопка в `isPending` | повтор кнопкой | тот же `customerRef` |
| создание 503/500 | `ProblemAlert` в диалоге | явный повтор | ничего не создано |
| 401/403 сессии | существующая обработка сессии (глобально) | — | — |

Автоматических повторов записи нет: диалог не ретраит сам, повтор — только действие человека. Откат релиза — обычный redeploy предыдущего web-билда: серверных изменений и миграций у пункта нет.

## 7. Конкурентность и согласованность

- Одна раскрытая строка (как 4.7): `expandedRef` — единственный источник; повторное раскрытие закрывает предыдущую, история предыдущей строки отключается (`enabled=false`), лишних запросов нет.
- Статистика: один запрос на страницу результатов; ключ включает отсортированный набор ref, поэтому смена набора (поиск/пагинация/инвалидация) даёт новый запрос без гонки; ответ маппится по `customerRef`, а не по порядку (порядок ответа контрактом зафиксирован как порядок запроса, но UI от него не зависит).
- Дедупликация: TanStack Query сам схлопывает одинаковые ключи; `staleTime 30_000`; после создания клиента инвалидация `["customers"]` перезапрашивает реестр.
- Запись: кнопка «Создать» недоступна во время `isPending` (двойной клик не создаёт две команды); command-слой выдаёт `Idempotency-Key` и повторяет его при повторе того же намерения; уникальность и 409 — на Customer owner в одной транзакции (без окна между проверкой и вставкой).
- Согласованность агрегатов и списка: отдельные чтения, «снимок» не гарантируется; допустимо расхождение на время `staleTime` (30 s). Заказ, оформленный из карточки, обновит статистику при следующем монтировании/инвалидации; realtime-инвалидация списка — #420, в p4 не добавляем.

## 8. Производительность и ёмкость

- Запросов на экран реестра: 1 `searchCustomers` (≤20 строк) + 1 `customer-stats` (≤20 ref, контракт ≤50) + 1 `listOrders` (≤50) на каждое раскрытие. Fan-out по 20 клиентам запрещён (ADR-0029).
- Объём ответа: `searchCustomers` ≤20 записей, `customer-stats` ≤20 элементов по ~100–200 байт, история ≤50 `OrderSummary`.
- Время: серверный deadline `customer-stats` 2 s; UI не блокирует таблицу — агрегаты подставляются по приходу; раскрытие показывает локальный индикатор истории.
- Нагрузка: экран оператора, один-два оператора на инстанс; запросы инициируются вводом/раскрытием, не polling'ом. Лимит 50 в batch даёт запас при увеличении страницы без изменения контракта.
- Рендер: таблица 7 колонок, ≤20 строк, без виртуализации (не нужна); `min-width` таблицы `960px` при ≤1100 px — горизонтальный скролл только внутри `.customers-table-scroll`, страница не расширяется (`documentElement.scrollWidth ≤ innerWidth`).

## 9. Совместимость и постепенное включение

- Контракты и сервер не меняются: старые клиенты и данные не затрагиваются. Новые данные — только чтение принятого `customer-stats`.
- Предусловие поставки: MR #431 (DEV-003) влит в `develop`, типы регенерированы. Без этого `clientSchemas["CustomerOrderStatsResponse"]` и типы отсутствуют — сборка падает; руками типы не подменяем, фиктивные нули не рисуем (a2: агрегаты только серверные).
- Web — единый SPA-бандл: выкладка атомарная, отдельный флаг не нужен (экран внутренний, один инстанс). Канареечность = обычная выкладка web-билда; откат = предыдущий билд.
- Совместимость по состояниям: старые deep-link `?q=` продолжают работать; пагинация `cursor` сохраняется; диалог/поля сохраняют прежние имена и валидацию.
- Мобильные ширины вне объёма (PRD D15); на ≤760 px добавляем безопасную деградацию в одну колонку, но не проверяем и не принимаем.

## 10. Альтернативы и компромиссы

| Вариант | Почему отвергнут |
|---|---|
| A. Оставить карточный список, добавить агрегаты | не parity 4.7 (a1: заголовок/поиск/колонки/раскрытие), лишний рефакторинг позже |
| B. Клиентские агрегаты: `listOrders` по каждому клиенту и `reduce` | прямое нарушение ADR-0029, N+1 запросов, расхождение с сервером по Draft/валютам |
| C. Полная карточка на URL (`/app/customers?customerRef=…`) | нет чтения клиента по `customerRef` в контракте; F5/deep-link дают битую карточку; потребовался бы новый серверный вход (вне объёма, a3 p5) |
| D. Drawer для «Нового клиента» | в UI-ките нет Drawer; Dialog уже принят в #419/#427; поведение (фокус, dirty-guard, ошибки) проверено. Отклонение от 4.7 по форме, не по содержанию |
| E. Догрузка истории по `cursor` | в 4.7 пагинации нет; лишняя машина состояний; ограничение 50 + честное примечание проще проверить |
| F. Агрегаты на `bigmoney` как одна сумма | ломает мультивалютность; в колонке и карточке перечисление по валютам (см. §14.3) |

Подробно — в `REQ-2026-001-04-customers-registry-alternative.md`.

## 11. Критерий приёмки → уровень теста

| Критерий | unit | integration | e2e |
|---|---|---|---|
| a1 Заголовок, «Новый клиент», поиск, колонки; раскрытие = история, данные, сумма, кнопки | `formatRegistryDate`, `formatCustomerTotals` | разметка/состояния через route-mocks: hero, 7 колонок («Последний заказ» без `right`), подвал с текстами 4.7, notice, подсказка `Ctrl K` | Playwright 1440×900 и 800×900: hero, колонки, строка/раскрытие, `.detail-layout`, `.bigmoney`, кнопки, плотность 44/34, нет горизонтального скролла страницы |
| a1.9 Клавиатура и фокус строки | — | `tr[tabindex="0"][aria-expanded]`, шеврон `span[aria-hidden]` без `tabindex`, `aria-controls` на `<tr>` раскрытия | Tab до строки → Enter раскрывает, Space сворачивает, `aria-expanded` меняется, фокус остаётся на `tr`, шеврон не в tab-порядке |
| a2 «Новый заказ» передаёт `customerRef`; история и статистика с сервера; пустой поиск как в HTML | ключи `customerStats`/`customerHistory` (query-policy) | ровно один `customer-stats` на страницу с повторёнными `customerRef`; `listOrders?customerRef` только после раскрытия и с `limit=50`; суммы/кол-во/дата из ответа; `missingRefs` → «—»; «Новый заказ» → URL с `customerRef`; пусто → «Клиенты не найдены» | тот же сценарий в браузере (переход на `/app/orders/new?customerRef=` и возврат) |
| a3 Конфликт не создаёт дубль; `test:web-operator` и `test:web-queries` зелёные | — | 409 phone/email: диалог открыт, ввод сохранён, ровно 1 POST, тексты «Телефон уже зарегистрирован»/«Email уже зарегистрирован», в DOM нет `CUSTOMER_*`, фокус на поле; повтор после правки → 201 → карточка; потерянный ответ → replay одного ключа | e2e-проверка диалога и фокуса |
| «Серверные данные» | — | моки фиксируют HTTP-контракт (integration) | — |

Почему не всё e2e: настоящий серверный контракт `customer-stats` проверяется live в p5/p6/p7 на тестовом окружении; в p4 e2e идёт через реальный браузер + SPA, а HTTP-граница проверяется integration-слоем с фикстурами контракта. Unit — для чистых форматтеров/ключей.

## 12. План реализации и проверки

Порядок (каждый шаг — отдельная проверка, не перескакивать):

0. **Предусловие.** `git fetch origin && git merge origin/develop` (в worktree карточки), убедиться, что в `develop` есть `orders/customer-stats` (grep `contracts/openapi/client-v1.yaml`). Затем `pnpm contracts:generate` и `pnpm contracts:check-generated`. Проверка: `pnpm typecheck`. Если MR #431 не влит — **стоп**, блок в карточке с точным списком (не подменять типы).
1. **Данные.** `query-keys.ts` (+2 ключа), `client.ts` (`getCustomerOrderStats`, `listOrders` учитывает `input.limit`), `remote.ts` (+2 хука с capture/assert сессии). Проверка: `pnpm typecheck`, `pnpm test:web-queries`.
2. **Форматтеры.** `format.ts`: `formatRegistryDate`, `formatCustomerTotals`; `format.test.ts` — новые unit-тесты (одна валюта, несколько, пусто, отрицательная сумма, дата и fallback). Проверка: `pnpm test:web-queries`.
3. **CSS.** `styles.css`: scoped `.customers-page`/`.customers-canvas`/`.customers-toolbar`/`.customers-search`/`.customers-table-scroll`/`.entity-registry` (+ `.right`, `.name`, `.sub`, `.who`, `.avatar`, `.money`, `.disclosure`, `.inline-detail`, `.detail-layout`, `.detail-h`, `.detail-title`, `.line`, `.bigmoney`, `.status`, `.smallcaps`, `.customers-foot`, `.customers-empty`) и плотность `[data-density="tight"]`. Значения — из 4.7: `th padding 9px 12px`, `td height 44px / padding 7px 12px`, tight `6px` и `34px / 3px`, `.detail-layout` `minmax(0,1.8fr) minmax(200px,1fr)` gap 34, `section+section` border-left + padding-left 30, `.bigmoney` `clamp(26px,3vw,44px)/1.05/500/-.06em`, `.inline-detail` padding 20/24/24, `.customers-foot` padding 14px 24px, `.disclosure.open{transform:rotate(90deg)}`, ≤1100 `detail-layout` `minmax(0,1fr) 230px`. Проверка: экран глазами после шага 4–5 (`pnpm dev:ui`), затем `pnpm test:web-operator`.
4. **Компонент.** `features/aurora/CustomerDetails.tsx` — чистый, props из §5.3. Проверка: typecheck + рендер обоих вариантов в браузере после шага 5.
5. **Страница.** `CustomersPage.tsx`: реестр, `tr` с `tabIndex=0`/`aria-expanded` и Enter/Space, шеврон-`span`, одна раскрытая строка, полная карточка на локальном состоянии, статистика одним batch, ленивая история, notice/подвал/подсказка `Ctrl K`, диалог «Создать» с текстами `problemConflictMessage`, пусто/загрузка/ошибки, инвалидация после 201. Проверка вручную на `pnpm dev:ui` + `pnpm test:web-operator`.
6. **Тесты.** `operator-flow.spec.ts`: обновить «Создать и выбрать» (1193, 3460, 5614) → «Создать» + ожидание полной карточки/«Новый заказ»; «Выбрать» (2644, 2680, 2708, 2733, 4012, 5758, 5810) → раскрытие строки и «Новый заказ»; добавить фикстуры/опции `installCommonMocks`: `customerStats` (по умолчанию `orderCount: 2`, `orderTotals:[{currency:"RUB",totalMinor:"150000"}]`, `lastOrderAt: timestamp`), `customerStatsUnavailable`, `customerStatsMissingRefs`, `customerCreateConflict: "phone" | "email"`, и фильтрацию `GET /orders` по `customerRef`. Новые сценарии из §11. В `ui-foundation.spec.ts` плотность мерить на строках `.entity-registry` (44/34) вместо `.result-card`, «Ctrl K» — 2 вхождения (шапка + поле); клики по строке заменяются на `getByRole("row").focus()` + `Enter`/`Space` (без клика по шеврону-кнопке), добавляются проверки текстов 409 и подвала/notice. Проверка: `pnpm test:web-operator`, `pnpm test:web-foundation`, `pnpm test:web-queries`.
7. **Полный прогон.** `pnpm test:web-operator`, `pnpm test:web-queries`, `pnpm test:web-foundation`, `pnpm test:web-bundle`, `pnpm test:web-accessibility` (или `WEB_TEST_GROUP=accessibility`), при возможности `pnpm check` под общим `flock`. Результаты — в комментарий и `studio_task_coding` (branch/commits/файлы/тесты).
8. **Скриншоты.** Сценарии 1440×900 и 800×900 (реестр, раскрытие, полная карточка, диалог, пусто) в `docs/frontend/design/evidence/`; приложить в комментарий и артефакт. Затем handoff QA.

Файлы и порядок — см. §2.2; риски — §13.

## 13. Риски и кто подтверждает

| # | Риск | Влияние | Митигация | Кто подтверждает |
|---|---|---|---|---|
| R1 | Ветка карточки отстаёт от `develop` или #431 отсутствует в базе (сейчас влит как `ad42d34`) | типы и схема `customer-stats` отсутствуют, шаг 0 невозможен | шаг 0 как жёсткое предусловие: `git merge origin/develop` + регенерация; не подменять типы/фиктивные нули | архитектор + разработка |
| R2 | Регенерация типов конфликтует с чужими ветками | шумный diff `packages/generated/**` | генерировать только штатной командой, проверять `contracts:check-generated` | разработка |
| R3 | CSS-конфликт с p2 `.registry` / p3 `.catalog-*` | визуальные расхождения/конфликты merge | p4 владеет только `.customers-page`-scoped `.entity-registry` и т. п.; файлы p2/p3 не трогаем | архитектор (ответ §14.5) |
| R4 | `OrderSummary.totalMinor` без валюты; мультивалютность | строка истории показывает базовую валюту | `formatMoney` с базовой валютой; агрегаты по валютам в колонке/карточке; ограничение записано | продукт (принято в PRD, риск 2) |
| R5 | Телефон маскируется, в 4.7 открыт | визуальное расхождение | маска — принятое поведение PII; скриншоты сверяем по структуре | продукт |
| R6 | Полная карточка без URL (F5) | deep-link/перезагрузка возвращает реестр | локальное состояние; отклонение зафиксировано (D5) | продукт (§14.1) |
| R7 | Старые тесты #419 переписываются | можно ослабить проверки | меняем только селекторы/метки, сохраняем утверждения; добавляем новые сценарии, не удаляем | архитектор/QA ревью тестов |
| R8 | 800 px: горизонтальный скролл страницы | a1/a4 провал по геометрии | `min-width` таблицы + `overflow:auto` только в `.customers-table-scroll`; замер `scrollWidth` в тесте | QA |
| R9 | `customer-stats` может быть медленным/503 | пустые агрегаты | не блокирует таблицу, `ProblemAlert` + повтор, deadline 2 s | архитектор |
| R10 | Feishu-архивация артефактов недоступна (нет `lark-cli`) | документ не уедет на Диск | полный текст в артефакте карточки + файл в worktree | архитектор |
| R11 | Тексты 4.7 «демоданные», «Все изменения локальные», «История и суммы — тестовые данные.» — демо-подписи, в реальном окружении данные настоящие | подписи вводят в заблуждение, но нужны для parity a1 (§3.1.4/6) | воспроизводим буквально; если продукт решит иначе — меняется один текст | продукт |
| R12 | Подсказка `Ctrl K` в поле дублирует такую же в шапке `AppShell` | тест `ui-foundation` ожидает 1 вхождение — упадёт | обновить проверку: «Ctrl K» ровно 2 (шапка + поле), поведение проверять отдельно; шапку не трогаем | архитектор/QA |

## 14. Ответы на открытые вопросы продукта (§9 PRD, q-пункты p4)

1. **Полная карточка локальным состоянием без URL — подтверждаю (D5).** Альтернатива через URL требует чтения клиента по `customerRef`, которого нет в контракте; добавлять серверный вход в p4 нельзя (это p5/p6 и отдельный контракт). Следствие: F5/перезагрузка на полной карточке возвращает реестр — записываем как подтверждённое отклонение (R6), в приёмке p7 не считать дефектом.
2. **История: `limit=50` + примечание, без догрузки.** `orderCount` берём из `customer-stats` как авторитетное число; при `items.length === 50` показываем «Показаны последние 50 заказов», при `orderCount > 50` — «Показаны последние 50 из {orderCount}». Догрузку/cursor не добавляем: в 4.7 пагинации нет, а лишняя машина состояний повышает риск расхождения. Порог 50 — максимум контракта `PageLimit`.
3. **Несколько валют в колонке и `bigmoney`.** Колонка: отсортированные по коду валюты, каждая `formatMoney(totalMinor, currency)`, соединение ` · `; пусто → «—». `bigmoney` в карточке: одна валюта — одна крупная строка; несколько — по строке на валюту в `.customer-totals` (без схлопывания). Строка истории использует `formatMoney(totalMinor)` с базовой валютой, т. к. `OrderSummary` валюту не несёт (R4).
4. **Dialog вместо Drawer — допустимое отклонение.** В UI-ките нет Drawer; Dialog уже принят #419/#427, покрыт тестами фокуса/dirty-guard/ошибок. Содержание и поведение 4.7 сохраняем (заголовок «Новый клиент», поля, «Отмена»/«Создать», успех 201 → карточка созданного). Для сравнения кадров p7 фиксируем как известное расхождение формы.
5. **CSS-база: общей нет, владелец — эта карточка.** p2 владеет `.registry*`, p3 в своём дизайне явно взял `.catalog-*`; свободные имена 4.7 вводит p4, и только в scope `.customers-page` (`.customers-page .entity-registry` и т. д.), поэтому конфликтов и порядка merge не требуется. p3 может переиспользовать идею scoped-классов, но не обязан. Merge-порядок p2/p3/p4 не блокирует друг друга.
6. **Порядок: `git merge origin/develop` в worktree карточки (#431 влит как `ad42d34`) → `pnpm contracts:generate` → `pnpm contracts:check-generated` → реализация/приёмка.** Только после этого шага 1; типы не править руками, не копировать из ветки DEV-003.
7. **Обновление тестов #419:** меняем метку «Создать и выбрать» → «Создать» и ожидание после 201 (полная карточка вместо конструктора), кнопку «Выбрать» — на раскрытие строки + «Новый заказ»; заголовки строк остаются h2, поэтому остальные ожидания не меняются. Удалять утверждения нельзя; после правки обязательны `pnpm test:web-operator` и `test:web-queries` (a3) и новые сценарии §11.

8. **Ревью продукта 2026-12-06 (`changes_requested`, 4 пункта) — закрыто.**
   - Строка стала фокусируемым `tr` (`tabIndex=0`, Enter/Space, `aria-expanded`/`aria-controls`), шеврон — `span[aria-hidden]`; описан точный порядок фокуса (§5.1) — a1.9/4.7.
   - Тексты 409 — человеческие, маппинг `problemConflictMessage` в `api/problem.tsx` (§5.4); код `CUSTOMER_*` больше не виден — a3.1/2.
   - «Слишком короткий запрос» → «Введите не менее двух символов» (D8, §5.1).
   - Возвращены тексты 4.7: подсказка `Ctrl K` в поле, подвал «N клиентов · демоданные»/«Все изменения локальные», notice «История и суммы — тестовые данные.» (§5.1–§5.3).

## 15. Вне объёма / отложено

- Изменения контрактов, сервисов, Customer/Orders-кода, новые серверные входы.
- Чтение клиента по `customerRef`, deep-link полной карточки, «Карточка» с URL.
- Клиентские агрегаты/fan-out, realtime-подписка на статистику клиента.
- Мобильная вёрстка и приёмка 375×812; второй контрол плотности; фильтры кроме поиска.
- Догрузка истории по cursor; сортировка/фильтр истории (4.7 не имеет).
- Формат денег и дат 4.7 (целые ₽) — долг #425; здесь используем `formatMoney` и DD.MM.YY.
- Доступность Feishu-архивации (`lark-cli` отсутствует на сервере) — ограничение среды.

## 16. Три предложения следующему этапу

1. **Делать:** реализовывать строго по §12 (данные → форматтеры → CSS → компонент → страница → тесты), начав с шага 0; каждый шаг коммитить отдельно с проверками из §12, статистику — только одним batch-запросом, историю — только лениво для раскрытой строки.
2. **Не делать:** не менять контракты/сервисы/`packages/generated` руками, не считать агрегаты на клиенте, не добавлять URL/роут для полной карточки, не трогать #419/#420/#421/#423, не вводить второй контрол плотности и мобильную вёрстку, не заменять Dialog на Drawer.
3. **Риски плана:** #431 влит в `develop`, но шаг 0 (регенерация типов) всё равно обязателен; 800 px и scrollWidth (замер обязателен); мультивалютность и маска телефона — подтверждённые отклонения; тексты 4.7 (подвал/notice/подсказка) — parity-подписи, а не описание окружения (R11); старые тесты #419 правятся точечно без ослабления; CSS p2/p3 не пересекается по именам.
