"use client";
/* eslint-disable @next/next/no-img-element */
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { WorkspaceNavigationIcon } from "@/components/workspace-navigation-icon";
import { setSupplementalKeyboard, useSupplementalKeyboard } from "@/lib/portable-keyboard-preference";
import { useCheckInServiceOptions, saveCheckInServiceOptions } from '@/lib/customer-checkin-services-preference';
import { setPortableServiceAddOns, usePortableServiceAddOns } from "@/lib/portable-service-preference";
import { saveCustomerDisplayPreferences, useCustomerDisplayPreferences } from "@/lib/customer-display-preferences";
import { prepareLocalPromotionImages, saveLocalPromotionImages, useLocalPromotionImages } from "@/lib/customer-display-local-images";
import { DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL } from "@/lib/pos-display-default-assets";
import { desktopDevice, type DesktopUpdateState } from "@/lib/portable-device-storage";
import { DesktopUpdate } from "./desktop-update";
import { dialogOutsideClick, dialogOutsidePointerDown } from "@/lib/dialog-outside-dismiss";
import { PortableNativeModeSettings } from "./portable-native-mode-settings";
import { usePortableGlassEligible } from "@/components/portable-glass-theme";
import { PortableAppearanceSettings } from "./portable-appearance-settings";
import { PortableOwnRoleExit } from "./portable-browser-pin-gate";
import { PortableDisplayModeSettings } from "./portable-display-mode-settings";
import { PortablePosLayoutSettings, usePortablePosLayoutSettingsAvailable } from "./portable-pos-layout-settings";
import { usePortablePosLayoutPreferences } from "@/lib/portable-pos-layout-preference";
import "./device-input-settings.css";

const subscribeDesktop = () => () => {};
const readDesktop = () => Boolean(desktopDevice());
const serverDesktop = () => false;
const narrowQuery = "(max-width: 767px)";
function subscribeNarrow(changed: () => void) {
  const media = window.matchMedia(narrowQuery);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
}
const readNarrow = () => window.matchMedia(narrowQuery).matches;

function CustomerCheckInServiceSettings() {
 const t=useWorkspaceTranslation();const options=useCheckInServiceOptions();const [error,setError]=useState(false);
 return <div className="customer-checkin-settings"><h4><WorkspaceText text="Customer check-in" /></h4>
 {([{key:'showCategories',label:'Show service categories'},{key:'includeAddOns',label:'Include add-ons'}] as const).map(item=><div className="device-list-row" key={item.key}><span id={'checkin-'+item.key}><WorkspaceText text={item.label} /></span><button type="button" role="switch" className="device-add-ons-switch" aria-labelledby={'checkin-'+item.key} aria-checked={options[item.key]} onClick={()=>{try{saveCheckInServiceOptions({...options,[item.key]:!options[item.key]});setError(false);}catch{setError(true);}}}><span aria-hidden="true" />{t(options[item.key]?'On':'Off')}</button></div>)}
 <p className="device-local-caption"><WorkspaceText text="Choose whether customers browse categories and see add-ons when selecting check-in services. Applies to this POS and its connected customer screen." /></p>
 {error&&<p role="alert"><WorkspaceText text="Unable to save this device setting. Please try again." /></p>}</div>;
}
export function ServiceDisplaySettings() {
  const t = useWorkspaceTranslation();
  const enabled = usePortableServiceAddOns();
  const [error, setError] = useState(false);
  return <section className="device-setting-section" aria-label={t("Services")}>
    <h3><WorkspaceText text="Services" /></h3>
    <div className="device-list-row"><span id="portable-add-ons-label"><WorkspaceText text="Show service add-ons" /></span>
      <button type="button" role="switch" aria-labelledby="portable-add-ons-label" aria-checked={enabled} className="device-add-ons-switch" onClick={() => {
        try { setPortableServiceAddOns(!enabled); setError(false); } catch { setError(true); }
      }}><span aria-hidden="true" />{t(enabled ? "On" : "Off")}</button>
    </div>
    <p role="status"><WorkspaceText text={enabled ? "Add-ons are on. Choose a main service to see its available add-ons." : "Add-ons are hidden on this device."} /></p>
    {error && <p role="alert"><WorkspaceText text="Unable to save this device setting. Please try again." /></p>}
  </section>;
}

function ExternalIcon() { return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M14 3h7v7m0-7L10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" /></svg>; }

export function DeviceInputSettings() {
  const t = useWorkspaceTranslation(); const enabled = useSupplementalKeyboard(); const [error, setError] = useState(false);
  return <div data-touch-keyboard="off">
    <div className="device-list-row"><span><WorkspaceText text="Supplemental keyboard" /></span><button type="button" aria-pressed={enabled} onClick={() => {
      try { setSupplementalKeyboard(!enabled); setError(false); } catch { setError(true); }
    }}>{t(enabled ? "Turn off keyboard" : "Turn on keyboard")}</button></div>
    {error && <p role="alert"><WorkspaceText text="Unable to save this device setting. Please try again." /></p>}
  </div>;
}

export function CustomerDisplayPreferencesEditor() {
  const t = useWorkspaceTranslation(); const preferences = useCustomerDisplayPreferences(); const images = useLocalPromotionImages();
  const picker = useRef<HTMLInputElement>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  function save(patch: Partial<typeof preferences>) { try { saveCustomerDisplayPreferences({...preferences,...patch}); setError(""); } catch { setError("Unable to save this device setting. Please try again."); } }
  const preview = images[0] ?? DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL;
  return <>
    <div className="device-list-row"><span><WorkspaceText text="Promotion" /></span><button type="button" aria-pressed={preferences.adsEnabled} onClick={() => save({adsEnabled:!preferences.adsEnabled})}><WorkspaceText text={preferences.adsEnabled ? "Turn off" : "Turn on"} /></button></div>
    <div className="device-list-row device-layout-row"><span><WorkspaceText text="Promotion layout" /></span><div className="device-layout-options" role="group" aria-label={t("Promotion layout")}>
      {(["split", "full"] as const).map(layout => <button key={layout} type="button" aria-pressed={preferences.layout===layout} aria-label={t(layout === "split" ? "Beside check-in" : "Full screen promotion")} onClick={() => save({layout})}>
        <span className={`device-layout-thumbnail device-layout-${layout}`} aria-hidden="true"><img src={preview} alt="" />{layout === "split" && <span><i /><i /><i /><i /><i /><i /></span>}</span>
        <span><WorkspaceText text={layout === "split" ? "Split" : "Full"} /></span>
      </button>)}
    </div></div>
    <div className="device-list-row"><span><WorkspaceText text="Promotion images" /></span><div className="device-image-controls"><div className="device-image-previews">{(images.length ? images : [DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL]).map((image,index)=><img key={index} src={image} alt={t(images.length ? `Promotion image ${index+1}` : "Default promotion image")} />)}</div><button type="button" disabled={busy} onClick={() => picker.current?.click()}><WorkspaceText text={busy ? "Saving…" : "Upload"} /></button></div></div>
    <input ref={picker} className="device-image-picker" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple aria-label={t("Upload promotion images")} onChange={async event => {
      const files=Array.from(event.currentTarget.files ?? []); event.currentTarget.value=""; if (!files.length) return;
      setBusy(true);setError("");try { const images = await prepareLocalPromotionImages(files); try { saveLocalPromotionImages(images); } catch { throw new Error("Unable to save images on this device. Choose smaller images and try again."); } } catch(error) { setError(error instanceof Error ? error.message : "Unable to save images on this device."); } finally { setBusy(false); }
    }} />
    {images.length>0 && <div className="device-list-row"><span><WorkspaceText text="Default image" /></span><button type="button" disabled={busy} onClick={()=>{try{saveLocalPromotionImages([]);setError("");}catch{setError("Unable to save images on this device.");}}}><WorkspaceText text="Restore" /></button></div>}
    <p className="device-local-caption"><WorkspaceText text="Images are saved on this device. Up to 4 images." /></p>
    {error && <p role="alert"><WorkspaceText text={error} /></p>}
  </>;
}

function ApplicationSettings({ onUpdate, updatePanel }: { onUpdate: () => void; updatePanel?: React.ReactNode }) {
  const t=useWorkspaceTranslation();const [state,setState]=useState<DesktopUpdateState|null>(null);const [error,setError]=useState("");
  useEffect(()=>{let live=true;const read=()=>{void desktopDevice()?.updates?.state().then(value=>{if(live)setState(value);}).catch(()=>{});};read();const timer=setInterval(read,2000);return()=>{live=false;clearInterval(timer);};},[]);
  const available=Boolean(state?.version && ["available","ready","downloading"].includes(state.phase));
  const label=state?.phase==="checking"?"Checking…":state?.phase==="downloading"?"Downloading…":available?"Update & restart":"Check & update";
  return <section className="device-setting-section" aria-label={t("Application")}><h3><WorkspaceText text="Application" /></h3>
    <div className="device-list-row"><span><WorkspaceText text="Windows app update" /></span><button type="button" disabled={Boolean(updatePanel)||["checking","downloading","preparing","installing"].includes(state?.phase??"")||!desktopDevice()?.updates?.now} onClick={onUpdate}><WorkspaceText text={label} /></button></div>
    <div className="device-list-row"><span><WorkspaceText text="POS logic" /></span><span className="device-version"><WorkspaceText text={desktopDevice()?.offline?.prepareUpdate ? "Updates automatically" : "Update Windows app to enable automatic POS updates"} /></span></div>
    <div className="device-list-row"><span><WorkspaceText text="About" /></span><span className="device-version">{state?.currentVersion ? `KingPOS ${state.currentVersion}` : "—"}</span></div>
    <div className="device-list-row"><span><WorkspaceText text="Help" /></span><a href="https://reylumi.com/help/windows-portable" target="_blank" rel="noreferrer" aria-label={t("Open help website")} onClick={event=>{const action=desktopDevice()?.windowControls?.action;if(action){event.preventDefault();void action("help").catch(()=>setError("Unable to open Help. Please try again."));}}}><ExternalIcon /></a></div>
    {updatePanel}{!updatePanel && state?.message && <p role="status"><WorkspaceText text={state.phase==="idle"?"Windows app is up to date.":state.message} /></p>}{error&&<p role="alert"><WorkspaceText text={error} /></p>}
  </section>;
}

export function DeviceInputSettingsButton({ desktopOnly=false }: {desktopOnly?:boolean}) {
  const t=useWorkspaceTranslation();const [open,setOpen]=useState(false);const [error,setError]=useState("");const dialog=useRef<HTMLDialogElement>(null);const desktop=useSyncExternalStore(subscribeDesktop,readDesktop,serverDesktop);
  const [updating,setUpdating]=useState(false);
  const glass = usePortableGlassEligible();
  const narrow = useSyncExternalStore(subscribeNarrow, readNarrow, serverDesktop);
  const listDetail = narrow || !glass;
  const layoutAvailable = usePortablePosLayoutSettingsAvailable();
  const layout = usePortablePosLayoutPreferences();
  const [group, setGroup] = useState<string | null>("pos");
  const settingsGroups = [{id:"pos",label:"POS workspace"},{id:"customer",label:"Customer display"},...(glass?[{id:"appearance",label:"Appearance"}]:[]),...(desktop?[{id:"application",label:"Application"}]:[])];
  const selected = settingsGroups.find(item => item.id === group) ?? settingsGroups[0];
  const paneTitle = useRef<HTMLHeadingElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const paneId = useId();
  useTransientOverlay(() => setOpen(false), open);
  useNativeDialogNavigation(dialog);
  useEffect(()=>{if(open)dialog.current?.showModal();},[open]);
  useEffect(() => { if (open && listDetail && group) paneTitle.current?.focus({ preventScroll: true }); }, [open, listDetail, group]);
  if(desktopOnly&&!desktop)return null;
  function chooseGroup(id: string) { setGroup(id); dialog.current?.scrollTo({ top: 0 }); }
  function back() {
    const previous = selected.id;
    setGroup(null); dialog.current?.scrollTo({ top: 0 });
    requestAnimationFrame(() => navigation.current?.querySelector<HTMLButtonElement>(`[data-settings-group="${previous}"]`)?.focus({ preventScroll: true }));
  }
  return <><button type="button" aria-label={t("Device settings")} title={t("Device settings")} onClick={()=>{setGroup(listDetail?null:"pos");setOpen(true);}} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-zinc-600 transition hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-orange-500"><WorkspaceNavigationIcon name="gear" className="h-5 w-5" /></button>
    {open&&createPortal(<dialog ref={dialog} onPointerDown={dialogOutsidePointerDown} onClick={dialogOutsideClick} aria-label={t("Device settings")} onClose={()=>setOpen(false)} className="portable-device-settings" data-touch-keyboard="off"><header><h2><WorkspaceText text="Settings" /></h2><button type="button" aria-label={t("Close settings")} onClick={()=>dialog.current?.close()}>×</button></header>
      <div className="portable-settings-layout" data-settings-navigation={listDetail?"detail":"sidebar"} data-settings-detail={listDetail && group ? "true" : "false"}>
      <nav ref={navigation} className="portable-settings-nav" aria-label={t("Settings groups")}>{settingsGroups.map(item=><button type="button" key={item.id} data-settings-group={item.id} aria-label={t(item.label)} aria-pressed={selected.id===item.id && (!listDetail || Boolean(group))} aria-controls={paneId} onClick={()=>chooseGroup(item.id)}>{t(item.label)}</button>)}</nav>
      <div id={paneId} className="portable-settings-content" aria-labelledby={paneId+"-title"}>
      <div className="portable-settings-pane-heading"><button type="button" className="portable-settings-back" onClick={back}><span aria-hidden="true">‹</span><WorkspaceText text="Back to Settings" /></button><h3 id={paneId+"-title"} ref={paneTitle} tabIndex={-1}>{t(selected.label)}</h3></div>
      <div hidden={selected.id!=="pos"} data-settings-pane="pos">
        <PortablePosLayoutSettings />
        <div hidden={layoutAvailable && layout.layout==="two"}><DeviceInputSettings /></div>
        <ServiceDisplaySettings />
        <PortableDisplayModeSettings />
        <PortableNativeModeSettings />
      </div>
      <section hidden={selected.id!=="customer"} className="device-setting-section" aria-label={t("Customer display")} data-settings-pane="customer">
        {desktop&&<div className="device-list-row"><span><WorkspaceText text="Customer screen" /></span><button type="button" onClick={()=>{setError("");void desktopDevice()?.display?.open().catch(()=>setError("Open the POS tab first, then try again."));}}><WorkspaceText text="Open" /></button></div>}
        {glass && <CustomerCheckInServiceSettings />}
        <CustomerDisplayPreferencesEditor />
      </section>
      <div hidden={selected.id!=="appearance"} data-settings-pane="appearance">{glass && <PortableAppearanceSettings />}</div>
      <div hidden={selected.id!=="application"} data-settings-pane="application">{desktop&&<ApplicationSettings updatePanel={glass && updating ? <DesktopUpdate inline onClose={()=>setUpdating(false)} /> : undefined} onUpdate={()=>{if(!glass){dialog.current?.close();setOpen(false);}setUpdating(true);}} />}</div>{error&&<p role="alert"><WorkspaceText text={error}/></p>}
      </div></div>
      <footer className="portable-settings-session" data-portable-settings-session><PortableOwnRoleExit settingRow /></footer>
    </dialog>,document.body)}
    {updating&&!glass&&<DesktopUpdate onClose={()=>setUpdating(false)} />}
  </>;
}
