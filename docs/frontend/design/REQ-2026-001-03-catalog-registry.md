# Дизайн: REQ-2026-001-03 / p3 #421 «Товары и все варианты помола»

- Автор: 架构师 (архитектор), 2026-12-06.
- База: `develop@54de073` (карточный worktree), фактические contract/data — `origin/develop@a275b5d`, зависимость — открытый PR #430 (head `25ff5c2`).
- Источник требований: REQ-2026-001, p3 #421; PRD `doc8-0587bb` / артефакт `a1-80b6`; эталон — `coffee-aurora-registry-v4.7.html` (SHA-256 `cfcd7fa7…14a5`).
- Статус: draft на независимое ревью (сам себя утверждать не может).

## 0. Резюме

1. `/app/catalog` без `orderRef` становится реестром 4.7: hero, поиск, чипы «Все/Кофе/Чай», 8 колонок, раскрытие строки, footer. Старый карточный список удаляется.
2. Данные — один типизированный `CatalogSearchResponse` с `includeCounts=true`: `grindOptionCount` в строке и `countsByAvailability` по всему фильтрованному набору. Клиентских join/расчётов цен нет.
3. `ProductDetails.tsx` — общий блок для раскрытия (`mode="inline"`) и карточки (`mode="full"`); все помолы — сеткой `ul[aria-label="Доступные варианты помола"]`, не `<select>`.
4. Карточка — отдельный маршрут `/app/catalog/:productRef/:variantRef`; данные берутся из того же search-ответа (полный обход курсора до 10 страниц × 50), нового endpoint и изменения контракта нет.
5. Legacy `/app/catalog?orderRef=…` сохраняется байт-в-байт по поведению: выносится в отдельный компонент, все старые тесты `?orderRef=` остаются без изменений.
6. «Добавить в новый заказ» передаёт `productRef`+`variantRef` и открывает конструктор #419; помол по умолчанию выбирает конструктор (первый), в реестре помол не выбирается.

## 1. Текущее состояние и факты (проверено)

- `apps/web/src/browser/routes/CatalogPage.tsx` (574 строки) — один компонент с двумя режимами: старый карточный список (`PageHeader` «Поиск товаров», фильтры доступности/скидки, `<article class="product-card">`, «Следующая страница») и legacy `?orderRef=` c `useOrderCard`/`useQuoteAndPutItem`.
- В старом не-order списке уже есть кнопка «Добавить в новый заказ» → `/app/orders/new?productRef=…&variantRef=…` + `state.selectedProduct`; `NewOrderPage` уже читает эти параметры (`NewOrderPage.tsx:123-135, 211-218, 273-287`) и по умолчанию ставит `grindOptions[0]` (`:53`). То есть a3 — это сохранение существующего plumbing, а не новый контракт.
- `OrderCardPage.tsx:305` ссылается на `/app/catalog?orderRef=…`; `NewOrderPage.tsx:517` — на `/app/catalog`. Обе ссылки обязаны продолжать работать.
- Поиск: `GET /api/client-v1/catalog/products` (`searchCatalogProducts`), `q` 2..200 code points, `family=coffee|tea`, `availability`, `mappedOnly`, `limit` 1..50, `cursor`; ответ `CatalogSearchResponse{snapshotRevision, items, nextCursor, policyVersionRef?}`.
- PR #430 (не влит, head `25ff5c2`) добавляет `includeCounts=true` → `grindOptionCount?: number` в `CatalogProductSummary` и `countsByAvailability?: {Available,Unavailable,Stopped}` в ответ; без параметра ответ не меняется. Ветка #430 уже содержит сгенерированные типы `packages/generated/client-v1/src/types.gen.ts` и runtime-схему.
- `GET /api/client-v1/catalog/products/{productRef}/variants/{variantRef}` (#429, влит `e3494ae`) даёт только `availability` и `grindOptions`; в нём нет `displayName/unit/prices/mappingAvailable` — для карточки товара его недостаточно.
- `apps/web/src/browser/api/client.ts:532` `searchCatalog(...)` — позиционные аргументы, `limit` жёстко `"20"`; `remote.ts:214` `useCatalogSearch`; `query-keys.ts:2` `catalogSearch` с жёстким `limit: 20`. Вызов `api.searchCatalog` есть только в `remote.ts`.
- В `apps/web/src/browser/styles.css` нет 4.7-классов `.canvas`, `.toolbar`, `.entity-registry`, `.table-scroll`, `.foot`, `.inline-detail`, `.grind-*`, `.product-detail-v47`; есть только `.composer-*` (#419) и `.items-table-scroll` (#420). Нужны новые scoped-классы.
- Плотность — общий `RegistryDensityControl` в `AppShell`, `main[data-density="standard"|"tight"]`, sessionStorage `coffee-platform.registry-density`; страница не может добавить второй контрол без нового контекста (и без отклонения от решения владельца D5).
- `routeSemantics` и `newOrderComposer` в `apps/web/test/operator-flow.spec.ts` завязаны на старый `/app/catalog` (`heading "Поиск товаров"`, `article`, кнопка «Добавить … в новый заказ», курсорная пагинация). Их нужно переписать под реестр, сохранив смысл проверок, а не удалять.
- Тесты `?orderRef=` (строки ~1561, 3174, 3437, 3498, 3557, 3582, 3609, 3696, 3775, 4449, 4571) — контракт legacy-режима; менять их нельзя.
- В карточном worktree нет `node_modules`; для прогонов нужен `pnpm install` в worktree (или прогон в основной копии после переноса правок, но доказательство должно быть на SHA карточки).

## 2. Границы изменения

Меняем только `apps/web` и его тесты.

| Файл | Действие |
|---|---|
| `apps/web/src/browser/routes/CatalogPage.tsx` | только выбор режима: `orderRef` → legacy-компонент, иначе реестр |
| `apps/web/src/browser/routes/CatalogOrderModePage.tsx` | **новый**: перенос текущей legacy-ветки без изменения разметки/поведения |
| `apps/web/src/browser/routes/CatalogRegistryPage.tsx` | **новый**: реестр 4.7 |
| `apps/web/src/browser/routes/ProductCardPage.tsx` | **новый**: карточка товара |
| `apps/web/src/browser/features/aurora/ProductDetails.tsx` | **новый**: общий блок раскрытия/карточки |
| `apps/web/src/browser/features/aurora/product-view.ts` | **новый**: чистые функции подписей (варианты, доступность, цены, скидки, unit) |
| `apps/web/src/browser/app/App.tsx` | маршрут `catalog/:productRef/:variantRef` |
| `apps/web/src/browser/app/query-keys.ts` | ключ реестра + `limit/includeCounts` в `catalogSearch` |
| `apps/web/src/browser/api/client.ts` | `searchCatalog` принимает один объект параметров, включая `limit`, `includeCounts` |
| `apps/web/src/browser/api/remote.ts` | `useCatalogRegistry` (обход курсора), `useCatalogProductRow`; `useCatalogSearch` сохраняет текущий API |
| `apps/web/src/browser/styles.css` | scoped-стили реестра, раскрытия, карточки |
| `apps/web/test/operator-flow.spec.ts` | переписать не-order сценарии каталога и `routeSemantics`/`newOrderComposer`; legacy-сценарии не трогать |
| `apps/web/test/catalog-view.test.ts` | **новый** unit-тест чистых подписей; добавить файл в `package.json` → `test:web-queries` |
| `package.json` | только регистрация нового unit-теста в `test:web-queries` |

Явно **не меняем**: `contracts/`, `packages/generated/*` (кроме штатной регенерации после merge #430), сервисы `apps/*-service`, `api-public`, `edge-gateway`, AROMA, `NewOrderPage.tsx`, `OrderItemsEditor.tsx`, `OrderCardPage.tsx`, мобильную вёрстку 375×812, формат денег/единиц.

## 3. Модель данных и миграция

**Не применимо**: нет таблиц, полей БД, миграций и новых доменных сущностей. Меняется только клиентская проекция уже существующего `CatalogSearchResponse`; источник истины остаётся в Catalog/Pricing.

Клиентская модель (только типы/производные значения):

```ts
type RegistryFilters = { q: string; family?: "coffee" | "tea" };

type CatalogRegistryData = {
  snapshotRevision: string;
  items: CatalogProductSummary[];
  countsByAvailability?: { Available: number; Unavailable: number; Stopped: number };
  truncated: boolean; // достигнут предел 10 страниц
};

// product-view.ts
type GrindSummary = { count: number; preview: string | null; overflow: number };
```

- `count = product.grindOptionCount ?? product.grindOptions?.length ?? 0`.
- Совместимость со старыми данными не требуется: ответ всегда из активного снимка.
- Откат: revert фронтенд-коммитов; данных/схем не касается.

## 4. Контракты интерфейсов

### 4.1 Потребляемый HTTP (без изменений контракта)

`GET /api/client-v1/catalog/products?includeCounts=true&limit=50&q=<…>&family=coffee|tea&cursor=<…>`

- `availability`, `mappedOnly`, `supplierDiscountBasisPoints` в реестре **не передаются** — 4.7 показывает все статусы и все привязки.
- Обязательное предусловие: PR #430 влит, `types.gen.ts`/runtime-схема регенерированы; иначе `includeCounts` сервером не поддержан и a2 не выполняется.
- Ошибки: `400 VALIDATION_FAILED`, `401 AUTHENTICATION_REQUIRED`, `403 ACTOR_CONTEXT_INVALID`, `503 CATALOG_SNAPSHOT_INCOMPLETE|CATALOG_UNAVAILABLE`.
- 403: показываем `ProblemAlert`, **не** рендерим закешированные строки (runbook §13), retry не зацикливаем.

### 4.2 URL-маршруты

| Маршрут | Назначение |
|---|---|
| `/app/catalog` | реестр; `?q=`/`?family=` отражают поиск/чип через `replace` |
| `/app/catalog/:productRef/:variantRef` | карточка товара; `?q=&family=` — только для возврата в отфильтрованный реестр |
| `/app/catalog?orderRef=<ord_…>` | legacy-режим, поведение не меняется |

Deep-link карточки работает на refresh: SPA-fallback уже используется `/app/orders/:orderRef`, сервер не меняется.

### 4.3 Компонентный контракт

```ts
<ProductDetails
  mode="inline" | "full"
  product={CatalogProductSummary}
  onAddToOrder={() => void}
  onOpenCard?={() => void}   // только inline
/>
```

`ProductDetails` не ходит в сеть, не знает о Router/Query и не считает деньги. Кнопка «Добавить в новый заказ» рендерится только при `availability === "Available" && mappingAvailable`; в реестре помол не выбирается.

### 4.4 Точки отказа

- Пустой `displayName` невозможен по схеме; `categoryName` может отсутствовать → «Без категории».
- `prices` может отсутствовать → «Цена по запросу» (в колонках — «—»).
- `grindOptions` пуст / `grindOptionCount=0` → «Не указаны»; раскрытие/карточка показывает «Поставщик не передал варианты помола.».
- `supplierPromotions` пуст → «—»; иначе `Скидка 35%` / `Скидка 35 / 10%`.

## 5. Поведение интерфейса (что именно строим)

### 5.1 Hero и сводка

`PageHeader` (существующий проект-компонент #419): `eyebrow="Каталог / 02"`, `title="Товары"`, `description="Варианты, цены и доступность."`, `summary` — два `page-summary-metric`: «Вариантов» = сумма `countsByAvailability`, «Доступно» = `countsByAvailability.Available`. Без `includeCounts` fallback — по загруженным строкам (деградация, не приёмка).

### 5.2 Toolbar

- `<label>` с иконкой поиска, `input aria-label="Название или категория"`, `data-registry-search="true"`, placeholder «Название или категория», visual hint «Ctrl K».
- Чипы «Все/Кофе/Чай» — `<button aria-pressed>`; «Все» → `family=undefined`, «Кофе» → `family=coffee`, «Чай» → `family=tea`.
- Debounce 300 ms; `q.length===1` — подсказка «Введите не менее двух символов.», запрос не идёт.
- Контролов доступности/скидки нет. Плотность — глобальный контрол оболочки (`data-density`), второй не добавляем (решение владельца D5; зафиксировать как отклонение для #425).

### 5.3 Таблица

8 колонок ровно как 4.7: `Товар`, `Доступность`, `Фасовка`, `Закупка` (right), `Продажа` (right), `Варианты помола`, `Связь AROMA / скидка`, пустая под chevron.

- Товар: `displayName` + `sub` `${categoryName ?? "Без категории"} · ${productRef}`.
- Доступность: `Available→Доступен`, `Unavailable→Недоступен`, `Stopped→Остановлен`; статус-точка + текст (не только цвет).
- Фасовка: `unit` → «грамм/килограмм/штука» (подтверждённое отклонение: в контракте нет веса упаковки).
- Закупка/Продажа: `formatMoney(prices.*UnitMinor, prices.currency)` или «—».
- Варианты помола: `N вариант/варианта/вариантов` + preview первых двух `displayName` через « · » + ` · +N`; 0 → «Не указаны».
- Связь AROMA: «Есть привязка»/«Нет привязки» + `sub` со скидками.
- Строка `tr` кликабельна, `tabIndex=0`, `aria-expanded`, Enter/Space; одновременно раскрыта одна строка. Раскрытие — `<tr><td colSpan={8} class="catalog-detail-cell">` c `ProductDetails mode="inline"` и кнопкой «Карточка».
- Клик по «Карточка» → `/app/catalog/:refs?q=…&family=…`.
- Footer: `${items.length} вариантов · демоданные` / «Все изменения локальные»; при `truncated` — «Показаны первые 500 · демоданные».
- Empty: «Товары не найдены»; Loading — «Загружаем каталог»; Error — `ProblemAlert` + retry.
- Таблица в `.catalog-table-scroll` с `overflow:auto`; страница горизонтально не скроллится.

### 5.4 Карточка

- Back-link «Вернуться к списку» → `/app/catalog` (+ `q`/`family`, если были).
- `PageHeader` eyebrow `Карточка / ${productRef}`, title `displayName`, description `${categoryName} · ${unit}`.
- `.catalog-canvas` → `.catalog-detail-wrap` → `ProductDetails mode="full"` (без кнопки «Карточка»).
- Данные: `useCatalogRegistry({q:"", family:undefined})` и точный поиск по `productRef+variantRef`; при загрузке — Loading, при отсутствии после полного обхода — «Карточка недоступна» + ссылка в каталог, при ошибке — `ProblemAlert`.
- Почему не #429: в ответе нет имени/цены/фасовки/привязки; склеивать два owner-ответа в браузере ADR-0029 запрещает.

### 5.5 «Добавить в новый заказ» (a3)

`navigate(`/app/orders/new?productRef=${encodeURIComponent(productRef)}&variantRef=${encodeURIComponent(variantRef)}`, { state: { selectedProduct: product } })`. Конструктор #419 сам выбирает первый помол и даёт сменить его в строке; `sourceGrindKeyHash` в реестре не формируется. Кнопка только для `Available && mappingAvailable`.

## 6. Отказы, повторные попытки, идемпотентность, откат

- Все операции — `GET`, идемпотентны по природе; mutation/quote/PUT в реестре и карточке нет.
- Обход курсора: ошибка любой страницы валит весь query → `ProblemAlert` с retry; retry начинает с первой страницы (частичный результат не показываем как полный).
- Отмена: `AbortSignal` TanStack в каждый `api.searchCatalog`; смена `q/family` отменяет прежний обход.
- 401 — существующий `SessionBoundary`; 403 — прежняя ошибка сохраняется, кеш не показывается; 503 — retry.
- Откат релиза: вернуть предыдущий web-бандл; серверный #430 additive и остаётся. Данные не мигрируются.
- Rollback кода: revert коммитов #421; legacy-режим не затронут, поэтому `/app/catalog?orderRef=` продолжит работать и на старом, и на новом бандле.

## 7. Конкурентность и согласованность

- Запись отсутствует; гонок за данные нет.
- Несколько параллельных обходов (реестр + карточка) дедуплицируются TanStack Query по ключам; карточка с теми же фильтрами делит кеш с реестром.
- Ответы разных `q` не смешиваются: `q/family` входят в query key; устаревшие ответы отменяются.
- Порядок строк — серверный (`snapshotRevision` + cursor); клиент не сортирует и не склеивает страницы вне порядка курсора.
- `snapshotRevision` не используется для инвалидации вручную; realtime-инвалидация каталога не входит в p3.

## 8. Производительность и ёмкость

- Ожидаемый объём: демо — 6 строк; расчётный предел реестра — 500 строк (10×50). Для типичного каталога это 1 запрос; поиск/чип — 1–2 запроса после debounce.
- Холодный deep-link карточки — до 10 последовательных GET; при 500 строках и локальном API это сотни миллисекунд, но это худший случай. Если бизнес ожидает >500 товаров, нужен точный серверный фильтр по refs (follow-up, не в p3).
- Рендер: статическая таблица ≤500 строк без виртуализации — как 4.7; никаких N+1 и клиентских join.
- Серверная стоимость `includeCounts` — ответственность #430 (counts по фильтрованному набору, тот же снимок); клиент лишь передаёт флаг.
- Никаких новых QPS-нагрузок на запись; чтение идёт через существующий edge/api-public.

## 9. Совместимость и постепенное включение

- Legacy `?orderRef=` сохраняется полностью, включая quote/PUT, количества, помолы, 403/409/503 и тексты; старые тесты не переписываются.
- `/app/catalog` без `orderRef` меняет вид осознанно (продуктовое решение): старый карточный список удаляется, не сосуществует.
- Флага нет: изменение UI неделимо; выкладка — обычный релиз web.
- Порядок выкладки: сначала серверный #430 (`includeCounts`), затем web. Если web уедет раньше, `countsByAvailability` отсутствует — UI деградирует на счётчики загруженной страницы; приёмка a2 в этом состоянии не подписывается.
- 375×812 вне объёма (p3 a4, решение владельца 05.12); мобильная вёрстка не регрессирует, но и не проверяется этой карточкой.

## 10. Альтернативы и компромиссы

| Вариант | Плюсы | Минусы | Решение |
|---|---|---|---|
| **A. Реестр на `search` + карточка из полного курсорного обхода; legacy сохранить** | без изменения контракта; typed response; counts по всему набору; минимум риска для #423/#424 | карточка deep-link до 500 строк; нет точного чтения по ref | **выбран** |
| B. Расширить client-v1 точным фильтром `productRef/variantRef` (или добавить поля в #429) | идеальный deep-link, 1 запрос | изменение контракта вне p3, новый срез #423, задержка; #429 не содержит цен/имени | отклонён для этой карточки; кандидат в follow-up |
| C. Считать counts на клиенте по загруженным страницам | нет зависимости от #430 | нарушает a2 («typed server response»), врёт за пределами страницы | отклонён |
| D. Курсорная пагинация с кнопкой «Следующая страница» | просто | в 4.7 нет пагинации; ломает one-to-one | отклонён |
| E. Слить legacy `?orderRef=` с реестром в один экран | меньше кода | ломает AROMA-потоки и legacy-тесты; другой экран по смыслу | отклонён |

## 11. Порядок реализации (для разработчика)

**Шаг 0 — предусловие.** Убедиться, что #430 влит в `develop`; `git rebase origin/develop`; `pnpm contracts:generate` (штатно) и проверить `grindOptionCount`/`countsByAvailability` в `packages/generated/client-v1/src/types.gen.ts` и runtime-схеме. Если #430 не влит — карточку не двигать в разработку, зафиксировать блок.

**Шаг 1 — вынести legacy.** Механически перенести текущую ветку `orderRef` из `CatalogPage.tsx` в `CatalogOrderModePage.tsx`; `CatalogPage` оставить только выбор режима. Проверка: `pnpm test:web-operator` (все `?orderRef=` сценарии зелёные, diff разметки отсутствует).

**Шаг 2 — API/hooks.** `client.searchCatalog(input, signal)` с объектом; `query-keys.catalogRegistry`; `useCatalogRegistry` (цикл до 10 страниц, `includeCounts`, `limit=50`, abort, 403-правило); `useCatalogProductRow`. `useCatalogSearch` не меняет внешний API. Проверка: `pnpm typecheck`, `pnpm test:web-queries`, ручной network-лог (includeCounts=true, limit=50).

**Шаг 3 — чистые подписи + ProductDetails + CSS.** `product-view.ts` (плюрализация, unit, availability, promotion, grind summary), `ProductDetails.tsx`, scoped-стили по §12. Проверка: новый `catalog-view.test.ts`; визуальная проверка на моках.

**Шаг 4 — реестр.** Hero/summary, toolbar, таблица, раскрытие, footer, empty/loading/error; URL `q/family`; обновить не-order тесты `operator-flow`. Проверка: `WEB_TEST_GROUP=catalog`-сценарии + 800/1440 скриншоты.

**Шаг 5 — карточка.** Маршрут в `App.tsx`, `ProductCardPage`, back-link, deep-link fallback; обновить `routeSemantics`. Проверка: прямой заход и reload на `/app/catalog/prd_…/var_…`.

**Шаг 6 — a3.** Убедиться, что кнопка передаёт refs и конструктор открывает строку с первым помолом; добавить/поправить e2e `newOrderComposer`. Проверка: `pnpm test:web-operator`.

**Шаг 7 — гейты.** `pnpm test:web-operator`, `pnpm test:web-foundation`, `pnpm test:web-queries`, `pnpm test:web-bundle`, `pnpm web:build`, `pnpm typecheck`; скриншоты 1440×900 и 800×900; записать `studio_task_coding` и артефакты. `pnpm check` на хосте может быть красным только по Node-pin — фиксировать точную причину, не выдавать за зелёный.

## 12. Стили: соответствие 4.7

Новые scoped-классы повторяют значения 4.7 (полный набор — в эталоне; ключевое):

| 4.7 | Новый класс | Ключевые значения |
|---|---|---|
| `.canvas` | `.catalog-canvas` | border `#ffffff20`, radius 26px, gradient, `min-width:0`, `overflow:hidden` |
| `.toolbar` | `.catalog-toolbar` | flex, gap 16, padding 15px 24px, border-bottom, wrap |
| `.search` | `.catalog-search` | flex, gap 9, flex:1, muted, `Ctrl K` hint |
| `.filters/.filter` | `.catalog-filters/.catalog-filter` | pills, padding 7px 10px, radius 100px, active `#ffffff13` |
| `.table-scroll` | `.catalog-table-scroll` | `overflow:auto` |
| `table.entity-registry` | `table.catalog-registry` | `min-width:1120px`, font 13, `table-layout:auto` |
| `th/td` | `.catalog-registry th/td` | th sticky `#202b40f5`, padding 9px 10px; td padding 6px 10px, height 43px, nowrap |
| `.detail-cell` | `.catalog-detail-cell` | `padding:0`, height auto, white-space normal |
| `.inline-detail` | `.catalog-inline` | padding 20px 24px 24px, gradient, border-bottom |
| `.foot` | `.catalog-foot` | padding 14px 24px, border-top, flex space-between, 11px |
| `.product-detail-v47` | `.product-detail` | grid `minmax(0,1fr) minmax(200px,240px)`, gap 22, align-start |
| `.product-pricing` | `.product-pricing` | border-left, padding-left 18 |
| `.grind-grid` | `.grind-grid` | `repeat(auto-fill,minmax(min(100%,150px),1fr))`, gap 6px 8px |
| `.grind-grid li` | same | min-height 31px, padding 5px 9px, radius 7, 12px |
| `.detail-wrap` | `.catalog-detail-wrap` | padding 26px 32px |

Адаптация: `@media (max-width: 850px)` — `.product-detail{grid-template-columns:1fr}`, `.product-pricing{border-left:0;border-top:1px solid var(--edge);padding:12px 0 0}`; `@media (max-width: 760px)` — `.catalog-detail-wrap{padding:18px}`, `.catalog-inline{padding:10px 14px 12px}`. На 800px страница не должна иметь горизонтальный скролл: скролл только внутри `.catalog-table-scroll`; проверить `document.documentElement.scrollWidth <= innerWidth`.

Плотность: `[data-density="tight"] .catalog-registry td { height:34px; padding-block:3px }`, `th{padding-block:6px}`, sub 10px — по 4.7.

**Проверка эталона (Playwright, 2026-12-06, `docs/frontend/design/evidence/probe-4.7.mjs`):**

| Ширина | `documentElement.scrollWidth` | `.table-scroll` client/scroll | Раскрытие | Карточка |
|---|---|---|---|---|
| 1440×900 | 1440 (нет скролла страницы) | 1390 / 1390 | `ul[aria-label="Доступные варианты помола"]`, 10 `li`, 0 `<select>`; grid `1100px 240px` | 10 `li`, заголовок «Параметры варианта», «Вернуться к списку» |
| 800×900 | 800 (нет скролла страницы) | 766 / 811 (скролл внутри) | 10 `li`, 0 `<select>`; grid одна колонка `782px` | 10 `li`, скролла страницы нет |

Скриншоты: `docs/frontend/design/evidence/ref47-1440-expanded.png`, `ref47-1440-card.png`, `ref47-800-expanded.png`, `ref47-800-card.png`. То есть решение «table-scroll + min-width + detail в одну колонку ≤850» воспроизводит поведение эталона: страница не расширяется, скролл остаётся внутри таблицы.

## 13. Тестирование: критерий → уровень

| Критерий p3 | Unit | Integration | E2E |
|---|---|---|---|
| a1 счётчик + 2 названия + `+N`; раскрытие и карточка — все названия сеткой | `catalog-view.test.ts`: плюрализация, preview, overflow | н/п: чистая проекция ответа | `operator-flow`: 10 помолов P-01 в раскрытии и карточке, `ul[aria-label]`, все имена, отсутствие `<select>` помола |
| a2 поиск/чипы/плотность/колонки/цены из typed response | запрос-параметры (includeCounts/limit/family) | н/п: серверный контракт #430 проверен своими live-кейсами; в `local-preview` HTTP-кейс дал бы SPA-fallback | `operator-flow`: сеть `includeCounts=true&limit=50`, без `availability`; заголовки 8 колонок; цены из фикстуры; переключение плотности |
| a3 «Добавить» передаёт product+variant, открывает #419 | н/п | н/п | `operator-flow`: URL `/app/orders/new?productRef&variantRef`, строка конструктора, первый помол выбран; кнопка отсутствует у недоступного |
| a4 1440×900 и 800×900; 375 вне объёма; команды зелёные | — | — | `operator-flow`/`ui-foundation` на 1440 и 800; `pnpm test:web-operator`, `test:web-bundle`; скриншоты |
| legacy `?orderRef=` не сломан | — | — | существующие сценарии без изменений |

Команды этапа реализации: `pnpm install` (worktree), `pnpm test:web-operator`, `pnpm test:web-foundation`, `pnpm test:web-queries`, `pnpm test:web-bundle`, `pnpm web:build`, `pnpm typecheck`. Для 800/1440 — скриншоты в артефакт.

Обновляемые тесты: `routeSemantics` (heading «Товары»), `newOrderComposer` (добавление из раскрытия реестра, mappedOnly отсутствует), не-order сценарии ~4035–4230 (авто-обход курсора, `limit=50`, `includeCounts=true`, без `availability`, без «Следующая страница»). Legacy-сценарии — не трогать.

## 14. Риски и подтверждения

1. **#430 не влит** — жёсткое предусловие; иначе a2 не выполнить. Владелец: продукт/разработчик #430.
2. **Каталог >500 строк** — карточка deep-link и footer могут не найти товар. Нужен ответ бизнеса о ёмкости; иначе follow-up с точным фильтром.
3. **«Фасовка = unit»** и **плотность в оболочке, не в toolbar** — подтверждённые отклонения для #425 (D5/D12, §0).
4. **800×900**: точная геометрия зависит от шрифтов/скроллбаров; скриншот-проверка обязательна, при расхождении — правка CSS без изменения контракта.
5. **Старые тесты каталога** зашиты на карточный список/курсор; обновление неизбежно, но legacy-only сценарии должны остаться нетронутыми — иначе потеряем регрессию AROMA.
6. **Порядок выкладки** server→web; обратный порядок даёт деградацию счётчиков, но не падение.
7. **Пустые цены/категория** в тестовых данных — UI обязан показывать «Цена по запросу»/«Без категории», иначе e2e упадёт на фикстуре.
8. Feishu-архивация недоступна (`lark-cli ENOENT`) — артефакт живёт в Studio.

## 15. Открытые вопросы продукта — решения архитектора

| Вопрос | Решение |
|---|---|
| Маршрут/источник карточки при deep-link | `/app/catalog/:productRef/:variantRef`; источник — полный обход `search` (includeCounts), без нового endpoint |
| `nextCursor` без контрола | авто-обход до 10 страниц × 50, footer фиксирует усечение; контрола нет (4.7) |
| Геометрия 800×900 | table-scroll + `min-width:1120px`, canvas `overflow:hidden`, detail в одну колонку ≤850; страница без горизонтального скролла |
| Legacy `?orderRef=` | сохранить без изменений, вынести в отдельный компонент |
| Порядок merge | #430 → регенерация `types.gen.ts` → rebase #421 → реализация/приёмка |

## 16. Definition of done

- Реестр и карточка соответствуют §5, legacy не изменён.
- a1–a4 подтверждены тестами из §13 на 1440×900 и 800×900; 375 не проверяется.
- `test:web-operator`, `test:web-foundation`, `test:web-queries`, `test:web-bundle`, `web:build`, `typecheck` — зелёные (кроме известного env-гейта Node pin у `pnpm check`, который фиксируется отдельно).
- Артефакты: дизайн (этот документ), отчёт реализации, скриншоты, результаты команд; handoff заполнен.
