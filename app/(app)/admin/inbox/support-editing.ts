"use client";

import { useEffect } from "react";

// A software keyboard can shrink or pan the visual viewport without changing
// the document viewport. Keep the text and primary action together when possible.
export function revealSupportInput(input: HTMLTextAreaElement) {
  const viewport = window.visualViewport;
  const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector(".admin-topbar")?.getBoundingClientRect().bottom ?? 0) + 12;
  const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 12;
  const text = input.getBoundingClientRect();
  const action = input.form?.querySelector<HTMLElement>("[data-support-primary]")?.getBoundingClientRect();
  const height = Math.min(bottom - top, (action?.bottom ?? text.bottom) - text.top);
  if (text.top >= top && text.top + height <= bottom) return;
  const offset = text.top - top - Math.max(0, (bottom - top - height) / 2);
  window.scrollBy({ top: offset, behavior: "instant" });
}

export function focusSupportInput(input: HTMLTextAreaElement) {
  input.focus({ preventScroll: true });
  revealSupportInput(input);
}

export function useSupportViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    let frame = 0;
    function align() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const input = document.activeElement;
        if (input instanceof HTMLTextAreaElement && input.hasAttribute("data-support-input")) revealSupportInput(input);
      });
    }
    viewport?.addEventListener("resize", align);
    window.addEventListener("resize", align);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", align);
      window.removeEventListener("resize", align);
    };
  }, []);
}

const reviewed = new WeakSet<Event>();
export function useSupportDraftGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    function check(event: Event) {
      if (reviewed.has(event) || event.defaultPrevented) return;
      reviewed.add(event);
      if (!window.confirm("Leave this page and discard unsaved support drafts?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    function search(event: SubmitEvent) {
      if (event.target instanceof HTMLFormElement && event.target.matches(".admin-search-form, .admin-page-size, .admin-global-search")) check(event);
    }
    function guard(event: MouseEvent) {
      if (event.defaultPrevented || reviewed.has(event) || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.download || (link.target && link.target !== "_self") || link.origin !== location.origin) return;
      if (link.pathname === location.pathname && link.search === location.search) return;
      // The dashboard handles queue navigation and opens record drawers in place.
      if (location.pathname === "/admin") {
        if (link.matches(".dashboard-queue-tabs a, .dashboard-queue-filters a, .dashboard-pagination a")) return;
        if (!link.hasAttribute("data-full-page") && /^\/admin\/(users|locations|businesses)\/[0-9a-f-]{36}$/i.test(link.pathname)
          && (new URLSearchParams(link.search).get("tab") !== "security" || link.hash === "#account-deletion")) return;
      }
      check(event);
    }
    window.addEventListener("beforeunload", warn);
    window.addEventListener("click", guard, true);
    window.addEventListener("submit", search, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("click", guard, true);
      window.removeEventListener("submit", search, true);
    };
  }, [dirty]);
}
