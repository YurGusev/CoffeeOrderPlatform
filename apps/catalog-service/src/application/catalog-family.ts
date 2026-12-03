export type CatalogFamily = "coffee" | "tea";

/**
 * Exact provider category keys confirmed by sanitized AROMA evidence.
 * Unknown keys deliberately remain outside both families and therefore stay in
 * the unfiltered catalog view.
 */
const FAMILY_SOURCE_KEYS: Readonly<Record<CatalogFamily, readonly string[]>> =
  Object.freeze({
    coffee: Object.freeze([
      "kofe",
      "kofe/espresso-smesi",
      "kofe/monosorta",
      "kofe/mikroloty",
      "kofe/aromatizirovannyi-kofe",
    ]),
    tea: Object.freeze([
      "chay",
      "chai-i-zielionyi-kofie-v-mieshkakh/cernyi-cai-indiia-meskami",
      "chai-i-zielionyi-kofie-v-mieshkakh/kitaiskii-cai-meskami",
      "chai-i-zielionyi-kofie-v-mieshkakh/zelenyi-cai-indiia-meskami",
      "chai-i-zielionyi-kofie-v-mieshkakh/zelenyi-cai-kitai-meskami",
    ]),
  });

export function sourceKeysForCatalogFamily(
  family: CatalogFamily,
): readonly string[] {
  return FAMILY_SOURCE_KEYS[family];
}
