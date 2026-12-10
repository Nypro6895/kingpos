"use client";

import {Children,createContext,isValidElement,useCallback,useContext,useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode,type DetailsHTMLAttributes} from "react";
import {WorkspaceText} from "@/components/workspace-language";
import "./settings-child-pages.css";
import "./settings-compact-children.css";
import "./settings-compact-complete.css";

type Page={id:string;parent:string|null;title:ReactNode;inline?:boolean};
type HistoryEntry={root:string;id:string|null;position:number;path:string[]};
type Navigation={active:string|null;register:(page:Page)=>()=>void;open:(id:string)=>void;adopt:(id:string)=>void;back:()=>void;inPath:(id:string)=>boolean;close:(id:string)=>void};
const NavigationContext=createContext<Navigation|null>(null),ParentContext=createContext<string|null>(null);

/** Nested pages stay inside their original form. Hidden inputs still submit and drafts survive Back. */
export function SettingsChildPages({children,label="Settings",resetKey="",showTitle=false}:{children:ReactNode;label?:string;resetKey?:string;showTitle?:boolean}){
 const rootId=useId(),root=useRef<HTMLDivElement>(null),pages=useRef(new Map<string,Page>());
 const historyEntries=useRef(new Map<number,string|null>()),pendingClose=useRef<{position:number;id:string|null;path:string[];url:string;openAfter?:string}|null>(null);
 const [trail,setTrail]=useState<Page[]>([]);
 const active=trail.filter(page=>!page.inline).at(-1)?.id||null,trailRef=useRef<Page[]>([]);
 useLayoutEffect(()=>{trailRef.current=trail;},[trail]);
 const activate=useCallback((id:string|null)=>{
  const next:Page[]=[],seen=new Set<string>();let current=id;
  while(current&&!seen.has(current)){seen.add(current);const page=pages.current.get(current);if(!page)break;next.unshift(page);current=page.parent;}
  setTrail(next);return next;
 },[]);
 const hashTarget=useCallback(()=>{
  // A path opens deferred parents first; registering their children completes the route.
  let path:string[];try{path=decodeURIComponent(window.location.hash.slice(1)).split("/");}catch{return null;}
  return [...path].reverse().find(id=>pages.current.has(id))||null;
 },[]);
 const routeTarget=useCallback(()=>{
  const entry=window.history.state?.reylumiSettingsChild as HistoryEntry|undefined;
  // A deferred child's parent may need to mount before its own id registers.
  return entry?.root===rootId?[...(entry.path||[]),entry.id].reverse().find(id=>id&&pages.current.has(id))||null:hashTarget();
 },[rootId,hashTarget]);
 const open=useCallback((id:string)=>{
  if(!pages.current.has(id))return;
  // A fast second tap belongs after the pending history traversal; otherwise
  // its state would be overwritten by the arriving popstate event.
  if(pendingClose.current){pendingClose.current.openAfter=id;return;}
  const current=window.history.state?.reylumiSettingsChild as HistoryEntry|undefined;
  let position=current?.root===rootId&&Number.isInteger(current.position)&&historyEntries.current.get(current.position)===current.id?current.position:0;
  if(current?.root!==rootId||!Number.isInteger(current.position)||historyEntries.current.get(position)!==current.id){
   historyEntries.current.clear();historyEntries.current.set(0,trailRef.current.at(-1)?.id||null);
   window.history.replaceState({...window.history.state,reylumiSettingsChild:{root:rootId,id:trailRef.current.at(-1)?.id||null,position:0,path:trailRef.current.map(page=>page.id)}},"",window.location.href);
  }
  // Tree depth and browser history depth differ when switching siblings or
  // entering a deep link. Track only entries owned by this navigator.
  for(const key of historyEntries.current.keys())if(key>position)historyEntries.current.delete(key);
  historyEntries.current.set(++position,id);
  const next=activate(id);
  window.history.pushState({...window.history.state,reylumiSettingsChild:{root:rootId,id,position,path:next.map(page=>page.id)}},"",window.location.href);
  if(!pages.current.get(id)?.inline)requestAnimationFrame(()=>root.current?.scrollIntoView({block:"start"}));
 },[rootId,activate]);
 const adopt=useCallback((id:string)=>{
  if(!pages.current.has(id))return;
  // The router already committed this URL. Treat it as a new local boundary
  // so one browser Back returns to the preceding screen.
  pendingClose.current=null;
  const path=activate(id).map(page=>page.id);
  historyEntries.current.clear();
  historyEntries.current.set(0,id);
  window.history.replaceState({...window.history.state,reylumiSettingsChild:{root:rootId,id,position:0,path}},"",window.location.href);
 },[rootId,activate]);
 const register=useCallback((page:Page)=>{
  pages.current.set(page.id,page);
  queueMicrotask(()=>{if(!pendingClose.current&&trailRef.current.at(-1)?.id!==page.id&&routeTarget()===page.id&&pages.current.has(page.id))activate(page.id);});
  return()=>{pages.current.delete(page.id);queueMicrotask(()=>{if(!pages.current.has(page.id)&&trailRef.current.at(-1)?.id===page.id)activate(page.parent&&pages.current.has(page.parent)?page.parent:null);});};
 },[activate,routeTarget]);
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{
  const restore=()=>{
   let entry=window.history.state?.reylumiSettingsChild as HistoryEntry|undefined;
   const pending=pendingClose.current;let openAfter:string|undefined;
   if(pending&&entry?.root===rootId&&entry.position===pending.position){
    entry={root:rootId,id:pending.id,position:pending.position,path:pending.path};
    window.history.replaceState({...window.history.state,reylumiSettingsChild:entry},"",pending.url);openAfter=pending.openAfter;pendingClose.current=null;
   }else if(pending)pendingClose.current=null; // Parent navigation/Activity may have superseded the traversal and its queued tap.
   if(entry?.root===rootId&&Number.isInteger(entry.position))historyEntries.current.set(entry.position,entry.id);
   activate(routeTarget());
   if(openAfter)queueMicrotask(()=>open(openAfter!));
  };
  restore();window.addEventListener("popstate",restore);window.addEventListener("hashchange",restore);return()=>{window.removeEventListener("popstate",restore);window.removeEventListener("hashchange",restore);};
 },[rootId,resetKey,activate,routeTarget,open]);
 useLayoutEffect(()=>{if(active)heading.current?.focus({preventScroll:true});},[active]);
 function close(id:string){
  const current=trailRef.current,index=current.findIndex(page=>page.id===id);if(index<0||pendingClose.current)return;
  const next=current.slice(0,index),parent=next.at(-1)?.id||null,path=next.map(page=>page.id);
  const url=hashTarget()?window.location.pathname+window.location.search+(path.length?"#"+path.map(encodeURIComponent).join("/"):""):window.location.href;
  const entry=window.history.state?.reylumiSettingsChild as HistoryEntry|undefined;
  setTrail(next);
  if(entry?.root===rootId&&entry.id===current.at(-1)?.id&&Number.isInteger(entry.position)&&historyEntries.current.has(entry.position)){
   const earlier=[...historyEntries.current].filter(([position])=>position<entry.position).sort(([a],[b])=>b-a);
   const destination=earlier.find(([,page])=>page===parent)?.[0]??earlier.at(-1)?.[0]??entry.position;
   if(destination<entry.position){pendingClose.current={position:destination,id:parent,path,url};window.history.go(destination-entry.position);return;}
  }
  // A direct deep link has no earlier owned parent. Replace its boundary
  // instead of traversing into the document the user visited before Settings.
  const position=entry?.root===rootId&&Number.isInteger(entry.position)?entry.position:0;
  if(entry?.root!==rootId)historyEntries.current.clear();
  historyEntries.current.set(position,parent);
  window.history.replaceState({...window.history.state,reylumiSettingsChild:{root:rootId,id:parent,position,path}},"",url);
 }
 function back(){
  const displayed=trailRef.current.filter(page=>!page.inline).at(-1);
  if(displayed)close(displayed.id);
 }
 const navigation:Navigation={active,open,adopt,back,register,close,
  inPath:id=>trail.some(page=>page.id===id)
 };
 const page=trail.filter(item=>!item.inline).at(-1),parent=page?trail[trail.indexOf(page)-1]:undefined;
 return <NavigationContext.Provider value={navigation}><ParentContext.Provider value={null}><div className="settings-child-pages settings-compact-v2" ref={root} data-settings-child-open={!!active} data-settings-root-title={showTitle} onInvalidCapture={event=>{
  const input=event.target as HTMLElement,entry=input.closest<HTMLElement>("[data-settings-child-id]");
  if(entry&&!trail.some(item=>item.id===entry.dataset.settingsChildId)){event.preventDefault();open(entry.dataset.settingsChildId!);requestAnimationFrame(()=>input.focus());}
  else if(!entry&&active){event.preventDefault();activate(null);requestAnimationFrame(()=>input.focus());}
 }}>
  {page?<header className="settings-child-header"><button type="button" className="settings-child-back" onClick={back}>‹ {parent?.title||<WorkspaceText text={label}/>}</button><h3 ref={heading} tabIndex={-1}>{page.title}</h3></header>:showTitle?<h2 className="settings-child-overview-title"><WorkspaceText text={label}/></h2>:null}
  <div className="settings-child-content">{children}</div>
 </div></ParentContext.Provider></NavigationContext.Provider>;
}

export function SettingsChildPage({title,children,description,heading,preview,danger=false,id:providedId,defer=false,resetKey=0,inline=false}:{title:ReactNode;children:ReactNode;description?:ReactNode;heading?:ReactNode;preview?:ReactNode;danger?:boolean;id?:string;defer?:boolean;resetKey?:number;inline?:boolean}){
 const generated=useId(),id=providedId||generated,parent=useContext(ParentContext),navigation=useContext(NavigationContext);
 const [mounted,setMounted]=useState(false),[seen,setSeen]=useState(resetKey);
 const register=navigation?.register;
 // Register after every label/parent update without resetting the current page or form.
 useLayoutEffect(()=>register?.({id,parent,title,inline}),[id,parent,title,inline,register]);
 if(!navigation)return <details className={"settings-child-fallback"+(inline?" settings-inline-disclosure":"")}><summary>{heading||title}{description?<small>{description}</small>:null}</summary>{children}</details>;
 const current=navigation.active===id,inPath=navigation.inPath(id);
 if(seen!==resetKey){setSeen(resetKey);setMounted(false);}else if(inPath&&!mounted)setMounted(true);
 return <div className={"settings-child-entry"+(inline?" settings-inline-disclosure":"")+(danger?" settings-child-danger":"")} id={id} data-settings-child-id={id} data-settings-current={current} data-settings-in-path={inPath} data-settings-inline={inline||undefined}>
  <button type="button" className="settings-child-launch" aria-expanded={inPath} aria-controls={id+"-body"} onClick={()=>inline&&inPath?navigation.close(id):navigation.open(id)}><span><span className="settings-child-label">{heading||title}</span>{description?<small>{description}</small>:null}</span><span aria-hidden="true">{inline&&inPath?"⌃":"›"}</span></button>
  {inline&&!inPath&&preview?<div className="settings-inline-preview">{preview}</div>:null}
  <div id={id+"-body"} className="settings-child-body" hidden={!inPath}><ParentContext.Provider value={id}>{!defer||mounted||inPath?children:null}</ParentContext.Provider></div>
 </div>;
}

/** Existing uncontrolled disclosures become child pages only inside the Settings workspace. */
export function SettingsDetails({children,inline=false,...props}:DetailsHTMLAttributes<HTMLDetailsElement>&{inline?:boolean}){
 const navigation=useContext(NavigationContext);
 if(!navigation||props.onToggle)return <details {...props}>{children}</details>;
 const parts=Children.toArray(children),summary=parts.find(part=>isValidElement(part)&&part.type==="summary");
 if(!summary||!isValidElement<{children?:ReactNode;className?:string}>(summary))return <details {...props}>{children}</details>;
 return <SettingsChildPage inline={inline} title={summary.props.children} id={props.id} danger={`${props.className||""} ${summary.props.className||""}`.includes("text-red")}><div className={props.className}>{parts.filter(part=>part!==summary)}</div></SettingsChildPage>;
}

export function useSettingsChildNavigation(){return useContext(NavigationContext);}
