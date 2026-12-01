# Полный `pnpm check` на GitHub-hosted runner

Документ описывает второй путь исполнения полного CI на стандартном
GitHub-hosted runner `ubuntu-24.04` и порядок доказательства эквивалентности
прогону `check` на `coffee-local`. Обязательный CI этим документом не
переключается.

## 1. Назначение и границы

`check-hosted` выполняет ту же цепочку `pnpm check`, что и `check`, не изменяя
её состав: 21 фаза из `package.json scripts.check` и
`scripts/ci/required-phases.json`. Workflow не удаляет шаги, не добавляет
`--ignore`, не отключает `--deny-warnings`, type-aware lint, Docker-тесты или
браузерные тесты.

Workflow работает параллельно с `check` и не публикует обязательный status.
`check.yml` и настройки обязательного CI не изменяются.

## 2. Состав workflow

Файл `.github/workflows/check-hosted.yml`:

| Параметр | Значение |
|---|---|
| Триггеры | `pull_request` в `develop`, `push` в `develop` |
| Concurrency | `check-hosted-${{ github.ref }}`, `cancel-in-progress: true` |
| `runs-on` | `ubuntu-24.04` |
| `timeout-minutes` | `60` |
| `permissions` (job `check`) | только `contents: read` |
| Секреты | не используются |
| `pull_request_target` | не используется |
| Кеш pnpm и браузеров | не включается; кеширование относится к Issue 15 |
| Larger runners | не подключаются |

Job `check` выполняет шаги:

1. `actions/checkout@v4`, `fetch-depth: 0`, `persist-credentials: false`.
2. `actions/setup-node@v4` с `node-version-file: .node-version`.
3. Установка `npm`, `corepack` и `pnpm` с версиями из
   `config/toolchain-versions.json`.
4. Установка `age` и `age-keygen` версии `1.3.2` из release-архива.
5. Создание локального пользователя uid 1000 и запуск проверки от него:
   browser-контейнер работает как `1000:1000`, поэтому fixture home создаётся
   тестом от uid 1000 с mode `0700` и каноническим realpath; preflight
   фиксирует фактический uid/gid.
6. `pnpm install --frozen-lockfile` с записью фазы `install`.
7. Установка Chromium и его системных зависимостей в общий каталог.
8. `scripts/ci/preflight-hosted.mjs`.
9. `scripts/ci/phase-runner.mjs --manifest scripts/ci/required-phases.json`.
10. `scripts/ci/hash-build-output.mjs`.
11. Публикация артефакта телеметрии `if: always()`.

Job `telemetry` (`needs: check`, `if: always()`,
`continue-on-error: true`) собирает `runner-queue` через
`scripts/ci/collect-run-telemetry.mjs` и публикует сводный артефакт.

## 3. Версии инструментов

Версии задаются файлами репозитория, а не значениями workflow:

| Инструмент | Источник | Значение |
|---|---|---|
| Node.js | `.node-version` | `26.8.1` |
| npm | `config/toolchain-versions.json` | `11.19.0` |
| corepack | `config/toolchain-versions.json` | `0.35.0` |
| pnpm | `config/toolchain-versions.json` | `11.24.0` |
| TypeScript (`tsc`) | `config/toolchain-versions.json` | `7.0.2` |
| oxlint | `config/toolchain-versions.json` | `1.80.0` |
| Playwright / Chromium | `config/toolchain-versions.json` | `1.62.1` |
| age / age-keygen | `config/toolchain-versions.json` | `1.3.2` |

`preflight-hosted.mjs` сверяет запущенные `node`, `npm`, `pnpm`, `corepack`,
`tsc` и `oxlint` с этим BOM. Версии Docker и Docker Compose не сравниваются с
BOM: `check-toolchain-versions.mjs` проверяет только файловые пины, а версия
Docker зависит от образа hosted runner. Фактические версии Docker и Compose
записываются в `preflight.json` как фактор среды.

## 4. Preflight

`scripts/ci/preflight-hosted.mjs` завершается с кодом `1` и печатает одну
строку `PREFLIGHT:<CODE>` при нарушении:

| Условие | Код |
|---|---|
| версия `node` не равна BOM | `NODE_VERSION_MISMATCH` |
| версия `npm` не равна BOM | `NPM_VERSION_MISMATCH` |
| версия `pnpm` не равна BOM | `PNPM_VERSION_MISMATCH` |
| версия `corepack` не равна BOM | `COREPACK_VERSION_MISMATCH` |
| версия `tsc` не равна BOM | `TSC_VERSION_MISMATCH` |
| версия `oxlint` не равна BOM | `OXLINT_VERSION_MISMATCH` |
| версия `age` не равна BOM | `AGE_VERSION_MISMATCH` |
| версия `age-keygen` не равна BOM | `AGE_KEYGEN_VERSION_MISMATCH` |
| эффективный uid не равен 1000 (требование browser-контейнера) | `HOSTED_UID_MISMATCH` |
| свободно менее 6 ГиБ на разделе рабочей директории | `HOSTED_DISK_INSUFFICIENT` |
| `docker info` завершился с ненулевым кодом | `DOCKER_UNAVAILABLE` |
| `docker compose version` завершился с ненулевым кодом | `COMPOSE_UNAVAILABLE` |
| `chromium.executablePath()` указывает на отсутствующий файл | `CHROMIUM_MISSING` |
| `docker pull` образа из `postgresFixtureImage` завершился с ненулевым кодом | `IMAGE_PULL_FAILED` |

При успехе печатается `PREFLIGHT:OK`. Фактические версии, uid/gid, свободное
место, путь к Chromium и результат загрузки образа записываются в
`.ci-telemetry/preflight.json`. Preflight также пишет запись `resource-wait`
со `status: "not-performed"` и причиной `no-shared-resource`: на hosted runner
общий `flock` `coffee-local` не используется.

## 5. Артефакты

| Артефакт | Содержимое |
|---|---|
| `ci-telemetry-<run-id>-<attempt>` | `phases.ndjson` фаз `install`, `resource-wait`, 21 фазы `pnpm check`, `cleanup`, `build-hashes.json`, `preflight.json` |
| `ci-telemetry-summary-<run-id>-<attempt>` | `phases.ndjson` с добавленной записью `runner-queue`, `build-hashes.json`, `preflight.json` |

`build-hashes.json` содержит отсортированные записи `{project, file, sha256}`
по каждому файлу каталогов `dist` workspace-проектов. Временные метки в
артефакт не пишутся, поэтому одинаковый исходный код и toolchain дают
одинаковый файл.

`phases.ndjson` содержит записи фаз и записей `test-file` с числом тестов,
`pass` и `fail` по каждому файлу. Сборщик телеметрии не получает токен: для
публичного репозитория запрос runner-queue выполняется без него, а при
недоступности API запись `runner-queue` помечается `status: "not-performed"`
с причиной. Это не заменяет результат проверки и не ослабляет `config:check`.

## 6. Доказательство эквивалентности

`scripts/ci/compare-parity.mjs --left <каталог> --right <каталог> [--json]`
сравнивает два артефакта для одного candidate SHA:

- `sha` совпадает;
- упорядоченный список 21 фазы `pnpm check` совпадает с обязательной цепочкой
  `scripts/ci/required-phases.json`; вложенные записи инструментированных
  `pnpm`-скриптов (`parentPhaseId != null`) относятся к внутренним замерам и в
  список фаз не входят;
- `exitCode` каждой фазы совпадает;
- присутствуют записи `install`, `runner-queue`, `resource-wait`, `cleanup`;
  разный статус `resource-wait` расхождением не считается;
- множество тестовых файлов и число `tests`, `pass`, `fail` по каждому файлу
  совпадает; отсутствие записей `test-file` в любом артефакте делает пару
  несопоставимой;
- `build-hashes.json` совпадает по каждому проекту;
- отсутствие результата обязательной проверки не допускается.

Коды выхода:

| Код | Значение |
|---|---|
| `0` | эквивалентно |
| `1` | расхождение результата |
| `2` | несопоставимо: разный candidate SHA, отсутствует обязательная запись или артефакт, неполная цепочка фаз, различаются версии Docker/Compose |

Код `2` не считается успехом. Если в артефактах нет `preflight.json`
(например, у прогона `check` на `coffee-local`), сравнение версий окружения
пропускается и проверяется функциональный паритет по результатам.

### 6.1. Подготовка каталогов

Для hosted-прогона достаточно сводного артефакта:

```bash
gh run download <hosted-run-id> \
  -n ci-telemetry-summary-<hosted-run-id>-<attempt> \
  -D .ci-telemetry/hosted
```

Сводный артефакт `check` на `coffee-local` содержит только `phases.ndjson`:
`check.yml` по §7 не изменяется и не запускает `hash-build-output.mjs`.
Поэтому хеши локального прогона собираются на `coffee-local` в том же checkout
и SHA, где прошёл `check`, пока каталоги `dist` не удалены:

```bash
# на coffee-local, в checkout того же SHA сразу после успешного check
node scripts/ci/hash-build-output.mjs --out .ci-telemetry/local-build-hashes.json

# на машине сравнения: скачать сводный локальный артефакт и добавить хеши
gh run download <local-run-id> \
  -n ci-telemetry-summary-<local-run-id>-<attempt> \
  -D .ci-telemetry/local
cp <путь-с-coffee-local>/.ci-telemetry/local-build-hashes.json \
  .ci-telemetry/local/build-hashes.json
node scripts/ci/compare-parity.mjs \
  --left .ci-telemetry/local --right .ci-telemetry/hosted
```

Если сравнение выполняется на самом `coffee-local`, команды объединяются в
одном checkout:

```bash
gh run download <local-run-id> \
  -n ci-telemetry-summary-<local-run-id>-<attempt> \
  -D .ci-telemetry/local
node scripts/ci/hash-build-output.mjs \
  --out .ci-telemetry/local/build-hashes.json
gh run download <hosted-run-id> \
  -n ci-telemetry-summary-<hosted-run-id>-<attempt> \
  -D .ci-telemetry/hosted
node scripts/ci/compare-parity.mjs \
  --left .ci-telemetry/local --right .ci-telemetry/hosted
```

### 6.2. Пара с одинаковым падением

Для проверки отрицательного сценария оба прогона выполняются на одном
кандидате с намеренно упавшим тестом. `compare-parity.mjs` должен вернуть `0`
при одинаковом ненулевом `exitCode` фазы `test`.

## 7. Переключение обязательного CI

Переключение выполняет владелец после приёмки parity. До переключения:

- `check.yml` сохраняет прежний режим и `coffee-local`;
- `check-hosted` работает параллельно и не влияет на допуск;
- required status check не меняется.

Порядок переключения: включить обязательный status `L1 Quality Gate`
(Issue 04), не меняя `check.yml` и owner-only ограничения. Обратный порядок
запрещён: сначала не должно возникнуть окна без обязательной проверки.

## 8. Идемпотентность Docker-инфраструктуры

`tools/docker-build.mjs` проверяет сеть BuildKit и builder после возможной
гонки: параллельный тест может создать их между `inspect` и `create`. Повторный
`inspect` подтверждает результат, а MTU сети и политика builder проверяются
независимо от того, кто создал объект.

## 9. Ограничения

- Платные Larger runners не подключаются: `runs-on` содержит только
  `ubuntu-24.04`.
- Секреты не передаются, production endpoint не используется.
- Self-hosted runner не используется.
- Кеширование pnpm и браузеров не включается до отдельной задачи Issue 15.
- Ограничения исходящего трафика hosted VM не заявляются: проверяются только
  закреплённые тестовые образы и пакеты из lockfile.

## 10. Откат

До переключения обязательного CI откат — `git revert <merge-sha>` в ветке от
`origin/develop`: удаляются только новые файлы `check-hosted.yml`,
`scripts/ci/preflight-hosted.mjs`, `scripts/ci/hash-build-output.mjs`,
`scripts/ci/compare-parity.mjs`, тесты, фикстуры и этот документ. Проверки
`check` на `coffee-local` при этом не ослабляются.

Если обязательный CI уже переключён на `check-hosted`, сначала вернуть
обязательный `check`, и только затем удалять hosted workflow.
