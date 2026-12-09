import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, preview, type PreviewServer } from "vite";
import tailwindcss from "@tailwindcss/vite";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";
import { AxeBuilder } from "@axe-core/playwright";

const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const appRoot = resolve(repoRoot, "apps/web");
const browserRoot = resolve(repoRoot, "apps/web/dist/browser");
const productionPort = Number(process.env.WEB_FOUNDATION_PORT ?? "4173");
const fixturePort = Number(
  process.env.WEB_FOUNDATION_FIXTURE_PORT ?? String(productionPort + 1),
);
const fixturePath = "/test/ui-foundation.fixture.html";
const fontRoot = resolve(repoRoot, "packages/platform-ui/src/styles/fonts");

async function assertFontSourceIdentity(): Promise<void> {
  const manifest = JSON.parse(
    await readFile(resolve(fontRoot, "prototype-font-manifest.json"), "utf8"),
  ) as {
    prototypeCommit: string;
    sourceFiles: Record<string, string>;
    fontFiles: Array<{ file: string; sha256: string; bytes: number }>;
  };
  assert.equal(
    manifest.prototypeCommit,
    "2aa6644c9c042c7b722702e6cde31324a4057bb9",
  );
  const tokens = await readFile(
    resolve(repoRoot, "packages/platform-ui/src/styles/tokens.css"),
    "utf8",
  );
  const globalStyles = await readFile(
    resolve(repoRoot, "packages/platform-ui/src/styles/global.css"),
  );
  assert.equal(
    createHash("sha256").update(tokens).digest("hex"),
    manifest.sourceFiles["app/styles/tokens.css"],
  );
  assert.equal(
    createHash("sha256").update(globalStyles).digest("hex"),
    manifest.sourceFiles["app/styles/global.css"],
  );
  assert.equal(manifest.fontFiles.length, 13);
  for (const font of manifest.fontFiles) {
    const path = resolve(fontRoot, font.file);
    const data = await readFile(path);
    assert.equal(data.byteLength, font.bytes, `${font.file} byte size drift`);
    assert.equal(
      createHash("sha256").update(data).digest("hex"),
      font.sha256,
      `${font.file} SHA-256 drift`,
    );
  }
  const assets = await import("node:fs/promises").then(({ readdir }) =>
    readdir(fontRoot),
  );
  assert.deepEqual(
    assets.filter((file) => file.endsWith(".woff2")).sort(),
    manifest.fontFiles.map(({ file }) => file).sort(),
  );
  assert.ok((await stat(resolve(fontRoot, "Inter-OFL.txt"))).size > 0);
  assert.ok((await stat(resolve(fontRoot, "Manrope-OFL.txt"))).size > 0);
}

type PageSignals = {
  consoleErrors: string[];
  externalRequests: string[];
  failedResponses: string[];
  fontRequests: string[];
};

function observePage(page: Page): PageSignals {
  const signals: PageSignals = {
    consoleErrors: [],
    externalRequests: [],
    failedResponses: [],
    fontRequests: [],
  };
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1")
      signals.externalRequests.push(request.url());
    if (url.pathname.endsWith(".woff2"))
      signals.fontRequests.push(request.url());
  });
  page.on("response", (response) => {
    if (response.status() >= 400)
      signals.failedResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") signals.consoleErrors.push(message.text());
  });
  return signals;
}

async function startPreviewServer(
  root: string,
  port: number,
  configFile: string | false,
  healthPath = "/",
): Promise<PreviewServer> {
  const server = await preview({
    configFile,
    preview: { host: "127.0.0.1", port, strictPort: true },
    root,
  });

  try {
    const response = await fetch(`http://127.0.0.1:${port}${healthPath}`);
    if (!response.ok)
      throw new Error(`Vite preview returned HTTP ${response.status}`);
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}

async function buildFixture(outDir: string): Promise<void> {
  await build({
    configFile: false,
    root: appRoot,
    plugins: [tailwindcss()],
    mode: "test",
    build: {
      emptyOutDir: true,
      outDir: relative(appRoot, outDir),
      rollupOptions: {
        input: resolve(appRoot, "test/ui-foundation.fixture.html"),
      },
    },
  });
}

async function assertNoCriticalA11y(page: Page, state: string): Promise<void> {
  const result = await new AxeBuilder({ page }).analyze();
  const violations = result.violations.filter(
    (violation) =>
      violation.impact === "serious" || violation.impact === "critical",
  );
  assert.deepEqual(
    violations,
    [],
    `${state} has serious/critical accessibility violations: ${JSON.stringify(violations)}`,
  );
}

async function assertNoOverflow(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.scrollWidth <= dimensions.clientWidth + 1,
    `${width}px layout overflows: ${JSON.stringify(dimensions)}`,
  );
}

async function assertFoundationTokens(
  page: Page,
  expected = {
    bodyFontSize: "14px",
    buttonFontSize: "14px",
    buttonRadius: "8px",
  },
): Promise<void> {
  const tokens = await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>('[data-slot="button"]');
    if (!button) throw new Error("foundation button is missing");
    const rootStyles = getComputedStyle(document.documentElement);
    const typographyElement =
      document.querySelector<HTMLElement>(".operator-shell") ?? document.body;
    const pageStyles = getComputedStyle(typographyElement);
    const buttonStyles = getComputedStyle(button);
    return {
      bodyFontSize: pageStyles.fontSize,
      buttonFontSize: buttonStyles.fontSize,
      buttonRadius: buttonStyles.borderRadius,
      rootFontSize: rootStyles.fontSize,
    };
  });
  assert.equal(
    tokens.rootFontSize,
    "16px",
    `unexpected root rem baseline: ${JSON.stringify(tokens)}`,
  );
  assert.equal(
    tokens.bodyFontSize,
    expected.bodyFontSize,
    `unexpected body typography: ${JSON.stringify(tokens)}`,
  );
  assert.equal(
    tokens.buttonFontSize,
    expected.buttonFontSize,
    `unexpected standard button typography: ${JSON.stringify(tokens)}`,
  );
  assert.equal(
    tokens.buttonRadius,
    expected.buttonRadius,
    `unexpected control radius: ${JSON.stringify(tokens)}`,
  );
}

function assertPageSignals(signals: PageSignals, label: string): void {
  assert.deepEqual(
    signals.externalRequests,
    [],
    `${label} made an external request`,
  );
  assert.deepEqual(
    signals.failedResponses,
    [],
    `${label} returned failed HTTP responses: ${signals.failedResponses.join(" | ")}`,
  );
  assert.deepEqual(
    signals.consoleErrors,
    [],
    `${label} console errors: ${signals.consoleErrors.join(" | ")}`,
  );
}

async function testProductionShell(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  const signals = observePage(page);
  // This foundation fixture does not emulate SSE. Match non-realtime operator
  // fixtures: HTTP 204 stops native reconnect without masking failed responses.
  await page.route("**/events", (route) => route.fulfill({ status: 204 }));
  await page.route("**/auth/session", (route) =>
    route.fulfill({
      body: JSON.stringify({
        actorRef: "operator-foundation",
        expiresAt: Temporal.Now.instant()
          .add({ hours: 1 })
          .toString({ smallestUnit: "millisecond" }),
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.route("**/api/client-v1/customers**", (route) =>
    route.fulfill({
      body: JSON.stringify({
        items: [
          {
            customerRef: "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            version: "1",
            displayName: "Иван Петров",
            phone: "+799****4567",
          },
        ],
        nextCursor: null,
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.route("**/api/client-v1/catalog/products**", (route) =>
    route.fulfill({
      body: JSON.stringify({ items: [], nextCursor: null }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.route("**/api/client-v1/orders**", (route) =>
    route.fulfill({
      body: JSON.stringify({ items: [], nextCursor: null }),
      contentType: "application/json",
      status: 200,
    }),
  );
  const orderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
  await page.route(`**/api/client-v1/orders/${orderRef}`, (route) =>
    route.fulfill({
      body: JSON.stringify({
        allowedActions: ["edit-items", "confirm"],
        aroma: {
          blockers: [],
          desiredRevision: "0",
          observedRevision: "0",
          state: "NotRequested",
        },
        customer: {
          customerRef: "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          displayName: "Иван Петров",
        },
        items: [
          {
            displayName: "Капучино",
            itemRef: "itm_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            linePosition: 1,
            lineTotalMinor: "50000",
            productRef: "prd_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            quantity: "2",
            quoteLineNumber: 1,
            quoteRef: "prq_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            unit: "piece",
            unitMinor: "25000",
            variantRef: "var_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          },
        ],
        orderRef,
        pricing: {
          currency: "RUB",
          quoteProofs: [],
          totalMinor: "50000",
        },
        projectionVersion: "1",
        status: "Draft",
        version: "1",
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.route("**/api/client-v1/orders/customer-stats**", (route) =>
    route.fulfill({
      body: JSON.stringify({
        items: [
          {
            customerRef: "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            orderCount: 2,
            orderTotals: [{ currency: "RUB", totalMinor: "150000" }],
            lastOrderAt: "2026-09-28T12:00:00.000000Z",
          },
        ],
        missingRefs: [],
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.goto(`http://127.0.0.1:${productionPort}/`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("heading", { name: "Клиенты" }).waitFor();
  assert.equal(await page.title(), "CoffeeOrderPlatform — Оператор");
  assert.equal(
    await page.getByText("Счета").count(),
    0,
    "invoice registry fixture leaked into production shell",
  );
  assert.equal(
    await page
      .locator(".app-navigation")
      .getByRole("link", { name: "Клиенты" })
      .getAttribute("aria-current"),
    "page",
  );
  assert.equal(await page.getByRole("link", { name: "Товары" }).count(), 1);
  assert.equal(await page.getByRole("link", { name: "Каталог" }).count(), 0);
  assert.equal(await page.locator(".operator-sidebar").count(), 0);
  assert.equal(
    await page.getByText("operator-foundation", { exact: true }).count(),
    1,
  );
  assert.equal(await page.getByRole("button", { name: "Выйти" }).count(), 1);
  await assertNoCriticalA11y(page, "production operator shell");
  await assertFoundationTokens(page, {
    bodyFontSize: "13px",
    buttonFontSize: "12px",
    buttonRadius: "100px",
  });

  const fontState = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      bodyFamily: getComputedStyle(document.body).fontFamily,
      headingFamily: getComputedStyle(document.querySelector("h1")!).fontFamily,
      loadedInter: document.fonts.check('16px "Inter Variable"'),
      loadedManrope: document.fonts.check('16px "Manrope Variable"'),
    };
  });
  assert.match(fontState.bodyFamily, /Inter Variable/);
  assert.match(fontState.headingFamily, /Manrope Variable/);
  assert.equal(fontState.loadedInter, true, "Inter variable face did not load");
  assert.equal(
    fontState.loadedManrope,
    true,
    "Manrope variable face did not load",
  );
  assert.ok(
    signals.fontRequests.length >= 2,
    "production shell did not request both local variable font families",
  );
  const shell = page.locator(".operator-shell");
  const density = page.getByRole("group", { name: "Плотность реестров" });
  const rowCell = page
    .locator(".entity-registry > tbody > tr.click > td")
    .first();
  const standardCardHeight = (await rowCell.boundingBox())?.height;
  assert.ok(standardCardHeight, "customer registry row is missing");
  assert.ok(
    standardCardHeight > 42 && standardCardHeight < 46,
    `standard registry row must be 44px tall, got ${String(standardCardHeight)}`,
  );
  await density.getByRole("button", { name: "Плотная" }).click();
  assert.equal(await shell.getAttribute("data-density"), "tight");
  assert.equal(
    await density
      .getByRole("button", { name: "Плотная" })
      .getAttribute("aria-pressed"),
    "true",
  );
  const tightCardHeight = (await rowCell.boundingBox())?.height;
  assert.ok(
    tightCardHeight && tightCardHeight > 32 && tightCardHeight < 36,
    `tight registry row must be 34px tall: got ${String(tightCardHeight)}`,
  );
  assert.ok(
    tightCardHeight && tightCardHeight < standardCardHeight,
    `tight density did not compact registry rows: ${JSON.stringify({ standardCardHeight, tightCardHeight })}`,
  );

  assert.equal(
    await page.evaluate(() =>
      window.sessionStorage.getItem("coffee-platform.registry-density"),
    ),
    "tight",
  );
  await page.getByRole("link", { name: "Заказы", exact: true }).click();
  await page.getByRole("heading", { name: "Заказы", exact: true }).waitFor();
  assert.equal(await shell.getAttribute("data-density"), "tight");
  await page.getByRole("link", { name: "Товары", exact: true }).click();
  await page.getByRole("heading", { name: "Товары", exact: true }).waitFor();
  assert.equal(await shell.getAttribute("data-density"), "tight");
  await page.getByRole("link", { name: "Клиенты", exact: true }).click();
  await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
  assert.equal(await shell.getAttribute("data-density"), "tight");

  const search = page.getByRole("textbox", { name: "Поиск клиента" });
  assert.equal(
    await page.locator('[data-registry-search="true"]').count(),
    1,
    "registry search field is not explicitly marked",
  );
  const customersHeading = page.getByRole("heading", {
    name: "Клиенты",
    exact: true,
  });
  await customersHeading.focus();
  await page.keyboard.press("Control+k");
  assert.equal(
    await search.evaluate((element) => document.activeElement === element),
    true,
    "Ctrl K did not focus the active registry search",
  );
  await customersHeading.focus();
  await page.keyboard.press("Meta+k");
  assert.equal(
    await search.evaluate((element) => document.activeElement === element),
    true,
    "Meta K did not focus the active registry search",
  );
  assert.equal(
    await page.getByText("Ctrl K", { exact: true }).count(),
    2,
    "Ctrl K is expected in the shell hint and in the registry search",
  );
  await page.setViewportSize({ width: 800, height: 900 });
  const narrowCustomers = await page.evaluate(() => {
    const tableScroll = document.querySelector(".customers-table-scroll");
    return {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      tableClientWidth: tableScroll?.clientWidth ?? 0,
      tableScrollWidth: tableScroll?.scrollWidth ?? 0,
    };
  });
  assert.ok(
    narrowCustomers.scrollWidth <= narrowCustomers.clientWidth + 1,
    `customers page expands at 800px: ${JSON.stringify(narrowCustomers)}`,
  );
  assert.ok(
    narrowCustomers.tableScrollWidth > narrowCustomers.tableClientWidth,
    `customers registry must scroll inside at 800px: ${JSON.stringify(narrowCustomers)}`,
  );
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole("link", { name: "Заказы", exact: true }).click();
  await page.getByRole("heading", { name: "Заказы", exact: true }).waitFor();
  await page.setViewportSize({ width: 800, height: 900 });
  const orderFilterBounds = await page
    .locator(".registry-filters")
    .evaluate((element) => {
      const viewport = document.documentElement.clientWidth;
      const rightEdges = [...element.children].map(
        (child) => child.getBoundingClientRect().right,
      );
      return {
        maxRight: Math.max(...rightEdges),
        viewport,
      };
    });
  assert.ok(
    orderFilterBounds.maxRight <= orderFilterBounds.viewport + 1,
    `orders filters are clipped at 800px: ${JSON.stringify(orderFilterBounds)}`,
  );

  await page.goto(`http://127.0.0.1:${productionPort}/app/orders/${orderRef}`, {
    waitUntil: "networkidle",
  });
  await page
    .getByRole("heading", { name: "Иван Петров", exact: true })
    .waitFor();
  const quantity = page.getByRole("textbox", {
    name: "Количество Капучино",
  });
  const orderHeading = page.getByRole("heading", {
    name: "Иван Петров",
    exact: true,
  });
  await orderHeading.focus();
  await page.keyboard.press("Control+k");
  assert.equal(
    await quantity.evaluate((element) => document.activeElement === element),
    false,
    "Ctrl K focused an unrelated editable order field",
  );
  assert.equal(
    await orderHeading.evaluate(
      (element) => document.activeElement === element,
    ),
    true,
    "Ctrl K moved focus on a route without a registry search",
  );
  await page.keyboard.press("Meta+k");
  assert.equal(
    await orderHeading.evaluate(
      (element) => document.activeElement === element,
    ),
    true,
    "Meta K moved focus on a route without a registry search",
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  const desktopNav = await page.locator(".app-navigation").boundingBox();
  assert.ok(
    desktopNav && desktopNav.y < 100,
    `desktop navigation is not in the header: ${JSON.stringify(desktopNav)}`,
  );
  await page.setViewportSize({ width: 800, height: 900 });
  const tabletNav = await page.locator(".app-navigation").boundingBox();
  assert.ok(
    tabletNav && tabletNav.y < 100,
    `800px navigation is not in the header: ${JSON.stringify(tabletNav)}`,
  );
  const tabletSessionBadge = page.getByText("СЕССИЯ АКТИВНА", {
    exact: true,
  });
  assert.equal(
    await tabletSessionBadge.isVisible(),
    false,
    "session badge remains visible in the compact 800px header",
  );
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileNav = await page.locator(".app-navigation").boundingBox();
  assert.ok(
    mobileNav && mobileNav.y + mobileNav.height > 740,
    `mobile navigation is not fixed at the bottom: ${JSON.stringify(mobileNav)}`,
  );
  assert.equal(
    await page.getByText("СЕССИЯ АКТИВНА", { exact: true }).isVisible(),
    false,
    "session badge remains visible in the compact 375px header",
  );
  for (const width of [375, 800, 1440]) await assertNoOverflow(page, width);

  await page.goto(`http://127.0.0.1:${productionPort}/missing-route`, {
    waitUntil: "networkidle",
  });
  const notFoundHeading = page.getByRole("heading", {
    name: "Маршрут не найден",
    exact: true,
  });
  await notFoundHeading.waitFor();
  assert.equal(
    await notFoundHeading.evaluate(
      (element) => document.activeElement === element,
    ),
    true,
    "NotFoundPage heading did not receive focus",
  );

  assertPageSignals(signals, "production shell");
  await page.close();
}

async function testShellWithBlockedSessionStorage(
  context: BrowserContext,
): Promise<void> {
  const page = await context.newPage();
  const signals = observePage(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("Session storage is blocked", "SecurityError");
      },
    });
  });
  await page.route("**/events", (route) => route.fulfill({ status: 204 }));
  await page.route("**/auth/session", (route) =>
    route.fulfill({
      body: JSON.stringify({
        actorRef: "operator-storage-blocked",
        expiresAt: Temporal.Now.instant()
          .add({ hours: 1 })
          .toString({ smallestUnit: "millisecond" }),
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.route("**/api/client-v1/customers**", (route) =>
    route.fulfill({
      body: JSON.stringify({
        items: [
          {
            customerRef: "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            version: "1",
            displayName: "Иван Петров",
            phone: "+799****4567",
          },
        ],
        nextCursor: null,
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.route("**/api/client-v1/orders/customer-stats**", (route) =>
    route.fulfill({
      body: JSON.stringify({
        items: [
          {
            customerRef: "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV",
            orderCount: 2,
            orderTotals: [{ currency: "RUB", totalMinor: "150000" }],
            lastOrderAt: "2026-09-28T12:00:00.000000Z",
          },
        ],
        missingRefs: [],
      }),
      contentType: "application/json",
      status: 200,
    }),
  );
  await page.goto(`http://127.0.0.1:${productionPort}/`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("heading", { name: "Клиенты" }).waitFor();
  assert.equal(await page.locator(".operator-shell").count(), 1);
  assertPageSignals(signals, "blocked session storage shell");
  await page.close();
}

async function testScenarioFixture(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  const signals = observePage(page);
  await page.setViewportSize({ width: 375, height: 844 });
  await page.goto(`http://127.0.0.1:${fixturePort}${fixturePath}`, {
    waitUntil: "networkidle",
  });
  await page
    .getByRole("heading", {
      name: "Проверяемая browser surface CoffeeOrderPlatform",
    })
    .waitFor();
  await assertNoCriticalA11y(page, "fixture initial foundation");
  await assertFoundationTokens(page);
  const fontState = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      hasFamily: getComputedStyle(document.body).fontFamily.includes(
        "Inter Variable",
      ),
      loadedRegular: document.fonts.check('16px "Inter Variable"'),
    };
  });
  assert.equal(fontState.hasFamily, true, "fixture did not activate Inter");
  assert.equal(
    fontState.loadedRegular,
    true,
    "fixture Inter variable face did not load",
  );
  assert.ok(
    signals.fontRequests.length >= 1,
    "fixture did not request a local WOFF2 font",
  );

  const invalidField = page.getByRole("textbox", { name: "Email оператора" });
  const disabledField = page.getByRole("textbox", { name: "Disabled field" });
  assert.equal(await disabledField.isDisabled(), true);
  await page
    .getByRole("button", { name: "Фокусировать первое invalid поле" })
    .click();
  assert.equal(await invalidField.getAttribute("aria-invalid"), "true");
  assert.equal(
    await invalidField.evaluate(
      (element) => document.activeElement === element,
    ),
    true,
  );
  await assertNoCriticalA11y(page, "fixture invalid and disabled fields");

  const trigger = page.getByRole("button", { name: "Открыть диалог" });
  await trigger.focus();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Foundation dialog test fixture",
  });
  await dialog.waitFor();
  const dialogInput = dialog.getByRole("textbox", { name: "Данные dialog" });
  assert.equal(
    await dialogInput.evaluate((element) => document.activeElement === element),
    true,
  );
  const dialogSurface = await dialog.evaluate((element) => {
    const surface = element.parentElement;
    if (!surface)
      return {
        clientHeight: 0,
        maxHeight: "none",
        overflowY: "visible",
        scrollHeight: 0,
      };
    const styles = getComputedStyle(surface);
    return {
      clientHeight: surface.clientHeight,
      maxHeight: styles.maxHeight,
      overflowY: styles.overflowY,
      scrollHeight: surface.scrollHeight,
    };
  });
  assert.notEqual(dialogSurface.maxHeight, "none");
  assert.equal(dialogSurface.overflowY, "auto");
  assert.ok(
    dialogSurface.scrollHeight > dialogSurface.clientHeight,
    `long dialog did not scroll: ${JSON.stringify(dialogSurface)}`,
  );
  await assertNoCriticalA11y(page, "fixture open dialog");

  await dialog.getByRole("button", { name: "Закрыть" }).click();
  await dialog.waitFor({ state: "hidden" });
  await trigger.click();
  await dialog.waitFor();
  const outsideCloseRequests = Number(
    await page.getByTestId("outside-close-requests").textContent(),
  );
  await page.mouse.click(2, 2);
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    Number(await page.getByTestId("outside-close-requests").textContent()),
    outsideCloseRequests + 1,
    "allowed outside interaction must check the close policy once",
  );
  await trigger.click();
  await dialog.waitFor();
  await dialogInput.fill("изменено");
  await page.keyboard.press("Escape");
  assert.equal(
    await dialog.isVisible(),
    true,
    "dirty dialog closed on Escape after reopen",
  );
  await page.mouse.click(2, 2);
  assert.equal(
    await dialog.isVisible(),
    true,
    "dirty dialog closed on outside interaction",
  );
  assert.equal(await dialogInput.getAttribute("aria-invalid"), "true");
  await assertNoCriticalA11y(page, "fixture dirty dialog after reopen");
  await dialog.getByRole("button", { name: "Сбросить изменения" }).click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await trigger.click();
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Включить pending" }).click();
  assert.equal(
    await dialog
      .getByRole("button", { name: "Операция выполняется" })
      .getAttribute("aria-disabled"),
    "true",
  );
  await assertNoCriticalA11y(page, "fixture pending dialog");
  await page.keyboard.press("Escape");
  assert.equal(
    await dialog.isVisible(),
    true,
    "pending dialog closed on Escape",
  );
  await page.mouse.click(2, 2);
  assert.equal(
    await dialog.isVisible(),
    true,
    "pending dialog closed on outside interaction",
  );
  await dialog.getByRole("button", { name: "Снять pending" }).click();
  await dialog.getByRole("button", { name: "Включить pending" }).waitFor();
  await page.waitForFunction(() => {
    const dialog = document.querySelector(
      '[role="dialog"][aria-label="Foundation dialog test fixture"]',
    );
    return dialog?.contains(document.activeElement) === true;
  });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const transitionDuration = await trigger.evaluate(
    (element) => getComputedStyle(element).transitionDuration,
  );
  assert.equal(
    transitionDuration,
    "1e-05s",
    "reduced-motion transition is not disabled",
  );
  for (const width of [375, 768, 1280]) await assertNoOverflow(page, width);
  for (const [name, minimumHeight] of [
    ["Малая 36", 36],
    ["Средняя 40", 40],
    ["Большая 44", 44],
  ] as const) {
    const targetSize = await page.getByRole("button", { name }).boundingBox();
    assert.ok(
      targetSize && targetSize.height >= minimumHeight,
      `${name} target is too small: ${JSON.stringify(targetSize)}`,
    );
  }
  assertPageSignals(signals, "scenario fixture");
  await page.close();
}

async function main(): Promise<void> {
  await assertFontSourceIdentity();
  await readFile(resolve(browserRoot, "index.html"));
  const productionServer = await startPreviewServer(
    browserRoot,
    productionPort,
    resolve(appRoot, "vite.config.ts"),
  );
  const fixtureRoot = await mkdtemp(
    join(appRoot, ".tmp-ui-foundation-fixture-"),
  );
  const fixtureDist = resolve(fixtureRoot, "dist");
  let fixtureServer: PreviewServer | undefined;
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  try {
    await buildFixture(fixtureDist);
    await readFile(resolve(fixtureDist, fixturePath.slice(1)));
    fixtureServer = await startPreviewServer(
      fixtureRoot,
      fixturePort,
      false,
      fixturePath,
    );
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
    });
    await testProductionShell(context);
    await testShellWithBlockedSessionStorage(context);
    await testScenarioFixture(context);
  } finally {
    await context?.close();
    await browser?.close();
    await fixtureServer?.close();
    await productionServer.close();
    await rm(fixtureRoot, { recursive: true, force: true });
  }
}

await main();
