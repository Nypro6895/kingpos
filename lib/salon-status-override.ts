import type { SalonStatusOverride } from "@/types/salon-operating-status";
export function isSalonStatusDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function validateStatusOverride(input: SalonStatusOverride | null, today: string): SalonStatusOverride | null {
  if (input === null) return null;
  if (!input || !["open", "closed"].includes(input.mode) || !isSalonStatusDate(input.startsOn) || input.startsOn < today) throw new Error("Choose today or a future start date.");
  if (input.reopensOn !== null && (!isSalonStatusDate(input.reopensOn) || input.reopensOn <= input.startsOn)) throw new Error("Choose a reopening date after the closure starts.");
  return { mode: input.mode, startsOn: input.startsOn, reopensOn: input.reopensOn };
}
