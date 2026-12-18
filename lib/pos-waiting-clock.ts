/** Reconcile check-ins after missed realtime events without touching the
 * current POS cart or draft. Reading Waiting never admits a due appointment. */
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
