export const INVOICE_PROJECTION_HEALTH_STALE_MS = 30_000;
export const INVOICE_PROJECTION_UNAVAILABLE_AFTER_MS = 300_000;

export type ProjectionState = "ready" | "lagging" | "unavailable";
export type ProjectionReason =
  "NOT_READY" | "LAG" | "HEALTH_STALE" | "QUARANTINE" | null;

export type ProjectionFacts = Readonly<{
  ready: boolean;
  lagMessages: number | null;
  lastPollAt: string | null;
  quarantined: boolean;
  now: string;
  healthStaleMs?: number;
  unavailableAfterMs?: number;
}>;

export type ProjectionDecision = Readonly<{
  state: ProjectionState;
  reason: ProjectionReason;
}>;

function ageMs(value: string, now: string): number | null {
  const instant = Date.parse(value);
  const current = Date.parse(now);
  if (!Number.isFinite(instant) || !Number.isFinite(current)) return null;
  return Math.max(current - instant, 0);
}

export function projectionDecision(facts: ProjectionFacts): ProjectionDecision {
  if (facts.quarantined) return { state: "unavailable", reason: "QUARANTINE" };
  if (!facts.ready) return { state: "unavailable", reason: "NOT_READY" };
  if (facts.lagMessages !== null && facts.lagMessages > 0)
    return { state: "lagging", reason: "LAG" };
  const healthStaleMs =
    facts.healthStaleMs ?? INVOICE_PROJECTION_HEALTH_STALE_MS;
  const unavailableAfterMs =
    facts.unavailableAfterMs ?? INVOICE_PROJECTION_UNAVAILABLE_AFTER_MS;
  const staleBy =
    facts.lastPollAt === null ? null : ageMs(facts.lastPollAt, facts.now);
  if (staleBy === null || staleBy > unavailableAfterMs)
    return { state: "unavailable", reason: "HEALTH_STALE" };
  if (staleBy > healthStaleMs)
    return { state: "lagging", reason: "HEALTH_STALE" };
  return { state: "ready", reason: null };
}

/**
 * Фильтры `/orders` доступны ровно тогда, когда реестр отдаёт `ready`:
 * один предикат для обоих чтений, чтобы `/orders?invoiceRef` не отвечал 200,
 * пока `/order-registry/invoices` отвечает 503 (health-stale тоже fail closed).
 */
export function invoiceFiltersAvailable(facts: ProjectionFacts): boolean {
  return projectionDecision(facts).state === "ready";
}
