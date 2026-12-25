"use client";
import { useWorkspaceRecord, useWorkspaceNavigationGuard } from "@/lib/platform-admin/use-workspace-record";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { AdminIcon } from "../_components/admin-icon";
import { FeedbackSearchForm, SearchSubmitButton } from "@/components/feedback-search-form";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CompactFilters } from "@/components/compact-filters";
import { EntityPicker } from "../_components/entity-picker";
import { PLATFORM_ADMIN_PERMISSIONS as P, type PlatformAdminContext, type PlatformAdminPageResult, type PlatformAdminUserListItem } from "@/types/platform-admin";
import type { UserWorkspace, UserDrawerTab, UserOperationResult } from "@/types/admin-users-workspace";
import { UserOperationForm, UserReason } from "./user-operation-form";
import { UserDrawerContent, userDate, userName } from "./user-drawer-content";
import { bulkUserAccessAction } from "./workspace-actions";
import styles from "./users.module.css";

type Props={businessName?:string;users:PlatformAdminPageResult<PlatformAdminUserListItem>&{can_read_sensitive:boolean};context:PlatformAdminContext;query:Record<string,string|undefined>;initialUserId?:string;initialTab?:UserDrawerTab;identityReady:boolean};
function statusLabel(value:string) {
 const label = value.replaceAll('_',' ');
 return label.charAt(0).toUpperCase()+label.slice(1);
}
function placeRowMenu(menu:HTMLDetailsElement|null){
 const panel=menu?.querySelector("div");
 if(!menu?.open||!panel)return;
 const rect=menu.getBoundingClientRect();
 const bottom=window.innerHeight-rect.bottom-8;
 const top=rect.top-(document.querySelector(".admin-topbar")?.getBoundingClientRect().bottom??0)-8;
 const upward=bottom<panel.scrollHeight+2 && top>bottom;
 menu.dataset.side=upward?"above":"below";
 panel.style.maxHeight=Math.max(44,upward?top:bottom)+"px";
}
function UserRowMenu({label,children}:{label:string;children:ReactNode}) {
 return <details data-user-row-menu onToggle={event=>placeRowMenu(event.currentTarget)} className={styles.rowMenu} onPointerLeave={event=>{if(event.pointerType==='mouse')event.currentTarget.open=false;}}>
  <summary aria-label={label}><AdminIcon name="more" /></summary>
  <div onClick={event=>{if((event.target as HTMLElement).closest('button'))event.currentTarget.closest("details")?.removeAttribute("open");}}>{children}</div>
 </details>;
}
export function UsersWorkspace({users,businessName,context,query,initialUserId,initialTab='profile',identityReady}:Props) {
 const listRef=useRef<HTMLDivElement>(null);
 // One listener group handles all visible rows, including Escape before the native toggle event.
 useEffect(()=>{
  const currentMenu=()=>listRef.current?.querySelector<HTMLDetailsElement>("details[data-user-row-menu][open]")??null;
  const place=()=>placeRowMenu(currentMenu());
  const outside=(event:Event)=>{
   const menu=currentMenu();
   if(menu&&event.target instanceof Node&&!menu.contains(event.target))menu.open=false;
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape')return;
   const menu=currentMenu();
   if(!menu)return;
   event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary')?.focus();
  };
  document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);document.addEventListener('keydown',escape,true);
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
  return()=>{
   document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape,true);
   window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);
  };
 },[]);
 const router=useRouter();const [selected,setSelected]=useState<string[]>([]);
 const [current,setCurrent]=useState<string|null>(initialUserId??null);
 useTransientOverlay(() => setCurrent(null), Boolean(current) && !initialUserId);const [tab,setTab]=useState<UserDrawerTab>(initialTab);
 const exportController=useRef<AbortController|null>(null);
 const [exporting,setExporting]=useState(false);
 const [exportNotice,setExportNotice]=useState<{ok:boolean;message:string}|null>(null);
 useEffect(()=>()=>exportController.current?.abort(),[]);
 const [mode,setMode]=useState<'invite'|'create'|null>(null);
  useTransientOverlay(() => setMode(null), Boolean(mode));const [caseId,setCaseId]=useState<string|null>(null);
  useTransientOverlay(() => setCaseId(null), Boolean(caseId));
 const [bulk,setBulk]=useState<'suspend'|'restore'|null>(null);
  useTransientOverlay(() => setBulk(null), Boolean(bulk));const [notice,setNotice]=useState<UserOperationResult|null>(null);
 const [revision,setRevision]=useState(0);const [dirty,setDirty]=useState(false);const [mobile,setMobile]=useState(false);
 const drawerRef=useRef<HTMLElement>(null);const opener=useRef<HTMLElement|null>(null);const allRef=useRef<HTMLInputElement>(null);
 const can=(p:typeof P[keyof typeof P])=>context.permissions.includes(p);const open=!!current||!!mode;
 useOverlayViewport(drawerRef, open && mobile);
 const visibleIds=users.items.map(u=>u.id);const eligible=visibleIds.filter(id=>id!==context.userId);
 const chosen=selected.filter(id=>eligible.includes(id));const all=eligible.length>0&&eligible.every(id=>chosen.includes(id));
 useEffect(()=>{if(allRef.current)allRef.current.indeterminate=chosen.length>0&&!all;},[chosen.length,all]);
 useEffect(()=>{const media=window.matchMedia('(max-width: 1199px)');const update=()=>setMobile(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
 const {data,error,loading}=useWorkspaceRecord<UserWorkspace>(
  current?`/admin/users/workspace?id=${encodeURIComponent(current)}`:null,revision,
  value=>value.user?.id?.toLowerCase()===current?.toLowerCase()&&Array.isArray(value.cases),
  "Unable to load this user. Please retry.",
 );
 const guard=useCallback(()=>{if(drawerRef.current?.querySelector('form[aria-busy="true"]'))return false;return !dirty||window.confirm('Discard unsaved changes in this drawer?');},[dirty]);
 const close=useCallback(()=>{if(!guard())return;setCurrent(null);setMode(null);setCaseId(null);setDirty(false);
  if(initialUserId) {
   const next=new URL(window.location.href);
   next.searchParams.delete('user');next.searchParams.delete('tab');
   window.history.replaceState(null,'',next.href);
  }
  opener.current?.focus();},[guard,initialUserId]);
 useEffect(()=>{
  if(!open)return;const panel=drawerRef.current;panel?.focus();
 },[open]);
 useEffect(()=>{
  if(!open)return;const panel=drawerRef.current;
  function key(e:KeyboardEvent){if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();close();}if(e.key==='Tab'&&mobile&&panel){const nodes=Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),a[href],summary')).filter(n=>n.getClientRects().length>0);const first=nodes[0],last=nodes.at(-1);if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}}
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[open,mobile,close]);
 useWorkspaceNavigationGuard(drawerRef,open,guard);
 function choose(id:string,nextTab:UserDrawerTab='profile'){if(!guard())return false;opener.current=document.activeElement as HTMLElement;setDirty(false);setCurrent(id);setMode(null);setTab(nextTab);setCaseId(null);setNotice(null);setRevision(v=>v+1);return true;}
 function changeTab(next:UserDrawerTab){if(next===tab)return;if(!guard())return;setDirty(false);setTab(next);setCaseId(null);}
 function result(r:UserOperationResult){setNotice(r);if(r.ok||r.requestStatus){setDirty(false);if(mode&&r.userId){setMode(null);setCurrent(r.userId);setRevision(v=>v+1);}router.refresh();}if(current&&(r.ok||r.requestStatus))setRevision(v=>v+1);}
 function newUser(next:'invite'|'create'){if(!guard())return;opener.current=document.activeElement as HTMLElement;setMode(next);setCurrent(null);setDirty(false);setNotice(null);}
 function reloadUser(){if(!guard())return;setDirty(false);setRevision(v=>v+1);}
 const businessLabel=query.businessId?(businessName||`Business · ${query.businessId.slice(0,8)}`):"";
 const advanced=Boolean(query.role||query.businessId||(query.sort&&query.sort!=='created_desc')||users.page_size!==50);
 const filterParams=new URLSearchParams();for(const [k,v] of Object.entries(query))if(typeof v==='string'&&(v||k==='status')&&k!=='user'&&k!=='tab')filterParams.set(k,v);
 const pageHref=(page:number)=>{const q=new URLSearchParams(filterParams);q.set('page',String(page));q.set('pageSize',String(users.page_size));return `/admin/users?${q}`;};
 const allStatuses=new URLSearchParams(filterParams);
 allStatuses.set('status','');
 async function exportUsers(ids?:string[]){
  if(exportController.current)return;
  if(!ids&&users.total>5000){
   setExportNotice({ok:false,message:"Refine the filters to export 5,000 users or fewer, or export selected users."});
   return;
  }
  const controller=new AbortController();exportController.current=controller;
  setExporting(true);setExportNotice(null);
  try{
   const params=ids?new URLSearchParams({ids:ids.join(',')}):filterParams;
   const response=await fetch(`/admin/users/export?${params}`,{cache:'no-store',signal:controller.signal});
   if(!response.ok||!response.headers.get('content-type')?.startsWith('text/csv')){
    const result=await response.json().catch(()=>null);
    setExportNotice({ok:false,message:typeof result?.error==='string'?result.error:'Could not export users. Check your access and retry.'});
    return;
   }
   const blob=await response.blob();
   if(controller.signal.aborted)return;
   const url=URL.createObjectURL(blob);
   const link=document.createElement('a');
   link.href=url;link.download='reylumi-users.csv';
   document.body.appendChild(link);link.click();link.remove();
   window.setTimeout(()=>URL.revokeObjectURL(url),30000);
   setExportNotice({ok:true,message:'CSV download started.'});
  }catch{
   if(!controller.signal.aborted)setExportNotice({ok:false,message:'Could not export users. Check your connection and retry.'});
  }finally{
   exportController.current=null;setExporting(false);
  }
 }
 return <div className={styles.workspace} data-user-workspace>
  <div className={`${styles.body} ${open?styles.withDrawer:''}`}>
   <div ref={listRef} className={styles.list} inert={open&&mobile}>
    <header className={styles.header}>
     <h1>Users</h1>
     <div className={styles.actions}>
      <button type="button" className={styles.button} aria-label="Refresh" title="Refresh" onClick={()=>{if(current){if(!guard())return;setDirty(false);setRevision(v=>v+1);}router.refresh();}}><AdminIcon name="refresh" /><span className={styles.utilityLabel}>Refresh</span></button>
      <button className={styles.button} aria-label="Export CSV" title="Export up to 5,000 matching users" type="button" disabled={exporting} onClick={()=>void exportUsers()}><AdminIcon name="download" /><span className={styles.utilityLabel}>Export CSV</span></button>
      {can(P.usersCreate)&&<>
       <button className={styles.button} disabled={!identityReady} onClick={()=>newUser('invite')}>Invite</button>
       <button className={styles.primary} disabled={!identityReady} onClick={()=>newUser('create')}><AdminIcon name="plus" />Create user</button>
      </>}
     </div>
    </header>
    {exporting&&<p className={styles.notice} role="status">Preparing CSV…</p>}
    {exportNotice&&<div className={exportNotice.ok?styles.success:styles.error} role={exportNotice.ok?'status':'alert'}>{exportNotice.message}<button type="button" className={styles.ghost} aria-label="Dismiss export result" onClick={()=>setExportNotice(null)}><AdminIcon name="close"/></button></div>}
    <FeedbackSearchForm action="/admin/users" key={JSON.stringify(query)} className={styles.toolbar} onSubmit={e=>{if(!guard())e.preventDefault();}}>
     <label className={styles.search}><span className="sr-only">Search users</span><input type="search" name="q" defaultValue={query.q} maxLength={100} placeholder={users.can_read_sensitive?"Name, email, phone, full ID":"Name, business, full ID"}/></label>
     <label><span className="sr-only">Status</span><select name="status" defaultValue={query.status??''}><option value="">All statuses</option>{['active','inactive','suspended','pending_deletion','deleted'].map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
     <SearchSubmitButton pendingLabel="Searching…" className={styles.primary} type="submit"><AdminIcon name="search"/>Search</SearchSubmitButton>
     <CompactFilters label="User filters" active={advanced}>
      <div className={styles.filterFields}>
      <label>Role<select name="role" defaultValue={query.role??''}><option value="">Role · All</option>{['owner','manager','staff','customer','platform_admin'].map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select></label>
     {can(P.locationsRead)?<div className={styles.businessFilter}><EntityPicker kind="location" label="Business" name="businessId" defaultValue={query.businessId} defaultLabel={businessLabel} inlineResults/></div>:query.businessId&&<input type="hidden" name="businessId" value={query.businessId}/>}
     <label>Sort by<select name="sort" defaultValue={query.sort??'created_desc'}><option value="created_desc">Sort · Newest</option><option value="name_asc">Name A–Z</option><option value="last_login_desc">Last login</option></select></label>
     <label>Rows per page<select name="pageSize" defaultValue={String(users.page_size)}>{[...new Set([25,50,100,users.page_size])].sort((a,b)=>a-b).map(n=><option key={n} value={n}>Rows {n}</option>)}</select></label>
     <SearchSubmitButton pendingLabel="Applying…" className={styles.primary} type="submit">Apply filters</SearchSubmitButton>
      </div>
     </CompactFilters>
    </FeedbackSearchForm>
    {(advanced||query.q||query.status!=='active')&&<div className={styles.summary}>
     <span>{[query.q&&`“${query.q}”`,query.status?statusLabel(query.status):'All statuses',query.role&&statusLabel(query.role),businessLabel,query.sort==='name_asc'?'Name A–Z':query.sort==='last_login_desc'?'Last login':''].filter(Boolean).join(' · ')}</span>
     <Link className={styles.ghost} href="/admin/users">Reset filters</Link>
    </div>}
    {chosen.length>0&&<div className={styles.bulkBar}><strong>{chosen.length} selected</strong>{can(P.usersSuspend)&&<button className={styles.button} onClick={()=>setBulk(bulk==='suspend'?null:'suspend')}><AdminIcon name="lock" />Suspend</button>}{can(P.usersRestore)&&<button className={styles.button} onClick={()=>setBulk(bulk==='restore'?null:'restore')}>Restore</button>}<button type="button" className={styles.button} disabled={exporting} onClick={()=>void exportUsers(chosen)}><AdminIcon name="download" />Export selected</button><button className={styles.ghost} onClick={()=>{setSelected([]);setBulk(null);}}>Clear selection</button></div>}
    {bulk&&chosen.length>0&&<UserOperationForm operation={bulk} action={bulkUserAccessAction} onResult={r=>{setNotice(r);if(r.results){setSelected(r.results.filter(v=>!v.ok).map(v=>v.id));setBulk(null);router.refresh();if(current&&(r.ok||r.requestStatus))setRevision(v=>v+1);}}} label={`${bulk==='suspend'?'Suspend':'Restore'} ${chosen.length} users`} confirm={`Apply ${bulk} to ${chosen.length} selected users? Each result will be recorded separately.`} onCancel={()=>setBulk(null)}><input type="hidden" name="selection" value={JSON.stringify(chosen)}/><UserReason/></UserOperationForm>}
    {notice&&(!open||notice.results)&&<div className={notice.ok?styles.success:styles.error} role={notice.ok?'status':'alert'}>{notice.message}<button className={styles.ghost} aria-label="Dismiss result" onClick={()=>setNotice(null)}><AdminIcon name="close" /></button>{notice.results&&<ul>{notice.results.map(r=><li key={r.id}>{userName(users.items.find(u=>u.id===r.id)??{display_name:r.id})} · {r.message}</li>)}</ul>}</div>}
    <div className={styles.tableScroll}><table className={styles.table}><caption className="sr-only">Platform users matching current filters</caption><thead><tr><th><label className={styles.checkTarget}><input ref={allRef} type="checkbox" aria-label="Select all users on this page" checked={all} disabled={!eligible.length} onChange={e=>setSelected(e.target.checked?eligible:[])}/><span className={styles.cardOnly}>Select page</span></label><span className={styles.cardCount}>{users.total.toLocaleString("en-US")} {users.total===1?"user":"users"}</span></th><th scope="col">User / ID</th><th scope="col">Contact</th><th scope="col">Status</th><th scope="col">Business / role</th><th scope="col">Last login</th><th scope="col">Actions</th></tr></thead>
    <tbody>{users.items.map(u=><tr key={u.id} className={current===u.id?styles.selectedRow:undefined}>
     <td><label className={styles.checkTarget}><input type="checkbox" aria-label={`Select ${userName(u)}`} disabled={u.id===context.userId} checked={chosen.includes(u.id)} onChange={e=>setSelected(e.target.checked?[...chosen,u.id]:chosen.filter(id=>id!==u.id))}/></label></td>
     <td><button className={`${styles.name} ${styles.identity}`} aria-label={userName(u)} onClick={()=>choose(u.id)}>
      <span className={styles.avatar} aria-hidden="true">{userName(u).split(' ').map(v=>v[0]).slice(0,2).join('').toUpperCase()}</span>
      <span>{userName(u)}<small className={styles.identifier} title={u.id}>{u.id.slice(0,8)}</small></span>
     </button></td>
     <td><span className={styles.contact} title={users.can_read_sensitive?u.email??undefined:undefined}>{users.can_read_sensitive?u.email??'—':'Restricted'}</span>{users.can_read_sensitive&&u.phone&&<small>{u.phone}</small>}</td>
     <td><span className={`${styles.status} ${styles[u.status]??''}`}>{statusLabel(u.status)}</span></td>
     <td>{u.businesses?.length?u.businesses.slice(0,2).map(b=><span key={b.id}>{b.name}</span>):<span>—</span>}<small>{u.roles?.join(', ')||'Customer'}{(u.businesses?.length??0)>2&&` · +${u.businesses!.length-2} more`}</small></td>
     <td className={styles.dates}><span className={styles.cardOnly}>Last login</span>{u.last_login_at?<span>{userDate(u.last_login_at)}</span>:<small>Never signed in</small>}</td>
     <td><div className={styles.rowActions}><button className={styles.button} onClick={()=>choose(u.id,'profile')}><AdminIcon name={can(P.usersUpdate)&&u.status!=='deleted'?'edit':'next'} />{can(P.usersUpdate)&&u.status!=='deleted'?'Edit':'View'}</button><button className={styles.button} onClick={()=>choose(u.id,'security')}><AdminIcon name="lock" />Security</button><UserRowMenu label={`More actions for ${userName(u)}`}><button onClick={()=>choose(u.id,'access')}>Access & roles</button><button onClick={()=>choose(u.id,'activity')}>Activity</button>{can(P.reportsCreate)&&can(P.recoveryManage)&&can(P.usersReadSensitive)&&<button onClick={()=>{if(choose(u.id,'security'))setCaseId('new');}}>Support case</button>}</UserRowMenu></div></td>
    </tr>)}{!users.items.length&&<tr><td colSpan={7} className={styles.empty}>No users match these filters.{query.status&&<div><Link className={styles.button} href={`/admin/users?${allStatuses}`}>Search all statuses</Link></div>}</td></tr>}</tbody></table></div>
    <footer className={styles.pagination}><span>{users.total?`${(users.page-1)*users.page_size+1}–${Math.min(users.page*users.page_size,users.total)} of ${users.total}`:'0 users'}</span><div className={styles.actions}>{users.page>1&&<Link className={styles.button} href={pageHref(users.page-1)}><AdminIcon name="previous" />Previous</Link>}<span className={styles.pageNumber}>{users.page}</span>{users.page*users.page_size<users.total&&<Link className={styles.button} href={pageHref(users.page+1)}>Next<AdminIcon name="next" /></Link>}</div></footer>
   </div>
   {open&&<>{mobile&&<button className={styles.backdrop} aria-label="Close user drawer" onClick={close}/>}
   <aside ref={drawerRef} className={styles.drawer} role="dialog" data-admin-draft={dirty} aria-modal={mobile||undefined} aria-labelledby="user-drawer-heading" tabIndex={-1} onChange={()=>setDirty(true)}>
    <header className={styles.drawerHeader}><div className={styles.identity}><span className={styles.avatar} aria-hidden="true">{mode?'+':data?userName(data.user).split(' ').map(v=>v[0]).slice(0,2).join('').toUpperCase():'…'}</span><div><h2 id="user-drawer-heading">{mode?mode==='invite'?'Invite user':'Create user':data?userName(data.user):'User account'}</h2>{data&&<small className={styles.identifier}>{data.user.id}</small>}</div>{data&&<span className={`${styles.status} ${styles[data.user.status]??''}`}>{statusLabel(data.user.status)}</span>}</div><div className={styles.actions}>{current&&<><button className={styles.button} aria-label="Previous user" disabled={visibleIds.indexOf(current)<=0} onClick={()=>choose(visibleIds[visibleIds.indexOf(current)-1],tab)}><AdminIcon name="previous" /></button><button className={styles.button} aria-label="Next user" disabled={visibleIds.indexOf(current)<0||visibleIds.indexOf(current)>=visibleIds.length-1} onClick={()=>choose(visibleIds[visibleIds.indexOf(current)+1],tab)}><AdminIcon name="next" /></button></>}<button className={styles.ghost} aria-label="Close drawer" onClick={close}><AdminIcon name="close" /></button></div></header>
    {!mode&&<div className={styles.tabs} role="tablist" aria-label="User administration">{(['profile','access','security','activity'] as const).map(t=><button id={`user-tab-${t}`} role="tab" aria-selected={t===tab} aria-controls={t===tab?`user-panel-${tab}`:undefined} className={t===tab?styles.activeTab:undefined} key={t} onClick={()=>changeTab(t)}>{t[0].toUpperCase()+t.slice(1)}</button>)}</div>}
    <div className={styles.drawerBody}>{notice&&!notice.results&&<div className={notice.ok?styles.success:styles.error} role={notice.ok?"status":"alert"}>{notice.message}<button className={styles.ghost} aria-label="Dismiss result" onClick={()=>setNotice(null)}><AdminIcon name="close" /></button></div>}
    {mode?<UserOperationForm key={mode} operation={mode} label={mode==='invite'?'Send invitation':'Create user'} onResult={result} confirm={mode==='create'?'Create this authentication account with an unverified email?':undefined}><div className={styles.fields}><label className={styles.full}>Email<input name="email" type="email" required maxLength={254} autoComplete="off"/></label><FieldForNew name="display_name" label="Display name"/><FieldForNew name="first_name" label="First name"/><FieldForNew name="last_name" label="Last name"/>{mode==='create'&&<label className={styles.full}>Temporary password<input name="password" type="password" minLength={12} maxLength={128} required autoComplete="new-password"/><small>Email starts unverified. No password is sent by email.</small></label>}<UserReason/></div></UserOperationForm>:<>
     {loading&&<p role="status" className={styles.notice}>Loading user…</p>}
     {error&&<div role="alert"><p className={styles.error}>{error}</p><button className={styles.button} onClick={reloadUser}>Retry</button></div>}
     {data&&<div id={`user-panel-${tab}`} role="tabpanel" aria-labelledby={`user-tab-${tab}`}><UserDrawerContent key={`${data.user.id}-${tab}-${data.user.updated_at}-${data.cases.map(c=>c.updated_at).join(',')}`} data={data} tab={tab} onResult={result} caseId={caseId} setCaseId={id=>{if(guard()){setDirty(false);setCaseId(id);}}}/>{data.errors.length>0&&<div className={styles.error}>{data.errors.map(message=><p key={message}>{message}</p>)}<button className={styles.button} onClick={reloadUser}>Retry sections</button></div>}</div>}
    </>}
    </div>
   </aside></>}
  </div>
 </div>;
}
function FieldForNew({name,label}:{name:string;label:string}) {return <label>{label}<input name={name} maxLength={150}/></label>;}


