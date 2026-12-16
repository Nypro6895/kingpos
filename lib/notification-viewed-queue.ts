/** A read is acknowledged only after the server returns the exact accepted IDs. */
export function createNotificationViewedQueue(options: {
  send: (ids: string[], signal: AbortSignal) => Promise<{ ids: string[]; unreadCount?: number; scopeKey?: string; reconciled?: boolean }>;
  acknowledge: (response: { ids: string[]; unreadCount?: number; scopeKey?: string; reconciled?: boolean }) => void;
  available: () => boolean;
  failed?: (ids: string[]) => void;
  rejected?: (ids: string[]) => void;
  delay?: number;
  retryDelays?: number[];
  timeoutMs?: number;
}) {
  const pending = new Set<string>();
  const confirmed = new Set<string>();
  let running: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let failures = 0;
  const retries = options.retryDelays ?? [1_000, 3_000, 10_000, 30_000];
  function schedule(delay = options.delay ?? 150) {
    if (timer || running || !pending.size || !options.available()) return;
    timer = setTimeout(() => { timer = undefined; void flush(); }, delay);
  }
  async function flush() {
    if (running || !pending.size || !options.available()) return;
    const epoch = generation;
    const controller = new AbortController();
    running = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, options.timeoutMs ?? 15_000);
    const ids = [...pending].slice(0, 50);
    ids.forEach(id => pending.delete(id));
    let failed = false;
    try {
      const aborted = new Promise<never>((_, reject) => { controller.signal.addEventListener("abort", () => reject(new Error("Read acknowledgement cancelled.")), { once: true }); });
      const response = await Promise.race([options.send(ids, controller.signal), aborted]);
      if (generation !== epoch || controller.signal.aborted) return;
      if (!Array.isArray(response.ids)) throw Error("Invalid read acknowledgement");
      const sent = new Set(ids);
      const accepted = [...new Set(response.ids.filter(id => typeof id === "string" && sent.has(id)))];
      accepted.forEach(id => confirmed.add(id));
      // Rejected IDs may no longer be accessible. Do not keep replaying them.
      options.rejected?.(ids.filter(id => !accepted.includes(id)));
      options.acknowledge({ ...response, ids: accepted });
      failures = 0;
    } catch {
      if (generation !== epoch || (controller.signal.aborted && !timedOut)) return;
      ids.forEach(id => pending.add(id));
      failed = true;
      ++failures;
      options.failed?.(ids);
    } finally {
      clearTimeout(timeout);
      if (generation === epoch) {
        running = undefined;
        if (!failed) schedule();
        else if (failures <= retries.length) schedule(retries[failures - 1]);
      }
    }
  }
  return {
    enqueue(id: string) {
      if (!confirmed.has(id)) pending.add(id);
      schedule();
    },
    retry() { failures = 0; schedule(); },
    reset() {
      ++generation; running?.abort(); running = undefined;
      if (timer) clearTimeout(timer);
      timer = undefined; pending.clear(); confirmed.clear(); failures = 0;
    },
  };
}
