"use client";
import { useRef, useState, type FormEvent } from "react";
import { type MembershipDetail, type MembershipSupport, type MembershipWorkspace, type SalonMembership } from "@/types/reylumi-membership";
import { membershipCommandAction, membershipDetailAction, membershipWorkspaceAction } from "./actions";
import { ActivityPanel, CreditAdjustment, GrantForm, SupportEditor, TermDetail, type Command, type GrantInitial } from "./operations";
import { DesktopSettings } from "./desktop-settings";
import s from "./membership.module.css";

const shortDate=(value:string)=>new Date(value).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
const messageOf=(error:unknown)=>error instanceof Error?error.message:'Unable to complete this request.';
function focusAdjustment(panel:HTMLElement|null){
 if(!panel)return;
 panel.focus({preventScroll:true});
 panel.scrollIntoView({block:"center"});
}

const number=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('en-US');

export function MembershipAdmin({initial,canConfigure,canManage}:{initial:MembershipWorkspace;canConfigure:boolean;canManage:boolean}){
 const [data,setData]=useState(initial),[main,setMain]=useState('manage'),[settings,setSettings]=useState('plans'),[manage,setManage]=useState('salons');
 const [query,setQuery]=useState(''),[status,setStatus]=useState('all'),[planFilter,setPlanFilter]=useState(''),[page,setPage]=useState(1);
 const [applied,setApplied]=useState({query:"",status:"all",plan:"",page:1});
 const [searchFailed,setSearchFailed]=useState(false);
 const opener=useRef<HTMLElement|null>(null);
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[detail,setDetail]=useState<MembershipDetail|null>(null);
 const [grant,setGrant]=useState<GrantInitial|null>(null),[quick,setQuick]=useState<SalonMembership|null>(null),[ticket,setTicket]=useState<MembershipSupport|null>(null);
 const sequence=useRef(0),retry=useRef<{payload:string;id:string}|null>(null),detailSequence=useRef(0);
 const [stale,setStale]=useState(false),[refreshing,setRefreshing]=useState(false);
 async function refresh(q=query,st=status,pg=page,pl=planFilter){
  const n=++sequence.current;
  setRefreshing(true);
  try{
   const r=await membershipWorkspaceAction(q,st,pg,pl);
   if(n!==sequence.current)return false;
   if(!r.data)throw new Error(r.error??'Could not refresh.');
   setData(r.data);
   setApplied({query:q,status:st,plan:pl,page:pg});
   setSearchFailed(false);
   return true;
  }catch(e){
   if(n===sequence.current){setMessage(messageOf(e));setSearchFailed(true);}
   return false;
  }finally{if(n===sequence.current)setRefreshing(false);}
 }
 // Once a write succeeds, retries must only read. Never report a failed reload as a failed adjustment.
 async function reloadSaved(){
  const current=detail?.membership.id;
  const version=detailSequence.current;
  let fresh=await refresh(applied.query,applied.status,applied.page,applied.plan);
  if(current && version===detailSequence.current){
   try{
    const result=await membershipDetailAction(current);
    if(version===detailSequence.current){
     if(result.data)setDetail(result.data);
     else fresh=false;
    }
   }catch{fresh=false;}
  }
  setStale(!fresh);
  setMessage(fresh?'Saved. The change is recorded in membership history.':'Saved, but the latest data could not load. Refresh before making another change.');
 }
 const command:Command=async input=>{
  if(stale||busy||refreshing||searchFailed)return null;
  setBusy(true);setMessage('');
  try{
   const payload=JSON.stringify(input);
   if(retry.current?.payload!==payload)retry.current={payload,id:crypto.randomUUID()};
   const r=await membershipCommandAction({...input,request_id:retry.current.id});
   if(r.error)throw new Error(r.error);
   retry.current=null;
   await reloadSaved();
   return r.data;
  }catch(e){setMessage(messageOf(e));return null;}finally{setBusy(false);}
 };
 async function openDetail(id:string){const n=++detailSequence.current;setBusy(true);setMessage('');setGrant(null);setQuick(null);try{const r=await membershipDetailAction(id);if(n===detailSequence.current){if(r.data)setDetail(r.data);else setMessage(r.error??'Could not load membership.');}}catch(e){if(n===detailSequence.current)setMessage(messageOf(e));}finally{if(n===detailSequence.current)setBusy(false);}}
 function openGrant(mode:GrantInitial['mode'],term?:SalonMembership){++detailSequence.current;if(mode==='renew'&&term){const original=term;const row=data.memberships.find(x=>x.salon_id===original.salon_id);term={...original,renewal_starts_at:row?.renewal_starts_at??original.renewal_starts_at};}setGrant({mode,term,salon:term?{id:term.salon_id,name:term.salon_name}:undefined});setDetail(null);setQuick(null);setManage('salons');setMain('manage');}
 function closeCredit(){
  setQuick(null);
  requestAnimationFrame(()=>{if(opener.current?.isConnected)opener.current.focus();});
 }
 function openCredit(m:SalonMembership, source:HTMLElement){opener.current=source;++detailSequence.current;setQuick(m);setGrant(null);setDetail(null);}
 function search(e:FormEvent){e.preventDefault();if(busy||stale||refreshing)return;setMessage('');setPage(1);void refresh(query,status,1,planFilter);}
 const pendingSearch=searchFailed||query!==applied.query||status!==applied.status||planFilter!==applied.plan||page!==applied.page;
 const resultsLocked=busy||stale||refreshing||pendingSearch;
 const tabs=main==='settings'?[['plans','Plans & pricing'],['usage','SMS & credit'],['website','Website']]:[['salons','Salon list']];
 const settingsKey=data.plans.map(p=>`${p.key}:${p.revision}`).join('|')+`:${data.website?.revision??0}`;
 return <div className={s.workspace}>
  <header className={s.heading}><div><h1>Membership</h1></div><div className={s.mainSwitch} aria-label="Membership workspace"><button aria-pressed={main==='manage'} onClick={()=>setMain('manage')}>Manage</button><button aria-pressed={main==='settings'} onClick={()=>setMain('settings')}>Settings</button></div></header>
  <nav className={s.tabs} aria-label={main==='settings'?'Membership settings':'Membership management'}>{tabs.map(([key,label])=><button key={key} aria-pressed={(main==='settings'?settings:manage)===key} onClick={()=>main==='settings'?setSettings(key):setManage(key)}>{label}</button>)}<div className={s.navLinks}>{main==='manage'&&<button className={s.textButton} aria-pressed={manage==='activity'} onClick={()=>{setManage('activity');setGrant(null);setQuick(null);setDetail(null);}}>History & support</button>}<a href="/membership" target="_blank" rel="noopener">View website ↗</a></div></nav>
  <div role="status" aria-live="polite" className={message?s.feedback:s.srOnly}>
   {message}
   {stale&&<button type="button" disabled={busy||refreshing} onClick={async()=>{setBusy(true);try{await reloadSaved();}finally{setBusy(false);}}}>Refresh data</button>}
  </div>
  <div hidden={main!=='settings'}><DesktopSettings key={settingsKey} plans={data.plans} website={data.website} section={settings} busy={busy||stale||searchFailed||refreshing} editable={canConfigure} command={command} onSectionChange={setSettings}/></div>
  <div hidden={main!=='manage'}>{manage==='activity'?<ActivityPanel key={data.events[0]?.id??'empty'} initial={data} canManage={canManage} onTicket={setTicket}/>:<>
   <form className={s.toolbar} onSubmit={search}><input aria-label="Find salon membership" placeholder="Salon name or ID" maxLength={100} value={query} onChange={e=>setQuery(e.target.value)}/><select disabled={busy||stale} aria-label="Filter membership plan" value={planFilter} onChange={e=>{setMessage('');setPlanFilter(e.target.value);setPage(1);void refresh(query,status,1,e.target.value);}}><option value="">All plans</option>{data.plans.map(p=><option key={p.key} value={p.key}>{p.config.name}</option>)}</select><select disabled={busy||stale} aria-label="Membership status" value={status} onChange={e=>{setMessage('');setStatus(e.target.value);setPage(1);void refresh(query,e.target.value,1,planFilter);}}>{['all','active','scheduled','expiring','expired','cancelled'].map(x=><option key={x} value={x}>{x==='expiring'?'Expires within 14 days':x[0].toUpperCase()+x.slice(1)}</option>)}</select><button disabled={busy||stale||refreshing}>Search</button>{canManage&&<button type="button" className={s.primary} disabled={resultsLocked} onClick={()=>openGrant('new')}>+ Assign plan</button>}</form>
   {pendingSearch&&!refreshing&&<p className={s.muted} role="status">Showing the last loaded results · {applied.query||"All salons"} · {applied.status} · {data.plans.find(p=>p.key===applied.plan)?.config.name||applied.plan||"All plans"} · Page {applied.page}. Search to update results.</p>}
   {grant&&<GrantForm key={`${grant.mode}:${grant.term?.id??'new'}`} plans={data.plans} initial={grant} busy={busy||stale||refreshing||searchFailed} close={()=>setGrant(null)} submit={async input=>{if(await command(input))setGrant(null);}}/>}
   {quick&&<section key={quick.id} aria-label="Balance adjustment" tabIndex={-1} ref={focusAdjustment}>
    <CreditAdjustment membership={quick} busy={resultsLocked} saving={busy} close={closeCredit} command={command}/>
   </section>}
   {detail&&<TermDetail detail={detail} busy={busy||stale||refreshing||searchFailed} canManage={canManage} close={()=>{++detailSequence.current;setDetail(null);}} command={command} renew={()=>openGrant('renew',detail.membership)} replace={()=>openGrant('replace',detail.membership)} onTicket={setTicket}/>}
   <section className={s.panel} aria-label="Salon memberships"><div className={s.tableWrap}><table className={s.manageTable} aria-busy={refreshing}><thead><tr><th>Salon</th><th>Plan / valid until</th><th className={s.numeric}>SMS remaining</th><th className={s.numeric}>Campaign credit</th><th>Actions</th></tr></thead><tbody>{data.memberships.map(m=><tr key={m.id}><td><button className={s.rowLink} title="Membership details and history" disabled={resultsLocked} onClick={()=>openDetail(m.id)}>{m.salon_name}</button><small>{m.effective_status}</small></td><td><strong>{m.config.name}</strong><small>{shortDate(m.ends_at)}</small>{m.renewal_starts_at&&new Date(m.renewal_starts_at)>new Date(m.ends_at)&&<small>Renewal scheduled through {shortDate(m.renewal_starts_at)}</small>}</td><td className={s.numeric} data-label="SMS remaining">{number(m.sms_balance)}</td><td className={s.numeric} data-label="Campaign credit">{number(m.campaign_balance)}</td><td><div className={s.rowActions}>{canManage&&<><button disabled={resultsLocked||m.effective_status!=='active'} onClick={()=>openGrant('replace',m)}>Change plan</button><button disabled={resultsLocked} onClick={()=>openGrant('renew',m)}>Renew</button><button disabled={resultsLocked||m.effective_status!=='active'} onClick={e=>openCredit(m,e.currentTarget)}>Adjust balance</button></>}</div></td></tr>)}</tbody></table></div>
    {!data.memberships.length&&<p>No matching salons.{canManage&&" Use “Assign plan” to assign a published plan."}</p>}
    <div className={s.tableFooter}><span>{data.total} {data.total===1?"salon":"salons"} · {data.due} {data.due===1?"active term ends":"active terms end"} within 14 days</span><div className={s.links}><button disabled={page===1||resultsLocked} onClick={()=>{setPage(page-1);void refresh(query,status,page-1);}}>Previous</button><span>Page {applied.page}</span><button disabled={page*25>=data.total||resultsLocked} onClick={()=>{setPage(page+1);void refresh(query,status,page+1);}}>Next</button></div></div>
   </section><p className={s.muted}>SMS balance is in segments. Campaign credit is for delivery, not ad spend. Scheduled and inactive terms have no current balance.</p>
  </>}</div>
  {ticket&&<SupportEditor key={`${ticket.id}:${ticket.revision}`} ticket={ticket} busy={busy||stale||refreshing||searchFailed} close={()=>setTicket(null)} submit={async input=>{if(await command(input))setTicket(null);}}/>}
 </div>;
}
