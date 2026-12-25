"use client";

import { useEffect, useState, type RefObject } from "react";

type LoadResult<T> = { url: string; revision: number } & (
  | { data: T; error?: never }
  | { data?: never; error: string }
);

// Derive loading from the active request. A previous record is never rendered
// under the new selection, even before the previous effect's cleanup runs.
export function useWorkspaceRecord<T>(
  url: string | null,
  revision: number,
  matches: (value: T) => boolean,
  unavailable: string,
) {
  const [result, setResult] = useState<LoadResult<T> | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setResult({ url, revision, error: "Loading took too long. Check your connection and retry." });
    }, 20000);
    async function load(path: string) {
      try {
        const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
        const value = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setResult({ url: path, revision, error: typeof value?.error === "string" && value.error ? value.error : unavailable });
        } else {
          setResult({ url: path, revision, data: value });
        }
      } catch {
        if (!controller.signal.aborted) setResult({ url: path, revision, error: unavailable });
      } finally {
        window.clearTimeout(timer);
      }
    }
    void load(url);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [url, revision, unavailable]);

  const active = result?.url === url && result.revision === revision ? result : null;
  const data = active?.data && matches(active.data) ? active.data : null;
  return {
    data,
    loading: Boolean(url && !active),
    error: active && !data ? active.error || unavailable : "",
  };
}

// Page links and the shell search can leave the workspace without going through
// a drawer button. Respect new tabs and downloads, which keep the draft open.
export function useWorkspaceNavigationGuard(
  drawer: RefObject<HTMLElement | null>,
  open: boolean,
  canLeave: () => boolean,
) {
  useEffect(() => {
    if (!open) return;
    const unload = (event: BeforeUnloadEvent) => {
      const panel = drawer.current;
      if (panel?.matches('[data-admin-draft="true"]') || panel?.querySelector('[data-admin-draft="true"],form[aria-busy="true"]')) {
        event.preventDefault();
      }
    };
    const guard = (event: Event) => {
      if (event.defaultPrevented || canLeave()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const follow = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target === "_blank" || link.hasAttribute("download") || link.origin !== location.origin) return;
      if (link.pathname === "/admin/users/evidence" || (link.hash && link.pathname === location.pathname && link.search === location.search)) return;
      guard(event);
    };
    const search = (event: SubmitEvent) => {
      if (event.target instanceof HTMLFormElement && event.target.matches(".admin-global-search")
        && String(new FormData(event.target).get("q") ?? "").trim().length >= 2) guard(event);
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", follow, true);
    document.addEventListener("submit", search, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", follow, true);
      document.removeEventListener("submit", search, true);
    };
  }, [drawer, open, canLeave]);
}
