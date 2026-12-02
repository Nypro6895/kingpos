"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Keep this form's existing actions above an overlay keyboard. */
export function CustomerFormActions({ children }: { children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controls = element.current;
    if (!controls) return;
    const resetKeyboard = () => {
      controls.removeAttribute("data-keyboard-open");
      controls.style.removeProperty("--customer-keyboard-inset");
    };
    resetKeyboard();
    const viewport = window.visualViewport;
    if (!viewport) return resetKeyboard;
    let frame = 0;
    let active = true;
    const update = () => {
      if (!active) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!active) return;
        let scrollport = controls.parentElement;
        while (scrollport && !/(auto|scroll|hidden)/.test(getComputedStyle(scrollport).overflowY)) scrollport = scrollport.parentElement;
        // WebKit's visual-viewport pan is already reflected in scrollport bounds.
        const keyboardOpen = Math.abs(viewport.scale - 1) < 0.01 && window.innerHeight - viewport.height > 24;
        controls.dataset.keyboardOpen = String(keyboardOpen);
        const inset = keyboardOpen ? Math.max(0, (scrollport?.getBoundingClientRect().bottom ?? window.innerHeight) - viewport.height) : 0;
        controls.style.setProperty("--customer-keyboard-inset", `${inset}px`);
        const focused = document.activeElement;
        if (keyboardOpen && focused instanceof HTMLElement && focused.matches("input,select,textarea") && controls.closest("form")?.contains(focused) && focused.getBoundingClientRect().bottom > controls.getBoundingClientRect().top - 12) focused.scrollIntoView({ block: "center", behavior: "auto" });
      });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    const form = controls.closest("form");
    form?.addEventListener("focusin", update);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      form?.removeEventListener("focusin", update);
      // Activity may hide this DOM before the keyboard sends its closing resize.
      resetKeyboard();
    };
  }, []);
  return <div className="customer-form-actions sm:col-span-2" ref={element}>{children}</div>;
}
