/** A claim remains owned until its provider outcome has been persisted.
 * Preserve order per destination. Stop taking new work on a storage failure
 * and drain other active deliveries before the caller can exit or retry. */
export async function deliverClaimedMessages<T>(
  claimed: readonly T[], destination: (item: T) => string, deliver: (item: T) => Promise<void>,
) {
  const groups = new Map<string, T[]>();
  for (const item of claimed) {
    const key = destination(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const lanes = groups.values();
  let failure: { error: unknown } | undefined;
  async function worker() {
    for (const group of lanes) {
      for (const item of group) {
        if (failure) return;
        try { await deliver(item); }
        catch (error) { failure ??= { error }; return; }
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(2, groups.size)}, worker));
  if (failure) throw failure.error;
}
