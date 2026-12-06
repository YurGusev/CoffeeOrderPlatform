import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  catalogContractSchemas,
  catalogResponseSchema,
  catalogSearchQueryError,
  decodeCatalogSearchQuery,
  isCatalogPricingInput,
  isCatalogProblem,
  isCatalogOperationProblem,
  isCatalogProductRef,
  isCatalogProductVariant,
  isCatalogSearchResponse,
  isCatalogVariantRef,
} from "../../packages/contracts/catalog-v1/dist/index.js";

const productRef = "prd_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const variantRef = "var_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const offerRef = "off_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const problem = {
  type: "about:blank",
  title: "VALIDATION_FAILED",
  status: 400,
  code: "VALIDATION_FAILED",
  detail: "Request validation failed",
  instance: "/api/client-v1/catalog/products",
  correlationId: "11111111-1111-4111-8111-111111111111",
  errors: [],
};

void test("Catalog query decoder validates source-contract fields and query error classification", () => {
  assert.deepEqual(decodeCatalogSearchQuery({}), {});
  for (const supplierDiscountBasisPoints of ["1000", "3500"])
    assert.deepEqual(
      decodeCatalogSearchQuery({ supplierDiscountBasisPoints }),
      { supplierDiscountBasisPoints: Number(supplierDiscountBasisPoints) },
    );
  for (const supplierDiscountBasisPoints of [
    "",
    "35",
    "3000",
    "01000",
    1000,
    null,
    ["1000", "3500"],
  ])
    assert.equal(
      decodeCatalogSearchQuery({ supplierDiscountBasisPoints }),
      undefined,
    );

  assert.deepEqual(decodeCatalogSearchQuery({ query: "coffee" }), {
    query: "coffee",
  });
  assert.deepEqual(decodeCatalogSearchQuery({ categoryCode: "kofe" }), {
    categoryCode: "kofe",
  });
  assert.deepEqual(decodeCatalogSearchQuery({ family: "tea" }), {
    family: "tea",
  });
  assert.deepEqual(
    decodeCatalogSearchQuery({
      query: "coffee",
      categoryCode: "chai-i-zielionyi-kofie-v-mieshkakh",
      family: "tea",
      mappedOnly: "true",
      availability: "Available",
      limit: "50",
      cursor: "abc_-",
    }),
    {
      query: "coffee",
      categoryCode: "chai-i-zielionyi-kofie-v-mieshkakh",
      family: "tea",
      mappedOnly: true,
      availability: "Available",
      limit: 50,
      cursor: "abc_-",
    },
  );
  assert.deepEqual(decodeCatalogSearchQuery({ query: "ﬃ" }), { query: "ﬃ" });
  assert.deepEqual(decodeCatalogSearchQuery({ query: `${"x".repeat(200)} ` }), {
    query: `${"x".repeat(200)} `,
  });
  assert.deepEqual(
    decodeCatalogSearchQuery({
      query: "coffee",
      availability: "Available",
      limit: "50",
      cursor: "abc_-",
    }),
    {
      query: "coffee",
      availability: "Available",
      limit: 50,
      cursor: "abc_-",
    },
  );
  for (const invalid of [
    null,
    [],
    { query: "" },
    { query: " " },
    { query: "x" },
    { query: "coffee", limit: "0" },
    { query: "coffee", limit: "01" },
    { query: "coffee", limit: "51" },
    { query: "coffee", limit: 5 },
    { query: "coffee", limit: ["1", "2"] },
    { query: "coffee", availability: "unknown" },
    { query: "coffee", cursor: "bad!" },
    { categoryCode: "" },
    { categoryCode: "Kofe" },
    { categoryCode: "kofe_chai" },
    { categoryCode: "kofe--chai" },
    { categoryCode: "-kofe" },
    { categoryCode: "x".repeat(101) },
    { categoryCode: 42 },
    { categoryCode: ["kofe"] },
    { mappedOnly: false },
    { mappedOnly: "false" },
    { mappedOnly: "True" },
    { mappedOnly: "1" },
    { mappedOnly: "" },
    { mappedOnly: true },
    { mappedOnly: ["true", "true"] },
    { family: "Coffee" },
    { family: "green" },
    { family: 42 },
    { family: ["tea"] },
    { query: "coffee", unexpected: true },
  ])
    assert.equal(
      decodeCatalogSearchQuery(invalid),
      undefined,
      JSON.stringify(invalid),
    );
  assert.equal(
    catalogSearchQueryError({ query: "coffee", cursor: "bad!" }),
    "INVALID_CURSOR",
  );
  assert.equal(catalogSearchQueryError({ cursor: "bad!" }), "INVALID_CURSOR");
  assert.equal(
    catalogSearchQueryError({ query: "x", cursor: "bad!" }),
    "VALIDATION_FAILED",
  );
  assert.equal(
    catalogSearchQueryError({ query: "coffee", cursor: ["a", "b"] }),
    "VALIDATION_FAILED",
  );
});

void test("Catalog runtime query schema accepts only the family enum", () => {
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
    catalogContractSchemas.query,
  );
  assert.equal(validate({ family: "coffee" }), true);
  assert.equal(validate({ family: "tea" }), true);
  for (const invalid of [
    { family: "espresso" },
    { family: 42 },
    { family: ["coffee"] },
    { family: "coffee", unexpected: true },
  ])
    assert.equal(validate(invalid), false, JSON.stringify(invalid));
});

void test("Catalog product, variant, search response and pricing input validators follow source schemas", () => {
  assert.equal(isCatalogProductRef(productRef), true);
  assert.equal(isCatalogProductRef("prd_01ARZ3NDEKTSV4RRFFQ69G5FAI"), false);
  assert.equal(isCatalogVariantRef(variantRef), true);
  assert.equal(isCatalogVariantRef("var_invalid"), false);

  const searchResponse = {
    snapshotRevision: "12",
    items: [
      {
        productRef,
        variantRef,
        displayName: "Coffee",
        unit: "gram",
        availability: "Available",
        mappingAvailable: true,
        imageUrl: "https://example.test/coffee.png",
      },
    ],
    nextCursor: null,
  };
  assert.equal(isCatalogSearchResponse(searchResponse), true);
  const promotion = {
    discountBasisPoints: 3500,
    minimumWeightRaw: "0",
    providerCreatedAt: "2026-09-14T04:55:24Z",
    providerUpdatedAt: "2026-09-14T04:55:24Z",
  };
  for (const supplierPromotions of [
    [],
    [promotion],
    [{ ...promotion, discountBasisPoints: 1000, minimumWeightRaw: "0.25" }],
  ])
    assert.equal(
      isCatalogSearchResponse({
        ...searchResponse,
        items: [{ ...searchResponse.items[0], supplierPromotions }],
      }),
      true,
    );
  for (const supplierPromotions of [
    null,
    [{ ...promotion, discountBasisPoints: 10001 }],
    [{ ...promotion, minimumWeightRaw: "-1" }],
    [{ ...promotion, providerCreatedAt: "2026-02-30T00:00:00Z" }],
    [{ ...promotion, expiresAt: "2026-09-21T00:00:00Z" }],
  ])
    assert.equal(
      isCatalogSearchResponse({
        ...searchResponse,
        items: [{ ...searchResponse.items[0], supplierPromotions }],
      }),
      false,
    );

  assert.equal(
    isCatalogSearchResponse({
      ...searchResponse,
      items: [{ ...searchResponse.items[0], categoryName: "Чай" }],
    }),
    true,
  );
  for (const categoryName of [null, "", "x".repeat(201), 42])
    assert.equal(
      isCatalogSearchResponse({
        ...searchResponse,
        items: [{ ...searchResponse.items[0], categoryName }],
      }),
      false,
    );
  assert.equal(
    isCatalogSearchResponse({
      ...searchResponse,
      items: [{ ...searchResponse.items[0], categoryCode: "kofe" }],
    }),
    true,
  );
  for (const categoryCode of [
    null,
    "",
    "Kofe",
    "kofe_chai",
    "kofe--chai",
    "-kofe",
    "x".repeat(101),
    42,
  ])
    assert.equal(
      isCatalogSearchResponse({
        ...searchResponse,
        items: [{ ...searchResponse.items[0], categoryCode }],
      }),
      false,
    );
  assert.equal(
    isCatalogSearchResponse({
      ...searchResponse,
      items: [{ ...searchResponse.items[0], extra: true }],
    }),
    false,
  );
  assert.equal(
    isCatalogSearchResponse({ ...searchResponse, nextCursor: "x".repeat(513) }),
    false,
  );

  const pricingInput = {
    productRef,
    variantRef,
    offerRef,
    snapshotRevision: "12",
    supplierUnitMinor: "12345",
    currency: "RUB",
    unit: "gram",
    availability: "Available",
    mappingRevision: "4",
    displayName: "Coffee",
  };
  assert.equal(isCatalogPricingInput(pricingInput), true);
  assert.equal(
    isCatalogPricingInput({ ...pricingInput, supplierUnitMinor: "01" }),
    false,
  );
  assert.equal(
    isCatalogPricingInput({ ...pricingInput, currency: "USD" }),
    false,
  );
  assert.equal(
    isCatalogPricingInput({ ...pricingInput, unexpected: true }),
    false,
  );
});

void test("Catalog response schemas include declared problem statuses and reject invalid problems", () => {
  const responseSchemas = catalogResponseSchema(
    catalogContractSchemas.searchResponse,
    200,
    [400, 401, 403, 503],
  );
  assert.deepEqual(Object.keys(responseSchemas), [
    "200",
    "400",
    "401",
    "403",
    "503",
  ]);
  assert.equal(responseSchemas["200"], catalogContractSchemas.searchResponse);
  for (const status of [400, 401, 403, 503])
    assert.equal(
      responseSchemas[String(status)],
      catalogContractSchemas.problem,
    );
  assert.equal(isCatalogProblem(problem), true);
  assert.equal(isCatalogProblem({ ...problem, status: 200 }), false);
  assert.equal(isCatalogProblem({ ...problem, unrecognized: true }), false);
  assert.equal(
    isCatalogProblem({ ...problem, instance: "relative path" }),
    false,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 503,
        title: "CATALOG_UNAVAILABLE",
        code: "CATALOG_UNAVAILABLE",
      },
      "search",
      503,
    ),
    true,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 503,
        title: "CATALOG_SNAPSHOT_INCOMPLETE",
        code: "CATALOG_SNAPSHOT_INCOMPLETE",
      },
      "pricing",
      503,
    ),
    true,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 503,
        title: "CATALOG_PRODUCT_NOT_FOUND",
        code: "CATALOG_PRODUCT_NOT_FOUND",
      },
      "search",
      503,
    ),
    false,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 404,
        title: "CATALOG_PRODUCT_NOT_FOUND",
        code: "CATALOG_PRODUCT_NOT_FOUND",
      },
      "pricing",
      404,
    ),
    true,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 404,
        title: "CATALOG_PRODUCT_NOT_FOUND",
        code: "CATALOG_PRODUCT_NOT_FOUND",
      },
      "search",
      404,
    ),
    false,
  );
});

void test("Catalog opt-in counts fixture stays inside the declared response contract", async () => {
  const [fixture] = JSON.parse(
    await readFile(
      new URL(
        "../../contracts/fixtures/positive/http/catalog-counts.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(isCatalogSearchResponse(fixture.body), true);
  assert.deepEqual(fixture.body.countsByAvailability, {
    Available: 5,
    Unavailable: 2,
    Stopped: 1,
  });
  assert.equal(fixture.body.items[0].grindOptionCount, 2);
});

void test("Catalog variant detail validator follows the accepted contract", () => {
  const variant = {
    productRef,
    variantRef,
    snapshotRevision: "12",
    availability: "Available",
    grindOptions: [
      { sourceGrindKeyHash: "a".repeat(64), displayName: "Средний помол" },
    ],
  };
  assert.equal(isCatalogProductVariant(variant), true);
  assert.equal(
    isCatalogProductVariant({
      ...variant,
      availability: "Unavailable",
      grindOptions: [],
    }),
    true,
  );
  for (const invalid of [
    undefined,
    null,
    { ...variant, productRef: "prd_invalid" },
    { ...variant, variantRef: "var_invalid" },
    { ...variant, snapshotRevision: "01" },
    { ...variant, availability: "Unknown" },
    { ...variant, grindOptions: undefined },
    {
      ...variant,
      grindOptions: [
        { sourceGrindKeyHash: "A".repeat(64), displayName: "Средний помол" },
      ],
    },
    {
      ...variant,
      grindOptions: [{ sourceGrindKeyHash: "a".repeat(64), displayName: "" }],
    },
    { ...variant, unexpected: true },
  ])
    assert.equal(
      isCatalogProductVariant(invalid),
      false,
      JSON.stringify(invalid),
    );

  const responseSchemas = catalogResponseSchema(
    catalogContractSchemas.variant,
    200,
    [400, 401, 403, 404, 503],
  );
  assert.deepEqual(Object.keys(responseSchemas), [
    "200",
    "400",
    "401",
    "403",
    "404",
    "503",
  ]);
  assert.equal(responseSchemas["200"], catalogContractSchemas.variant);
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 404,
        title: "CATALOG_PRODUCT_NOT_FOUND",
        code: "CATALOG_PRODUCT_NOT_FOUND",
      },
      "variant",
      404,
    ),
    true,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 200,
        title: "CATALOG_PRODUCT_NOT_FOUND",
        code: "CATALOG_PRODUCT_NOT_FOUND",
      },
      "variant",
      200,
    ),
    false,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 409,
        title: "CATALOG_PRODUCT_UNAVAILABLE",
        code: "CATALOG_PRODUCT_UNAVAILABLE",
      },
      "variant",
      409,
    ),
    false,
  );
  assert.equal(
    isCatalogOperationProblem(
      {
        ...problem,
        status: 503,
        title: "CATALOG_SNAPSHOT_INCOMPLETE",
        code: "CATALOG_SNAPSHOT_INCOMPLETE",
      },
      "variant",
      503,
    ),
    true,
  );
});
