# Исполнимая спецификация React-интерфейса первого запуска

Статус: нормативная спецификация issue #9. Исполнитель не выбирает flow,
routes, query keys, mutation retry, conflict recovery или UI states заново.
[Восстановление browser commands](26_BROWSER_COMMAND_RECOVERY.md) определяет
read-only lookup, terminal outcomes и единый порядок принятия Order Card.
[ADR-0027](../adr/ADR-0027-frontend-ui-foundation.md) определяет техническую
foundation, границу `@coffee-platform/ui` и dependency ownership. Текущий
визуальный ориентир — [ADR-0029](../adr/ADR-0029-selected-frontend-prototype.md)
и [прототип v1.1.0](../frontend/prototypes/invoice-orders-workspace/v1.1.0/README.md).
Светлые [SVG #136](../frontend/ux/README.md) сохранены только как история.

## 1. Граница приложения

Приложение находится в `apps/web` и является новой React SPA. Project-owned
browser fetch client использует только generated `client-v1` transport types и
runtime response validation. Generated SDK/client, server/runtime imports, SQL,
provider clients и собственные копии request/response DTO запрещены.

#137 материализует `packages/platform-ui` / `@coffee-platform/ui`, browser shell,
раздельные browser/Node build graphs и прямые dependencies `react`, `react-dom`,
`@types/react`, `@types/react-dom`, `vite`, `react-aria-components`, `tailwindcss`,
`@tailwindcss/vite`, `clsx`, `tailwind-merge`. Exact pins и compatibility checks
остаются #137 work.

#9 принимает все прямые prerequisites #4/#5/#7/#8/#17/#18/#119 и владеет только
application dependencies `react-router-dom`, `@tanstack/react-query` и
project-owned `client-v1` transport/runtime validation. Icon runtime, RHF, Zod,
Radix, Base UI, второй `QueryClient`, второй transport path, generated SDK/client,
новая global state или API library запрещены. Input forms используют local React
state; React Aria задаёт behavior, а не второй contract/schema owner.

## 2. Файлы и модули

```text
apps/web/src/
  app/router.tsx
  app/query-client.ts
  api/client.ts
  api/problem-details.ts
  api/idempotency.ts
  routes/customers-page.tsx
  routes/new-order-page.tsx
  routes/catalog-page.tsx
  routes/order-card-page.tsx
  features/customers/**
  features/catalog/**
  features/pricing/**
  features/orders/**
```

`api/client.ts` реализует project-owned browser fetch client: same-origin base
URL, credentials, correlation, AbortSignal и runtime response validation. Он
использует generated `client-v1` transport types; generated SDK/client и
handwritten endpoint types запрещены.

Переиспользуемые чистые primitives `assertSchema` (runtime response validation)
и epoch-времени живут в листовых `apps/web/src/shared/schema.ts` и
`apps/web/src/shared/time.ts`. `browser/api/schema.ts` и `browser/api/time.ts`
сохраняют прежние публичные import paths совместимыми `export *`-реэкспортами и
не содержат второй реализации; `shared/` импортирует только стандартные
типы/`Date`. `apps/web/src/realtime/order-invalidations.ts` берёт эти helpers из
`src/shared/`, поэтому `realtime/` не импортирует `browser/`. Размещение
helpers не меняет SSE-инвалидацию, один `EventSource` на tab, transport
`client-v1` и TanStack Query policy разделов 4–5.

Feature application импортирует business-neutral primitives из
`@coffee-platform/ui`; локальный второй каталог UI primitives запрещён. Package
не импортирует feature models, contracts/generated DTO, Router/Query, `fetch`,
Node runtime или provider code. Package-owned inline SVG icons ограничены
`search|add|chevron|close|warning|refresh`.

## 3. Маршруты и переходы

### `/app/customers`

- URL state: `q` и optional opaque `cursor`;
- форма поиска: label «Поиск клиента», submit, query 2..200;
- при открытии без `q` экран запрашивает первую страницу активных клиентов и
  сразу показывает список; поисковый запрос выполняется от 2 символов;
- пустые ответы различаются: «Клиентов пока нет» для list-режима и
  «Клиенты не найдены» для поиска;
- result row показывает только server response и кнопку «Выбрать»;
- «Выбрать» ведёт на `/app/orders/new?customerRef=<ref>`;
- создание открывает dialog с точными Customer fields; успешный POST закрывает
  dialog, объявляет результат и ведёт на тот же new-order route;
- cursor управляется кнопками, не infinite scroll.

### `/app/orders/new`

- требует один valid `customerRef`; отсутствующий/invalid -> link назад и
  локальная route error, API command не выполняется;
- GET Customer повторно не вызывается: экран показывает ref и предупреждает,
  что owner проверит Customer;
- кнопка «Создать черновик» один раз вызывает POST Draft;
- success заменяет history на `/app/orders/{orderRef}`;
- browser back не повторяет команду.

### `/app/catalog?orderRef=<ref>`

- без `orderRef` сразу показывает первую страницу доступных товаров, поиск и
  фильтр; ссылка ведёт к выбору клиента и созданию заказа, поля количества,
  помола и добавления отсутствуют;
- переданный `orderRef` должен быть корректным; Order Card должен подтверждать
  status `Draft` и `edit-items`, иначе показывается ошибка или выполняется
  redirect на Order Card с alert;
- CustomerRef берётся только из Order Card, не из URL/local storage;
- URL state: optional `orderRef`, `q`, `availability`, `supplierDiscountBasisPoints`, `cursor`; пустой поиск
  запрашивает browse без параметра `query`, поиск по названию — от двух символов;
  изменение поиска или фильтра сбрасывает cursor;
- товары показаны компактным списком по одному в строке: название, категория
  поставщика под названием, наличие и единица; неизвестная категория — «Не указана»;
- отдельные выровненные колонки показывают «Цена поставщика» и «Цена продажи»
  за единицу из server `prices`; frontend только форматирует minor units.
  При отсутствии цен показывает «Недоступна», а не ноль;
- фильтр «Скидка поставщика» выбирает все товары, 35% (`3500`) или 10% (`1000`);
  фильтруется весь серверный набор до pagination, выбор входит в query key и URL;
- `supplierPromotions` показываются как правила поставщика с фактическим процентом;
  положительный `minimumWeightRaw` отмечается наличием условий, без предположения
  об единицах веса или применимости к заказу. Provider timestamps не задают срок акции;
- интерфейс явно поясняет, что обе цены показаны без применения этих скидок;
  frontend не вычитает и не складывает проценты;
- в Draft доступны quantity, помол и «Добавить»; отсутствие помола у товара
  не сдвигает колонки цен. На мобильном экране строка переносится без overflow;
- чтение цен не создаёт quote: preview справочный, а цена добавленной строки
  определяется только результатом следующего PricingQuote;
- #9 запрашивает PricingQuote ровно для одной строки;
- после quote success выполняет PUT item с generated `itemRef`, текущей
  command `Order.version` и exact quote proof; authoritative money не пересчитывается;

Frontend хранит две независимые версии: `Order.version` используется только в
`expectedVersion` команд, `OrderCard.projectionVersion` — только для SSE
dedup/refetch. Сравнивать их между собой запрещено. `MAPPING_CHANGED` показывает
blocked state без blind retry и предлагает создать новый Draft/quote.

- success принимает Order response через monotonic projectionVersion guard и показывает ссылку к Order Card;
- кнопка «К заказу» ведёт на `/app/orders/{orderRef}`.

### `/app/orders`

- read-only список заказов; URL state: optional `status`, `createdFrom`,
  `createdTo`, `orderRef`, `customerRef`, `cursor`;
- строка показывает `orderRef` со ссылкой на карточку, customer snapshot,
  `createdAt`, server `status` и `totalMinor`; `null` сумма отображается
  прочерком, деньги форматируются из decimal string;
- поиск по точному номеру выполняется по submit, смена любого фильтра
  сбрасывает `cursor`; filters применяются совместно;
- возврат из карточки браузером сохраняет committed URL state;
- состояния: loading, empty без фильтров, empty с фильтрами, 403 без cached
  данных, recoverable error с повтором; отдельного запроса на каждую строку
  или клиента нет.

### `/app/orders/:orderRef`

- показывает Customer snapshot, items, server totals, Order status, AROMA
  status/blockers и только server `allowedActions`;
- `edit-items` разрешает управление строками Draft в карточке и переход в каталог;
- изменение quantity существующей строки сохраняет её `itemRef`; кнопка
  «Получить цену и сохранить» сначала получает новую quote, а только после
  успешной quote выполняет PUT с последней `Order.version` и exact proof;
  соседние строки не меняются. При stale/failed quote PUT не выполняется.
  Новая строка получает новый `itemRef` только один раз на intent;
- удаление строки требует подтверждения, DELETE с прежним `itemRef`,
  `If-Match-Version` и одним key; после success обновляются server totals;
- изменение/удаление доступны только при server `edit-items`; conflict сохраняет
  unsent quantity и требует нового review. Confirmed edits принадлежат W3;
- `confirm` -> confirm dialog с текущей version, затем command;
- `request-aroma-reconciliation` -> только для Confirmed +
  `OutOfSync|Blocked|UnknownOutcome`: dialog с reason 1..500; Draft и
  Confirmed `PendingObservation|Converging|InSync` не показывают control;
- отсутствие action означает отсутствие кнопки; frontend не выводит её по
  собственному status mapping;
- после Confirm success `replace` остаётся на Order Card; response проходит
  тот же monotonic guard, что GET и replay. Старый ответ не откатывает карточку.

## 4. TanStack Query

Query keys:

```text
['customers','search',{q,cursor,limit:20}]
['catalog','search',{orderRef,q,availability,cursor,limit:20}]
['orders','detail',orderRef]
['orders','list',{status,createdFrom,createdTo,orderRef,customerRef,cursor,limit:20}]
```

Keys строятся только helper-функциями. Search input debounce `300 ms`, но API
запрос выполняется по submit или изменению committed URL state, не на каждый
keypress. Previous page data не показывается как результат нового query.

- Customer/Catalog/Orders list `staleTime=30_000`, `gcTime=300_000`;
- Order `staleTime=0`, `gcTime=300_000`;
- GET retry: максимум 1 только для network/502/503/504, delay 500 ms;
- 4xx не ретраятся;
- mutations: `retry=false` без исключений;
- `refetchOnWindowFocus=false` для всех четырёх страниц;
- #12 позже инвалидирует `['orders','detail',orderRef]` по SSE; #9 не
  интерпретирует SSE payload как business state.

#12 добавляет один EventSource на tab. `resource-invalidated.v1` инвалидирует
только exact Order query; `stream-reset.v1` инвалидирует только существующие
Order detail queries. Cache принимает только schema-valid owner GET/command response через общий
monotonic guard; SSE payload никогда не записывается в cache.

## 5. Idempotency и версия

На один user intent один раз создаётся `crypto.randomUUID()`. Versioned
sessionStorage хранит только key/method/path/fingerprint/createdAt/state под
ключом UUID intent; body, PII, credentials, цены и quote payload запрещены.
Pre-resource Customer/Draft/Quote не требуют неизвестного resourceRef.

Ambiguous response, expired lease и `IDEMPOTENCY_REQUEST_IN_PROGRESS` сохраняют
pending key. «Проверить результат команды» делает bodyless read-only lookup
по [единому протоколу](26_BROWSER_COMMAND_RECOVERY.md), в том числе после reload.
Нет автоматического replay, нового key из-за timeout или вывода об исходе по
похожему состоянию карточки. Terminal classifier учитывает operation mode/code,
а не весь класс HTTP 4xx. Lookup 410/503/invalid-result не разрешает новый intent.

Каждый GET/command/replay сравнивается по `OrderCard.projectionVersion`; поздний
старый response не заменяет новый. Completed lookup закрывает intent, после
чего exact owner GET обновляет карточку; свежесть и результат команды различны.

PUT/DELETE/Confirm берут expected version только из последнего успешного Order
response. При `ORDER_VERSION_CONFLICT`:

1. mutation не повторяется;
2. показать modal с server correlation id;
3. `invalidateQueries` + exact refetch Order;
4. сохранить только пользовательский quantity/reason как unsent form value;
5. после refetch пользователь заново нажимает action; создаются новый intent key
   и новая expected version.

## 6. UI states и Problem Details

Каждый route имеет четыре взаимоисключающих render states: initial/loading,
success (включая empty), recoverable error, route-fatal error. Старые данные не
маскируют fatal auth/not-found. После search 403 запрет показа cached Customer и
Catalog сохраняется до успешного чтения того же query; временная ошибка не
подтверждает доступ.

| Code/ситуация                                                   | Точный UI                                                                                 |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| field `VALIDATION_FAILED`                                       | inline errors по `errors[].field`, focus первого поля                                     |
| `IDEMPOTENCY_CONFLICT`                                          | alert «Этот ключ уже использован для другой команды», без retry                           |
| `IDEMPOTENCY_REQUEST_IN_PROGRESS`                               | сохранить pending key; «Проверить результат команды», без новой команды                   |
| `IDEMPOTENCY_RESULT_NOT_RETAINED`                               | unresolved intent; owner recovery, без нового key                                         |
| `IDEMPOTENCY_LOOKUP_UNAVAILABLE` / `IDEMPOTENCY_RESULT_INVALID` | сохранить pending key, безопасная ошибка и correlation id                                 |
| `ORDER_VERSION_CONFLICT`                                        | conflict modal и алгоритм раздела 5                                                       |
| `ORDER_QUOTE_STALE` / `PRICING_QUOTE_EXPIRED`                   | сохранить product/quantity, вернуть в Catalog, запросить новую quote только по кнопке     |
| `CATALOG_REVISION_CHANGED`                                      | refetch Catalog, снять выбор устаревшей строки                                            |
| `CUSTOMER_UNAVAILABLE                                           | CATALOG_UNAVAILABLE                                                                       | PRICING_POLICY_UNAVAILABLE` | owner unavailable alert, local Draft не очищать |
| `AROMA_PROVIDER_UNAVAILABLE`                                    | Order Card остаётся видимым; status/blockers owner response, mutation-кнопку не добавлять |
| 401                                                             | перейти на configured login route с return URL                                            |
| 403                                                             | экран «Недостаточно прав», без повторов                                                   |
| 404 Order                                                       | route not-found с link к Customer flow                                                    |
| malformed/non-Problem error                                     | generic error + correlation id, technical body не показывать                              |

## 7. Order Card state

Frontend отображает label/description для точного server enum:

- `NotRequested` — «Синхронизация не запрошена»;
- `PendingObservation` — «Ожидается чтение корзины»;
- `OutOfSync` — «Корзина отличается»;
- `Converging` — «Корзина синхронизируется»;
- `InSync` — «Корзина синхронизирована»;
- `Blocked` — «Синхронизация заблокирована»;
- `UnknownOutcome` — «Результат изменения неизвестен».

`PendingCatalogProof` не существует в актуальном contract и запрещён exhaustive
TypeScript check. Blocker message/code показывает server response. Для
`UnknownOutcome` нет кнопки «Повторить изменение»; возможна только
server-provided reconciliation action.

`allowedActions` проходит exhaustive renderer:
`edit-items|confirm|request-aroma-reconciliation`. Неизвестное значение
логируется как contract violation, но не создаёт кнопку. Статус Order/AROMA не
используется для самостоятельного разрешения action.

## 8. Формы, primitives, focus и narrow layout

Публичные props/events/ref/composition, validation, pending, dismissal и focus для
`Button`, `Link`, `Dialog`, `Field/Input`, `Alert`, `Badge`, `Loading`, `Empty`
сохраняют техническую boundary ADR-0027; #137 реализует один набор primitives,
#9 композирует business forms, Router и Query поверх него. Исторические цвета,
шрифты и размеры [UX-документа #136](../frontend/ux/README.md) не применять.

- Визуальная система одна: `--cos-*` из `exact-source.css` выбранного
  [v1.1.0](../frontend/prototypes/invoice-orders-workspace/v1.1.0/README.md),
  self-hosted Inter Variable для body и Manrope Variable для headings, source
  revision/SHA-256/licence evidence; remote font CDN запрещён;
- Геометрию desktop controls и focus брать из versioned `DESIGN.md`/исходного
  CSS; минимальные hit targets и keyboard/focus проверить в #137/#13. Ширины
  375/430 у прототипа — диагностика, не mobile PASS; старые 36/40/44px,
  `#1D4ED8` и белую палитру не объявлять текущим визуальным контрактом;
- Invoice/orders registry и invoice/payment drawer в этой версии остаются
  fixture. Production `/app/orders` — read-only owner projection из #415;
  production Order Card остаётся `/app/orders/:orderRef`, другие маршруты не
  добавлять до принятых owner projections;
- каждый input имеет visible `<label>` и связанный error через
  `aria-describedby`;
- после failed submit field `VALIDATION_FAILED` фокус получает первое invalid
  поле в DOM order; summary объявляется, но получает programmatic focus только
  если `errors[].field` не даёт focusable field target;
- Customer create dialog: initial focus на первом пустом required поле; return на
  «Создать клиента», а после success route focus переходит на `<h1>` New Order;
- Confirm dialog: initial focus на «Отмена»; return на «Подтвердить заказ»;
- delete-item dialog: initial focus на «Отмена»; return на trigger «Удалить», а
  после удаления строки — на heading «Позиции»;
- reconciliation dialog: initial focus на поле reason; его validation 1..500
  фокусирует это поле; return на «Проверить синхронизацию»;
- conflict dialog: initial focus на heading, unsent input сохраняется; после exact
  refetch focus возвращается к исходному action для явного нового intent;
- dialog использует focus trap и `aria-modal=true`; Escape/outside close допустим
  только без pending command и без потери unsent input, иначе требуется explicit
  cancel/stay action;
- loading после действия использует `aria-busy`; кнопка блокируется только для
  текущей mutation; результат/ошибка объявляется `role=status`/`role=alert` без
  повторяющегося screen-reader spam;
- порядок Tab соответствует DOM; drag-only/hover-only controls запрещены; focus
  после route navigation переходит на `<h1>`;
- motion ограничен state/causality, 150ms ease-out и отключается через
  `prefers-reduced-motion`;
- money форматируется `Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'})`
  только из authoritative minor-unit decimal string через bigint-safe helper.

Desktop layout для `>=1024px` задаёт v1.1.0: навигация и плотность таблиц,
панели и controls берутся из versioned `DESIGN.md`/`exact-source.css`.
Прежние breakpoint layouts, ширины dialog и sticky action bars из UX #136
не являются действующим визуальным контрактом. Прототип на `375/430px` даёт
диагностику, а не готовую мобильную компоновку.

#137 проверяет доступный shell на измеренных ширинах без заявления о готовности
business-экранов. #9 определяет и проверяет reflow экранов на `375px`/`768px`
в новом стиле: все нормативные routes и actions доступны без hover-only UI,
обязательный текст не обрезан, DOM/reading/Tab order согласованы, focus не
теряется, page horizontal overflow отсутствует; dialog остаётся доступным
без прокрутки фона, а table overflow при необходимости доступен с клавиатуры.
#13 проверяет `375px`, `768px`, `1280px` и 400% zoom/reflow по фактическому UI.
Это не заявление WCAG/browser PASS до materialized экранов и проверок.

## 9. Доставка и граница сессии

#9 принимает browser/deep-link и session/CSRF UX через целевой
[nginx transport/auth contract](29_NGINX_TRANSPORT_AND_AUTH.md) после #162:
nginx обслуживает SPA document для допустимых `/app/**` deep links и immutable
hashed assets из `apps/web` browser build; отдельный `web:3000` runtime не
входит в target. `/` ведёт в Customer flow. Отсутствующий `/assets/**`
возвращает 404, API/events/internal/provider paths никогда не получают HTML
fallback. HTML revalidation/no-store и immutable hashed assets проверяются
в image/Compose; наличие health endpoint не доказывает SPA. До #162
существующий Node Edge→web путь сохраняется только как действующий baseline,
не как вторая реализация после cutover.
Node entrypoint и browser entrypoint имеют раздельные build graphs; browser не
импортирует текущий server `main.ts`/platform-runtime.

При logout/смене пользователя отменить pending reads, очистить query/mutation
cache, формы и sessionStorage; поздние responses прошлой сессии отбрасываются.
401 немедленно скрывает защищённые данные, но не определяет исход уже
отправленной команды. До mutation #9 привязывает pending intent к actorRef
из no-store `GET /auth/session` без продления session; при expiry/401 metadata
остаётся заблокированной без вызовов до reauth. Только после сверки того же
server-derived actorRef допускается **явный** bodyless replay-only lookup с
прежним key и новым CSRF; иной actor/утрата metadata → owner recovery, не
автоматический повтор команды. При явном logout local recovery теряется с
предупреждением согласно [recovery policy](26_BROWSER_COMMAND_RECOVERY.md).
Login return URL допускает только локальный `/app/` path. #9 отправляет
session-bound CSRF cookie token в
`X-CSRF-Token` для unsafe методов, но не читает HttpOnly session cookie и не
создаёт actor/Authorization header. #12 связывает EventSource с тем же lifecycle;
#160 владеет auth receiver, #161 — native static/proxy, #162 — active cutover.

## 10. Тесты

- component tests каждого route: initial/loading/empty/success/all mapped errors;
- generated MSW fixtures only; handwritten response DTO запрещён lint rule;
- Query tests exact keys/retry/staleTime и запрет mutation retry;
- idempotency: потерянные Customer/Draft/Quote response, reload до resourceRef,
  read-only recovery без body/owner writes, non-terminal 409/410/503;
- Draft item: изменить quantity с прежним itemRef, удалить строку, отменить dialog,
  conflict/duplicate click/ambiguous delete не теряет intent и соседние строки;
- late GET/replay не откатывает projectionVersion; stale session response отброшен;
- conflict test доказывает refetch, сохранение form value и отсутствие auto replay;
- exhaustive enum/action compile tests;
- axe: 0 serious/critical violations для каждой страницы/dialog/state;
- keyboard-only flow Customer -> Draft -> Catalog -> item -> Confirm -> Card;
- Playwright: happy path, create Customer, empty results, orders list filters
  and card return, stale quote, version conflict, unavailable services, Blocked
  и UnknownOutcome;
- deep-link/reload каждого route через Edge; missing asset/API не возвращает HTML;
- logout/401/session switch очищает private cache и не повторяет pending commands;
- bundle/architecture/CSP scan: no secrets, server imports, provider URL,
  fetch вне project-owned api/client.ts, Axios, DB/Kafka values;
- bundle budgets: initial JS gzip <=250 KiB, route chunk <=150 KiB; превышение
  требует отдельного issue/решения, а не поднятия лимита в #9.

## 11. Не входит

Создание второго design system вне принадлежащего #137 `@coffee-platform/ui`,
global state library, offline mutations, optimistic business updates, automatic
mutation retry, admin/analytics/Work Center, AROMA calls, client-side
price/action calculation и перенос legacy API/state кода не входят. Эта
спецификация не означает, что #9, #12 или #13 уже реализованы.
