# P2 Invoices: каркас `invoices-service`, миграции, Inbox/Outbox, compose

**Карточка:** `t-89143c0e` (REQ-2026-002-02)
**Требование:** REQ-2026-002 (W2 Invoices)
**Автор:** архитектор
**Статус:** ред. 4 — a1 доказан живым `--invoices-proof`; ожидает финального ревью/приёмки p2
**Дата:** 2026-12-07
**Границы:** p2 реализует HTTP-скелет `invoices-service`, миграции 0001–0003, W2-конфигурацию/compose и smoke-proof a1; бизнес-команды, manifest/allocations/review и публикация события — p3–p6.
**Ревизия 3:** закрыты два блокера ревью `c-97678f`: (1) `config/service-catalog.json` и `config/database-ownership.json` не меняются вообще, W2-инвентарь перенесён в `platform/wave-2-runtime-profile.json` + `config/database-role-map.json`; (2) добавлен явный grant-контур `USAGE ON SCHEMA invoices` и табличные права с проверкой под `coffee_invoices_api_rw`. Также унифицирован partial unique, добавлены assumption `#77`, снимок чужих схем и негативный контроль e2e health.

**Ревизия 4:** a1 доказан живым прогоном `--invoices-proof` (project `invoices-a1-proof6`, exit 0, `dbIntegrationProof:true`, `gracefulShutdown:true`): compose-профиль `wave-2`, PostgreSQL, миграции 0001–0003, runtime-роль `coffee_invoices_api_rw`, `/health/live`+`/health/ready` 200 и негативный контроль «Postgres остановлен → ready ≠ 200». Для этого добавлен scoped secret contour `postgres.invoices`/`security.serviceTransportKeys.invoices-service`: аддитивные **необязательные** ключи launch secret schema (без изменения `required` и launch SOPS), отдельный scoped-файл `invoices-service.yaml` в tmpfs, provider читает его штатным `startConfiguredRuntime`; Dockerfile копирует W2-профиль и W2-политику, permission-audit знает W2-политику.

## 0. Решения по Q1–Q4

| Вопрос                | Решение                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Почему                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1 — слой authority   | Вариант **(a)** с digest-safe размещением: отдельный W2-authority (`platform/wave-2-runtime-profile.json` + `platform/wave-2-connectivity-policy.json` + схемы + `scripts/check-wave-2-topology.mjs`). Launch-профиль 15 runtime / 5 owner DB, его count/digest и `launch-v1-connectivity-policy.json` не трогаем. **`config/service-catalog.json` и `config/database-ownership.json` не меняются побайтово**; W2 runtime/DB инвентарь живёт в W2-профиле и `config/database-role-map.json`.                                                                                                                                                                        | `docs/wave-2/02_RUNTIME_TOPOLOGY.md:14` прямо запрещает расширять launch-набор до accepted #13; `:175` относит создание W2-профиля и `apps/*/migrations` к #77. ADR-0030 `:23-25` говорит, что #71 не расширяет действующую конфигурацию, а #77 делает core materialization по handoff #76. Вариант (b) — это работа #77, а не p2. `scripts/check-service-catalog.mjs:349` и `scripts/check-database-ownership.mjs:176` хешируют весь документ, поэтому любые `wave2*` ключи в этих двух манифестах ломали бы launch digest; ред. 3 их исключает. |
| Q2 — границы p2       | Только `apps/invoices-service` (HTTP-скелет + health + composition stores), миграции `apps/invoices-service/migrations/0001–0003`, live-тесты stores и schema, W2-конфигурация и compose-профиль. Бизнес-команды, manifest, allocations, header observations, review-логика, публикация события и Orders-проекция — p3–p6.                                                                                                                                                                                                                                                                                                                                          | p2 — «скелет, миграции, Inbox/Outbox, compose». Владелец схемы должен быть создан один раз, иначе p3/p5 будут переписывать финансовую схему. Worker-роли (`invoices-command-handler`, `invoice-intake`, `invoice-document-worker`) — отдельные процессы по ADR-0030, их время — p3–p6.                                                                                                                                                                                                                                                            |
| Q3 — W2-файлы и чекер | Новые: `platform/wave-2-runtime-profile.json`, `platform/wave-2-connectivity-policy.json`, две `.schema.json`, `scripts/check-wave-2-topology.mjs`. Аддитивно меняются: `config/platform.yaml`, `config/platform.schema.json`, `config/database-role-map.json` (+ схема), `config/permissions/invoices-service.json`, `compose.yaml`, `scripts/config-lib.mjs`, пакеты `platform-config`/`platform-runtime`/`platform-database`, тесты инвентарей. **Не меняются:** `config/service-catalog.{json,schema.json}`, `config/database-ownership.{json,schema.json}`. Проверка: `pnpm config:check` + `pnpm config:wave2:check` (новый скрипт) + compose-proof + health. | Без записи в `config/platform.yaml`/`compose.yaml` критерий a1 («поднимается в compose и проходит health») невыполним. W2-профиль и role map дают authority для runtime/DB без изменения двух хешируемых launch-манифестов; иначе `pnpm check` гарантированно краснеет на `CATALOG_DIGEST`/`OWNERSHIP_DIGEST`.                                                                                                                                                                                                                                    |
| Q4 — критерий health  | Для приёмки a1 нужны **два уровня**: (1) unit/integration `startRuntime` + fake DB readiness: `/health/live` 200 всегда, `/health/ready` 200 при живой DB и 503 при недоступной; (2) реальный `docker compose --profile wave-2` с Postgres, применёнными миграциями и scoped secrets: оба endpoint 200, плюс **негативный контроль** — остановка Postgres даёт `/health/ready` ≠ 200/`unhealthy`, и compose-proof падает. Промежуточный «health на фейковом probe» недостаточен для a1.                                                                                                                                                                             | `/health/ready` в `packages/platform-runtime/src/index.ts:1090-1130` зависит от `phase`, `server.listening`, `requiredDependencies` и результата DB-probe. Фейковый probe проверяет только wiring; реальный compose проверяет конфиг, секреты, миграции, гранты и сеть; негатив доказывает, что зелёный e2e не вакуумный.                                                                                                                                                                                                                         |

## 1. Текущее состояние и границы изменений

### 1.1. Что уже есть

- p1 влит merge-коммитом `a081fed`; в worktree после `git merge --ff-only origin/develop` HEAD `cc5a07a`. p1 принёс только `contracts/schemas/**`, `contracts/message-schema-registry.yml`, `contracts/openapi/internal-v1.yaml`, generated-пакет и контрактные тесты. `config/**`, `compose.yaml` и `apps/invoices-service` в p1 не менялись.
- `apps/invoices-service` в `origin/develop` отсутствует. Ветка карточки создана от `54de073`; после ff-обновления она содержит p1.
- Launch-набор заморожен: `platform/launch-v1-runtime-profile.json` содержит `exactDeployableRuntimeCount: 15` и ровно 15 записей; `config/database-ownership.json` — 5 БД и 15 runtime claims. Это проверяется жёстко: `scripts/check-database-ownership.mjs:63-66`, `:176`, `scripts/check-service-catalog.mjs:99-100`, `:349`, `:354`, `scripts/config-lib.mjs:686`, `:710-719`.
- `docs/wave-2/02_RUNTIME_TOPOLOGY.md:34-37` уже описывает целевые роли `invoices-service`, `invoices-command-handler`, `invoice-intake`, `invoice-document-worker` и их DB-роли; `:49` — 19 новых ролей, 3 новые owner DB; `:53` — health для `invoices-service` = owner DB + authorized internal API; `:115` — миграции отдельным bootstrap principal; `:128` — pool max 4; `:132` — `/health/live` без зависимостей, `/health/ready` false при потере обязательной DB/Kafka/storage/credential; `:173-175` — файловая карта #77, включая `platform/wave-2-runtime-profile.json`, `wave-2-connectivity-policy.json`, `apps/invoices-service/migrations/`.
- ADR-0030 `:23-25` фиксирует, что launch-каталоги не расширяются до accepted #13, а #77 меняет config/DB migrations/Compose/permissions только по handoff #76. `:29-31` — новые owner DB `coffee_platform_invoices/payments/work_center`; Inbox, бизнес-запись и Outbox должны быть одной локальной транзакцией.

### 1.2. Границы p2

**Меняется:**

- `apps/invoices-service/**` — новый сервис: `package.json`, `tsconfig.json`, `src/main.ts`, `src/http/index.ts`, `src/infrastructure/database/stores.ts`, `src/infrastructure/telemetry/index.ts`.
- `apps/invoices-service/migrations/0001_invoices_schema.sql`, `0002_invoices_indexes.sql`, `0003_invoices_outbox_inbox.sql`.
- W2-конфигурация: новые `platform/wave-2-*`; аддитивные секции в `config/platform.yaml`, `config/platform.schema.json`, `config/database-role-map.json`, `config/database-role-map.schema.json`, `config/permissions/invoices-service.json`.
- `compose.yaml` — сервис `invoices-service` под `profiles: ["wave-2"]`, секрет `runtime-invoices-service`, сетевые подключения.
- `scripts/config-lib.mjs`, `scripts/check-wave-2-topology.mjs`, `tools/compose-smoke.mjs` (новый `--invoices-proof`), тесты `tests/config/**`, `tests/compose/topology.test.mjs`, `tests/invoices/**`.
- `packages/platform-config/src/index.ts`, `packages/platform-runtime/src/index.ts`, `packages/platform-database/src/index.ts` — отдельный `WAVE2_RUNTIME_NAMES`/`SERVICE_RUNTIME_NAMES`; launch-тип `RuntimeName` остаётся 14-элементным; `startConfiguredRuntime` для W2-имени выбирает W2-профиль вместо launch `database-ownership.json`.

**Явно не меняется:**

- `platform/launch-v1-runtime-profile.json`, `platform/launch-v1-connectivity-policy.json`, их схемы и digest'ы launch-каталога/ownership.
- `config/service-catalog.json`, `config/service-catalog.schema.json`, `config/database-ownership.json`, `config/database-ownership.schema.json` — побайтово не меняются; `CATALOG_DIGEST b0d011…` и `OWNERSHIP_DIGEST 4c2cc9…` остаются прежними.
- `config/service-interactions.json` (в p2 у Invoices нет ни одного разрешённого ребра).
- `contracts/**` p1, `docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md`, `docs/wave-2/02_RUNTIME_TOPOLOGY.md`, ADR-0030.
- Orders/Catalog/Customer/Pricing/Integration БД, роли и миграции.
- AROMA Gateway, api-public/api-internal маршруты (в p2 Invoices недоступен клиентам).
- Бизнес-логика p3–p6: manifest, allocations, header observations, review, ready-watermark, `GET /invoice-documents/{invoiceRef}`.

## 2. Authority: launch и W2 (Q1)

### 2.1. Почему не размораживаем launch

`docs/wave-2/02_RUNTIME_TOPOLOGY.md:14`:

> До accepted #13 сохранены 15 launch runtime, 5 owner DB и их точные контракты; rollout новых ролей заблокирован.

Полный объём #77 (не p2) по `docs/wave-2/02_RUNTIME_TOPOLOGY.md:175` включает:

- расширение `config/platform.yaml`, `platform.schema.json`, `service-catalog.json`, `service-interactions.json`, `database-ownership.json`, `database-role-map.json`;
- создание `platform/wave-2-runtime-profile.json` + схемы и `platform/wave-2-connectivity-policy.json` + схемы, **не переписывая** launch-профиль и launch-политику;
- `apps/invoices-service/migrations/`, гранты, compose и permissions.

Поэтому p2 не имеет права:

- поставить `invoices-service` в launch-профиль (15 → 16);
- поставить `coffee_platform_invoices` в `databases[]` launch-ownership (5 → 6);
- добавить claim в `runtimeClaims[]` launch (15 → 16);
- изменить `exactRuntimeCount`/digest launch-каталога и interactions.

Любое из этих действий — содержание #77, а не отдельной p2-карточки, и оно требует отдельного handoff #76 → #77.

### 2.2. Новый W2-authority

Создаются четыре файла:

1. `platform/wave-2-runtime-profile.json`
2. `platform/wave-2-runtime-profile.schema.json`
3. `platform/wave-2-connectivity-policy.json`
4. `platform/wave-2-connectivity-policy.schema.json`

Профиль p2 (сокращённо; полный список полей — в схеме):

```json
{
  "$schema": "./wave-2-runtime-profile.schema.json",
  "schemaVersion": 1,
  "authority": {
    "adr": "docs/adr/ADR-0030-wave2-runtime-topology.md",
    "topology": "docs/wave-2/02_RUNTIME_TOPOLOGY.md",
    "contracts": "docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md",
    "launchProfile": "platform/launch-v1-runtime-profile.json"
  },
  "activation": "wave-2",
  "composeProfile": "wave-2",
  "exactDeployableRuntimeCount": 1,
  "runtimes": [
    {
      "name": "invoices-service",
      "owner": "invoices",
      "transportMode": "mtls",
      "networkZone": "internal-api",
      "database": {
        "name": "coffee_platform_invoices",
        "owner": "invoices",
        "migratorRole": "coffee_invoices_migrator",
        "migrationPath": "apps/invoices-service/migrations",
        "role": "coffee_invoices_api_rw",
        "secretRef": "postgres.invoices"
      },
      "httpSurfaces": ["internal-v1-owner"],
      "secretRefs": [
        "postgres.invoices",
        "security.serviceTransportKeys.invoices-service",
        "telemetry.exporterToken"
      ],
      "state": "skeleton"
    }
  ]
}
```

Политика p2 — default deny, без бизнес-рёбер:

```json
{
  "$schema": "./wave-2-connectivity-policy.schema.json",
  "schemaVersion": 1,
  "authority": {
    "runtimeProfile": "platform/wave-2-runtime-profile.json",
    "topology": "docs/wave-2/02_RUNTIME_TOPOLOGY.md"
  },
  "activation": "wave-2",
  "defaultPolicy": "deny",
  "allowedServices": [
    {
      "runtime": "invoices-service",
      "networks": [
        "coffee_internal_api",
        "coffee_postgres_data"
      ],
      "database": {
        "name": "coffee_platform_invoices",
        "role": "coffee_invoices_api_rw"
      },
      "databaseEdgesAcrossOwnersAllowed": false
    }
  ],
  "interactions": []
}
```

`invoices-service` в p2 не имеет public/edge маршрута; `httpSurfaces` содержит только `internal-v1-owner`, но бизнес-операций ещё нет. В p3, когда появятся consumer/handlers, W2-политика и `config/service-interactions.json` расширяются отдельной карточкой.

### 2.3. Digest-safe размещение W2-инвентаря

Launch-файлы и их digest не трогаем; **два хешируемых манифеста не меняются вообще**:

- `config/service-catalog.json` и `config/service-catalog.schema.json` — побайтово прежние; `CATALOG_DIGEST`/`INTERACTIONS_DIGEST` не пересчитываются.
- `config/database-ownership.json` и `config/database-ownership.schema.json` — побайтово прежние; `OWNERSHIP_DIGEST` не пересчитывается.
- Поэтому `scripts/check-service-catalog.mjs:349` и `scripts/check-database-ownership.mjs:176` видят те же байты и остаются зелёными; «digest по проекции» не нужен, потому что в этих файлах нет W2-ключей. Negative fixture для digest допустима только на временной копии манифеста: реальные файлы в рабочем дереве не меняются.

W2-инвентарь живёт в отдельных файлах:

| Файл                                       | Добавляется                                                                                            | Launch-проекция                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `platform/wave-2-runtime-profile.json`     | runtime `invoices-service` + `database` claim (`name/owner/migratorRole/migrationPath/role/secretRef`) | launch-профиль не меняется                                        |
| `config/platform.yaml`                     | `services.invoices-service`                                                                            | `services` launch-набор остаётся 14; W2-ключ проверяется отдельно |
| `config/platform.schema.json`              | `properties.services.invoices-service` (не в `required`)                                               | `required` остаётся 14 launch-имён                                |
| `config/database-role-map.json`            | `wave2Databases: [invoices]`                                                                           | `databases` остаётся 5                                            |
| `config/database-role-map.schema.json`     | свойство `wave2Databases`, отдельный `$defs.wave2Database`                                             | `databases` min/max 5                                             |
| `compose.yaml`                             | `invoices-service` с `profiles: ["wave-2"]`                                                            | launch-сервисы не меняются                                        |
| `config/permissions/invoices-service.json` | новый файл                                                                                             | launch permissions не меняются                                    |

`config/service-catalog.json` не получает W2-записи; отсутствие `invoices-service` в каталоге — ожидаемое состояние, а не пропуск. Секреты/владелец W2-сервиса сверяются чекером напрямую с `platform/wave-2-runtime-profile.json` и `config/platform.yaml`.

### 2.4. Что именно проверяет W2-чекер

`scripts/check-wave-2-topology.mjs` (новый) должен:

1. Прочитать и провалидировать W2-профиль/политику по их схемам.
2. Проверить `exactDeployableRuntimeCount: 1` и ровно одну запись `invoices-service`; имена W2 и launch не пересекаются.
3. Проверить, что W2-запись есть ровно в одном месте каждого W2-файла: `platform/wave-2-runtime-profile.json`, `services.invoices-service`, `wave2Databases` role map, `config/permissions/invoices-service.json`, `compose.services.invoices-service`.
4. Сверить `sourceRoot = apps/invoices-service`, `database.name`, `database.role`, `database.migratorRole`, `database.migrationPath` и `secretRef` с профилем/`platform.yaml`/role map.
5. Проверить, что в `config/service-catalog.json` и `config/database-ownership.json` **нет** `invoices-service`/`coffee_platform_invoices`, и что `stable(catalog) === CATALOG_DIGEST`, `stable(ownership) === OWNERSHIP_DIGEST` (байты launch не изменились).
6. Проверить `compose.services.invoices-service.profiles` ровно `["wave-2"]`, отсутствие `ports`, сети ровно две (`coffee_internal_api`, `coffee_postgres_data`), `cpus`/`mem_limit` равны `runtimeContainerLimits`.
7. Проверить, что в W2-политике нет public/edge-ребра и что `interactions` пуст; любое ребро в p2 — fail.
8. Негативные фикстуры в `tests/config/fixtures/wave-2-negative/`: W2-профиль без role-map claim; `secretRef`/`role` mismatch; W2-сервис без `profiles`; W2-попытка появиться в launch `runtimes`/`databases`; добавление `wave2*` в **временную копию** `service-catalog.json`/`database-ownership.json` (digest mismatch). Реальные launch-манифесты не модифицируются. Каждая фикстура даёт exit code 1 и код ошибки.

## 3. Границы p2 (Q2)

### 3.1. Входит

- HTTP-скелет `invoices-service` (Fastify через `startConfiguredRuntime`), только `/health/live`, `/health/ready`, `/metrics`; никаких бизнес-маршрутов.
- Composition stores: `SqlInboxStore` и `SqlOutboxStore` из штатных пакетов `@coffee-platform/inbox`/`@coffee-platform/outbox` с `schema: "invoices"`, `consumerName: "invoices-command-handler"` для Inbox и `topics: ["coffee.invoices.events.v1"]`/`envelopeBytes: true` для Outbox.
- Миграции владельца `coffee_platform_invoices`: таблицы `invoices`, `invoice_headers`, `invoice_header_observations`, `allocations`, `revisions`, `review`, `inbox_messages`, `inbox_quarantine`, `outbox_messages`; индексы; guard-триггеры; `GRANT USAGE ON SCHEMA invoices` + явные табличные гранты роли `coffee_invoices_api_rw` (DELETE запрещён).
- W2-authority, аддитивная конфигурация, compose-профиль `wave-2`, локальный compose-proof и live-тесты stores/схемы.

### 3.2. Не входит

- `invoices-command-handler` (Kafka consumer `InvoiceMaterializationRequested.v1`), `invoice-intake`, `invoice-document-worker` — отдельные процессы по ADR-0030; их время — p3–p6.
- Manifest loading/validation, coverage/quantity checks, создание/восстановление ClientInvoice, allocations, header observations, review-логика, ready-watermark, `InvoiceOrderAllocationsChanged.v1`, `GET /invoice-documents/{invoiceRef}`.
- Orders-проекция, Kafka producers/consumers, `config/service-interactions.json`, api-public/api-internal маршруты, edge-gateway.
- Публикация события, backfill/replay, PDF/scanned proof, Payments/Pricing/UI.
- Создание кластерных ролей и БД в production: это #77; p2 только объявляет их в конфигурации и использует в локальном proof.

## 4. Модель данных и миграции

### 4.1. Схема и таблицы

Схема `invoices`, владелец `coffee_platform_invoices`. Идентификаторы соответствуют p1: `InvoiceRef` — `^inv_[0-9A-HJKMNP-TV-Z]{26}$`, `AllocationRef` — `^alc_[0-9A-HJKMNP-TV-Z]{26}$`, `AllocationStatus` — `Pending|Review|Applied`. Деньги — целые minor-единицы (`bigint`), quantity — целые milli-единицы (`bigint`), чтобы не использовать float.

**`invoices.invoice_headers`** — текущая identity заголовка:

```sql
CREATE TABLE invoices.invoice_headers (
  header_ref                text PRIMARY KEY,
  provider_account_scope    text NOT NULL,
  supplier_invoice_ref      text,
  identity_state            text NOT NULL CHECK (identity_state IN ('Stable', 'Unstable')),
  semantic_hash             char(64) NOT NULL CHECK (semantic_hash ~ '^[0-9a-f]{64}$'),
  state                     text NOT NULL DEFAULT 'Observed'
                              CHECK (state IN ('Observed', 'Linked', 'InWork', 'Review', 'Superseded')),
  invoice_ref               text,
  created_at                timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (identity_state <> 'Stable' OR supplier_invoice_ref IS NOT NULL)
);
```

Стабильная identity — `(provider_account_scope, supplier_invoice_ref)`; частичный уникальный индекс только для `identity_state = 'Stable'` и непустого `supplier_invoice_ref`. Нестабильный заголовок (нет `supplierInvoiceRef`) каждый раз создаёт отдельное наблюдение и review, автоматическая привязка запрещена (p4).

**`invoices.invoice_header_observations`** — append-only история наблюдений:

```sql
CREATE TABLE invoices.invoice_header_observations (
  observation_ref        text PRIMARY KEY,
  header_ref             text NOT NULL REFERENCES invoices.invoice_headers(header_ref),
  semantic_hash          char(64) NOT NULL CHECK (semantic_hash ~ '^[0-9a-f]{64}$'),
  payload               jsonb NOT NULL,
  payload_hash          char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  observed_at           timestamptz NOT NULL,
  received_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (header_ref, semantic_hash)
);
```

Повтор того же semantic hash — no-op (unique), другой hash — новая immutable observation + review (p4).

**`invoices.invoices`** — ClientInvoice:

```sql
CREATE TABLE invoices.invoices (
  invoice_ref       text PRIMARY KEY CHECK (invoice_ref ~ '^inv_[0-9A-HJKMNP-TV-Z]{26}$'),
  header_ref        text NOT NULL UNIQUE REFERENCES invoices.invoice_headers(header_ref),
  state             text NOT NULL DEFAULT 'Draft'
                      CHECK (state IN ('Draft', 'InWork', 'Allocated', 'Ready', 'Review', 'Void')),
  currency          char(3) NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  total_minor       bigint CHECK (total_minor IS NULL OR total_minor >= 0),
  allocated_minor   bigint NOT NULL DEFAULT 0 CHECK (allocated_minor >= 0),
  version           bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (total_minor IS NULL OR allocated_minor <= total_minor)
);
```

**`invoices.allocations`**:

```sql
CREATE TABLE invoices.allocations (
  allocation_ref             text PRIMARY KEY CHECK (allocation_ref ~ '^alc_[0-9A-HJKMNP-TV-Z]{26}$'),
  invoice_ref                text NOT NULL REFERENCES invoices.invoices(invoice_ref),
  order_ref                  text NOT NULL,
  order_item_ref             text NOT NULL,
  quantity_milli             bigint NOT NULL CHECK (quantity_milli > 0),
  supplier_unit_price_minor  bigint CHECK (supplier_unit_price_minor IS NULL OR supplier_unit_price_minor >= 0),
  allocated_minor            bigint,
  currency                   char(3) NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  allocation_status          text NOT NULL CHECK (allocation_status IN ('Pending', 'Review', 'Applied')),
  created_at                 timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at                 timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (invoice_ref, order_ref, order_item_ref),
  UNIQUE (invoice_ref, allocation_ref),
  CHECK (
    (allocation_status = 'Applied' AND allocated_minor IS NOT NULL AND allocated_minor >= 0)
    OR (allocation_status IN ('Pending', 'Review') AND allocated_minor IS NULL)
  )
);
```

«Распределение ожидается» — это `allocation_status = 'Pending'` и `allocated_minor IS NULL`, а не ноль (p5 a2). Для `Applied` `allocated_minor` считается как `supplier_unit_price_minor * quantity_milli / 1000` с целочисленным округлением; конкретное правило округления и проверка суммы — p5, в p2 фиксируются колонки и nullable-инвариант.

**`invoices.revisions`** — append-only ревизии ClientInvoice:

```sql
CREATE TABLE invoices.revisions (
  revision_ref    text PRIMARY KEY,
  invoice_ref     text NOT NULL REFERENCES invoices.invoices(invoice_ref),
  revision_no     bigint NOT NULL CHECK (revision_no > 0),
  semantic_hash   char(64) NOT NULL CHECK (semantic_hash ~ '^[0-9a-f]{64}$'),
  state           text NOT NULL DEFAULT 'Draft'
                    CHECK (state IN ('Draft', 'Published', 'Superseded')),
  payload        jsonb NOT NULL,
  payload_hash   char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (invoice_ref, revision_no),
  UNIQUE (invoice_ref, semantic_hash)
);
```

**`invoices.review`** — очередь review:

```sql
CREATE TABLE invoices.review (
  review_ref       text PRIMARY KEY,
  invoice_ref      text REFERENCES invoices.invoices(invoice_ref),
  header_ref       text REFERENCES invoices.invoice_headers(header_ref),
  allocation_ref   text REFERENCES invoices.allocations(allocation_ref),
  reason_code      text NOT NULL,
  state            text NOT NULL DEFAULT 'Open'
                     CHECK (state IN ('Open', 'Resolved', 'Dismissed')),
  detail          jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at     timestamptz,
  resolution      text,
  CHECK (num_nonnulls(invoice_ref, header_ref, allocation_ref) >= 1),
  CHECK ((state = 'Open' AND resolved_at IS NULL AND resolution IS NULL)
      OR (state <> 'Open' AND resolved_at IS NOT NULL AND resolution IS NOT NULL))
);
```

**`invoices.inbox_messages`, `invoices.inbox_quarantine`, `invoices.outbox_messages`** создаются по точному шаблону Orders:

- `apps/orders-service/migrations/0006_create_orders_outbox.sql` — колонки, `UNIQUE (aggregate_ref, aggregate_sequence)`, `UNIQUE (message_type, aggregate_ref, owner_version)`, CHECKs, `guard_outbox_update`.
- `apps/orders-service/migrations/0008_create_orders_inbox.sql` — `PK (consumer_name, message_id)`, `state`, envelope/hash, `outcome`/`result`, `guard_inbox_update`, append-only `inbox_quarantine`.

Для Invoices:

- `outbox_messages.topic` допускает `coffee.invoices.events.v1`; `aggregate_ref` = `invoice_ref`; `envelope_bytes` включён (`bytea` + `char(64)`).
- `inbox_messages.consumer_name` = `invoices-command-handler`; `message_type` = `InvoiceMaterializationRequested.v1`; `topic` = `coffee.invoices.commands.v1`.
- `inbox_quarantine` — append-only с PK `(consumer_name, topic, partition, offset)`.

### 4.2. Миграции и порядок

| Файл                                                               | Содержимое                                                                                                                                            | Кто выполняет              |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `apps/invoices-service/migrations/0001_invoices_schema.sql`        | `CREATE SCHEMA invoices`; таблицы, PK/FK/CHECK/UNIQUE (partial unique на header identity — **не здесь**, а в 0002)                                    | `coffee_invoices_migrator` |
| `apps/invoices-service/migrations/0002_invoices_indexes.sql`       | partial unique index на `invoice_headers` identity + индексы для p3–p6 запросов (см. 4.3)                                                             | `coffee_invoices_migrator` |
| `apps/invoices-service/migrations/0003_invoices_outbox_inbox.sql` | таблицы `inbox_messages`/`inbox_quarantine`/`outbox_messages` по шаблону orders 0006/0008, guard-триггеры Inbox/Outbox, `REVOKE ALL ... FROM PUBLIC`, `GRANT USAGE ON SCHEMA invoices`, табличные гранты роли `coffee_invoices_api_rw` | `coffee_invoices_migrator` |

Grant-контур `0003` — явный и минимальный (не «сплошной UPDATE»):

```sql
REVOKE ALL ON SCHEMA invoices FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA invoices FROM PUBLIC;
GRANT USAGE ON SCHEMA invoices TO coffee_invoices_api_rw;

-- read-write бизнес-таблицы
GRANT SELECT, INSERT, UPDATE ON
  invoices.invoices,
  invoices.invoice_headers,
  invoices.allocations,
  invoices.review
TO coffee_invoices_api_rw;

-- append-only: без UPDATE/DELETE
GRANT SELECT, INSERT ON
  invoices.invoice_header_observations,
  invoices.revisions,
  invoices.inbox_quarantine
TO coffee_invoices_api_rw;

-- delivery stores: UPDATE нужен для lease/state, DELETE запрещён
GRANT SELECT, INSERT, UPDATE ON
  invoices.inbox_messages,
  invoices.outbox_messages
TO coffee_invoices_api_rw;
```

`DELETE` не выдаётся ни на одну таблицу; `CREATE`/`ALTER`/`DROP` в схеме `invoices` остаются только у migrator. `0003` выполняется после `0001`/`0002`; если роли нет, миграция падает — это fail-closed, а не повод создавать роль в SQL.

Правила:

- миграции **не создают** кластерные роли и БД; роль и БД провижинятся #77 (production) или тестовой фикстурой (локально);
- приложение не выполняет DDL; `main.ts` не вызывает `applyMigrations`;
- порядок строго `0001 → 0002 → 0003`; `platform-migrations` проверяет checksum и не допускает пропусков;
- grant-тест подключается **как `coffee_invoices_api_rw`**, а не под migrator/owner: `has_schema_privilege(current_user,'invoices','USAGE')` = true, `SELECT/INSERT/UPDATE` разрешены, `DELETE` даёт `permission denied`; тот же тест сверяет снимок чужих схем до/после;
- откат в тестах — `DROP SCHEMA invoices CASCADE` на одноразовой БД; production-откат — остановка контейнера и отключение W2-профиля, схема не удаляется автоматически (финансовые данные сохраняются для p3–p6).

### 4.3. Индексы (0002)

- `invoice_headers (provider_account_scope, supplier_invoice_ref) WHERE supplier_invoice_ref IS NOT NULL AND identity_state = 'Stable'` — unique identity.
- `invoice_headers (state, updated_at)` — очередь «Счёт в работе»/review.
- `invoice_header_observations (header_ref, observed_at DESC)`.
- `allocations (invoice_ref)`, `allocations (order_ref, order_item_ref)`, `allocations (invoice_ref, allocation_status)`.
- `review (state, created_at)` — очередь review; `review (invoice_ref)`.
- `revisions (invoice_ref, revision_no DESC)`.
- `inbox_messages (state, lease_until) WHERE state = 'Processing'`; `outbox_messages (state, next_attempt_at) WHERE state IN ('Pending','Publishing')`; `outbox_messages (aggregate_ref, aggregate_sequence)`.
- `invoices (state, updated_at)`.

Партиционирование в p2 не вводится: объём пустой, а partition key ещё не измерен. Это осознанно отложено до p5/p6.

### 4.4. Совместимость и откат

- Старых данных нет: `coffee_platform_invoices` создаётся с нуля. Миграции не читают и не меняют чужие схемы; интеграционный тест снимает `information_schema.tables`/`columns` по всем не-`invoices` схемам до и после и требует равенства снимков.
- Имена таблиц/колонок фиксируются сейчас, чтобы p3 (manifest/materialization), p4 (headers/revisions), p5 (allocations/review), p6 (event/ready document) не делали `ALTER` финансовой схемы. Добавление новых nullable-колонок в p3–p6 допустимо, переименование/удаление — нет.
- Rollback: остановить `invoices-service`, отключить `--profile wave-2`; схема остаётся. Деструктивный `DROP` — только в одноразовой тестовой БД.

## 5. Контракты интерфейсов

### 5.1. HTTP p2

| Метод/путь                                          | Вход | Выход                                                            | Коды | Аутентификация                   |
| --------------------------------------------------- | ---- | ---------------------------------------------------------------- | ---- | -------------------------------- |
| `GET /health/live`                                  | —    | `{status: "live", runtime: "invoices-service"}`                  | 200  | private listener; mTLS transport |
| `GET /health/ready`                                 | —    | `{status: "ready", runtime: "invoices-service"}`                 | 200  | private listener; mTLS transport |
| `GET /health/ready` (DB недоступна/фаза не running) | —    | `{status: "not-ready"\|"stopping", runtime: "invoices-service"}` | 503  | private listener; mTLS transport |
| `GET /metrics`                                      | —    | Prometheus text                                                  | 200  | private listener; mTLS transport |

Бизнес-маршрутов в p2 нет. `GET /invoice-documents/{invoiceRef}` (p6), internal-v1 операции (p3) и event-контракты (p6) в p2 не регистрируются и в W2-профиле имеют пустые `incomingHttp`, `incomingEvents`, `outgoingHttp`, `outgoingEvents`, `schedules`, `contractPackages`.

### 5.2. Конфигурационный контракт

`config/platform.yaml` → `services.invoices-service`:

- `listen: { host: "0.0.0.0", port: 4105 }`;
- `deadlineMs: 2000`, `concurrency: 100`;
- `dbPool.max: 4` (W2 pool max по `docs/wave-2/02_RUNTIME_TOPOLOGY.md:128`; launch-бюджет не меняется), остальные таймауты — как у customer-service;
- `database: coffee_platform_invoices`;
- `kafka.producers: []`, `kafka.consumers: []`;
- `outbound: []`;
- `secretRefs`: `postgres.invoices`, `security.serviceTransportKeys.invoices-service`, `telemetry.exporterToken`;
- `permissions.manifest: config/permissions/invoices-service.json`;
- `net: ["coffee_postgres:5432"]`; `fsRead` — минимальный набор customer-service; `mutationCapability: false`.

`config/permissions/invoices-service.json`: `allowNet` только `coffee_postgres:5432`, `allowFsWrite: []`, `allowChildProcess: false`, `allowWorker: false`, `allowAddons: false`, `allowFfi: false`.

### 5.3. W2 authority, DB target и role map

W2 runtime/DB authority — только `platform/wave-2-runtime-profile.json`. `config/service-catalog.json` и `config/database-ownership.json` побайтово не меняются; их launch digest остаются `b0d011…`/`4c2cc9…`.

Фрагмент профиля с DB claim:

```json
{
  "name": "invoices-service",
  "owner": "invoices",
  "sourceRoot": "apps/invoices-service",
  "database": {
    "name": "coffee_platform_invoices",
    "owner": "invoices",
    "migratorRole": "coffee_invoices_migrator",
    "migrationPath": "apps/invoices-service/migrations",
    "role": "coffee_invoices_api_rw",
    "secretRef": "postgres.invoices"
  },
  "secretRefs": [
    "postgres.invoices",
    "security.serviceTransportKeys.invoices-service",
    "telemetry.exporterToken"
  ],
  "publicity": "private-owner-backend",
  "transportMode": "mtls"
}
```

`config/database-role-map.json` → `wave2Databases` (схема `invoices`, `migratorRole: coffee_invoices_migrator`, runtimeRole `invoices-service / coffee_invoices_api_rw`):

```json
"wave2Databases": [{
  "name": "coffee_platform_invoices",
  "schema": "invoices",
  "migratorRole": "coffee_invoices_migrator",
  "runtimeRoles": [{
    "runtime": "invoices-service",
    "role": "coffee_invoices_api_rw",
    "temporaryTables": true,
    "tables": {
      "invoices": ["SELECT", "INSERT", "UPDATE"],
      "invoice_headers": ["SELECT", "INSERT", "UPDATE"],
      "invoice_header_observations": ["SELECT", "INSERT"],
      "allocations": ["SELECT", "INSERT", "UPDATE"],
      "revisions": ["SELECT", "INSERT"],
      "review": ["SELECT", "INSERT", "UPDATE"],
      "inbox_messages": ["SELECT", "INSERT", "UPDATE"],
      "inbox_quarantine": ["SELECT", "INSERT"],
      "outbox_messages": ["SELECT", "INSERT", "UPDATE"]
    }
  }]
}]
```

`config/database-role-map.schema.json` расширяется свойством `wave2Databases`; launch `databases` остаётся min/max 5. `db-bootstrap` продолжает сверять launch-наборы `databases` role map и ownership, а W2-набор проверяет `check-wave-2-topology`.

**DB target для W2.** `startConfiguredRuntime` (`packages/platform-runtime/src/index.ts:1246-1317`) сейчас безусловно читает launch `database-ownership.json` и вызывает `deriveRuntimeDatabaseTarget`, который жёстко требует 5 launch DB. Для `invoices-service` это невозможно без разморозки launch. Поэтому p2 добавляет в `platform-config` функцию `deriveWave2DatabaseTarget(profile, runtime)` (проверяет DB claim, `role`, `secretRef`) и в `startConfiguredRuntime` выбирает её для имени из `WAVE2_RUNTIME_NAMES`; `createDatabase` принимает owner из `SERVICE_RUNTIME_NAMES` (14 launch + 1 W2). `platform-database` не получает W2-таблиц и не ходит в launch ownership. Это изменение — часть p2, а не #77; #77 позже заменит W2-профиль финальной формой.

## 6. Отказы, повторные попытки, транзакции

### 6.1. Startup и readiness

- Конфиг/секреты/БД — fail closed: `startConfiguredRuntime` бросает ошибку, процесс завершается; `/health/live` при этом недоступен, compose healthcheck не проходит.
- `/health/live` не зависит от БД; `/health/ready` возвращает 200 только при `phase === "running"`, `server.listening`, наличии `database` в `requiredDependencies` и успешном probe.
- При потере БД readiness становится 503; процесс не перезапускается автоматически (restart policy compose — `unless-stopped`).
- Миграции не запускаются приложением; если схема не применена, `/health/ready` не станет 200 из-за ошибки probe (таблица не нужна для probe, но контейнер считается неготовым только по DB; schema-check — тест, не runtime).

### 6.2. Inbox: идемпотентный replay

`SqlInboxStore` с `consumerName` использует `INSERT ... ON CONFLICT (consumer_name, message_id) DO NOTHING` и `SELECT ... FOR UPDATE`; поведение:

- первая доставка → `{kind: "acquired"}`;
- повтор с тем же `messageId` и тем же canonical payload → `{kind: "duplicate"}`;
- тот же `messageId`, другой payload → `{kind: "conflict", reason: "payload_hash_mismatch"}`;
- повтор после `Processed`/`Quarantined` → `{kind: "duplicate", state}`.

В p2 consumer нет, но store сконфигурирован с `consumerName: "invoices-command-handler"` и `schema: "invoices"`; live-тест проверяет все четыре исхода и count = 1.

### 6.3. Outbox: монотонность и дубли

`SqlOutboxStore`:

- `message_id` — PK; повтор идентичного сообщения → `duplicate`;
- другое сообщение с тем же `message_id` → `conflict`;
- `aggregate_sequence` проверяется под `SELECT ... FOR UPDATE` по `aggregate_ref`; ожидается `prev + 1`, иначе ошибка (p6 обеспечивает sequence);
- claim блокирует предшественников по `aggregate_ref`/`sequence`, `FOR UPDATE SKIP LOCKED`;
- публикация в p2 не выполняется; store только сконфигурирован и протестирован на enqueue.

### 6.4. Границы транзакций

В p3/p4/p5/p6 одна локальная транзакция должна включать: Inbox acquire (или уже acquired), бизнес-запись и Outbox enqueue. p2 фиксирует это правило и проверяет его на уровне stores:

- a3-тест: в `database.transaction` под ролью `coffee_invoices_api_rw` вставить `invoice_headers` + `invoices` + `inbox_messages` + `outbox_messages`, затем бросить ошибку; после `ROLLBACK` — 0 строк во всех четырёх таблицах; частичной записи нет.
- Второй вариант a3: сбой после первой вставки (искусственный throw) — тот же результат.
- Никакого `AFTER COMMIT`/dual-write: Outbox пишется в той же транзакции.

### 6.5. Ошибки и коды

В p2 бизнес-кодов нет. Для health: 200/503, тело `{status, runtime}`. Ошибки конфигурации/секретов — process exit с логом `runtime.start.failed`; в тестах проверяется exit code. Ошибки store — типизированные `InboxError`/`OutboxError` с кодами `INBOX_INVALID`, `INBOX_RECORD_INVALID`, `OUTBOX_INVALID`, `OUTBOX_CONFLICT`; в p2 проверяются в live-тестах.

## 7. Конкурентность и согласованность

- **Header identity:** partial unique `(provider_account_scope, supplier_invoice_ref)` для Stable; два параллельных наблюдения одного identity — один INSERT проходит, второй получает unique violation и обрабатывается как no-op/conflict (p4). Для Unstable — отдельная строка на каждое наблюдение, без автоматической привязки.
- **Allocations:** `UNIQUE (invoice_ref, order_ref, order_item_ref)` не даёт дважды распределить одну строку заказа; p5 использует `INSERT ... ON CONFLICT`/`FOR UPDATE`.
- **Inbox:** PK `(consumer_name, message_id)` + lease; конкурентные consumer-ы одного group получают `acquired` только у одного, второй — `duplicate` или reclaim после истечения lease.
- **Outbox:** PK `message_id`, `UNIQUE (aggregate_ref, aggregate_sequence)`, sequence под row lock; порядок по `aggregate_ref` сохраняется.
- **Review:** отдельная очередь; p4/p5 создают review в той же транзакции, что и конфликт; в p2 только таблица и индексы.
- **Межвладельческих блокировок нет:** Invoices не читает и не блокирует таблицы Orders/Catalog; все входы — self-contained сообщения/манифесты (ADR-0030, `docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md:34-45`).

## 8. Производительность и ёмкость

- p2 не обслуживает бизнес-трафик: только health/metrics. Ожидаемая нагрузка health — 1 запрос/30 с на контейнер (compose healthcheck), DB probe — `SELECT 1` с таймаутом ≤ 1000 мс.
- `dbPool.max = 4` на W2-роль; launch-бюджет `postgres.maxConnections` не меняется (`docs/wave-2/02_RUNTIME_TOPOLOGY.md:128`: launch 56 + W2 4 = 60 ≤ 96, reserve 32). При добавлении worker-ролей p3–p6 каждая получает свой pool max 4; целевой fleet 132 + reserve 32 ≤ 192 проверяется в #77.
- Таблицы пустые, индексы создаются заранее; партиционирование и архивирование не вводятся до измерения объёма (p5/p6).
- `invoice_header_observations` и `revisions` append-only; рост оценивается после p3–p5. В p2 нет фоновых job, нет Kafka consumer, нет тяжёлых запросов.
- Таймауты: `deadlineMs 2000`, `interactiveStatementTimeoutMs 1500`, `transactionTimeoutMs 10000` — как у customer-service; для p2 достаточно.

## 9. Совместимость и постепенное включение

- **Launch не меняется:** профиль/политика/дайджесты launch остаются прежними; `config/services` launch-набор 14, `catalog.runtimes` 15, ownership 5/15. W2-сервис живёт в отдельных секциях.
- **Клиенты:** в p2 у Invoices нет public/edge/internal бизнес-маршрутов; старые клиенты ничего не видят. `api-public`/`api-internal`/`edge-gateway` не получают outbound к `invoices-service` до p3/p6.
- **Compose:** `invoices-service` имеет `profiles: ["wave-2"]`; обычный `docker compose up` не поднимает W2-сервис. Включение — `docker compose --profile wave-2 up -d invoices-service`; выключение — остановка и удаление профиля из запуска.
- **Данные:** новая БД, старых данных нет; backfill не требуется. p3–p6 добавляют данные в пустую схему.
- **Флаги:** W2-профиль `activation: "wave-2"`; отдельного runtime-флага в коде нет — гейт на уровне compose-профиля и отсутствия маршрутов/consumer. Это минимально достаточно для p2; включать feature-флаг в приложении не требуется.

### 9.1. Секреты и smoke-proof (a1)

**Контур секретов.** `secrets/platform-secrets.schema.json` не хешируется и не пинится digest'ом (его читают `config-lib`/`config-bootstrap`/тесты как документ). Поэтому выбран аддитивный вариант: в `$defs.postgres.properties` добавлен **необязательный** `invoices` (`$ref credential`), в `$defs.username.enum` — `coffee_invoices_api_rw`, в `$defs.security.properties.serviceTransportKeys.properties` — **необязательный** `invoices-service`. `required` не меняются, launch-инвентарь SOPS остаётся валидным; production-значения в launch SOPS не добавляются. Проверка `check-wave-2-topology` требует эти ключи в схеме и падает с `W2-SECRETS`, если W2-контур выпал.

**Scoped-файл.** Для invoices материализуется отдельный `/run/secrets/coffee-platform.yaml` (tmpfs-каталог 0700) с тремя refs: `postgres.invoices` (`username=coffee_invoices_api_rw`, пароль из фикстуры/#77), `security.serviceTransportKeys.invoices-service` (mTLS SPIFFE-пара) и `telemetry.exporterToken`. Гарантию даёт подготовка файла на хосте, а не Compose: long-syntax `uid`/`gid`/`mode` у compose-secret'ов игнорируется (Docker Compose пишет warning и bind-mount'ит inode как есть), поэтому `tools/compose-smoke.mjs` создаёт файл `0400` и `chown 1000:1000` (UID non-root runtime) до старта Compose. `startConfiguredRuntime` читает его штатно; launch secret-файлы не меняются.

**Проверка a1 (выполнена).** `node tools/compose-smoke.mjs --invoices-proof --project-name invoices-a1-proof6`:

1. создаёт proof-PostgreSQL, роли `coffee_invoices_migrator`/`coffee_invoices_api_rw`, БД `coffee_platform_invoices`;
2. применяет миграции 0001–0003 под мигратором, проверяет 9 таблиц, USAGE/INSERT/UPDATE/DELETE-матрицу под runtime-ролью;
3. поднимает `invoices-service` в профиле `wave-2` с scoped secrets и ждёт `/health/live`+`/health/ready` = 200;
4. останавливает proof-PostgreSQL: `/health/ready` становится ≠ 200, контейнер `unhealthy`;
5. останавливает сервис по SIGTERM, проверяет exit 0 и очищает ресурсы.

Фактический receipt: `{"project":"invoices-a1-proof6","runtimes":1,"kafka":false,"dbIntegrationProof":true,"healthEndpoints":["/health/live","/health/ready","/metrics"],"gracefulShutdown":true}` (exit 0). Без `--keep` контейнеры/сеть/секреты удаляются; `--keep` оставляет их для диагностики.

**Границы.** Production-роли/БД и финальную форму W2-authority создаёт #77; p2 доказывает контур локально и объявляет его в W2-профиле/role map. Additive W2-ключи launch secret schema — временный мост: #77 вправе перенести их в отдельную W2-схему; чекер p2 проверяет наличие ключей, а не их местоположение.

## 10. Альтернативы и компромиссы

| Альтернатива                                               | Почему отклонена                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (b) Разморозить launch до 16 runtime / 6 DB                | Это #77: меняет `exactDeployableRuntimeCount` 15→16, `exactRuntimeCount` 15→16, `databases` 5→6, `runtimeClaims` 15→16, digest'ы, `platform.schema.required`, compose-тесты и security inventory. p2 не имеет мандата #77 и handoff #76. |
| Отдельный `wave2Services` в `platform.yaml` вне `services` | `docs/wave-2/02_RUNTIME_TOPOLOGY.md:141` и `config-lib` ожидают `services.<role>.dbPool`; второй парсер/путь запуска усложняет runtime и нарушает единый config-контракт.                                                                |
| Отдельный config-файл сервиса вместо `platform.yaml`       | Нарушает AGENTS: все несекретные настройки только из `config/platform.yaml`; пришлось бы дублировать postgres/kafka/telemetry.                                                                                                           |
| Использовать БД/схему Orders                               | Запрещено ownership: cross-owner SQL и общие изменяемые бизнес-сущности запрещены; Invoices должен владеть своей БД.                                                                                                                     |
| Отложить compose до #77, p2 только unit                    | Не выполняет a1 («поднимается в compose и проходит health»); p3 не получит проверенный runtime.                                                                                                                                          |
| Один файл миграции                                         | Три файла следуют customer-паттерну (schema/indexes/grants) и позволяют отдельно проверять гранты/guard'ы; цена — три записи в ledger, незначительна.                                                                                    |
| `quantity` как `numeric`                                   | p1 `QuantityDecimal` ограничен 3 знаками; milli-целые исключают float и позволяют целочисленный `allocated_minor`; p5 считает по `quantity_milli`.                                                                                       |

## 11. Тестовый план по критериям приёмки

| AC                     | Уровень     | Что проверяется                                                                                                                                                                                                                                                                                                    | Где/чем                                                                  |
| ---------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| a1 compose+health      | unit        | `checkWave2Topology`: W2-профиль/role map/`platform.yaml`/compose согласованы; `service-catalog.json`/`database-ownership.json` не содержат W2-имён, `stable(catalog) === CATALOG_DIGEST`, `stable(ownership) === OWNERSHIP_DIGEST`                                                                                | `tests/config/wave-2-topology.test.mjs`                                  |
| a1 compose+health      | integration | миграции 0001–0003 на реальном PostgreSQL создают `invoices`, `invoice_headers`, `invoice_header_observations`, `allocations`, `revisions`, `review`, `inbox_messages`, `inbox_quarantine`, `outbox_messages`; PK/FK/CHECK/partial unique; повторный `applyMigrations` не падает; снимок чужих схем до/после равен | `tests/invoices/invoices-schema-live.test.mjs`, `COFFEE_DB_LIVE_PROOF=1` |
| a1 compose+health      | integration | подключение **как `coffee_invoices_api_rw`**: `has_schema_privilege(current_user,'invoices','USAGE')` = true; SELECT/INSERT/UPDATE разрешены на бизнес- и delivery-таблицах; `DELETE` → `permission denied`; `CREATE/ALTER/DROP` → `permission denied`                                                             | `tests/invoices/invoices-grants-live.test.mjs`                           |
| a1 compose+health      | e2e         | `docker compose --profile wave-2 build invoices-service`; bootstrap БД/ролей; `up -d invoices-service`; `/health/live` и `/health/ready` = 200; **негативный контроль:** остановить Postgres → `/health/ready` ≠ 200, контейнер `unhealthy`, `--invoices-proof` падает; затем `down`                               | `tools/compose-smoke.mjs --invoices-proof`, shell-кейс                   |
| a2 Inbox/Outbox replay | integration | под `coffee_invoices_api_rw`: `SqlInboxStore.begin` same message → `duplicate`, count 1; changed payload → `conflict`; `SqlOutboxStore.enqueue` duplicate/sequence; schema `invoices`                                                                                                                              | `tests/invoices/invoices-stores-live.test.mjs`                           |
| a2 Inbox/Outbox replay | unit        | `createInvoicesStores` создаёт stores с `schema: "invoices"`, `consumerName: "invoices-command-handler"`, `topics: ["coffee.invoices.events.v1"]`, `envelopeBytes: true`; пустой список producers/consumers не ломает composition                                                                                  | `tests/invoices/invoices-stores.test.mjs`                                |
| a3 rollback            | integration | в транзакции под `coffee_invoices_api_rw` вставить header+invoices+inbox+outbox, затем throw → 0 строк во всех таблицах; частичной записи нет; второй сценарий — сбой после первой вставки                                                                                                                         | `tests/invoices/invoices-stores-live.test.mjs`                           |
| a3 rollback            | unit        | `withTransaction`/`database.transaction` rollback-путь вызывается; ошибка пробрасывается, не глотается                                                                                                                                                                                                             | `tests/invoices/invoices-transaction.test.mjs`                           |

Дополнительные негативные проверки:

- W2-сервис без `profiles: ["wave-2"]` → checker fail;
- W2-профиль/role map без claim или с чужим `role`/`secretRef` → checker fail;
- добавление `wave2*` в `service-catalog.json`/`database-ownership.json` → digest mismatch, checker fail;
- W2-каталог с public/edge-маршрутом → checker fail;
- secretRefs W2 не равны профилю/`platform.yaml` → checker fail;
- миграция с `CREATE ROLE` или DDL в чужой схеме → checker/architecture fail;
- попытка `DELETE` из Inbox/Outbox/`inbox_quarantine` под runtime-ролью → `permission denied`;
- e2e без негативного контроля (живая БД) не считается доказательством a1.

## 12. Порядок реализации для разработки

| Шаг | Действие                                                                                                                              | Файлы                                                                                                                                                                                                  | Проверка                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Зафиксировать решения Q1–Q4 в комментарии/дизайне; не трогать launch                                                                  | —                                                                                                                                                                                                      | чтение дизайна, `git status`                                                                                                                                               |
| 1   | Добавить W2-профиль/политику и схемы; включить в профиль `database` claim                                                             | `platform/wave-2-runtime-profile{,.schema}.json`, `platform/wave-2-connectivity-policy{,.schema}.json`                                                                                                 | `node -e` JSON parse; schema lint; `stable(catalog/ownership)` неизменны                                                                                                   |
| 2   | Добавить `check-wave-2-topology` и разрезать `config-lib` на launch/W2-проекции; **не менять** `service-catalog`/`database-ownership` | `scripts/check-wave-2-topology.mjs`, `scripts/config-lib.mjs`, `tests/config/**`                                                                                                                       | `pnpm config:check`; `node scripts/check-wave-2-topology.mjs` exit 0; `CATALOG_DIGEST`/`OWNERSHIP_DIGEST` не изменились; негативные фикстуры exit 1                        |
| 3   | Добавить `services.invoices-service`, `wave2Databases` role map и permissions                                                         | `config/platform.yaml`, `config/platform.schema.json`, `config/database-role-map.json`, `config/database-role-map.schema.json`, `config/permissions/invoices-service.json`                             | `pnpm config:check`; `pnpm config:wave2:check`; в `service-catalog`/`database-ownership` diff пуст                                                                         |
| 4   | Разделить типы runtime: launch 14 + W2 1 и выбрать W2 DB authority                                                                    | `packages/platform-config/src/index.ts`, `packages/platform-runtime/src/index.ts`, `packages/platform-database/src/index.ts`, `tests/runtime/lifecycle.test.mjs`, `tests/tools/security-scan.test.mjs` | `pnpm typecheck`; `node --test tests/runtime/lifecycle.test.mjs`; `RUNTIME_NAMES.length === 14`; `SERVICE_RUNTIME_NAMES.length === 15`; W2 не читает launch ownership      |
| 5   | Добавить compose-сервис/секрет под профиль                                                                                            | `compose.yaml`, `tests/compose/topology.test.mjs`, `tools/compose-smoke.mjs`                                                                                                                           | `docker compose --profile wave-2 config --format json`; `node --test tests/compose/topology.test.mjs`; `docker compose config` без профиля не содержит `invoices-service`  |
| 6   | Скелет приложения                                                                                                                     | `apps/invoices-service/package.json`, `tsconfig.json`, `src/main.ts`, `src/http/index.ts`, `src/infrastructure/database/stores.ts`, `src/infrastructure/telemetry/index.ts`                            | `pnpm typecheck`; `pnpm --filter @coffee-platform/invoices-service build`                                                                                                  |
| 7   | Миграции 0001–0003: таблицы, partial unique в 0002, явные grants с `USAGE` в 0003                                                     | `apps/invoices-service/migrations/*.sql`                                                                                                                                                               | `node --test tests/invoices/invoices-schema-live.test.mjs` на реальном PostgreSQL; `node --test tests/invoices/invoices-grants-live.test.mjs` под `coffee_invoices_api_rw` |
| 8   | Live-тесты a2/a3 и снимок чужих схем                                                                                                  | `tests/invoices/invoices-stores-live.test.mjs`, `tests/invoices/invoices-transaction.test.mjs`, `tests/invoices/invoices-grants-live.test.mjs`, `tests/invoices/fixtures/invoices-postgres.mjs`        | `COFFEE_DB_LIVE_PROOF=1 node --test --test-concurrency=1 tests/invoices/*.test.mjs`                                                                                        |
| 9   | Compose-proof a1: позитив + негатив (Postgres down)                                                                                   | `tools/compose-smoke.mjs --invoices-proof`                                                                                                                                                             | `docker compose --profile wave-2 ...`; health 200; `docker compose stop postgres` → ready 503/unhealthy и smoke fail; down                                                 |
| 10  | Финальная проверка                                                                                                                    | —                                                                                                                                                                                                      | `pnpm config:check`, `pnpm config:wave2:check`, `pnpm typecheck`, целевые live-тесты, `studio_task_quality`; артефакт design; coding trail                                 |

Порядок обязателен: без шагов 1–3 нельзя поднять compose; без шага 4 W2-сервис не получит DB target; без шагов 7–8 нельзя проверить stores/гранты.

## 13. Риски и что требует подтверждения

| Риск                                                                                    | Вероятность/влияние | Смягчение / кто подтверждает                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W2-профиль воспримут как «разморозку launch»                                            | средняя/высокая     | `service-catalog.json`/`database-ownership.json` не меняются побайтово, W2-инвентарь только в W2-профиле/role map; `check-wave-2-topology` сверяет digest'ы и отсутствие W2-имён в launch. Подтверждение: архитектор (этот дизайн).                                                             |
| `CATALOG_DIGEST`/`OWNERSHIP_DIGEST` покраснеют от W2-ключей                             | высокая/высокая     | Ред. 3 исключает любые `wave2*` из двух хешируемых манифестов; negative fixture «добавили W2-ключ» должен падать; `pnpm check` запускает `tests/architecture/checks.test.mjs`. Подтверждение: разработка/QA.                                                                                    |
| W2-сервис не получит DB target: `startConfiguredRuntime` читает launch ownership (5 DB) | высокая/высокая     | `deriveWave2DatabaseTarget` + выбор authority по `WAVE2_RUNTIME_NAMES`; `createDatabase` owner из `SERVICE_RUNTIME_NAMES`; unit-тест «W2 не читает `database-ownership.json`». Подтверждение: разработка.                                                                                       |
| Runtime-роль без `USAGE`/грантов даёт ложную зелень health                              | высокая/высокая     | `GRANT USAGE ON SCHEMA invoices` + явная матрица; integration-тест подключается как `coffee_invoices_api_rw`, `DELETE` → permission denied; health `SELECT 1` не считается доказательством. Подтверждение: QA.                                                                                  |
| Compose-профиль `wave-2` сломает launch smoke/топологию                                 | средняя/средняя     | Обновить `tests/compose/topology.test.mjs` (ожидаемый набор + `profiles`), `tools/compose-smoke.mjs` не запускать W2 без флага; негативный тест «без профиля сервиса нет». Подтверждение: разработка/QA.                                                                                        |
| Локальный compose-proof требует mTLS-сертификаты и bootstrap ролей/БД                   | высокая/средняя     | Переиспользовать генерацию секретов/сертификатов из `tools/compose-smoke.mjs` (`--customer-proof`/`--database-proof`), не изобретать второй fixture; роли/БД создаёт фикстура, не миграция. Подтверждение: разработка.                                                                          |
| Схема зафиксирована неверно и p3–p6 потребуют переписывания                             | средняя/высокая     | Сверить колонки с p1 (`AllocationStatus`, nullable `allocatedMinor`, `QuantityDecimal`), p4 (identity/observation), p5 (allocation status), p6 (ready/document). Любое изменение имён — только отдельной миграцией p3–p6, не в p2. Подтверждение: архитектор + продукт (финансовые инварианты). |
| `allocated_minor` и правило округления не зафиксированы в p2                            | средняя/средняя     | В p2 только nullable-контракт и колонки; точное правило (целочисленное умножение/округление) — p5 a4; не заполнять `allocated_minor` в p2. Подтверждение: продукт/архитектор в p5.                                                                                                              |
| `invoice_headers` partial unique не покрывает Unstable-наблюдения                       | низкая/средняя      | Unstable не имеет уникального identity; каждое наблюдение — отдельная строка + review; тест p4. Подтверждение: архитектор в p4.                                                                                                                                                                 |
| Inbox `consumerName` зашит в p2, а p3 может выбрать другой group                        | низкая/низкая       | `invoices-command-handler` — канонический consumer из `contracts/message-schema-registry.yml:70-80`; p3 обязан использовать его или выпустить новую версию registry. Подтверждение: p3.                                                                                                         |
| Production-роли/БД не создаются p2                                                      | высокая/средняя     | p2 объявляет их в config; создание — #77; локальный proof создаёт фикстурой. Не считать p2 production-ready. Подтверждение: #77.                                                                                                                                                                |

## 14. Handoff для следующего этапа

**Decision**

- Q1: вариант (a) — отдельный W2-authority; для размещения W2-инвентаря применяется digest-safe вариант (b) ревью: `config/service-catalog.json` и `config/database-ownership.json` побайтово не меняются; W2-инвентарь — в `platform/wave-2-runtime-profile.json` + `config/database-role-map.json`; launch 15/5 и `CATALOG_DIGEST`/`OWNERSHIP_DIGEST` не трогаем. `check-wave-2-topology` сверяет W2-профиль, role map, compose и неизменность digest'ов.
- Q2: p2 = HTTP-скелет `invoices-service` + миграции 0001–0003 + Inbox/Outbox stores + live-тесты + W2-конфигурация/compose-профиль; workers и бизнес-логика — p3–p6.
- Q3: W2-файлы/схемы и чекер `check-wave-2-topology`; `config:check` + `config:wave2:check` + compose-proof + два уровня health. Секреты: аддитивные необязательные W2-ключи в launch secret schema + отдельный scoped-файл `invoices-service.yaml`; launch SOPS не меняется.
- Q4: health принимается на двух уровнях: fake DB readiness (unit/integration) и реальный compose+Postgres (e2e) с негативным контролем «Postgres недоступен → ready ≠ 200/unhealthy».

**Assumptions**

- `coffee_platform_invoices`, роли `coffee_invoices_migrator`/`coffee_invoices_api_rw` создаются #77 в production; p2 только объявляет их в W2-профиле/role map и локально провижинит фикстурой.
- `platform/wave-2-*` создаются в p2 временно; **#77 остаётся владельцем финальной формы** W2-authority/role map. p2 не меняет launch-файлы и не пересчитывает их digest'ы.
- Секретный контур: `secrets/platform-secrets.schema.json` не пинится digest'ом; W2-ключи (`postgres.invoices`, username, `serviceTransportKeys.invoices-service`) добавляются как **необязательные**, launch SOPS не меняется; значения для p2 материализует compose-smoke fixture, production — #77.
- `--invoices-proof` — e2e-доказательство a1; без него a1 не считается принятым, даже если unit/typecheck зелёные.
- `service-catalog.json`/`database-ownership.json` не содержат W2-имён; W2 DB target берётся из W2-профиля (`deriveWave2DatabaseTarget`), а не из launch ownership.
- p1-контракты (`InvoiceMaterializationRequested.v1`, `InvoiceOrderAllocationsChanged.v1`) не меняются; p2 их не публикует.
- W2-сервис не получает public/edge/internal бизнес-маршрутов в p2; api-public/api-internal не маршрутизируют к нему.
- Compose-профиль `wave-2` — единственный runtime-гейт p2; feature-флаг в приложении не нужен.
- `allocated_minor` nullable: `Pending/Review ⇒ NULL`, `Applied ⇒ NOT NULL`; подтверждение продукта запрошено для p5.

**Open questions**

- Блокирующих для p2 нет. Для p3: consumer group `invoices-command-handler` и точный payload handoff зафиксированы p1; для p6 — формат `GET /invoice-documents/{invoiceRef}` и artifact storage — отдельные карточки.
- Требует **повторного** независимого ревью: правка §2 (digest-safe), §4 (USAGE/гранты), §9.1 (секреты/smoke-proof), §11 (grant-тест под runtime-ролью и негативный e2e) и §12. После `approved` — `dev_ready`; до этого карточка остаётся blocked.
- Для #77: сохранить ли W2-ключи в launch secret schema или вынести в отдельную W2-схему; p2-чекер проверяет наличие, а не расположение.

**Risks**

- Digest: любое добавление `wave2*` в `service-catalog`/`database-ownership` валит `pnpm check`; в ред. 3 эти файлы вне зоны изменений, проверка — `check-wave-2-topology` + negative fixture.
- W2 DB target: `startConfiguredRuntime`/`deriveRuntimeDatabaseTarget` по умолчанию читают launch ownership (5 DB); нужен явный выбор W2 authority, иначе сервис не стартует или возьмёт чужую БД.
- Grants: без `GRANT USAGE ON SCHEMA invoices` runtime-роль получает `permission denied`, а health `SELECT 1` остаётся зелёным (ложная приёмка); тест обязан подключаться как `coffee_invoices_api_rw`.
- Compose/mTLS/scoped-secrets: профиль `wave-2` нужно активировать и для `stop/ps` (иначе контейнер не останавливается); фикстура создаёт роли/БД и mTLS SPIFFE; см. §9.1, §13.
- Additive W2-секреты в launch schema могут разойтись с #77; чекер `W2-SECRETS` и отдельный scoped-файл удерживают контур, но финальное расположение — решение #77.
- Схема `allocations`/`review` должна выдержать p3–p6; изменения после p3 — через новую миграцию, не правкой 0001.

**Impact scope**

- `apps/invoices-service/**`, `platform/wave-2-*` (+ `.schema.json`, включая `allowedHostPorts`), `config/platform.yaml`, `config/platform.schema.json`, `config/database-role-map.json`(+schema), `config/permissions/invoices-service.json`, `compose.yaml`, `scripts/config-lib.mjs`, `scripts/check-wave-2-topology.mjs`, `scripts/permission-audit.mjs`, `secrets/platform-secrets.schema.json` (только необязательные W2-ключи), `tools/compose-smoke.mjs`, `packages/platform-config`, `packages/platform-runtime`, `packages/platform-database`, `tests/config`, `tests/compose`, `tests/invoices`, `tests/runtime`, `tests/tools`, `docs/wave-2/03_INVOICES_SERVICE_P2_DESIGN.md`.
- Не затрагивается: `config/service-catalog.json`(+schema), `config/database-ownership.json`(+schema), launch-профиль/политика и их digest'ы, `contracts/**`, чужие `apps/**`, чужие БД/схемы, AROMA Gateway, edge/api маршруты, production DB/роли (#77).

---

**Ссылки на канон:** `docs/wave-2/02_RUNTIME_TOPOLOGY.md:14,34-37,49,53,115,128,132,173-175`; `docs/adr/ADR-0030-wave2-runtime-topology.md:23-31,42`; `docs/wave-2/01_AROMA_SUPPLIER_INVOICES.md:32-45,104,339-397`; `platform/launch-v1-runtime-profile.json:73-93,173-192`; `scripts/check-database-ownership.mjs:63-66,176`; `scripts/check-service-catalog.mjs:99-100,349-354`; `scripts/config-lib.mjs:14-30,686,710-719`; `packages/platform-runtime/src/index.ts:1090-1130,1209-1244,1246-1469`; `packages/platform-inbox/src/index.ts:381-520,556-640`; `packages/platform-outbox/src/index.ts:478-640`; `apps/orders-service/migrations/0006_create_orders_outbox.sql`, `0008_create_orders_inbox.sql`.
