# Защита репозитория и разделение полномочий

Документ фиксирует модель прав репозитория `YurGusev/CoffeeOrderPlatform` и
порядок её проверки. Ожидаемое состояние хранится в
`scripts/ci/repository-policy.json`, read-only проверка — в
`scripts/ci/check-repository-policy.mjs`. Настройки GitHub применяет владелец
после отдельного согласования: автоматический агент их не изменяет и не получает
прав записи в базовый репозиторий.

## 1. Роли и доступ

| Субъект | Роль | Права | Ограничения |
|---|---|---|---|
| `YurGusev` | владелец, единственный human-approver инфраструктуры | admin репозитория | применяет настройки после согласования; не может слить собственный PR без второго human-approver |
| `coffee-platform-agent` | исполнитель | fork `coffee-platform-agent/CoffeeOrderPlatform`, ветки только в fork | не collaborator базового репозитория, без write, без секретов и без доступа к раннерам и секретам базового репозитория |
| `github-actions[bot]` | исполнитель проверок | только права, объявленные блоком `permissions` workflow | права не наследуются от репозитория |

## 2. Ruleset `develop-protection`

| Параметр | Фиксированное значение |
|---|---|
| Цель | `refs/heads/develop` |
| `target` / `enforcement` | `branch` / `active` |
| `rules.deletion` | включено |
| `rules.non_fast_forward` | включено |
| Обязательный PR | `required_approving_review_count: 1` |
| Review | `dismiss_stale_reviews_on_push: true`, `require_code_owner_review: true`, `require_last_push_approval: true`, `required_review_thread_resolution: true` |
| Обязательный status | один контекст `L1 Quality Gate`, источник `GitHub Actions` (`integration_id` в правиле ruleset; `app_id` в классической защите) |
| `strict_required_status_checks_policy` | `true` |
| `bypass_actors` | `[]` |
| Разрешённые правила | только перечисленные выше; любой дополнительный тип правила отклоняется |
| Merge | метод `merge` разрешён: интеграция в `develop` требует merge-коммитов |
| Число ruleset | ровно один активный ruleset для `develop` |

Обязательный review и пустой список обходов означают, что владелец не может
слить собственный PR без второго human-approver. Это требование безопасности, а
не дефект конфигурации.

## 3. Токен агента

Токен агента — fine-grained token с областью только `Contents: write` только на
fork, сроком действия не более 90 дней. Запрещены scopes `administration`,
`workflows`, `secrets`, `actions: write`, `packages: write`, а также collaborator
write, доступ к Environments с approval и установка GitHub App. Нарушение
фиксируется находкой `AGENT_PRIVILEGE` при проверке прав; проверка репозитория
дополнительно отклоняет агента в `forbiddenCollaborators` и
`forbiddenBypassActors`.

## 4. Default permissions `GITHUB_TOKEN`

`GET /repos/YurGusev/CoffeeOrderPlatform/actions/permissions/workflow` должен
возвращать `default_workflow_permissions: "read"` и
`can_approve_pull_request_reviews: false`. Каждый workflow объявляет собственный
минимальный блок `permissions`. Отклонение фиксируется находкой
`TOKEN_WRITE_DEFAULT`.

## 5. Порядок ревью и допуска

1. Агент работает из fork и открывает PR в `develop` базового репозитория.
2. `GITHUB_TOKEN` fork-PR имеет только read на базовый репозиторий: workflow из
   head-коммита не является доказательством допуска и не создаёт status
   `L1 Quality Gate` от имени базового репозитория.
3. Допуск выдаёт `L1 Quality Gate` после переноса коммитов владельцем в ветку
   базового репозитория и прохождения независимого человеческого ревью.
4. `pull_request_target` с checkout head-коммита запрещён; во всех checkout
   сохраняется `persist-credentials: false`.
5. required context применяется только после того, как его фактический запуск
   принят; до этого проверка работает в декларативном режиме. Фактический
   запуск должен публиковать ровно контекст `L1 Quality Gate` (имя job в
   workflow); текущий job `check` такой контекст не публикует, поэтому
   активация отложена до CI 04.

**Блокер B1.** Для обязательного независимого review нужна вторая человеческая
учётная запись с правом review. Сейчас имя такой учётной записи владельцем не
зафиксировано, поэтому критерии P4 и P5 остаются BLOCKED. Реализация артефактов
репозитория этим не блокируется.

## 6. Порядок применения настроек владельцем

1. Согласовать дату и окно изменения, подтвердить имя второго human-approver.
2. Применить ruleset по разделу 2, default permissions по разделу 4, удалить
   `coffee-platform-agent` из collaborator базового репозитория, выпустить токен
   по разделу 3.
3. После применения выполнить
   `node scripts/ci/check-repository-policy.mjs` и получить exit code `0`.
4. Зафиксировать в issue снимки ответов
   `GET /repos/{owner}/{repo}/rulesets`,
   `GET /repos/{owner}/{repo}/actions/permissions/workflow` и списка
   collaborator, а также ссылку на подтверждение владельца.
5. Подтвердить в issue scopes и срок действия токена агента: REST API не
   предоставляет чтение scopes чужого fine-grained токена, поэтому проверка
   `agentTokenScopes` выполняется владельцем вручную и не подменяется exit code
   скрипта.

Изменения настроек применяются только после CI 03 и CI 04 и отдельного
согласования; отзыв write и активация required context не выполняются этой
подготовительной задачей.

## 7. Матрица угроз

| Угроза | Канал | Контроль | Код находки / доказательство |
|---|---|---|---|
| Прямой push в `develop` | запись в базовый репозиторий | ruleset с обязательным PR и пустым bypass list | `RULESET_MISSING`, `BYPASS_AGENT` |
| Force push | non-fast-forward update | `rules.non_fast_forward` | `RULESET_MISSING` |
| Удаление ветки | delete ref | `rules.deletion` | `RULESET_MISSING` |
| Bypass ruleset | bypass actor агента или администратора | `bypass_actors: []` | `BYPASS_AGENT` |
| Подмена workflow в fork-PR | head-коммит PR из fork | PR из fork не порождает статус базового репозитория; reviewWorkflow независим | отрицательный сценарий CI 04 |
| Подмена имени status | произвольный commit status | обязательный источник `GitHub Actions` и точный context `L1 Quality Gate` | `REQUIRED_CHECK_SOURCE` |
| Выдача прав агенту | collaborator write, токен с admin scopes | `forbiddenCollaborators`, `forbiddenBypassActors`, `agentTokenScopes` | `AGENT_COLLABORATOR`, `AGENT_PRIVILEGE` |
| Отключение review | `required_approving_review_count: 0` | минимум один human-approver | `REVIEW_DISABLED` |
| Скрытая classic protection | недоступное чтение защиты ветки | только явный ответ `Branch not protected` считается отсутствием | `CLASSIC_UNREADABLE` (exit `2`) |

## 8. Процедура аварийного доступа

Ruleset удаляется только при доказанном дефекте, блокирующем слияние, с записью
причины в issue и немедленным созданием замещающей задачи. Между удалением и
повторным применением прямой push в `develop` запрещён приказом владельца, а не
техническим контролем. Восстановление collaborator `coffee-platform-agent`
запрещено: откат прав агента не выполняется. Если безопасный откат настроек
невозможен без периода без защиты, слияние PR с артефактами запрещено до
согласования окна отката владельцем.

Откат артефактов: `git revert <merge-sha>` в отдельной ветке от `origin/develop`,
затем PR с обязательным review и повторная проверка `pnpm policy:check`.

## 9. Проверка и ограничения

```bash
node --test tests/ci/repository-policy.test.mjs
pnpm policy:check
node scripts/ci/check-repository-policy.mjs
```

Коды выхода: `0` — состояние совпадает, `1` — расхождение, `2` — чтение
недоступно. `collaborators` должен быть массивом; `allowed_merge_methods`
должен быть объявлен и точно совпадать с политикой. Скрипт выполняет только
GET-запросы; офлайн-режим не обращается к сети.

**Блокер B2.** Без административного токена чтение
`actions/permissions/workflow` и classic protection недоступно. Скрипт возвращает
`2` и не считает такое состояние успешным. Полная проверка после применения
настроек выполняется владельцем с административным токеном.
