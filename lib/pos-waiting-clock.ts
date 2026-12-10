/** Due appointments create no realtime event until Waiting is read. Keep the
 * current, visible POS reconciled without touching its cart or draft. */
export function startPosWaitingClock(refresh: () => void) {
  const timer = window.setInterval(refresh, 15000);
  window.addEventListener("focus", refresh);
  window.addEventListener("online", refresh);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("online", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}
