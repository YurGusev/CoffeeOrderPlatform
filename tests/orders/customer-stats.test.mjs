import assert from "node:assert/strict";
import test from "node:test";
import { parseCustomerStatsQuery } from "../../apps/orders-service/dist/domain/order-customer-stats.js";
import { getCustomerOrderStats } from "../../apps/orders-service/dist/application/get-customer-order-stats.js";

const customerA = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const customerB = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAW";
const customerC = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAX";

function codeOf(work) {
  try {
    work();
    return undefined;
  } catch (error) {
    return error?.code;
  }
}

void test("parses one or many repeated customerRef query values", () => {
  assert.deepEqual(parseCustomerStatsQuery({ customerRef: customerA }), [
    customerA,
  ]);
  assert.deepEqual(parseCustomerStatsQuery({ customerRef: [customerA] }), [
    customerA,
  ]);
  assert.deepEqual(
    parseCustomerStatsQuery({ customerRef: [customerA, customerB, customerC] }),
    [customerA, customerB, customerC],
  );
});

void test("rejects malformed, unbounded, duplicate, and unknown stats queries", () => {
  const many = Array.from(
    { length: 51 },
    (_, index) => `cus_${index.toString().padStart(26, "0").slice(-26)}`,
  ).map((value, index) =>
    index === 0 ? customerA : `cus_01ARZ3NDEKTSV4RRFFQ69G5F${"A".repeat(5)}`,
  );
  for (const query of [
    undefined,
    null,
    {},
    [],
    { customerRef: undefined },
    { customerRef: "" },
    { customerRef: customerA, limit: "20" },
    { customerRef: [customerA, customerA] },
    { customerRef: "not-a-customer" },
    { customerRef: 42 },
    { customerRef: [customerA, customerB, ...many] },
  ])
    assert.equal(
      codeOf(() => parseCustomerStatsQuery(query)),
      "VALIDATION_FAILED",
      JSON.stringify(query),
    );
});

function fakeDeps({ existing, stats }) {
  const calls = [];
  return {
    calls,
    deps: {
      signInternalDelegation: (request) => {
        calls.push({ sign: request });
        return "delegation";
      },
      customer: {
        getExistence: async (request) => {
          calls.push({ existence: request });
          return new Set(
            request.customerRefs.filter((ref) => existing.has(ref)),
          );
        },
      },
      store: {
        customerStats: async (refs, options) => {
          calls.push({ stats: refs, options });
          return {
            items: stats.filter((item) => refs.includes(item.customerRef)),
            missingRefs: [],
          };
        },
      },
    },
  };
}

const statsA = {
  customerRef: customerA,
  orderCount: 3,
  orderTotals: [{ currency: "RUB", totalMinor: "1700" }],
  lastOrderAt: "2026-09-03T23:59:59.999999Z",
};

void test("returns owner aggregates and missingRefs for a partial batch", async () => {
  const { deps, calls } = fakeDeps({
    existing: new Set([customerA]),
    stats: [statsA],
  });
  const page = await getCustomerOrderStats(deps, {
    customerRefs: [customerA, customerB],
    correlationId: "corr-1",
    traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
    deadlineUtc: null,
    signal: new AbortController().signal,
  });
  assert.deepEqual(page, { items: [statsA], missingRefs: [customerB] });
  assert.deepEqual(calls.at(0).sign.operationId, "getCustomerExistence");
  assert.deepEqual(calls.at(0).sign.correlationId, "corr-1");
  assert.equal(calls.at(0).sign.deadlineUtc, null);
  assert.deepEqual(calls.at(1).existence.customerRefs, [customerA, customerB]);
  assert.equal(calls.at(1).existence.delegation, "delegation");
  assert.deepEqual(calls.at(2).stats, [customerA]);
});

void test("one unknown customer ref fails as CUSTOMER_NOT_FOUND without aggregating", async () => {
  const { deps, calls } = fakeDeps({ existing: new Set(), stats: [] });
  await assert.rejects(
    getCustomerOrderStats(deps, {
      customerRefs: [customerB],
      correlationId: "corr-2",
      deadlineUtc: null,
      signal: new AbortController().signal,
    }),
    (error) => error.code === "CUSTOMER_NOT_FOUND",
  );
  assert.equal(
    calls.some((call) => call.stats !== undefined),
    false,
  );
});

void test("keeps the request order of aggregates even when the owner returns fewer items", async () => {
  const statsC = {
    customerRef: customerC,
    orderCount: 0,
    orderTotals: [],
    lastOrderAt: null,
  };
  const { deps } = fakeDeps({
    existing: new Set([customerA, customerC]),
    stats: [statsA, statsC],
  });
  const page = await getCustomerOrderStats(deps, {
    customerRefs: [customerC, customerA],
    correlationId: "corr-3",
    deadlineUtc: null,
    signal: new AbortController().signal,
  });
  assert.deepEqual(
    page.items.map((item) => item.customerRef),
    [customerA, customerC],
  );
  assert.deepEqual(page.missingRefs, []);
});
