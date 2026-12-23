"use client";

import { useEffect, useEffectEvent, useTransition } from "react";
import { useRouter } from "next/navigation";

export const SUPPORT_ROUTE_REFRESH = "reylumi:admin-support-route-refresh";
export const canPollAdmin = () => document.visibilityState === "visible" && navigator.onLine !== false;

// One visible timer per subscriber, including pages restored from the browser's back/forward cache.
export function scheduleAdminPoll(interval: number, tick: () => void, {
  resume = tick, pause, initial = true, resetEvent,
}: { resume?: () => void; pause?: () => void; initial?: boolean; resetEvent?: string } = {}) {
  let timer: number | undefined;
  const stop = () => {
    window.clearInterval(timer);
    timer = undefined;
    pause?.();
  };
  const start = (refresh: boolean) => {
    if (!canPollAdmin()) { stop(); return; }
    if (timer !== undefined) return;
    timer = window.setInterval(() => { if (canPollAdmin()) tick(); }, interval);
    if (refresh) resume();
  };
  const sync = () => start(true);
  const reset = () => { stop(); start(false); };
  const setup = initial ? window.setTimeout(sync, 0) : undefined;
  if (!initial) start(false);
  if (resetEvent) window.addEventListener(resetEvent, reset);
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("offline", stop);
  window.addEventListener("online", sync);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", sync);
  return () => {
    window.clearTimeout(setup);
    stop();
    if (resetEvent) window.removeEventListener(resetEvent, reset);
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("offline", stop);
    window.removeEventListener("online", sync);
    window.removeEventListener("pagehide", stop);
    window.removeEventListener("pageshow", sync);
  };
}

export function InboxRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const refresh = useEffectEvent(() => {
    if (pending || document.querySelector('[data-admin-draft="true"], input:focus, select:focus, textarea:focus')) return;
    startTransition(() => router.refresh());
  });
  // The initial page already loaded the inbox. Start a new interval after a full support-route refresh.
  useEffect(() => scheduleAdminPoll(30_000, () => refresh(), {
    initial: false, resetEvent: SUPPORT_ROUTE_REFRESH,
  }), []);
  return null;
}
