"use client";

import { useEffect, useId, useRef, useState } from "react";

export type EntityOption = { id: string; label: string };
type EntityPickerProps = {
  kind: "user" | "business" | "location" | "support";
  name: string;
  label: string;
  required?: boolean;
  defaultValue?: string;
  defaultLabel?: string;
  onSelectionChange?: (item: EntityOption | null) => void;
  inlineResults?: boolean;
};

export function EntityPicker({
  kind, name, label, required = false, defaultValue = "", defaultLabel = "",
  onSelectionChange, inlineResults = false,
}: EntityPickerProps) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(defaultLabel);
  const [selected, setSelected] = useState(defaultValue);
  const [result, setResult] = useState<{ items: EntityOption[]; error?: string } | null>(null);
  const [active, setActive] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  const searching = !selected && !dismissed && query.trim().length >= 2;
  const items = searching ? result?.items ?? [] : [];

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/admin/lookup?kind=${kind}&q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!Array.isArray(data.items)) throw new Error();
        if (!controller.signal.aborted) setResult({ items: data.items });
      } catch {
        if (!controller.signal.aborted) setResult({ items: [], error: "Search unavailable. Check your access or retry." });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, kind, searching]);

  function change(value: string, option: EntityOption | null = null) {
    setQuery(value);
    setSelected(option?.id ?? "");
    setResult(null);
    setActive(-1);
    setDismissed(false);
    onSelectionChange?.(option);
  }

  function choose(option: EntityOption) {
    change(option.label, option);
    input.current?.focus();
  }

  return <div className="relative min-w-0">
    <label className="grid min-w-0 gap-1 text-sm font-medium">{label}
      <input ref={input} role="combobox" aria-autocomplete="list" aria-expanded={items.length > 0}
        aria-controls={items.length ? listId : undefined}
        aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
        autoComplete="off" placeholder={kind === "support" ? "Customer name or full thread ID" : "Search by name…"} value={query} maxLength={100} required={required}
        pattern={required && !selected ? "(?!)" : undefined} title="Select a matching record from the search results."
        onChange={e => change(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && searching) {
            e.preventDefault();
            e.stopPropagation();
            setDismissed(true);
            setActive(-1);
            setResult(null);
          } else if (items.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            const next = e.key === "ArrowDown" ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1;
            setActive(next);
            document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
          } else if (e.key === "Enter" && (searching || onSelectionChange)) {
            e.preventDefault();
            if (items[active]) choose(items[active]);
          }
        }}
        className="min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 px-3 py-2" />
    </label>
    <input name={name} type="hidden" value={selected} />
    {items.length > 0 && <ul id={listId} role="listbox" aria-label={label}
      className={`${inlineResults ? "" : "absolute z-10"} mt-1 max-h-60 w-full overflow-auto rounded-lg border bg-white p-1 shadow-sm`}>
      {items.map((item, index) => <li key={item.id} role="option" id={`${listId}-${index}`} aria-selected={active === index}>
        <button type="button" className={`min-h-11 w-full rounded px-3 py-2 text-left text-sm [overflow-wrap:anywhere] hover:bg-[var(--admin-selected)] focus:bg-[var(--admin-selected)] ${active === index ? "bg-[var(--admin-selected)]" : ""}`}
          onClick={() => choose(item)}>{item.label}</button>
      </li>)}
    </ul>}
    {searching && !result && <p role="status" className="mt-1 text-xs text-zinc-500">Searching…</p>}
    {searching && result?.error && <p role="alert" className="mt-1 text-xs text-red-600">{result.error}</p>}
    {searching && result && !result.error && !items.length && <p role="status" className="mt-1 text-xs text-zinc-500">No matching records.</p>}
    {selected && <p className="text-xs text-emerald-700">Selected
      <button type="button" className="ml-2 min-h-11 min-w-11 underline" onClick={() => { change(""); input.current?.focus(); }}>Clear</button>
    </p>}
  </div>;
}
