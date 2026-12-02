"use client";

import { useEffect, useRef, useState } from "react";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { WorkspaceText } from "@/components/workspace-language";
import { publicScopeLabels } from "@/lib/market-platform/published-contract";
import { compareOwnerVersions, ownerAppStatus } from "@/lib/market-platform/owner-app-status";
import type { OwnerMarketState, OwnerVersion } from "@/types/market-platform-owner";
import { PublisherLink } from "./publisher-link";
import { AppStatus } from "./app-status";
import { OwnerVersionChange } from "./version-change";
import styles from "./market.module.css";
import appStyles from "./developer-apps.module.css";

/** Display only the freshly authorized salon's observation; never reuse another target. */
export function developerMarketForSalon(state: OwnerMarketState | undefined, salonId: string | undefined): OwnerMarketState | undefined {
  if (state?.status !== "ready" || state.data.salonId === salonId) return state;
  return { status: "select-salon", message: "Choose an active salon in your Owner workspace to manage developer apps." };
}

// This entry renders existing data only. Mutating components/actions are not imported.
export function developerAppCount(state: OwnerMarketState | undefined, installedOnly = false, query = "", category = "All features") {
  if (state?.status !== "ready") return 0;
  if (!["All features", "Operations"].includes(category)) return 0;
  const needle=query.trim().toLowerCase();
  const ids=new Set(state.data.catalog.filter(v => `${v.manifest.name} ${v.manifest.description} ${v.publisher}`.toLowerCase().includes(needle) && (!installedOnly || state.data.installations.some(i => i.appId===v.app_id && i.state==="active"))).map(v=>v.app_id));
  if(installedOnly && "unavailable developer app".includes(needle))for(const i of state.data.installations)if(i.state==="active"&&!state.data.catalog.some(v=>v.app_id===i.appId))ids.add(i.appId);
  return ids.size;
}

export function DeveloperAppDetails({ state, query, category, view, initialAppId }: {
  state?: OwnerMarketState; query: string; category: string;
  view: "discover" | "my-apps"; initialAppId?: string;
}) {
  if (!state || state.status === "disabled") return null;
  if (state.status !== "ready") return <p className={styles.previewNote}>{state.status === "select-salon"
    ? <WorkspaceText text="Choose an active salon in your Owner workspace to manage developer apps." />
    : <WorkspaceText text="Developer apps could not be loaded. Please refresh Market." />}</p>;
  return <OwnerDeveloperAppDetails key={initialAppId ? `${state.data.salonId}:${initialAppId}` : state.data.salonId}
    state={state} query={query} category={category} view={view} initialAppId={initialAppId} />;
}

function OwnerDeveloperAppDetails({ state, query, category, view, initialAppId }: {
  state: Extract<OwnerMarketState, { status: "ready" }>; query: string; category: string;
  view: "discover" | "my-apps"; initialAppId?: string;
}) {
  const { data } = state;
  const [selectedApp, setSelectedApp] = useState<string | null>(() => initialAppId && data.catalog.some(version => version.app_id === initialAppId) ? initialAppId : null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useNativeDialogNavigation(dialog);
  const groups = new Map<string, OwnerVersion[]>();
  for (const version of data.catalog) groups.set(version.app_id, [...(groups.get(version.app_id) ?? []), version].sort(compareOwnerVersions));
  const selectedVersions = selectedApp ? groups.get(selectedApp) ?? [] : [];
  const selected = selectedVersions.find(version => version.id === chosenId) ?? selectedVersions[0];
  const installed = data.installations.find(item => item.appId === selectedApp && item.state === "active");
  const status = selected ? ownerAppStatus(selected, installed, data.catalog) : null;
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
    if (!selected && dialog.current?.open) dialog.current?.close();
  }, [selected]);
  const close = () => { setSelectedApp(null); setChosenId(null); };
  const visible = [...groups.entries()].filter(([app, versions]) => {
    const version = versions[0];
    const match = `${version.manifest.name} ${version.manifest.description} ${version.publisher}`.toLowerCase().includes(query.trim().toLowerCase());
    return match && ["All features", "Operations"].includes(category)
      && (view === "discover" || data.installations.some(item => item.appId === app && item.state === "active"));
  });
  return <>{visible.map(([app, versions]) => {
    const current = data.installations.find(item => item.appId === app && item.state === "active");
    const installedVersion = current && versions.find(version => version.id === current.versionId);
    const version = view === "my-apps" && installedVersion ? installedVersion : versions[0];
    const cardStatus = ownerAppStatus(version, current, data.catalog);
    const select = () => { setSelectedApp(app); setChosenId(version.id); };
    return <article className={styles.card} key={app} data-developer-app={app}>
      <div className={styles.cardTop}><span aria-hidden="true" className={appStyles.icon}>↗</span><span className={styles.category}><WorkspaceText text="Developer app" /></span></div>
      <h3><button type="button" onClick={select}>{version.manifest.name}</button></h3>
      <span className={styles.publisher}><PublisherLink organizationId={version.publisherId} name={version.publisher} salonId={data.salonId} /></span>
      <p>{version.manifest.description}</p>
      {installedVersion && <p className={appStyles.installedVersion}><WorkspaceText text="Installed version" />: {installedVersion.version}</p>}
      <div className={styles.priceLine}><strong>{version.manifest.price.amountCents ? "$" + (version.manifest.price.amountCents / 100).toFixed(2) : <WorkspaceText text="Free" />}</strong><span><WorkspaceText text="Per salon · USD · this version" /></span></div>
      <AppStatus status={cardStatus} />
      <div className={appStyles.cardActions}><button type="button" onClick={select}><WorkspaceText text="View details" /></button></div>
    </article>;
  })}
    {view === "my-apps" && ["All features", "Operations"].includes(category) && "unavailable developer app".includes(query.trim().toLowerCase())
      && data.installations.filter(item => item.state === "active" && !groups.has(item.appId)).map(item => <article key={item.id} className={styles.card}>
        <h3><WorkspaceText text="Unavailable developer app" /></h3><p><WorkspaceText text="This app is no longer available." /></p>
      </article>)}
    <dialog ref={dialog} className={`${styles.dialog} ${styles.featureDialog}`} onCancel={close} onClose={close} aria-labelledby="developer-app-title">
      <button type="button" className={styles.close} aria-label="Close developer app" onClick={close}>×</button>
      {selected && <><span className={styles.eyebrow}><WorkspaceText text="REVIEWED DEVELOPER APP" /></span>
        <h2 id="developer-app-title">{selected.manifest.name}</h2>
        <p><PublisherLink organizationId={selected.publisherId} name={selected.publisher} salonId={data.salonId} onNavigate={close} /></p>
        <p className={appStyles.salon}><WorkspaceText text="Your current salon" />: <strong>{data.salonName}</strong></p>
        <p>{selected.manifest.description}</p>
        <p><WorkspaceText text="This app opens on the developer's website. Reylumi shares only the permissions you approve for this salon." /></p>
        <p><WorkspaceText text="The publisher name and website are developer declarations. Manifest review does not verify domain ownership or certify the hosted code." /></p>
        <p className={appStyles.launchAddress}><WorkspaceText text="Opens at" /> <code>{selected.manifest.launchUrl}</code></p>
        {status && <AppStatus status={status} />}
        <label className={appStyles.label}><WorkspaceText text="Version" /><select aria-label="Developer app version" value={selected.id} onChange={event => setChosenId(event.target.value)}>
          {selectedVersions.map(version => <option key={version.id} value={version.id}>{version.version}{installed?.versionId === version.id ? " · installed" : ""}</option>)}
        </select></label>
        <OwnerVersionChange selected={selected} installed={installed} catalog={data.catalog} />
        <h3><WorkspaceText text="Access needed" /></h3><ul>{selected.manifest.scopes.length
          ? selected.manifest.scopes.map(scope => <li key={scope}><WorkspaceText text={publicScopeLabels[scope] ?? scope} /></li>)
          : <li><WorkspaceText text="No salon data access" /></li>}</ul>
        <p><a href={selected.manifest.privacyUrl} target="_blank" rel="noopener noreferrer"><WorkspaceText text="Privacy policy" /></a> · <a href={selected.manifest.supportUrl} target="_blank" rel="noopener noreferrer"><WorkspaceText text="Developer support" /></a></p>
        <h3>{selected.manifest.price.amountCents ? `$${(selected.manifest.price.amountCents / 100).toFixed(2)} USD` : <WorkspaceText text="Free" />}</h3>
        <p><WorkspaceText text="One-time access for this version and salon. Future paid versions require a separate purchase and approval." /></p>
        <details><summary><WorkspaceText text="Version verification" /></summary><p>SHA-256: <code>{selected.sha256}</code></p><p><WorkspaceText text="Approval covers the connection manifest. Hosted application code remains on developer infrastructure." /></p></details>
      </>}
    </dialog>
  </>;
}
