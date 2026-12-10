"use client";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { savePosSettingsGroup } from "./actions";
import { isPosCheckoutField, normalizeWorkspacePreferences, POS_CHECKOUT_CHANGED_FIELD } from "@/lib/pos-workspace-preferences";
import { serviceCategoryColor } from "@/lib/pos-service-catalog";
const button="min-h-12 rounded-xl border px-4 py-3 font-semibold transition hover:bg-orange-50";
function valueFor(name:string,row:Record<string,unknown>){
  const preferences=normalizeWorkspacePreferences(row.workspace_preferences);
  if(name.startsWith('serviceCategoryColor:'))return serviceCategoryColor(name.slice('serviceCategoryColor:'.length),preferences.serviceCategoryColors);
  if(name in preferences)return preferences[name as keyof typeof preferences];
  if(name.startsWith('tip_suggestion_'))return (row.tip_suggestions as number[]|undefined)?.[Number(name.slice(-1))-1]??0;
  if(name.startsWith('current_'))return row[name.slice(8)]??'';
  if(name.startsWith('remove_'))return false;
  return row[name];
}

function checkoutInputs(form: HTMLFormElement) {
  return Array.from(form.elements).filter((element): element is HTMLInputElement =>
    element instanceof HTMLInputElement && !element.disabled && isPosCheckoutField(element.name));
}

function inputValue(input: HTMLInputElement, initial = false) {
  if (input.type === "checkbox") return initial ? input.defaultChecked : input.checked;
  return initial ? input.defaultValue : input.value;
}

export function SettingsGroupForm({group,snapshot,children,saveAction=savePosSettingsGroup,showCancel=false}:{showCancel?:boolean;group:string;snapshot:Record<string,unknown>;children:ReactNode;saveAction?:typeof savePosSettingsGroup}) {
  const __vt = useWorkspaceTranslation();

  const expected=useRef(snapshot),form=useRef<HTMLFormElement>(null);
  const checkoutBaseline = useRef(new Map<string, string | boolean>());
  const [busy,start]=useTransition(),[message,setMessage]=useState('');
  const [conflict,setConflict]=useState<Record<string,unknown>|null>(null);
  const [changed,setChanged]=useState<{name:string;label:string;saved:string}[]>([]);
  function checkoutEdits() {
    if (group !== "checkout" || !form.current) return [];
    return checkoutInputs(form.current).filter(input =>
      inputValue(input) !== (checkoutBaseline.current.get(input.name) ?? inputValue(input, true)));
  }
  function rememberCheckoutValues() {
    if (group !== "checkout" || !form.current) return;
    checkoutBaseline.current = new Map(checkoutInputs(form.current).map(input => [input.name, inputValue(input)]));
  }
  function describeConflict(conflict:Record<string,unknown>){return form.current?Array.from(form.current.elements).flatMap(element=>{
    if(!(element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement)||!element.name||element.type==='hidden'||element.type==='file')return [];
    const saved=valueFor(element.name,conflict);if(saved===undefined)return [];
    const mine=element instanceof HTMLInputElement&&element.type==='checkbox'?element.checked:element.value;
    if(String(saved)===String(mine))return [];
    return [{name:element.name,label:element.labels?.[0]?.textContent?.trim()||element.name.replaceAll('_',' '),saved:typeof saved==='boolean'?(saved?'On':'Off'):String(saved??'Empty')}];
  }):[];}
  function restoreValues(snapshot:Record<string,unknown>){
    if(!form.current)return;
    for(const element of Array.from(form.current.elements)){
      if(!(element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement)||!element.name)continue;
      if(element instanceof HTMLInputElement&&element.type==='file'){element.value='';continue;}
      const saved=valueFor(element.name,snapshot);if(saved===undefined)continue;
      if(element instanceof HTMLInputElement&&element.type==='checkbox')element.checked=Boolean(saved);
      else element.value=String(saved??'');
    }
  }
  function acceptSaved(){
    if(!conflict)return;restoreValues(conflict);
    rememberCheckoutValues();
    expected.current=conflict;setConflict(null);setMessage('Saved values loaded. Other settings groups were kept.');
  }
  function keepChanges() {
    if (!conflict) return;
    if (group === "checkout") {
      // Rebase only fields edited here. An unchanged input must not replace a
      // newer value from another screen when the owner confirms the retry.
      const edits = checkoutEdits().map(input => ({ input, value: inputValue(input) }));
      restoreValues(conflict);
      rememberCheckoutValues();
      for (const { input, value } of edits) {
        if (typeof value === "boolean") input.checked = value;
        else input.value = value;
      }
    }
    expected.current = conflict;
    setConflict(null);
    setMessage("Your changes are kept. Select Save changes to replace the saved values.");
  }
  return <div className="settings-style"><form ref={form} className="mt-4 grid gap-4" onSubmit={event=>{
    event.preventDefault();if(conflict)return;
    const data=new FormData(event.currentTarget);data.set('group',group);data.set('expected',JSON.stringify(expected.current));
    if (group === "checkout") {
      const edits = checkoutEdits();
      if (!edits.length) { setMessage("No changes to save."); return; }
      for (const input of edits) data.append(POS_CHECKOUT_CHANGED_FIELD, input.name);
    }
    start(async()=>{try{const result=await saveAction(data);if(result.ok&&result.snapshot){expected.current=result.snapshot;if(group==="checkout"){restoreValues(result.snapshot);rememberCheckoutValues();}}setConflict(result.conflict??null);setChanged(result.conflict?describeConflict(result.conflict):[]);setMessage(result.ok?'Saved':result.error??'Unable to save. Your changes are still here.');}catch{setMessage('Unable to save. Your changes are still here.');}});
  }}><fieldset disabled={busy} className="grid gap-4">{children}</fieldset>
    {conflict?<section className="rounded-xl border border-amber-200 bg-amber-50 p-4" aria-label={__vt("Settings changed")}><p className="font-semibold"><WorkspaceText text="Changed on another screen" /></p><ul className="my-3 space-y-2 text-sm">{changed.map(item=><li key={item.name}><WorkspaceText text={item.label} />: <strong>{item.saved}</strong></li>)}</ul><div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={acceptSaved}><WorkspaceText text="Use saved values" /></button><button type="button" className={button} onClick={keepChanges}><WorkspaceText text="Keep my changes" /></button></div></section>:null}
    <div className={showCancel?"settings-form-actions":"flex items-center justify-end gap-3"}>{showCancel?<button type="button" className="settings-button settings-cancel-button" disabled={busy} onClick={()=>{if(group==="checkout"&&conflict)expected.current=conflict;restoreValues(expected.current);rememberCheckoutValues();setConflict(null);setChanged([]);setMessage('');}}><WorkspaceText text="Cancel"/></button>:null}<p role="status" className="text-sm text-zinc-600"><WorkspaceText text={message} /></p><button className="min-h-12 rounded-xl bg-orange-600 px-5 py-3 font-semibold text-white transition hover:bg-orange-700 disabled:opacity-50" disabled={busy||Boolean(conflict)}>{busy?'Saving...':<WorkspaceText text="Save changes" />}</button></div></form></div>;
}
