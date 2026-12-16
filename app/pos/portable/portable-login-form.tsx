"use client";

import { WorkspaceText } from "@/components/workspace-language";
import { SubmitButton } from "@/components/submit-button";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { startTransition, useActionState, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { preparePortableDevice } from "@/lib/portable-device-preparation";
import { reopenPortableSession } from "@/lib/portable-session-reentry";
import { PORTABLE_SESSION_CLIENT_PROTOCOL } from "@/lib/portable-session-protocol";
import { resetPortablePreparedSession } from "@/lib/portable-session-cache";
import { appLocalRequestId } from "@/lib/app-local-host";
import { isPortableBrowserClient, preparePortableBrowserDocument } from "@/lib/portable-browser-entry";
import type { PortableRoleAdmission } from "@/types/portable-workstation";
import { PortableTouchKeyboard } from "./touch-keyboard";
import { PortableFullscreenButton } from "./portable-fullscreen-button";
import { PortableInstallHelp } from "./portable-install-help";
import { PortableNativeModeSettings } from "./portable-native-mode-settings";
import "./device-input-settings.css";
import styles from "./portable-login-form.module.css";
import {
  forgetPortablePosAccessIdAction,
  signInPortablePosAction,
  type PortablePosLoginState,
} from "@/app/pos/portable/actions";

const initialState: PortablePosLoginState = {
  error: null,
};
const subscribeHydration = () => () => {};
const hydratedClient = () => true;
const hydratedServer = () => false;

/** Occupied-role confirmation is the only visible connection flow while open. */
export function PortableTransferConfirmation({title,description,deviceLabel,pending,error,slow,requiresReload,onReload,onConfirm,onBack}:{title:string;description:string;deviceLabel?:string;pending:boolean;error?:string|null;slow?:boolean;requiresReload?:boolean;onReload?:()=>void;onConfirm:()=>void;onBack:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null),back=useRef<HTMLButtonElement>(null);
  const titleId=useId(),descriptionId=useId();
  const [navigationClosed,setNavigationClosed]=useState(false);
  useNativeDialogNavigation(dialog);
  useEffect(()=>{const node=dialog.current;if(!node)return;node.showModal();back.current?.focus();return()=>{if(node.open)node.close();};},[]);
  useEffect(()=>{const node=dialog.current;if(!pending&&node&&(document.activeElement===node||!node.contains(document.activeElement)))back.current?.focus();},[pending]);
  if(navigationClosed)return <section className={styles.form} role="status"><p><WorkspaceText text={pending?"The sign-in result is still pending. Reload to check it before trying again.":"The sign-in result could not be confirmed. Reload to check it before trying again."}/></p>{error&&<p className={styles.error} role="alert"><WorkspaceText text={error}/></p>}{onReload&&<button type="button" className={styles.back} onClick={onReload}><WorkspaceText text="Reload sign-in"/></button>}{!pending&&<button type="button" className={styles.back} onClick={onBack}><WorkspaceText text="Go back"/></button>}</section>;
  return <dialog ref={dialog} className={styles.dialog} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} onClose={event=>{if(event.currentTarget.open)return;if(pending)setNavigationClosed(true);else onBack();}} onCancel={event=>{event.preventDefault();if(!pending)onBack();}}>
    <div className={styles.confirmation}>
      <h2 id={titleId}><WorkspaceText text={title}/></h2>
      <p id={descriptionId}><WorkspaceText text={description}/></p>
      {deviceLabel&&<p className={styles.device}>{deviceLabel}</p>}
      {error&&<p className={styles.error} role="alert"><WorkspaceText text={error}/></p>}
      <button type="button" disabled={pending} className={styles.primary} onClick={onConfirm}><WorkspaceText text={pending?"Connecting":"Transfer here"}/></button>
      <button ref={back} type="button" disabled={pending} className={styles.back} onClick={onBack}><WorkspaceText text="Go back"/></button>
      {(requiresReload||pending&&slow)&&onReload&&<div className={styles.help} role="status"><p><WorkspaceText text="The connection is taking longer than expected. Reload to check the sign-in result before trying again."/></p><button type="button" className={styles.back} onClick={onReload}><WorkspaceText text="Reload sign-in"/></button></div>}
    </div>
  </dialog>;
}

export function PortablePosLoginForm({
  rememberedAccessId,
  returnTo = "/pos/portable",
  submitLabel = "Connect",
  localIdChange = false,
}: {
  rememberedAccessId: string;
  returnTo?: "/pos/customer-display" | "/pos/portable";
  submitLabel?: string;
  localIdChange?: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribeHydration, hydratedClient, hydratedServer);
  const [slow, setSlow] = useState(false);
  const [preparationError,setPreparationError]=useState("");
  const [editingId,setEditingId]=useState(false);
  const [accessIdValue,setAccessIdValue]=useState(rememberedAccessId),[pinValue,setPinValue]=useState("");
  const pinRef=useRef<HTMLInputElement>(null),restoreFocus=useRef(false);
  const [transfer, setTransfer] = useState<Extract<PortableRoleAdmission, {kind:"transfer_required";role:"staff"}> | null>(null);
  const attempt = useRef<{ id: string; accessId: string; pin: string; form: FormData } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(
    async(previous:PortablePosLoginState,form:FormData)=>{
      setSlow(false);
      const accessId=String(form.get("access_id")??"").trim(),pin=String(form.get("passcode")??"");
      const confirming=form.get("transfer_confirm")==="yes";
      if(!confirming&&(!attempt.current||attempt.current.accessId!==accessId||attempt.current.pin!==pin))attempt.current={id:appLocalRequestId(),accessId,pin,form};
      if(!attempt.current)return{error:"Enter the ID and current passcode again."};
      form.set("transfer_request_id",attempt.current.id);
      try{await preparePortableDevice();await resetPortablePreparedSession();}
      catch(cause){return{error:cause instanceof Error?cause.message:'Connect to prepare this device. No registration was attempted.',requiresReload:(cause as {requiresReload?:boolean})?.requiresReload===true};}
      // Identity cookies have been received before the enrollment can commit.
      let result:PortablePosLoginState;
      try{result=await signInPortablePosAction(previous,form);}
      catch(cause){if(typeof(cause as {digest?:unknown})?.digest==="string"&&String((cause as {digest:string}).digest).startsWith("NEXT_REDIRECT"))throw cause;return{error:"The sign-in result could not be confirmed. Reconnect and retry with the same ID and passcode.",retryable:true};}
      if(result.admission?.kind==="transfer_required"&&result.admission.role==="staff"){setTransfer(result.admission);return result;}
      if(result.admission?.kind==="ready"&&result.admission.role==="staff"){
        attempt.current=null;setTransfer(null);
        await reopenPortableSession("/pos/portable",isPortableBrowserClient()?{handoff:result.admission.entryHandoff.nonce}:undefined);
      }else if(!result.retryable){setTransfer(null);attempt.current=null;}
      return result;
    },
    initialState,
  );
  useEffect(()=>{let active=true;void preparePortableBrowserDocument().catch(cause=>{if(active)setPreparationError(cause instanceof Error?cause.message:"Reload this screen before signing in.");});return()=>{active=false;};},[]);
  useEffect(() => { if (!pending) return; const timer = setTimeout(() => setSlow(true), 20000); return () => clearTimeout(timer); }, [pending]);
  const hasRememberedId = Boolean(rememberedAccessId)&&!editingId;
  function cancelTransfer(){setTransfer(null);attempt.current=null;setPinValue("");restoreFocus.current=true;}
  useEffect(()=>{if(!transfer&&restoreFocus.current){restoreFocus.current=false;pinRef.current?.focus();}},[transfer]);
  function confirmTransfer(){
    if(!transfer||!attempt.current||pending)return;
    const form=new FormData();for(const[key,value]of attempt.current.form)form.append(key,value);
    form.set("transfer_confirm","yes");form.set("transfer_expected_generation",transfer.expectedGeneration);
    startTransition(()=>formAction(form));
  }

  if(transfer)return <div className={styles.shell} data-portable-login-shell><PortableTransferConfirmation title="Transfer POS to this device?" description="The previous POS will be signed out. Its saved work stays on that device. The customer screen stays connected." deviceLabel={transfer.deviceLabel} pending={pending} error={state.error} slow={slow} requiresReload={state.requiresReload} onReload={()=>void reopenPortableSession("/pos/portable")} onConfirm={confirmTransfer} onBack={cancelTransfer}/></div>;

  return (
    <div className={styles.shell} data-portable-login-shell>
      <PortableFullscreenButton cornerExit />
      <PortableTouchKeyboard scopeSelector="[data-portable-login-shell]" />
      <form ref={formRef} action={formAction} className={styles.form} aria-label="Connect POS" aria-busy={!hydrated || pending}>
        {preparationError&&<p className={styles.error} role="alert"><WorkspaceText text={preparationError}/></p>}
        {state.error&&<p className={styles.error} role="alert"><WorkspaceText text={state.error}/></p>}
        {state.requiresReload&&<button type="button" className={styles.back} onClick={()=>void reopenPortableSession(returnTo==="/pos/portable"?returnTo:"/pos/portable")}><WorkspaceText text="Reload sign-in"/></button>}
        {pending&&slow&&<div className={styles.help} role="status"><p><WorkspaceText text="The connection is taking longer than expected. Reload to check the sign-in result before trying again."/></p><button type="button" className={styles.back} onClick={()=>void reopenPortableSession()}><WorkspaceText text="Reload sign-in"/></button></div>}
        <label className={styles.field}><span><WorkspaceText text="Pair ID"/></span><input autoComplete="username" name="access_id" required readOnly={hasRememberedId} disabled={!hydrated || pending} value={hasRememberedId?rememberedAccessId:accessIdValue} onChange={event=>setAccessIdValue(event.target.value)} /></label>
        <label className={styles.field}><span><WorkspaceText text="4-digit passcode"/></span><input ref={pinRef} autoComplete="current-password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} name="passcode" required disabled={!hydrated || pending} type="password" value={pinValue} onChange={event=>setPinValue(event.target.value)} /></label>
        <input name="remember_id" type="hidden" value="on"/>
        <input name="return_to" type="hidden" value={returnTo}/>
        <input name="client_protocol" type="hidden" value={PORTABLE_SESSION_CLIENT_PROTOCOL}/>
        <button className={styles.primary} disabled={!hydrated || pending} type="submit"><WorkspaceText text={pending?"Connecting":submitLabel}/></button>
      </form>
      {hasRememberedId&&localIdChange?<button type="button" className={styles.changeId} disabled={pending} onClick={()=>{attempt.current=null;setAccessIdValue(rememberedAccessId);setPinValue("");setEditingId(true);}}><WorkspaceText text="Use different POS ID"/></button>:hasRememberedId?<form action={forgetPortablePosAccessIdAction} className={styles.changeIdForm}><SubmitButton className={styles.changeId} pendingLabel="Opening" type="submit"><WorkspaceText text="Use different POS ID"/></SubmitButton></form>:null}
      {returnTo==="/pos/portable"&&<PortableInstallHelp compact/>}
      {returnTo==="/pos/portable"&&<PortableNativeModeSettings/>}
    </div>
  );
}
