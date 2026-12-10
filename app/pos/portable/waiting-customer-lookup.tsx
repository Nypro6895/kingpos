"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CustomerName } from "@/components/customer-name";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { dismissPortableKeyboard } from "@/lib/portable-touch-input";
import type { PosDeskCustomer } from "@/types/pos-desk";

type CurrentIntent = () => boolean;
type SearchResult = { query: string; rows: PosDeskCustomer[]; error?: string };

/** Lookup is independent of the receipt's customer field: an unmatched search
 * must never start customer creation or replace the current customer's data. */
export function WaitingCustomerLookup({ disabled = false, search, selectCustomer, scanReceipt }: {
  disabled?: boolean;
  search: (query: string) => Promise<PosDeskCustomer[]>;
  selectCustomer: (customer: PosDeskCustomer, isCurrent: CurrentIntent) => Promise<boolean>;
  scanReceipt: (code: string, isCurrent: CurrentIntent) => Promise<boolean>;
}) {
  const t = useWorkspaceTranslation();
  const inputId = useId();
  const [value, setValue] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const alive = useRef(false);
  const searchSequence = useRef(0);
  const intentSequence = useRef(0);
  const inFlight = useRef(false);
  const query = value.trim();
  const receipt = /^reylumi:/i.test(query);
  const ready = query.length >= 2 && !receipt;
  const current = result?.query === query ? result : null;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const request = ++searchSequence.current;
    if (!ready || disabled || busy !== null) return;
    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      try {
        if (!navigator.onLine) throw new Error("Reconnect to search customers in this salon.");
        const rows = await search(query);
        if (!cancelled && alive.current && request === searchSequence.current) {
          setResult({ query, rows: [...new Map(rows.map(customer => [customer.id, customer])).values()].slice(0, 10) });
        }
      } catch {
        if (!cancelled && alive.current && request === searchSequence.current) {
          setResult({ query, rows: [], error: navigator.onLine ? "Unable to search customers. Try Search again." : "Reconnect to search customers in this salon." });
        }
      }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [ready, query, disabled, busy, retry, search]);

  function change(next: string) {
    searchSequence.current++;
    intentSequence.current++;
    setValue(next);
    setResult(null);
    setActionError("");
  }

  async function run(customer?: PosDeskCustomer) {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    const intent = ++intentSequence.current;
    const isCurrent = () => alive.current && intent === intentSequence.current;
    setBusy(customer?.id ?? "scan");
    setActionError("");
    dismissPortableKeyboard();
    try {
      const applied = customer ? await selectCustomer(customer, isCurrent) : await scanReceipt(query, isCurrent);
      if (applied && isCurrent()) change("");
    } catch (error) {
      if (isCurrent()) setActionError(error instanceof Error ? error.message : "Could not add this customer. Your ticket is kept.");
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(null);
    }
  }

  return <section className="mb-3 min-w-0" data-pos-waiting-lookup>
    <form className="flex flex-wrap gap-2" onSubmit={event => {
      event.preventDefault();
      if (disabled || busy !== null || !query) return;
      if (receipt) void run();
      else if (ready) { searchSequence.current++; setResult(null); setRetry(value => value + 1); }
    }}>
      <label className="w-full text-sm font-semibold text-zinc-800" htmlFor={inputId}>
        <WorkspaceText text="Scan QR or search customers" />
      </label>
      <input id={inputId} type="search" name="pos-waiting-customer-query" value={value}
        aria-label={t("Scan QR or search customers")} autoComplete="off" autoCapitalize="off" spellCheck={false}
        data-lpignore="true" data-1p-ignore maxLength={140}
        className="min-h-11 min-w-0 flex-1 rounded-md border border-zinc-300 bg-white p-2 text-sm text-zinc-900"
        placeholder={t("Name, phone, email or check-in QR")}
        disabled={disabled || busy !== null} onChange={event => change(event.target.value)}
        onKeyDown={event => { if (event.key === "Escape" && value) { event.preventDefault(); event.stopPropagation(); change(""); } }} />
      <button type="submit" className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 disabled:opacity-50"
        disabled={disabled || busy !== null || (receipt ? !query : !ready)}>
        <WorkspaceText text={busy === "scan" ? "Loading…" : receipt ? "Start ticket" : "Search"} />
      </button>
    </form>
    {actionError && <p className="mt-2 text-sm text-red-700" role="alert"><WorkspaceText text={actionError} /></p>}
    {ready && <div className="mt-3 rounded-lg border border-zinc-200 bg-white p-2" aria-busy={!current && busy === null}>
      <h3 className="px-1 py-1 text-xs font-semibold text-zinc-600"><WorkspaceText text="Customers in this salon" /></h3>
      {!current ? <p className="px-1 py-2 text-sm text-zinc-600" role="status"><WorkspaceText text="Searching customers…" /></p>
        : current.error ? <p className="px-1 py-2 text-sm text-red-700" role="alert"><WorkspaceText text={current.error} /></p>
        : !current.rows.length ? <p className="px-1 py-2 text-sm text-zinc-600" role="status"><WorkspaceText text="No matching customers in this salon." /></p>
        : <ul className="divide-y divide-zinc-100">{current.rows.map(customer => <li key={customer.id} className="flex min-w-0 items-center justify-between gap-2 py-2" data-pos-waiting-lookup-result>
          <div className="min-w-0"><p className="break-words text-sm font-semibold text-zinc-950"><CustomerName name={customer.name} /></p>
            {(customer.phone || customer.email) && <p id={`${inputId}-${customer.id}-contact`} className="break-words text-xs text-zinc-600">{customer.phone || customer.email}</p>}</div>
          <button type="button" className="min-h-11 shrink-0 rounded-lg bg-teal-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
            aria-label={t(`Start ticket for ${customer.name || "customer"}`)} aria-describedby={customer.phone || customer.email ? `${inputId}-${customer.id}-contact` : undefined}
            disabled={disabled || busy !== null} onClick={() => void run(customer)}>
            <WorkspaceText text={busy === customer.id ? "Opening…" : "Start ticket"} />
          </button>
        </li>)}</ul>}
    </div>}
    {ready && <h3 className="mt-3 text-xs font-semibold text-zinc-600"><WorkspaceText text="Waiting now" /></h3>}
  </section>;
}
