import { chromium } from "playwright";

// Repro: from repo root with node_modules installed
//   node docs/frontend/design/evidence/probe-4.7.mjs
// Opens the 4.7 reference (path below), measures page/table overflow and detail behavior.
const file = "file:///home/yurgusev/Загрузки/coffee-aurora-registry-v4.7.html";

const browser = await chromium.launch();
for (const [width, height] of [[1440, 900], [800, 900]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(file);
  await page.getByRole("button", { name: "Товары", exact: true }).click();
  await page.waitForTimeout(150);

  const doc = await page.evaluate(() => ({
    innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    h1: document.querySelector("h1")?.innerText,
  }));
  const table = await page.evaluate(() => {
    const el = document.querySelector(".table-scroll");
    return el ? { clientWidth: el.clientWidth, scrollWidth: el.scrollWidth } : null;
  });
  console.log(`${width}x${height}`, JSON.stringify({ doc, table }));

  await page.locator("table.entity-registry tbody tr.click").first().click();
  await page.waitForTimeout(100);
  const detail = await page.evaluate(() => {
    const grid = document.querySelector(".grind-grid");
    const inline = document.querySelector(".inline-detail");
    const productDetail = document.querySelector(".product-detail-v47");
    return {
      gridLabel: grid?.getAttribute("aria-label") ?? null,
      gridItems: grid ? [...grid.querySelectorAll("li")].map((li) => li.innerText.trim()) : [],
      selects: document.querySelectorAll(".inline-detail select").length,
      detailWidth: inline ? { client: inline.clientWidth, scroll: inline.scrollWidth } : null,
      columns: productDetail ? getComputedStyle(productDetail).gridTemplateColumns : null,
    };
  });
  console.log(`  expanded ${JSON.stringify(detail)}`);
  await page.screenshot({ path: `/tmp/ref47-${width}-expanded.png` });

  await page.getByRole("button", { name: "Карточка" }).first().click();
  await page.waitForTimeout(100);
  const card = await page.evaluate(() => ({
    gridItems: document.querySelectorAll(".product-detail-v47 .grind-grid li").length,
    title: document.querySelector(".detail-title")?.innerText,
    back: [...document.querySelectorAll("button")].map((b) => b.innerText.trim()).find((t) => t.includes("Вернуться")),
    pageScrollWidth: document.documentElement.scrollWidth,
    innerWidth,
  }));
  console.log(`  card ${JSON.stringify(card)}`);
  await page.screenshot({ path: `/tmp/ref47-${width}-card.png` });
  await page.close();
}
await browser.close();
