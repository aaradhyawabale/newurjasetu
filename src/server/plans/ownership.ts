/**
 * Plan Ownership Metadata Helpers
 *
 * Uses `_ownerUserId` inside `inputsSnapshot` JSON until a dedicated indexed
 * `Plan.userId` foreign-key migration is applied to the production PostgreSQL DB.
 *
 * @license Apache-2.0
 */

export function parseJsonObject(val: string | Record<string, any>): Record<string, any> {
  if (val && typeof val === "object" && !Array.isArray(val)) return { ...val };
  try {
    const parsed = JSON.parse(String(val || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function extractPlanOwnerId(inputsSnapshot: string): string | null {
  const obj = parseJsonObject(inputsSnapshot);
  return typeof obj._ownerUserId === "string" ? obj._ownerUserId : null;
}

export function sanitizePlanForClient<T extends { inputsSnapshot: string }>(plan: T): T {
  const obj = parseJsonObject(plan.inputsSnapshot);
  if ("_ownerUserId" in obj) {
    delete obj._ownerUserId;
    return { ...plan, inputsSnapshot: JSON.stringify(obj) };
  }
  return plan;
}
