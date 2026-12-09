import { createHash } from "node:crypto";
import type { KafkaEnvelope } from "@coffee-platform/kafka-runtime";
import { canonicalJson, type JsonValue } from "@coffee-platform/idempotency";

/** Полный снимок состава счёта; v2 разрешает пустой snapshot. */
export type InvoiceAllocation = Readonly<{
  allocationRef: string;
  orderRef: string;
  orderItemRef: string;
  quantity: string;
  allocatedMinor: string | null;
  currency: "RUB";
  allocationStatus: "Pending" | "Review" | "Applied";
}>;
export type InvoiceAllocationsSnapshot = Readonly<{
  invoiceRef: string;
  sequence: string;
  payloadHash: string;
  allocations: readonly InvoiceAllocation[];
}>;
export type InvoiceEnvelope = KafkaEnvelope<Record<string, unknown>>;

const MESSAGE_TYPES = new Set([
  "InvoiceOrderAllocationsChanged.v1",
  "InvoiceOrderAllocationsChanged.v2",
]);
const STATUSES = new Set(["Pending", "Review", "Applied"]);
const ENVELOPE_INVALID = "INVOICE_CONSUMER_ENVELOPE_INVALID";
const SNAPSHOT_INVALID = "INVOICE_CONSUMER_SNAPSHOT_INVALID";
const MAX_INT64 = 9_223_372_036_854_775_807n;

function envelopeInvalid(): never {
  throw new TypeError(ENVELOPE_INVALID);
}
function plainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function sequence(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/u.test(value))
    envelopeInvalid();
  if (BigInt(value) > MAX_INT64) envelopeInvalid();
  return value;
}

/** Canonical envelope check; нарушение схемы Kafka-сообщения уходит в карантин. */
export function decodeInvoiceEnvelope(value: unknown): InvoiceEnvelope {
  if (!plainObject(value)) envelopeInvalid();
  if (value["envelopeVersion"] !== "1") envelopeInvalid();
  const messageType = value["messageType"];
  if (typeof messageType !== "string" || !MESSAGE_TYPES.has(messageType))
    envelopeInvalid();
  if (value["producer"] !== "invoices-command-handler") envelopeInvalid();
  if (
    typeof value["messageId"] !== "string" ||
    !/^msg_[0-9A-HJKMNP-TV-Z]{26}$/u.test(value["messageId"])
  )
    envelopeInvalid();
  if (typeof value["occurredAt"] !== "string") envelopeInvalid();
  const aggregate = value["aggregate"];
  if (!plainObject(aggregate) || aggregate["type"] !== "Invoice")
    envelopeInvalid();
  if (
    typeof aggregate["ref"] !== "string" ||
    !/^inv_[0-9A-HJKMNP-TV-Z]{26}$/u.test(aggregate["ref"])
  )
    envelopeInvalid();
  sequence(aggregate["version"]);
  const payload = value["payload"];
  if (!plainObject(payload)) envelopeInvalid();
  if (payload["invoiceRef"] !== aggregate["ref"]) envelopeInvalid();
  if (payload["sequence"] !== aggregate["version"]) envelopeInvalid();
  return value as InvoiceEnvelope;
}

/**
 * Семантика снимка: v1 без schemaVersion и с непустым составом, v2 с
 * schemaVersion "2" и допустимым пустым составом. Снимок заменяет состав целиком.
 */
export function readAllocationsSnapshot(
  envelope: InvoiceEnvelope,
): InvoiceAllocationsSnapshot {
  const payload = envelope.payload;
  const invoiceRef = payload["invoiceRef"];
  if (
    typeof invoiceRef !== "string" ||
    !/^inv_[0-9A-HJKMNP-TV-Z]{26}$/u.test(invoiceRef)
  )
    envelopeInvalid();
  const version = sequence(payload["sequence"]);
  const raw = payload["allocations"];
  if (!Array.isArray(raw)) envelopeInvalid();
  if (envelope.messageType === "InvoiceOrderAllocationsChanged.v2") {
    if (payload["schemaVersion"] !== "2") envelopeInvalid();
  } else if (Object.hasOwn(payload, "schemaVersion")) envelopeInvalid();
  else if (raw.length === 0) envelopeInvalid();
  const seenAllocations = new Set<string>();
  const seenItems = new Set<string>();
  const allocations: InvoiceAllocation[] = [];
  for (const item of raw) {
    if (!plainObject(item)) envelopeInvalid();
    const keys = [
      "allocationRef",
      "orderRef",
      "orderItemRef",
      "quantity",
      "allocatedMinor",
      "currency",
      "allocationStatus",
    ];
    if (
      Object.keys(item).length !== keys.length ||
      Object.keys(item).some((key) => !keys.includes(key))
    )
      envelopeInvalid();
    const allocationRef = item["allocationRef"];
    const orderRef = item["orderRef"];
    const orderItemRef = item["orderItemRef"];
    const quantity = item["quantity"];
    const allocatedMinor = item["allocatedMinor"];
    const status = item["allocationStatus"];
    if (
      typeof allocationRef !== "string" ||
      !/^alc_[0-9A-HJKMNP-TV-Z]{26}$/u.test(allocationRef) ||
      seenAllocations.has(allocationRef)
    )
      envelopeInvalid();
    if (
      typeof orderRef !== "string" ||
      !/^ord_[0-9A-HJKMNP-TV-Z]{26}$/u.test(orderRef) ||
      typeof orderItemRef !== "string" ||
      !/^itm_[0-9A-HJKMNP-TV-Z]{26}$/u.test(orderItemRef) ||
      seenItems.has(`${orderRef}|${orderItemRef}`)
    )
      envelopeInvalid();
    if (
      typeof quantity !== "string" ||
      !/^(0|[1-9][0-9]{0,5})(\.[0-9]{1,3})?$/u.test(quantity) ||
      /^0(\.0{1,3})?$/u.test(quantity)
    )
      envelopeInvalid();
    if (
      item["currency"] !== "RUB" ||
      typeof status !== "string" ||
      !STATUSES.has(status)
    )
      envelopeInvalid();
    if (
      allocatedMinor !== null &&
      (typeof allocatedMinor !== "string" ||
        !/^(0|[1-9][0-9]*)$/u.test(allocatedMinor))
    )
      envelopeInvalid();
    if ((status === "Applied") !== (allocatedMinor !== null)) envelopeInvalid();
    seenAllocations.add(allocationRef);
    seenItems.add(`${orderRef}|${orderItemRef}`);
    allocations.push({
      allocationRef,
      orderRef,
      orderItemRef,
      quantity,
      allocatedMinor,
      currency: "RUB",
      allocationStatus: status as InvoiceAllocation["allocationStatus"],
    });
  }
  return Object.freeze({
    invoiceRef,
    sequence: version,
    // Снимок — множество: порядок allocations в сообщении не должен менять hash,
    // иначе повтор с переставленными строками выглядел бы конфликтом ревизии.
    payloadHash: createHash("sha256")
      .update(
        canonicalJson({
          ...(payload as Record<string, JsonValue>),
          allocations: [...allocations].sort((left, right) =>
            left.allocationRef < right.allocationRef ? -1 : 1,
          ) as unknown as JsonValue,
        }),
      )
      .digest("hex"),
    allocations: Object.freeze(allocations),
  });
}

export function snapshotInvalid(): never {
  throw new TypeError(SNAPSHOT_INVALID);
}
