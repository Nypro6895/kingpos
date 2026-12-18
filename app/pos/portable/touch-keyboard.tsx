"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useSupplementalKeyboard, type PortableKeyboardRole } from "@/lib/portable-keyboard-preference";
import { desktopDevice } from "@/lib/portable-device-storage";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./touch-keyboard.module.css";

type Editor = HTMLInputElement | HTMLTextAreaElement;
const supported = new Set(["text", "search", "email", "tel", "password", "url", "number", "date", "time", "datetime-local"]);

export function PortableTouchKeyboard({ enabled: override, role = "pos", scopeSelector = "[data-portable-shell]", desktopOnly = false }: { enabled?: boolean; role?: PortableKeyboardRole; scopeSelector?: string; desktopOnly?: boolean }) {
  const deviceEnabled = useSupplementalKeyboard(role);
  const enabled = override ?? deviceEnabled;
  // Unmount on disable so the active editor, layout and native input mode reset.
  return enabled ? <TouchKeyboard scopeSelector={scopeSelector} desktopOnly={desktopOnly} role={role} /> : null;
}

function TouchKeyboard({ scopeSelector, desktopOnly, role }: { scopeSelector: string; desktopOnly: boolean; role: PortableKeyboardRole }) {
  const __vt = useWorkspaceTranslation();
  const [editor, setEditor] = useState<Editor | null>(null);
  useTransientOverlay(() => setEditor(null), Boolean(editor));
  const [shift, setShift] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const [kind, setKind] = useState<"text" | "name" | "numeric">("text");
  const [dateValue, setDateValue] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const activeEditor = useRef<Editor | null>(null);
  const originalModes = useRef(new Map<Editor, string | null>());

  useEffect(() => {
    if (desktopOnly && !desktopDevice()) return;
    const modes = originalModes.current;
    function eligible(target: EventTarget | null): target is Editor {
      return (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
        Boolean(target.closest(scopeSelector)) && (role !== "customer" || target.dataset.touchKeyboardType === "name") && !target.disabled && !target.readOnly &&
        !target.closest('[data-touch-keyboard="off"], [hidden], [inert]') &&
        (!(target instanceof HTMLInputElement) || supported.has(target.type));
    }
    // Suppress the device keyboard before pointer focus, rather than after it
    // has opened. Restore each original attribute when this instance retires.
    const suppress = (event: Event) => {
      const target = event.target;
      if (!eligible(target)) {
        if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && !panel.current?.contains(target)) setEditor(null);
        return;
      }
      if (!originalModes.current.has(target)) originalModes.current.set(target, target.dataset.touchKeyboardNativeMode ?? target.getAttribute("inputmode"));
      target.inputMode = "none";
    };
    function focus(event: FocusEvent) {
      const target = event.target;
      if (!eligible(target)) {
        if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && !panel.current?.contains(target)) setEditor(null);
        return;
      }
      const originalMode = originalModes.current.has(target) ? originalModes.current.get(target) : target.getAttribute("inputmode");
      suppress(event);
      setEditor(target);
      setDateValue(target.value);
      if (activeEditor.current !== target) {
        const numeric = target.dataset.touchKeyboardType === "numeric" || target instanceof HTMLInputElement &&
          (["tel", "number"].includes(target.type) || originalMode === "numeric" || originalMode === "decimal");
        setKind(numeric ? "numeric" : target.dataset.touchKeyboardType === "name" ? "name" : "text");
        setSymbols(false);
        setShift(target.dataset.touchKeyboardType === "name" && target.value.length === 0);
      }
      activeEditor.current = target;
    }
    function outside(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (!panel.current?.contains(target) && !target.closest('[data-touch-keyboard-keep]') && !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) setEditor(null);
    }
    document.addEventListener("focusin", focus);
    document.addEventListener("pointerdown", suppress, true);
    // Clicking an already focused field should reopen a dismissed keyboard.
    const click = (event: MouseEvent) => focus(event as unknown as FocusEvent);
    document.addEventListener("click", click);
    // Wait for the click to commit before collapsing the keyboard; otherwise
    // bottom-anchored actions can move away between pointerdown and pointerup.
    document.addEventListener("click", outside);
    const dismiss = () => setEditor(null);
    document.addEventListener("kingpos:hide-touch-keyboard", dismiss);
    if (eligible(document.activeElement)) focus({ target: document.activeElement } as unknown as FocusEvent);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("pointerdown", suppress, true);
      document.removeEventListener("click", click);
      document.removeEventListener("click", outside);
      document.removeEventListener("kingpos:hide-touch-keyboard", dismiss);
      for (const [target, value] of modes) {
        if (value === null) target.removeAttribute("inputmode"); else target.setAttribute("inputmode", value);
      }
      modes.clear();
    };
  }, [scopeSelector, desktopOnly, role]);

  useEffect(() => {
    if (!editor) return;
    const shell = editor.closest<HTMLElement>(scopeSelector);
    const oldPadding = shell?.style.paddingBottom ?? "";
    const oldInputMode = originalModes.current.get(editor) ?? null;
    editor.setAttribute("inputmode", "none");
    const resize = () => {
      if (shell) shell.style.paddingBottom = `${panel.current?.offsetHeight ?? 240}px`;
      if (shell) shell.dataset.touchKeyboardOpen = "true";
      document.documentElement.style.setProperty("--portable-keyboard-height", `${panel.current?.offsetHeight ?? 240}px`);
      editor.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    const observer = new ResizeObserver(resize);
    if (panel.current) observer.observe(panel.current);
    const disconnect = new MutationObserver(() => {
      if (!editor.isConnected || editor.disabled || editor.readOnly || editor.closest("[hidden], [inert]")) setEditor(null);
    });
    disconnect.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "inert", "disabled", "readonly"] });
    return () => {
      observer.disconnect(); disconnect.disconnect();
      if (oldInputMode === null) editor.removeAttribute("inputmode"); else editor.setAttribute("inputmode", oldInputMode);
      if (shell) shell.style.paddingBottom = oldPadding;
      if (shell) delete shell.dataset.touchKeyboardOpen;
      document.documentElement.style.removeProperty("--portable-keyboard-height");
    };
  }, [editor, scopeSelector]);

  function insert(text: string, erase = false) {
    if (!editor || !editor.isConnected || editor.disabled || editor.readOnly || editor.closest("[hidden], [inert]")) return;
    const start = editor.selectionStart ?? editor.value.length;
    const end = editor.selectionEnd ?? start;
    const previous = Array.from(editor.value.slice(0, start));
    const from = erase && start === end ? start - (previous.at(-1)?.length ?? 0) : start;
    const value = editor.value.slice(0, from) + text + editor.value.slice(end);
    if (!erase && editor.maxLength >= 0 && value.length > editor.maxLength) return;
    const prototype = editor instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(editor, value);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
    editor.focus({ preventScroll: true });
    if (editor.type !== "number") {
      try { editor.setSelectionRange(from + text.length, from + text.length); } catch { /* Non-text input. */ }
    }
  }

  if (!editor || (desktopOnly && !desktopDevice())) return null;
  const dateEditor = editor instanceof HTMLInputElement && ["date", "time", "datetime-local"].includes(editor.type);
  function setDate(text: string) {
    if (!editor) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(editor, text);
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
    setDateValue(text);
  }
  const letters = kind === "name" ? "qwertyuiopasdfghjklzxcvbnm'-" : symbols ? "1234567890@#$%&*()-+_/:;!?.,'\"=<>[]{}\\|^~`" : "qwertyuiopasdfghjklzxcvbnm";
  const letterRows = symbols && kind !== "name" ? [letters] : ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
  return createPortal(<div ref={panel} className={`${styles.keyboard} ${kind === "numeric" ? styles.numericKeyboard : ""}`} data-touch-keyboard-kind={kind} data-touch-keyboard-role={role} role="group" aria-label={__vt("Touch keyboard")} onPointerDown={(event) => { if ((event.target as HTMLElement).closest("button")) event.preventDefault(); }}>
    <div className={styles.top}><span><WorkspaceText text={editor.getAttribute("aria-label") || editor.placeholder || "Touch keyboard"} /></span><button type="button" onClick={() => setEditor(null)}><WorkspaceText text="Hide keyboard" /></button></div>
    {dateEditor ? <div className={styles.row}>
      {editor.type !== "time" && <label><WorkspaceText text="Date" /> <input aria-label={__vt("Touch date")} type="date" min={editor.min.slice(0,10)} max={editor.max.slice(0,10)} value={dateValue.slice(0,10)} onChange={event => setDate(editor.type === "date" ? event.target.value : `${event.target.value}T${dateValue.slice(11,16) || "09:00"}`)} /></label>}
      {editor.type !== "date" && <label><WorkspaceText text="Time" /> <select aria-label={__vt("Touch time")} value={editor.type === "time" ? dateValue : dateValue.slice(11,16)} onChange={event => setDate(editor.type === "time" ? event.target.value : `${dateValue.slice(0,10)}T${event.target.value}`)}>{Array.from({length:96}, (_,i) => {const time = `${String(Math.floor(i/4)).padStart(2,"0")}:${String(i%4*15).padStart(2,"0")}`; return <option key={time}>{time}</option>;})}</select></label>}
    </div> : kind === "numeric" ? <><div className={styles.numeric}>
      {Array.from("789456123.0").map(key => <button type="button" key={key} onClick={() => insert(key)}>{key}</button>)}
      <button type="button" aria-label={__vt("Backspace")} onClick={() => insert("", true)}>⌫</button>
    </div><div className={styles.row}><button type="button" onClick={() => setEditor(null)}><WorkspaceText text="Done" /></button></div></> : <><div className={`${styles.letters} ${symbols && kind !== "name" ? styles.symbols : ""}`}>{letterRows.map((row,index)=><div className={styles.letterRow} key={index}>{Array.from(row).map((letter) => <button type="button" key={letter} onClick={() => insert(shift ? letter.toUpperCase() : letter)}>{shift ? letter.toUpperCase() : letter}</button>)}{index===0&&<button type="button" aria-label={__vt("Backspace")} onClick={() => insert("", true)}>⌫</button>}</div>)}</div>
    <div className={styles.row}>
      <button type="button" aria-pressed={shift} onClick={() => setShift(!shift)}><WorkspaceText text="Shift" /></button>
      {kind === "name" && <><button type="button" onClick={() => insert("'")}>&apos;</button><button type="button" onClick={() => insert("-")}>-</button></>}
      {kind !== "name" && <button type="button" onClick={() => setSymbols(!symbols)}><WorkspaceText text={symbols ? "ABC" : "123 / @"} /></button>}
      <button type="button" className={styles.space} onClick={() => insert(" ")}><WorkspaceText text="Space" /></button>
      {editor instanceof HTMLTextAreaElement && <button type="button" onClick={() => insert("\n")}><WorkspaceText text="New line" /></button>}
      <button type="button" onClick={() => setEditor(null)}><WorkspaceText text="Done" /></button>
    </div></>}
  </div>, editor.closest("dialog[open]") ?? document.body);
}
