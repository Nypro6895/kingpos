export type StaffAvailableStart = { startLocal: string; startAt: string };

/** Keep only start choices for the requested salon date; end plans stay internal. */
export function staffAvailableStarts(value: unknown, date: string): StaffAvailableStart[] {
  if (!Array.isArray(value) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const starts = new Map<string, StaffAvailableStart>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") continue;
    const row = candidate as Record<string, unknown>;
    if (typeof row.startLocal !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.startLocal)
      || !row.startLocal.startsWith(`${date}T`) || typeof row.startAt !== "string" || !Number.isFinite(Date.parse(row.startAt))) continue;
    // A local clock cannot distinguish repeated DST instants. Preserve the first
    // available choice and submit its exact instant alongside the local clock.
    if (!starts.has(row.startLocal)) starts.set(row.startLocal, {startLocal: row.startLocal, startAt: row.startAt});
  }
  return [...starts.values()].sort((a, b) => a.startLocal.localeCompare(b.startLocal));
}
