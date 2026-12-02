export function marketProductKey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (/^internal:[a-z][a-z0-9-]{1,79}$/.test(value)) return value;
  if (/^external:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)) return value;
  return undefined;
}
export function marketProductId(key: unknown, kind: "internal" | "external"): string | undefined {
  const checked = marketProductKey(key);
  return checked?.startsWith(`${kind}:`) ? checked.slice(kind.length + 1) : undefined;
}
export function marketProductHref(kind: "internal" | "external", id: string): string {
  if (kind === "internal" && id === "booking-deposit") return "/market/booking-deposit";
  const key = marketProductKey(`${kind}:${id}`);
  if (!key) throw new Error("Invalid Market product identity");
  return `/market?plugin=${encodeURIComponent(key)}`;
}
