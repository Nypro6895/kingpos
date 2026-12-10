"use client";

import {useCallback,useEffect,useRef,useState,type PointerEvent,type RefObject} from "react";
import {WorkspaceText,useWorkspaceTranslation} from "@/components/workspace-language";

export function useSettingsMenuDismissal(root:RefObject<HTMLElement|null>){
 useEffect(()=>{
  const dismiss=(event:Event)=>{const target=event.target;root.current?.querySelectorAll<HTMLDetailsElement>("details.settings-row-menu[open]").forEach(menu=>{if(!(target instanceof Node)||!menu.contains(target))menu.open=false;});};
  const escape=(event:KeyboardEvent)=>{if(event.key!=="Escape")return;const menus=root.current?.querySelectorAll<HTMLDetailsElement>("details.settings-row-menu[open]");menus?.forEach(menu=>{menu.open=false;menu.querySelector<HTMLElement>("summary")?.focus();});};
  document.addEventListener("pointerdown",dismiss);document.addEventListener("keydown",escape);return()=>{document.removeEventListener("pointerdown",dismiss);document.removeEventListener("keydown",escape);};
 },[root]);
}

type Item<Id extends string>={id:Id;label:string;detail?:string};
type Session={id:string;handle:HTMLButtonElement;row:HTMLElement;root:HTMLElement;pointer:number;startX:number;startY:number;x:number;y:number;dx:number;dy:number;ghost:HTMLElement|null;line:HTMLElement|null;scroll:HTMLElement;frame:number;target:string|null};

/** Pointer feedback only; callers retain their existing draft and save actions. */
function useSettingsReorder(enabled:boolean,onMove:(id:string,target:string)=>void){
 const session=useRef<Session|null>(null),latest=useRef({enabled,onMove});
 useEffect(()=>{latest.current={enabled,onMove};},[enabled,onMove]);
 const cancel=useCallback(()=>{const s=session.current;if(!s)return;session.current=null;cancelAnimationFrame(s.frame);s.ghost?.remove();s.line?.remove();s.row.classList.remove("settings-reorder-source");s.handle.removeAttribute("aria-grabbed");if(s.handle.hasPointerCapture(s.pointer))s.handle.releasePointerCapture(s.pointer);},[]);
 function active(s:Session){
  if(session.current!==s)return false;
  // A disabled ancestor fieldset does not automatically release pointer capture.
  if(!latest.current.enabled||!s.row.isConnected||s.handle.matches(":disabled")){cancel();return false;}
  return true;
 }
 useEffect(()=>{if(!enabled)cancel();return cancel;},[enabled,cancel]);
 useEffect(()=>{const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"&&session.current){e.preventDefault();cancel();}};window.addEventListener("keydown",escape);window.addEventListener("blur",cancel);return()=>{window.removeEventListener("keydown",escape);window.removeEventListener("blur",cancel);cancel();};},[cancel]);
 function paint(s:Session){
  if(!s.ghost)return;s.ghost.style.transform=`translate3d(${s.x-s.dx}px,${s.y-s.dy}px,0)`;
  const hit=document.elementFromPoint(s.x,s.y),target=hit instanceof HTMLElement?hit.closest<HTMLElement>("[data-settings-order-row]"):null;
  if(!target||!s.root.contains(target)||target===s.row){s.target=null;if(s.line)s.line.hidden=true;return;}
  s.target=target.dataset.settingsOrderRow??null;
  const rect=target.getBoundingClientRect(),after=Boolean(s.row.compareDocumentPosition(target)&Node.DOCUMENT_POSITION_FOLLOWING);
  if(s.line){s.line.hidden=false;Object.assign(s.line.style,{left:`${rect.left}px`,top:`${after?rect.bottom:rect.top}px`,width:`${rect.width}px`});}
 }
 function scrollFrame(s:Session){
  if(!active(s))return;
  if(!s.ghost){s.frame=requestAnimationFrame(()=>scrollFrame(s));return;}
  const page=s.scroll===document.scrollingElement||s.scroll===document.documentElement,rect=page?{top:0,bottom:window.innerHeight-80}:s.scroll.getBoundingClientRect();
  const edge=Math.min(64,(rect.bottom-rect.top)/4),above=s.y-rect.top,below=rect.bottom-s.y;
  const delta=above<edge?-Math.min(14,(edge-above)/4):below<edge?Math.min(14,(edge-below)/4):0;
  if(delta)s.scroll.scrollTop+=delta;paint(s);s.frame=requestAnimationFrame(()=>scrollFrame(s));
 }
 function start(e:PointerEvent<HTMLButtonElement>,id:string){
  if(!latest.current.enabled||e.currentTarget.matches(":disabled")||!e.isPrimary||e.button!==0)return;
  cancel();const row=e.currentTarget.closest<HTMLElement>("[data-settings-order-row]"),root=e.currentTarget.closest<HTMLElement>("[data-settings-order-list]");if(!row||!root)return;
  e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);const rect=row.getBoundingClientRect();
  let scroll=(document.scrollingElement??document.documentElement) as HTMLElement;
  for(let p=row.parentElement;p;p=p.parentElement){if(/(auto|scroll)/.test(getComputedStyle(p).overflowY)&&p.scrollHeight>p.clientHeight){scroll=p;break;}}
  session.current={id,handle:e.currentTarget,row,root,pointer:e.pointerId,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,dx:e.clientX-rect.left,dy:e.clientY-rect.top,ghost:null,line:null,scroll,frame:0,target:null};
  const s=session.current;s.frame=requestAnimationFrame(()=>scrollFrame(s));
 }
 function move(e:PointerEvent<HTMLButtonElement>){
  const s=session.current;if(!s||s.pointer!==e.pointerId||!active(s))return;s.x=e.clientX;s.y=e.clientY;
  if(!s.ghost&&Math.hypot(s.x-s.startX,s.y-s.startY)>=8){
   const rect=s.row.getBoundingClientRect(),ghost=document.createElement("div");ghost.className="settings-compact-v2 settings-team-compact settings-reorder-ghost";ghost.inert=true;ghost.setAttribute("aria-hidden","true");ghost.style.width=`${rect.width}px`;
   const clone=s.row.cloneNode(true) as HTMLElement;clone.removeAttribute("id");clone.removeAttribute("data-settings-order-row");for(const el of clone.querySelectorAll<HTMLElement>("*")){el.removeAttribute("id");el.removeAttribute("name");el.removeAttribute("for");el.tabIndex=-1;}clone.querySelectorAll("details[open]").forEach(el=>el.removeAttribute("open"));
   ghost.style.font=getComputedStyle(s.row).font;ghost.append(clone);document.body.append(ghost);s.ghost=ghost;s.row.classList.add("settings-reorder-source");s.handle.setAttribute("aria-grabbed","true");
   const line=document.createElement("div");line.className="settings-reorder-insertion";line.hidden=true;line.setAttribute("aria-hidden","true");document.body.append(line);s.line=line;
  }paint(s);
 }
 function finish(e:PointerEvent<HTMLButtonElement>){const s=session.current;if(!s||s.pointer!==e.pointerId||!active(s))return;s.x=e.clientX;s.y=e.clientY;if(s.ghost)paint(s);const target=s.ghost?s.target:null;cancel();if(target&&latest.current.enabled)latest.current.onMove(s.id,target);}
 return(id:string)=>({onPointerDown:(e:PointerEvent<HTMLButtonElement>)=>start(e,id),onPointerMove:move,onPointerUp:finish,onPointerCancel:cancel,onLostPointerCapture:cancel,onDragStart:(e:React.DragEvent)=>e.preventDefault()});
}

export function SettingsReorderList<Id extends string>({items,arranging,onReorder,onRemove,disabled=false,showMoveButtons=false}:{items:Item<Id>[];arranging:boolean;onReorder:(ids:Id[])=>void;onRemove?:(id:Id)=>void;disabled?:boolean;showMoveButtons?:boolean}){
 const t=useWorkspaceTranslation(),[announcement,setAnnouncement]=useState("");
 function move(id:string,target:string){const ids=items.map(item=>item.id),from=items.findIndex(item=>item.id===id),to=items.findIndex(item=>item.id===target);if(from<0||to<0||from===to)return;const [moving]=ids.splice(from,1);ids.splice(to,0,moving);onReorder(ids);setAnnouncement(t("Order changed. Save to apply."));}
 const handles=useSettingsReorder(arranging&&!disabled,move);
 return <div className="settings-reorder-list" data-settings-order-list="true"><span className="sr-only" role="status">{announcement}</span>{items.map((item,index)=><div className="settings-reorder-row" key={item.id} data-settings-order-row={item.id}>
  {arranging?<button {...handles(item.id)} type="button" className="settings-reorder-handle" aria-label={`${t("Drag")} ${item.label}`} disabled={disabled}>⠿</button>:null}
  <span className="settings-reorder-label"><strong>{item.label}</strong>{item.detail?<small><WorkspaceText text={item.detail}/></small>:null}</span>
  {arranging && showMoveButtons && <div className="settings-reorder-steps">
    <button type="button" aria-label={t("Move up") + ": " + item.label} disabled={disabled || index === 0} onClick={() => move(item.id, items[index - 1]?.id)}>↑</button>
    <button type="button" aria-label={t("Move down") + ": " + item.label} disabled={disabled || index === items.length - 1} onClick={() => move(item.id, items[index + 1]?.id)}>↓</button>
  </div>}
  {(arranging&&!showMoveButtons||onRemove)&&<details className="settings-row-menu"><summary aria-label={`${t("Actions for")} ${item.label}`}>⋯</summary><div>{arranging&&!showMoveButtons&&<><button type="button" disabled={disabled||index===0} onClick={e=>{move(item.id,items[index-1]?.id);e.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Move up"/></button><button type="button" disabled={disabled||index===items.length-1} onClick={e=>{move(item.id,items[index+1]?.id);e.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Move down"/></button></>}{onRemove&&<button type="button" disabled={disabled} onClick={()=>onRemove(item.id)}><WorkspaceText text="Remove"/></button>}</div></details>}
 </div>)}</div>;
}
