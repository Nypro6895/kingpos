"use client";

import { useMemo, useState } from "react";
import { CustomerDisplayClient, type CustomerDisplaySettings } from "./customer-display-client";
import { PairedCustomerActionsProvider } from "./paired-customer-actions-context";
import { createPairedDisplayTransport } from "@/lib/portable-workstation-client";
import type { PortableWorkstationSession } from "@/types/portable-workstation";
import type { CustomerVisitRequestedService } from "@/types/customer-visit";
import { WorkspaceText } from "@/components/workspace-language";
import styles from "@/app/pos/portable/portable-devices.module.css";
import { PortableGlassTheme } from "@/components/portable-glass-theme";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { CustomerAppearanceButton } from "./customer-appearance-button";

/** Retains the existing customer checkout UI; its authority is the pairing cookie. */
export function PairedCustomerDisplay({ session }: { session: PortableWorkstationSession }) {
  return <ScopedPairedCustomerDisplay key={JSON.stringify([session.current?.id,session.current?.generation])} session={session}/>;
}
function ScopedPairedCustomerDisplay({ session }: { session: PortableWorkstationSession }) {
  const id = session.current?.id ?? "";
  const generation=session.current?.generation;
  const [removed, setRemoved] = useState(false);
  const [requiresReload,setRequiresReload] = useState(false);
  const [canInteract,setCanInteract] = useState(false);
  const [permissionState,setPermissionState]=useState<"another-window"|"view-only"|"reconnecting">("reconnecting");
  const transport = useMemo(() => createPairedDisplayTransport(id, reason => {setRemoved(true);setRequiresReload(reason==='update-required');}, (allowed,reason)=>{setCanInteract(allowed);setPermissionState(reason??"reconnecting");}, generation), [id,generation]);
  const actions = useMemo(() => ({ command: transport.command, subscribe: transport.subscribeBenefits, getScopeKey: transport.getScopeKey }), [transport]);
  const initialSnapshot = useMemo(() => session.snapshot ? { ...session.snapshot, id: "welcome", token: "workstation:" + id, status: "draft" as const, staff_lines: [], customer: null, subtotal: 0, total: 0, total_before_tip: 0, tax: 0, tip: 0, discount: 0, completed_at: null, reset_at: null, customer_handoff_started_at: null, settled_receipt: undefined } : null, [session.snapshot, id]);
  if (!id || session.role !== "customer" || !session.settings || !Array.isArray(session.serviceCatalog)) return null;
  if (removed) return <><PortableGlassTheme scope="customer" /><main className={styles.welcome}><section className={`${styles.entry} ${styles.pairForm}`} role="status">
    <h1><WorkspaceText text={requiresReload?"Update this customer screen":"This customer screen is disconnected."} /></h1>
    <p><WorkspaceText text="Sign in on the POS first. Then enter its pair ID and current 4-digit passcode here. If the old ID was deleted or permanently locked, ask the owner for a new ID." /></p>
    <button type="button" className={styles.primary} onClick={()=>void reopenPortableSession('/pos/portable/display')}><WorkspaceText text={requiresReload?"Reload customer screen":"Connect this screen"} /></button>
  </section></main></>;
  const connectionStatus = canInteract ? "Interactive" : permissionState==='another-window' ? "Customer controls are active in another window. Close that window; this screen will reconnect automatically." : permissionState==='reconnecting' ? "Connecting customer controls…" : "View only";
  return <PairedCustomerActionsProvider value={actions}><div data-portable-customer-shell className="h-full">
    <CustomerAppearanceButton pairedSession={{label:session.current?.label ?? "Customer screen",status:connectionStatus}} />
    {!canInteract && <div role="status" className="fixed left-2 top-2 z-50 max-w-[calc(100vw-1rem)] rounded bg-white px-3 py-2 text-sm text-zinc-900"><WorkspaceText text={connectionStatus}/></div>}
    <div inert={!canInteract} className="h-full"><CustomerDisplayClient
    token={"workstation:" + id}
    settings={session.settings as CustomerDisplaySettings}
    serviceCatalog={session.serviceCatalog as CustomerVisitRequestedService[]}
    initialSnapshot={initialSnapshot}
    transport={transport}
    showAppearanceSettings={false}
  /></div></div></PairedCustomerActionsProvider>;
}
