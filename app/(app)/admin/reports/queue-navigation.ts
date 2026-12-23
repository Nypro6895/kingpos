type Query = Record<string, string | string[] | undefined>;

// Keep the destination local and preserve only filters understood by the originating list.
export function supportQueueHref(queue: "inbox" | "reports", query: Query, id?: string) {
  const params = new URLSearchParams();
  const keys = ["q", "status", "page", "pageSize"];
  if (queue === "reports") keys.push("priority", "assigned");
  for (const key of keys) {
    const raw = query[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value) params.set(key, value);
  }
  const path = `/admin/${queue}${id ? "/" + encodeURIComponent(id) : ""}`;
  return params.size ? `${path}?${params}` : path;
}
