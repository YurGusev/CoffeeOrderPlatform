import { Ajv2020 } from "ajv/dist/2020.js";
import type { AnySchema, ValidateFunction } from "ajv";
import type {
  CatalogProductVariant,
  CatalogSearchResponse,
} from "@coffee-platform/generated-client-v1";
import { clientV1Schemas } from "@coffee-platform/generated-client-v1/runtime-schemas.gen.js";
import type { CatalogPricingInput } from "@coffee-platform/generated-internal-v1";

export type {
  CatalogProductSummary,
  CatalogProductVariant,
  CatalogSearchResponse,
} from "@coffee-platform/generated-client-v1";
export type { CatalogPricingInput } from "@coffee-platform/generated-internal-v1";

type RuntimeSchema = AnySchema;
type CatalogRuntimeSchemas = Readonly<{
  searchResponse: RuntimeSchema;
  variant: RuntimeSchema;
  pricingInput: RuntimeSchema;
  problem: RuntimeSchema;
  query: RuntimeSchema;
  productRef: RuntimeSchema;
  variantRef: RuntimeSchema;
}>;

function isStrictDateTime(value: string): boolean {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/u.exec(
      value,
    );
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59)
    return false;
  const leapYear = year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][month - 1];
  if (day < 1 || day > (daysInMonth ?? 0)) return false;
  const zone = match[7];
  if (zone === undefined) return false;
  if (zone !== "Z") {
    const offset = /^(?:[+-])(\d{2}):(\d{2})$/u.exec(zone);
    if (offset === null || Number(offset[1]) > 23 || Number(offset[2]) > 59)
      return false;
  }
  return true;
}

const ajv: Ajv2020 = new Ajv2020({ allErrors: true, strict: true });
ajv.addFormat("date-time", {
  type: "string",
  validate: (value: string) => {
    const temporal = (
      globalThis as {
        Temporal?: { Instant?: { from: (input: string) => unknown } };
      }
    ).Temporal;
    if (temporal?.Instant?.from === undefined) return isStrictDateTime(value);
    try {
      temporal.Instant.from(value);
      return true;
    } catch {
      return false;
    }
  },
});
ajv.addFormat("uri-reference", {
  type: "string",
  validate: (value: string) =>
    URL.canParse(value, "https://coffeeorderplatform.local"),
});
ajv.addFormat("uri", {
  type: "string",
  validate: (value: string) => URL.canParse(value),
});

// These schemas mirror the Catalog components in the two OpenAPI source contracts.
// Catalog's runtime schema aliases are not yet emitted by the types-only generator.
const productRefSchema = {
  type: "string",
  pattern: "^prd_[0-9A-HJKMNP-TV-Z]{26}$",
} as const;
const variantRefSchema = {
  type: "string",
  pattern: "^var_[0-9A-HJKMNP-TV-Z]{26}$",
} as const;
const grindOptionsSchema = {
  type: "array",
  maxItems: 100,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["sourceGrindKeyHash", "displayName"],
    properties: {
      sourceGrindKeyHash: { type: "string", pattern: "^[0-9a-f]{64}$" },
      displayName: { type: "string", minLength: 1, maxLength: 200 },
    },
  },
} as const;
const catalogProductSummarySchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "productRef",
    "variantRef",
    "displayName",
    "unit",
    "availability",
    "mappingAvailable",
  ],
  properties: {
    productRef: productRefSchema,
    variantRef: variantRefSchema,
    displayName: { type: "string", minLength: 1, maxLength: 200 },
    categoryName: { type: "string", minLength: 1, maxLength: 200 },
    categoryCode: {
      type: "string",
      minLength: 1,
      maxLength: 100,
      pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
    },
    prices: clientV1Schemas.CatalogPrices,
    supplierPromotions: {
      type: "array",
      items: clientV1Schemas.CatalogSupplierPromotion,
    },
    unit: { type: "string", enum: ["piece", "gram", "kilogram"] },
    availability: {
      type: "string",
      enum: ["Available", "Unavailable", "Stopped"],
    },
    mappingAvailable: { type: "boolean" },
    imageUrl: { type: "string", format: "uri", maxLength: 2048 },
    grindOptions: grindOptionsSchema,
    grindOptionCount: { type: "integer", minimum: 0, maximum: 100 },
  },
} as const;
const searchResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["snapshotRevision", "items", "nextCursor"],
  properties: {
    snapshotRevision: { type: "string", pattern: "^(0|[1-9][0-9]*)$" },
    items: { type: "array", maxItems: 50, items: catalogProductSummarySchema },
    nextCursor: { type: ["string", "null"], maxLength: 512 },
    policyVersionRef: {
      type: "string",
      pattern: "^pvr_[0-9A-HJKMNP-TV-Z]{26}$",
    },
    countsByAvailability: {
      type: "object",
      additionalProperties: false,
      required: ["Available", "Unavailable", "Stopped"],
      properties: {
        Available: { type: "integer", minimum: 0 },
        Unavailable: { type: "integer", minimum: 0 },
        Stopped: { type: "integer", minimum: 0 },
      },
    },
  },
} as const;
const pricingInputSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "productRef",
    "variantRef",
    "offerRef",
    "snapshotRevision",
    "supplierUnitMinor",
    "currency",
    "unit",
    "availability",
    "mappingRevision",
    "displayName",
  ],
  properties: {
    productRef: productRefSchema,
    variantRef: variantRefSchema,
    offerRef: { type: "string", pattern: "^off_[0-9A-HJKMNP-TV-Z]{26}$" },
    snapshotRevision: { type: "string", pattern: "^(0|[1-9][0-9]*)$" },
    supplierUnitMinor: { type: "string", pattern: "^-?(0|[1-9][0-9]*)$" },
    currency: { type: "string", const: "RUB" },
    unit: { type: "string", enum: ["piece", "gram", "kilogram"] },
    availability: {
      type: "string",
      enum: ["Available", "Unavailable", "Stopped"],
    },
    mappingRevision: { type: "string", pattern: "^(0|[1-9][0-9]*)$" },
    displayName: { type: "string", minLength: 1, maxLength: 200 },
    grindOptions: grindOptionsSchema,
  },
} as const;
const querySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    query: { type: "string" },
    categoryCode: {
      type: "string",
      minLength: 1,
      maxLength: 100,
      pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
    },
    family: { type: "string", enum: ["coffee", "tea"] },
    availability: {
      type: "string",
      enum: ["Available", "Unavailable", "Stopped"],
    },
    mappedOnly: { type: "string", const: "true" },
    includeCounts: { type: "string", const: "true" },
    supplierDiscountBasisPoints: { type: "integer", enum: [1000, 3500] },
    limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
    cursor: { type: "string", maxLength: 512, pattern: "^[A-Za-z0-9_-]*$" },
  },
} as const;

export const catalogContractSchemas: CatalogRuntimeSchemas = Object.freeze({
  searchResponse: searchResponseSchema,
  variant: clientV1Schemas.CatalogProductVariant,
  pricingInput: pricingInputSchema,
  problem: clientV1Schemas.ProblemDetails,
  query: querySchema,
  productRef: productRefSchema,
  variantRef: variantRefSchema,
});

const validateSearchResponse: ValidateFunction = ajv.compile(
  catalogContractSchemas.searchResponse,
);
const validatePricingInput: ValidateFunction = ajv.compile(
  catalogContractSchemas.pricingInput,
);
const validateVariant: ValidateFunction = ajv.compile(
  catalogContractSchemas.variant,
);
const validateProblem: ValidateFunction = ajv.compile(
  catalogContractSchemas.problem,
);
const validateQuery: ValidateFunction = ajv.compile(
  catalogContractSchemas.query,
);
const validateProductRef: ValidateFunction = ajv.compile(
  catalogContractSchemas.productRef,
);
const validateVariantRef: ValidateFunction = ajv.compile(
  catalogContractSchemas.variantRef,
);

export function isCatalogSearchResponse(
  value: unknown,
): value is CatalogSearchResponse {
  return validateSearchResponse(value) as boolean;
}

export function isCatalogPricingInput(
  value: unknown,
): value is CatalogPricingInput {
  return validatePricingInput(value) as boolean;
}

export function isCatalogProductVariant(
  value: unknown,
): value is CatalogProductVariant {
  return validateVariant(value) as boolean;
}

export function isCatalogProblem(
  value: unknown,
): value is Readonly<{ status: number; code: string; detail: string }> {
  return validateProblem(value) as boolean;
}

export function isCatalogProductRef(value: unknown): value is string {
  return validateProductRef(value) as boolean;
}

export function isCatalogVariantRef(value: unknown): value is string {
  return validateVariantRef(value) as boolean;
}

export type CatalogSearchQuery = Readonly<{
  query?: string;
  categoryCode?: string;
  family?: "coffee" | "tea";
  mappedOnly?: true;
  includeCounts?: true;
  availability?: "Available" | "Unavailable" | "Stopped";
  supplierDiscountBasisPoints?: 1000 | 3500;
  limit?: number;
  cursor?: string;
}>;

function validNormalizedQuery(query: string): boolean {
  const length = Array.from(
    query.trim().normalize("NFKC").toLowerCase(),
  ).length;
  return length >= 2 && length <= 200;
}

export function decodeCatalogSearchQuery(
  value: unknown,
): CatalogSearchQuery | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const raw = value as Record<string, unknown>;
  if (
    Object.keys(raw).some(
      (key) =>
        ![
          "query",
          "categoryCode",
          "family",
          "mappedOnly",
          "includeCounts",
          "availability",
          "supplierDiscountBasisPoints",
          "limit",
          "cursor",
        ].includes(key),
    )
  )
    return undefined;
  const query = raw["query"];
  if (
    query !== undefined &&
    (typeof query !== "string" || !validNormalizedQuery(query))
  )
    return undefined;
  const family = raw["family"];
  if (family !== undefined && family !== "coffee" && family !== "tea")
    return undefined;
  const mappedOnly = raw["mappedOnly"];
  if (mappedOnly !== undefined && mappedOnly !== "true") return undefined;
  const includeCounts = raw["includeCounts"];
  if (includeCounts !== undefined && includeCounts !== "true") return undefined;
  const discountValue = raw["supplierDiscountBasisPoints"];
  if (
    discountValue !== undefined &&
    discountValue !== "1000" &&
    discountValue !== "3500"
  )
    return undefined;
  const limitValue = raw["limit"];
  const limit =
    limitValue === undefined
      ? undefined
      : typeof limitValue === "string" &&
          /^(?:[1-9]|[1-4][0-9]|50)$/u.test(limitValue)
        ? Number(limitValue)
        : undefined;
  if (limitValue !== undefined && limit === undefined) return undefined;
  if (
    raw["availability"] !== undefined &&
    typeof raw["availability"] !== "string"
  )
    return undefined;
  if (raw["cursor"] !== undefined && typeof raw["cursor"] !== "string")
    return undefined;
  const decoded = {
    ...(query === undefined ? {} : { query }),
    ...(raw["categoryCode"] === undefined
      ? {}
      : { categoryCode: raw["categoryCode"] }),
    ...(family === undefined ? {} : { family }),
    ...(raw["availability"] === undefined
      ? {}
      : { availability: raw["availability"] }),
    ...(discountValue === undefined
      ? {}
      : { supplierDiscountBasisPoints: Number(discountValue) }),
    ...(limit === undefined ? {} : { limit }),
    ...(raw["cursor"] === undefined ? {} : { cursor: raw["cursor"] }),
  };
  if (
    !validateQuery({
      ...decoded,
      ...(mappedOnly === undefined ? {} : { mappedOnly }),
      ...(includeCounts === undefined ? {} : { includeCounts }),
    })
  )
    return undefined;
  return {
    ...(decoded as Omit<CatalogSearchQuery, "mappedOnly" | "includeCounts">),
    ...(mappedOnly === undefined ? {} : { mappedOnly: true }),
    ...(includeCounts === undefined ? {} : { includeCounts: true }),
  };
}

export function catalogSearchQueryError(
  value: unknown,
): "INVALID_CURSOR" | "VALIDATION_FAILED" {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const { cursor, ...query } = value as Record<string, unknown>;
    if (
      typeof cursor === "string" &&
      decodeCatalogSearchQuery(query) !== undefined
    )
      return "INVALID_CURSOR";
  }
  return "VALIDATION_FAILED";
}

const operationErrors = {
  search: {
    400: ["VALIDATION_FAILED", "INVALID_CURSOR"],
    401: ["AUTHENTICATION_REQUIRED"],
    403: ["ACTOR_CONTEXT_INVALID"],
    503: ["CATALOG_SNAPSHOT_INCOMPLETE", "CATALOG_UNAVAILABLE"],
  },
  variant: {
    400: ["VALIDATION_FAILED"],
    401: ["AUTHENTICATION_REQUIRED"],
    403: ["ACTOR_CONTEXT_INVALID"],
    404: ["CATALOG_PRODUCT_NOT_FOUND"],
    503: ["CATALOG_SNAPSHOT_INCOMPLETE", "CATALOG_UNAVAILABLE"],
  },
  pricing: {
    400: ["VALIDATION_FAILED"],
    401: ["SERVICE_AUTHENTICATION_REQUIRED"],
    403: ["SERVICE_DELEGATION_INVALID"],
    404: ["CATALOG_PRODUCT_NOT_FOUND"],
    503: ["CATALOG_SNAPSHOT_INCOMPLETE", "CATALOG_UNAVAILABLE"],
  },
} as const;

export function isCatalogOperationProblem(
  value: unknown,
  operation: "search" | "pricing" | "variant",
  status: number,
): value is Readonly<{ status: number; code: string; detail: string }> {
  if (!isCatalogProblem(value) || value.status !== status) return false;
  const codes = operationErrors[operation][
    status as keyof (typeof operationErrors)[typeof operation]
  ] as readonly string[] | undefined;
  return codes?.includes(value.code) ?? false;
}

export function catalogResponseSchema(
  successSchema: unknown,
  successStatus: 200,
  errorStatuses: readonly number[],
): Readonly<Record<string, unknown>> {
  return Object.fromEntries([
    [successStatus, successSchema],
    ...errorStatuses.map((status) => [status, catalogContractSchemas.problem]),
  ]);
}

export const contractPackage = {
  id: "@coffee-platform/contracts-catalog-v1",
  source: {
    manifest: "contracts/manifest.yaml",
    openapi: [
      "contracts/openapi/client-v1.yaml",
      "contracts/openapi/internal-v1.yaml",
    ],
    schemas: "contracts/schemas",
  },
} as const;
