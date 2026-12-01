# Issue #411: список активных клиентов на `/app/customers`

Сценарий: `happyPath` из `apps/web/test/operator-flow.spec.ts`, прямой переход
на `/app/customers`, viewport 1280×900, тёмная тема, фикстура операторской SPA
с одним активным клиентом «Иван Петров» (`GET /api/client-v1/customers`
возвращает его).

- `customers-list-before.png` — baseline `3ea61ad` (`origin/develop`): экран не
  запрашивает список и показывает «Начните поиск клиента».
- `customers-list-after.png` — ветка `feature/411-customers-list`: при открытии
  загружается первая страница активных клиентов и сразу показывает «Иван Петров».

Оба снимка сняты `page.screenshot({ fullPage: true })` в одном и том же
happyPath-сценарии с `WEB_SCREENSHOT_DIR`; viewport, тема и mocked-ответ
совпадают. Baseline снят в отдельном worktree на `3ea61ad` той же командой.
Точный изменённый commit указан в описании PR #412.
