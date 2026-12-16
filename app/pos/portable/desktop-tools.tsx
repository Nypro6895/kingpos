"use client";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useEffect, useState } from "react";
import { desktopDevice } from "@/lib/portable-device-storage";
import { connectDesktopDisplayPreferences } from "@/lib/portable-desktop-display-preferences";
export function DesktopTools() {
  const __vt = useWorkspaceTranslation();

  const [available, setAvailable] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const preferences = connectDesktopDisplayPreferences("staff");
    const timer = setTimeout(() => setAvailable(!!desktopDevice()?.display), 0);
    const lock = () => { if (!desktopDevice()?.session) void desktopDevice()?.display?.pair(null); };
    window.addEventListener("kingpos:portable-lock", lock);
    return () => { preferences(); clearTimeout(timer); window.removeEventListener("kingpos:portable-lock", lock); };
  }, []);
  const button = "grid h-11 w-11 shrink-0 place-items-center rounded-lg text-zinc-600 transition hover:bg-zinc-100 active:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-emerald-700";
  const icon = <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v5m-4 0h8"/></svg>;
  if (!available) return <a href="/pos/portable/display" target="_blank" rel="noopener noreferrer" aria-label={__vt("Open customer display")} title={__vt("Customer display")} className={button}>{icon}</a>;
  return <>
    <button type="button" aria-label={__vt("Open customer display")} title={__vt("Customer display")} className={button} onClick={() => {
      setError(""); void desktopDevice()?.display?.open().catch(() => setError("Connect once to prepare the customer screen, then try again."));
    }}>{icon}</button>

    {error && <button type="button" onClick={() => setError("")} className="absolute right-3 top-full mt-2 max-w-xs rounded-xl border bg-white p-3 text-left text-sm shadow-lg" role="alert"><WorkspaceText text={error} /></button>}
  </>;
}
