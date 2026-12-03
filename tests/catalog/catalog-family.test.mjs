import assert from "node:assert/strict";
import test from "node:test";
import { sourceKeysForCatalogFamily } from "../../apps/catalog-service/dist/application/catalog-family.js";

void test("catalog families use only confirmed source keys and preserve legacy roots", () => {
  const coffee = sourceKeysForCatalogFamily("coffee");
  const tea = sourceKeysForCatalogFamily("tea");

  assert.deepEqual(coffee, [
    "kofe",
    "kofe/espresso-smesi",
    "kofe/monosorta",
    "kofe/mikroloty",
    "kofe/aromatizirovannyi-kofe",
  ]);
  assert.deepEqual(tea, [
    "chay",
    "chai-i-zielionyi-kofie-v-mieshkakh/cernyi-cai-indiia-meskami",
    "chai-i-zielionyi-kofie-v-mieshkakh/kitaiskii-cai-meskami",
    "chai-i-zielionyi-kofie-v-mieshkakh/zelenyi-cai-indiia-meskami",
    "chai-i-zielionyi-kofie-v-mieshkakh/zelenyi-cai-kitai-meskami",
  ]);

  for (const keys of [coffee, tea]) {
    assert.equal(new Set(keys).size, keys.length, "family keys must be unique");
    assert.ok(
      keys.every(
        (key) =>
          key.includes("/") ||
          ["kofe", "chay", "chai-i-zielionyi-kofie-v-mieshkakh"].includes(key),
      ),
      "child keys must remain rooted to avoid bare-slug collisions",
    );
  }
  assert.equal(coffee.includes("espresso-smesi"), false);
  assert.equal(coffee.includes("monosorta"), false);
  assert.equal(coffee.includes("mikroloty"), false);
  assert.equal(coffee.includes("aromatizirovannyi-kofe"), false);
  assert.equal(tea.includes("kitaiskii-cai-meskami"), false);
  assert.equal(
    tea.includes("chai-i-zielionyi-kofie-v-mieshkakh"),
    false,
    "the mixed root without a confirmed child must remain in Все",
  );
  assert.equal(
    tea.includes("chai-i-zielionyi-kofie-v-mieshkakh/unknown-child"),
    false,
  );
  assert.equal(
    coffee.includes("chai-i-zielionyi-kofie-v-mieshkakh"),
    false,
    "the mixed provider root must not be guessed as coffee",
  );
});
