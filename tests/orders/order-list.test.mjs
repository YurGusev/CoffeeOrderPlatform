import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeOrderListCursor,
  encodeOrderListCursor,
  parseOrderListQuery,
} from "../../apps/orders-service/dist/domain/order-list.js";

const orderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const customerRef = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";

function codeOf(work) {
  try {
    work();
    return undefined;
  } catch (error) {
    return error?.code;
  }
}

void test("parses canonical list filters and defaults", () => {
  const parsed = parseOrderListQuery(undefined);
  assert.equal(parsed.limit, 20);
  assert.equal(parsed.cursor, null);
  assert.deepEqual(parsed.filter, {});
  assert.equal(parsed.filterHash.length, 43);

  const filtered = parseOrderListQuery({
    status: "Draft",
    createdFrom: "2026-09-01T00:00:00Z",
    createdTo: "2026-09-02T00:00:00Z",
    orderRef,
    customerRef,
    limit: "50",
  });
  assert.deepEqual(filtered.filter, {
    status: "Draft",
    createdFrom: "2026-09-01T00:00:00.000000Z",
    createdTo: "2026-09-02T00:00:00.000000Z",
    orderRef,
    customerRef,
  });
  assert.equal(filtered.limit, 50);
  assert.equal(
    filtered.filterHash,
    parseOrderListQuery({
      status: "Draft",
      createdFrom: "2026-09-01T00:00:00.000000Z",
      createdTo: "2026-09-02T00:00:00.000000Z",
      orderRef,
      customerRef,
      limit: "20",
    }).filterHash,
  );
});

void test("rejects invalid list filters", () => {
  for (const query of [
    { unknown: "1" },
    { status: "Confirmed\n" },
    { status: ["Draft", "Confirmed"] },
    { status: "" },
    { createdFrom: "2026-09-01" },
    {
      createdFrom: "2026-09-01T00:00:00+03:00",
      createdTo: "2026-09-01T00:00:00Z",
    },
    {
      createdTo: "2026-09-01T00:00:00.000000Z",
      createdFrom: "2026-09-02T00:00:00.000000Z",
    },
    { orderRef: "ord_invalid" },
    { customerRef: "cus_invalid" },
    { limit: "0" },
    { limit: "51" },
    { limit: "2.0" },
  ])
    assert.equal(
      codeOf(() => parseOrderListQuery(query)),
      "VALIDATION_FAILED",
      JSON.stringify(query),
    );
});

void test("round-trips a filter-bound cursor and rejects tampering", () => {
  const { filterHash } = parseOrderListQuery({ status: "Draft" });
  const cursor = encodeOrderListCursor(
    { createdAt: "2026-09-01T10:00:00.123456Z", orderRef },
    filterHash,
  );
  assert.deepEqual(decodeOrderListCursor(cursor, filterHash), {
    createdAt: "2026-09-01T10:00:00.123456Z",
    orderRef,
  });
  assert.equal(
    codeOf(() => decodeOrderListCursor(cursor, "a".repeat(43))),
    "INVALID_CURSOR",
  );

  for (const invalid of [
    "",
    "not-a-cursor",
    "a".repeat(513),
    Buffer.from('{"v":2}', "utf8").toString("base64url"),
    Buffer.from(
      JSON.stringify({
        createdAt: "2026-09-01T10:00:00.123Z",
        filterHash,
        orderRef,
        v: 1,
      }),
      "utf8",
    ).toString("base64url"),
  ])
    assert.equal(
      codeOf(() => decodeOrderListCursor(invalid, filterHash)),
      "INVALID_CURSOR",
      invalid,
    );
});
