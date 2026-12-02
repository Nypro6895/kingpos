/** A read is acknowledged only after the server returns the exact accepted IDs. */
export function createNotificationViewedQueue(options: {
  send: (ids: string[], signal: AbortSignal) => Promise<{ ids: string[]; unreadCount?: number; scopeKey?: string }>;
  acknowledge: (response: { ids: string[]; unreadCount?: number; scopeKey?: string }) => void;
  available: () => boolean;
  failed?: () => void;
  delay?: number;
  retryDelays?: number[];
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
    const ids = [...pending].slice(0, 50);
    ids.forEach(id => pending.delete(id));
    let failed = false;
    try {
      const response = await options.send(ids, controller.signal);
      if (generation !== epoch || controller.signal.aborted) return;
      if (!Array.isArray(response.ids)) throw Error("Invalid read acknowledgement");
      const sent = new Set(ids);
      const accepted = [...new Set(response.ids.filter(id => typeof id === "string" && sent.has(id)))];
      accepted.forEach(id => confirmed.add(id));
      // Rejected IDs may no longer be accessible. Do not keep replaying them.
      options.acknowledge({ ...response, ids: accepted });
      failures = 0;
    } catch {
      if (generation !== epoch || controller.signal.aborted) return;
      ids.forEach(id => pending.add(id));
      failed = true;
      ++failures;
      options.failed?.();
    } finally {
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
