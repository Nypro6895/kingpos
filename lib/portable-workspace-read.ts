"use client";

export type PortableWorkspaceResource = "catalog" | "settings" | "staff" | "report";
export type PortableWorkspaceReadQuery = { ids?: string[]; date?: string };
type Reference = { etag: string; value: unknown };
const references = new Set<PortableWorkspaceResource>(["catalog", "settings"]);

/** Read-only, document-local transport for one authorized POS generation.
 * Reference responses can use a conditional GET, but every GET still reaches
 * the authenticated server. Operational/financial data is never served from a
 * previous read. No customer data or credentials are persisted by this layer.
 */
export function createPortableWorkspaceReader(identity: string, fetcher: typeof fetch = fetch) {
  if (!identity) throw new Error("A Portable session is required.");
  const saved = new Map<string, Reference>();
  const requests = new Map<string, Promise<unknown>>();
  const controllers = new Set<AbortController>();
  let active = true;
  let epoch = 0;
  const metrics = { network: 0, joined: 0, notModified: 0, receivedBytes: 0 };
  const cancelled = () => new DOMException("The POS session changed.", "AbortError");

  async function read<T>(resource: PortableWorkspaceResource, query: PortableWorkspaceReadQuery = {}): Promise<T> {
    if (!active) throw cancelled();
    const params = new URLSearchParams({ resource });
    if (query.ids?.length) params.set("ids", [...new Set(query.ids)].sort().join(","));
    if (query.date) params.set("date", query.date);
    const key = params.toString();
    const pending = requests.get(key);
    if (pending) { metrics.joined++; return pending as Promise<T>; }
    const controller = new AbortController();
    const startedEpoch = epoch;
    controllers.add(controller);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const reference = references.has(resource) ? saved.get(key) : undefined;
    const request = Promise.resolve().then(async () => {
      if (!active || epoch !== startedEpoch) throw cancelled();
      metrics.network++;
      // Keep cancellation and a bounded read on browsers that do not yet have
      // AbortSignal.any (including the application's supported Safari range).
      timeout = setTimeout(() => controller.abort(new DOMException("The refresh timed out.", "TimeoutError")), 10000);
      const response = await fetcher("/api/pos/portable/workspace?" + key, {
        cache: "no-store",
        headers: { "X-Reylumi-Portable-Identity": identity, ...(reference ? { "If-None-Match": reference.etag } : {}) },
        signal: controller.signal,
      });
      if (!active || epoch !== startedEpoch || controller.signal.aborted) throw cancelled();
      if (response.status === 304 && reference) { metrics.notModified++; return reference.value; }
      if (!response.ok) {
        if ([401, 403, 409].includes(response.status)) saved.clear();
        throw Object.assign(new Error("Could not refresh this view. Your saved work is kept."), { status: response.status });
      }
      const body = await response.text();
      if (!active || epoch !== startedEpoch || controller.signal.aborted) throw cancelled();
      metrics.receivedBytes += new TextEncoder().encode(body).byteLength;
      const value: unknown = JSON.parse(body);
      const etag = response.headers.get("etag");
      if (references.has(resource) && etag) saved.set(key, { etag, value });
      return value;
    }).finally(() => {
      if (timeout !== undefined) clearTimeout(timeout);
      controllers.delete(controller);
      if (requests.get(key) === request) requests.delete(key);
    });
    requests.set(key, request);
    return request as Promise<T>;
  }

  return {
    read,
    snapshot: () => ({ ...metrics, pending: requests.size }),
    // Effect reattachment can occur without changing the authorized identity.
    // Retired attempts remain fenced by epoch even when a transport ignores abort.
    resume() { active = true; },
    dispose() {
      active = false; epoch++;
      for (const controller of controllers) controller.abort();
      controllers.clear(); requests.clear(); saved.clear();
    },
  };
}

export type PortableWorkspaceReader = ReturnType<typeof createPortableWorkspaceReader>;
