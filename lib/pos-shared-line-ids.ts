const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Legacy drafts retain the UUID inside their local UI key. Preserve that identity
// on every retry; generating a fresh ID here could duplicate a shared line.
export function sharedPosLines<T extends { id: string }>(lines: T[]): T[] {
  const seen = new Set<string>();
  return lines.map(line => {
    const id = line.id.startsWith("local-") ? line.id.slice(6) : line.id;
    if (!uuid.test(id) || seen.has(id.toLowerCase())) throw new Error("Invalid or duplicate service line ID. Reopen the ticket before saving.");
    seen.add(id.toLowerCase());
    return { ...line, id };
  });
}
