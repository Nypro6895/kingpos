/** Observe actual foreground reading; hidden or covered rows never count. */
export function observeNotificationViews(root: HTMLElement, viewed: (id: string) => void) {
  const visible = new Map<Element, number>();
  const started = new Map<Element, number>();
  const submitted = new Set<Element>();
  const isReadable = (row: HTMLElement) => {
    if (document.visibilityState !== "visible" || !document.hasFocus() || !row.isConnected ||
      row.dataset.unread !== "true" || row.closest('[inert],[aria-hidden="true"]')) return false;
    const style = getComputedStyle(row);
    if (style.visibility !== "visible" || Number(style.opacity) === 0 || !row.getClientRects().length) return false;
    const box = row.getBoundingClientRect();
    if (box.height <= 0 || box.width <= 0) return false;
    // Hit testing also detects a dialog, retained hidden page, or closed popover.
    const x = Math.min(window.innerWidth - 1, Math.max(0, box.left + box.width / 2));
    const samples = [0.15, 0.35, 0.5, 0.65, 0.85];
    return samples.filter(part => {
      const y = box.top + box.height * part;
      if (y < 0 || y >= window.innerHeight) return false;
      const hit = document.elementFromPoint(x, y);
      return hit !== null && row.contains(hit);
    }).length >= 4;
  };
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      visible.set(entry.target, entry.intersectionRatio);
      if (!entry.isIntersecting || entry.intersectionRatio < 0.75) started.delete(entry.target);
    }
  }, { threshold: [0, 0.75, 1] });
  root.querySelectorAll<HTMLElement>('[data-notification-id][data-unread="true"]').forEach(row => observer.observe(row));
  const reset = () => started.clear();
  window.addEventListener("blur", reset);
  document.addEventListener("visibilitychange", reset);
  const interval = setInterval(() => {
    for (const [element, ratio] of visible) {
      if (submitted.has(element)) continue;
      const row = element as HTMLElement;
      if (ratio < 0.75 || !isReadable(row)) { started.delete(row); continue; }
      const since = started.get(row);
      if (since === undefined) started.set(row, performance.now());
      else if (performance.now() - since >= 1_000) {
        const id = row.dataset.notificationId;
        if (id) { submitted.add(row); viewed(id); }
        started.delete(row);
      }
    }
  }, 100);
  return () => {
    observer.disconnect(); clearInterval(interval); started.clear();
    window.removeEventListener("blur", reset);
    document.removeEventListener("visibilitychange", reset);
  };
}
