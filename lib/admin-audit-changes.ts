// Compare the values already returned to the authorized audit viewer. No additional reads.
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function equalValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => equalValue(value, b[index]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && equalValue(a[key], b[key]));
}

export function adminAuditChanges(before: unknown, after: unknown) {
  if (!isRecord(before) || !isRecord(after)) return null;
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  return Array.from(fields).filter(key => !Object.hasOwn(before, key) || !Object.hasOwn(after, key)
    || !equalValue(before[key], after[key])).map(key => ({
      key,
      before: Object.hasOwn(before, key) ? JSON.stringify(before[key]) : "Not present",
      after: Object.hasOwn(after, key) ? JSON.stringify(after[key]) : "Not present",
    }));
}
