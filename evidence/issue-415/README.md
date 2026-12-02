# Issue #415: список заказов на `/app/orders`

Сценарий: прямой переход на `/app/orders`, viewport 1280×900, тёмная тема
операторской SPA, одинаковая фикстура ответов `GET /auth/session` и
`GET /api/client-v1/orders` (два заказа: черновик без суммы и подтверждённый
на 500,00 ₽). Снимки сделаны `page.screenshot({ fullPage: true })` в Chromium
headless.

- `orders-list-before.png` — baseline `fa08a55` (`origin/develop` на момент
  постановки issue): маршрута `/app/orders` нет, отображается «Маршрут не
  найден».
- `orders-list-after.png` — ветка `agent/orders-catalog-a2d04c991ff8`: экран
  «Заказы» показывает черновик и подтверждённый заказ, сумму или прочерк,
  фильтры по номеру, статусу и периоду, переход в карточку по номеру заказа.
- `orders-nav-before.png` — тот же baseline на `/app/customers`: в боковом меню
  нет пункта «Заказы».
- `orders-nav-after.png` — та же страница клиентов после изменения: пункт
  «Заказы» появился в меню.

Baseline снят в отдельном worktree на `fa08a55`, after — из текущей ветки;
точный commit after указан в описании PR. Мокнуты только ответы API, сама SPA
собрана из соответствующего revision; скриншоты не являются макетом.
