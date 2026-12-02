"use client";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useRef,useState } from "react";
import type { TodayQuickAccessConfiguration } from "@/lib/today-quick-accesses";
import { saveSettingsShortcuts } from "./settings-extra-actions";
import { InlineForm } from "./direct-settings-ui";
import {SettingsReorderList,useSettingsMenuDismissal} from "./settings-reorder-list";
import "./settings-team-compact.css";

export function ShortcutsSettingsPanel({salonId,configuration,onSaved}:{salonId:string;configuration:TodayQuickAccessConfiguration;onSaved:()=>Promise<void>}){
 const t=useWorkspaceTranslation();
 const root=useRef<HTMLDivElement>(null);useSettingsMenuDismissal(root);
 const initial=configuration.selected.map(item=>item.id);
 const [ids,setIds]=useState(initial),[baseline,setBaseline]=useState(initial),[arranging,setArranging]=useState(false),[choosing,setChoosing]=useState(false);
 const choices=[...configuration.selected,...configuration.available];
 const dirty=JSON.stringify(ids)!==JSON.stringify(baseline);
 const incoming=JSON.stringify(initial),[seen,setSeen]=useState(incoming);
 if(configuration.loadError===null&&seen!==incoming){
  setSeen(incoming);
  if(!dirty)setIds(initial);
  // Keep unsaved choices, but Cancel should restore the latest server selection.
  setBaseline(initial);
 }
 return <div ref={root} className="settings-team-compact settings-shortcuts-compact"><InlineForm draftOnly changed={dirty} onSaved={async()=>{setBaseline([...ids]);await onSaved();}} onCancel={()=>{setIds([...baseline]);setArranging(false);}} label={t("Save shortcut order")} save={()=>saveSettingsShortcuts(salonId,ids)}>
  {configuration.loadError&&<p role="alert"><WorkspaceText text={configuration.loadError}/></p>}
  <header className="settings-team-toolbar"><span>{ids.length} <WorkspaceText text="selected"/></span><details className="settings-row-menu"><summary aria-label={t("Shortcut actions")}>⋯</summary><div><button type="button" onClick={e=>{setArranging(true);e.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Arrange shortcuts"/></button><button type="button" onClick={e=>{setChoosing(true);e.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Choose shortcuts…"/></button></div></details></header>
  {arranging&&<div className="settings-team-mode"><span><WorkspaceText text="Drag to reorder"/></span><button type="button" className="settings-team-text" onClick={()=>setArranging(false)}><WorkspaceText text="Close arranging"/></button></div>}
  <SettingsReorderList items={ids.map(id=>({id,label:choices.find(c=>c.id===id)?.label??id}))} arranging={arranging} onReorder={setIds} onRemove={id=>setIds(previous=>previous.filter(value=>value!==id))}/>
  <details className="settings-shortcut-add" open={choosing} onToggle={event=>setChoosing(event.currentTarget.open)}><summary><WorkspaceText text="Add shortcut"/><span>{configuration.maxSelected-ids.length} <WorkspaceText text="available slots"/></span></summary><div className="settings-shortcut-options">{choices.filter(c=>!ids.includes(c.id)).map(c=><button type="button" disabled={ids.length>=configuration.maxSelected} key={c.id} onClick={()=>setIds(previous=>[...previous,c.id])}>+ <WorkspaceText text={c.label}/></button>)}</div></details>
 </InlineForm></div>;
}
