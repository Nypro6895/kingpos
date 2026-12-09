"use client";

import { WorkspaceText } from "@/components/workspace-language";
import { SubmitButton } from "@/components/submit-button";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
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
import {
  forgetPortablePosAccessIdAction,
  signInPortablePosAction,
  type PortablePosLoginState,
} from "@/app/pos/portable/actions";

const initialState: PortablePosLoginState = {
  error: null,
};

export function PortablePosLoginForm({
  rememberedAccessId,
  returnTo = "/pos/portable",
  submitLabel = "Open POS",
  localIdChange = false,
}: {
  rememberedAccessId: string;
  returnTo?: "/pos/customer-display" | "/pos/portable";
  submitLabel?: string;
  localIdChange?: boolean;
}) {
  const [slow, setSlow] = useState(false);
  const [preparationError,setPreparationError]=useState("");
  const [editingId,setEditingId]=useState(false);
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
  function cancelTransfer(){setTransfer(null);attempt.current=null;formRef.current?.reset();}
  function confirmTransfer(){
    if(!transfer||!attempt.current||pending)return;
    const form=new FormData();for(const[key,value]of attempt.current.form)form.append(key,value);
    form.set("transfer_confirm","yes");form.set("transfer_expected_generation",transfer.expectedGeneration);
    startTransition(()=>formAction(form));
  }

  return (
    <div className="w-full max-w-sm" data-portable-login-shell>
      <PortableFullscreenButton cornerExit />
      <PortableTouchKeyboard scopeSelector="[data-portable-login-shell]" />
      <form
        ref={formRef}
        action={formAction}
        className="grid gap-4 rounded-lg border border-zinc-200 bg-white p-5 shadow-sm"
      >
        {preparationError&&<p role="alert"><WorkspaceText text={preparationError}/></p>}
        {state.error ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
            <WorkspaceText text={state.error} />
          </p>
        ) : null}
        {state.requiresReload && <button type="button" className="min-h-12 rounded-lg border px-4" onClick={() => void reopenPortableSession(returnTo === "/pos/portable" ? returnTo : "/pos/portable")}><WorkspaceText text="Reload sign-in" /></button>}
        {pending && slow && <div role="status" className="text-sm text-zinc-700"><p><WorkspaceText text="The connection is taking longer than expected. Reload to check the sign-in result before trying again." /></p><button type="button" className="min-h-12 underline" onClick={() => void reopenPortableSession()}><WorkspaceText text="Reload sign-in" /></button></div>}
        {transfer&&<section className="grid gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4" role="group" aria-label="Confirm POS transfer"><h2 className="font-semibold"><WorkspaceText text="Transfer POS to this device?" /></h2><p><WorkspaceText text="The previous POS will be signed out. Its saved work stays on that device. The customer screen stays connected." /></p>{transfer.deviceLabel&&<p>{transfer.deviceLabel}</p>}<button type="button" disabled={pending} className="min-h-11 rounded-md bg-zinc-950 px-4 text-white" onClick={confirmTransfer}><WorkspaceText text="Transfer POS here" /></button><button type="button" disabled={pending} className="min-h-11 underline" onClick={cancelTransfer}><WorkspaceText text="Cancel" /></button></section>}

        {hasRememberedId ? (
          <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2">
            <p className="text-xs font-semibold uppercase text-zinc-500">
              <WorkspaceText text="Pair ID" />
            </p>
            <p className="mt-1 truncate text-sm font-semibold text-zinc-950">
              {rememberedAccessId}
            </p>
            <input name="access_id" type="hidden" value={rememberedAccessId} />
          </div>
        ) : (
          <label className="block">
            <span className="text-sm font-semibold text-zinc-700"><WorkspaceText text="Pair ID" /></span>
            <input
              autoComplete="username"
              className="mt-2 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-950 outline-none focus:border-zinc-950"
              name="access_id"
              required
              disabled={pending||Boolean(transfer)}
            />
          </label>
        )}

        <label className="block">
          <span className="text-sm font-semibold text-zinc-700"><WorkspaceText text="4-digit passcode" /></span>
          <input
            autoComplete="current-password"
            inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4}
            className="mt-2 w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-950 outline-none focus:border-zinc-950"
            name="passcode"
            required
            disabled={pending||Boolean(transfer)}
            type="password"
          />
        </label>

        {!hasRememberedId ? (
          <label className="flex items-center gap-2 text-sm font-medium text-zinc-700">
            <input
              className="size-4 rounded border-zinc-300"
              defaultChecked
              name="remember_id"
              type="checkbox"
              disabled={pending||Boolean(transfer)}
            />
            <WorkspaceText text="Save POS ID" />
          </label>
        ) : (
          <input name="remember_id" type="hidden" value="on" />
        )}
        <input name="return_to" type="hidden" value={returnTo} />
        <input name="client_protocol" type="hidden" value={PORTABLE_SESSION_CLIENT_PROTOCOL} />

        <button
          className="min-h-11 rounded-md bg-zinc-950 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-zinc-300"
          disabled={pending||Boolean(transfer)}
          type="submit"
        >
          <WorkspaceText text={pending ? "Opening" : submitLabel} />
        </button>
      </form>

      {hasRememberedId&&localIdChange?<button type="button" className="mt-3 min-h-11 text-sm font-semibold text-zinc-600 underline" disabled={pending} onClick={()=>{cancelTransfer();setEditingId(true);}}><WorkspaceText text="Use different POS ID" /></button>:hasRememberedId ? (
        <form action={forgetPortablePosAccessIdAction} className="mt-3 text-center">
          <SubmitButton pendingLabel="Opening…"
            className="text-sm font-semibold text-zinc-600 underline-offset-4 hover:text-zinc-950 hover:underline"
            type="submit"
          >
            <WorkspaceText text="Use different POS ID" />
          </SubmitButton>
        </form>
      ) : null}
      {returnTo === "/pos/portable" && <PortableInstallHelp />}
      {returnTo === "/pos/portable" && <PortableNativeModeSettings />}
    </div>
  );
}
