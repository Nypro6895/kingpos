"use client";
import { Children, cloneElement, isValidElement, useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { allowanceDescription, serviceDescription, membershipMoney, parseMoney } from "@/lib/membership-model";
import { usageResourceKeys, resourceLabels, type MembershipConfig, type MembershipDetail, type MembershipEvent, type MembershipMutation, type MembershipPlan, type MembershipSalonOption, type MembershipSupport, type MembershipWorkspace, type SalonMembership } from "@/types/reylumi-membership";
import { membershipActivityAction, membershipSalonSearchAction } from "./actions";
import s from "./membership.module.css";

const date = (value: string) => new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
const localTime = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Unable to complete this request.";
function Field({ label, children }: { label: string; children: ReactNode }) { const id=useId();return <div className={s.field}><label htmlFor={id}>{label}</label>{Children.map(children,child=>isValidElement(child)&&['input','select','textarea'].includes(String(child.type))?cloneElement(child as ReactElement<{id?:string}>,{id}):child)}</div>; }
function Notice({ children }: { children: ReactNode }) { return <p className={s.notice}>{children}</p>; }
function PlanBenefits({ config }: { config: MembershipConfig }) {
  return <><p>{config.description}</p><ul><li>All released Reylumi plugins, including future official releases while active</li>{allowanceDescription(config).map(line => <li key={line}>{line}</li>)}{config.benefits.map((line, index) => <li key={index}>{line}</li>)}</ul><p>{serviceDescription(config).join(" · ")}</p><p>{config.support_description}</p>{config.response_target && <p>Support target: {config.response_target}</p>}{config.early_access && <p>Optional early-access invitations; release dates are not guaranteed.</p>}<p className={s.muted}>Third-party plugins, provider fees and advertising spend are separate. Usage outside the allowance requires approval; there is no automatic overage charge.</p></>;
}

export type Command = (input: Omit<MembershipMutation, "request_id"> & { action: string }) => Promise<Record<string, unknown> | null | undefined>;
function MoneyField({label,value,setValue}:{label:string;value:number|null;setValue:(v:number|null)=>void}) {
  const [text,setText]=useState(value===null?'':(value/100).toFixed(2)),[invalid,setInvalid]=useState(false);
  return <Field label={label}><input inputMode="decimal" value={text} placeholder="Not set" aria-invalid={invalid} onChange={e=>{setText(e.target.value);try{setValue(parseMoney(e.target.value));setInvalid(false);}catch{setInvalid(true);}}} onBlur={e=>{if(invalid){e.target.setCustomValidity('Enter a non-negative amount with at most two decimal places.');e.target.reportValidity();}else e.target.setCustomValidity('');}}/>{invalid&&<small role="alert">Use up to two decimal places. Invalid edits cannot be published.</small>}</Field>;
}

type SelectedSalon = Pick<MembershipSalonOption, "id" | "name"> & Partial<MembershipSalonOption>;
type SalonSearch = { phase: "idle" | "loading" | "complete" | "error"; results: MembershipSalonOption[]; error?: string };
function SalonPicker({ onSelect }: { onSelect: (salon: MembershipSalonOption) => void }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SalonSearch>({ phase: "idle", results: [] });
  const [active, setActive] = useState(-1), [open, setOpen] = useState(true);
  const sequence = useRef(0), listId = useId(), inputId = useId(), statusId = useId();
  const pendingTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const lookup=useCallback(async(value:string)=>{
    const term=value.trim();
    if(term.length<2)return;
    const request=++sequence.current;
    setActive(-1);setOpen(true);setSearch({phase:"loading",results:[]});
    try{
      const result=await membershipSalonSearchAction(term);
      if(request!==sequence.current)return;
      setSearch(result.data?{phase:"complete",results:result.data}:{phase:"error",results:[],error:result.error??"Salon search could not load."});
    }catch(error){if(request===sequence.current)setSearch({phase:"error",results:[],error:errorMessage(error)});}
  },[]);
  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer=setTimeout(()=>{pendingTimer.current=null;void lookup(query);},250);
    pendingTimer.current=timer;
    return()=>{clearTimeout(timer);if(pendingTimer.current===timer)pendingTimer.current=null;};
  }, [query,lookup]);
  useEffect(()=>()=>{sequence.current++;if(pendingTimer.current)clearTimeout(pendingTimer.current);},[]);
  function searchNow(){if(pendingTimer.current){clearTimeout(pendingTimer.current);pendingTimer.current=null;}void lookup(query);}
  const visible = open && search.phase === "complete" && search.results.length > 0;
  function change(value: string) {
    sequence.current++;
    setQuery(value); setActive(-1); setOpen(true);
    setSearch({ phase: value.trim().length < 2 ? "idle" : "loading", results: [] });
  }
  function choose(salon: MembershipSalonOption) { sequence.current++; onSelect(salon); }
  return <div className={s.salonPicker}>
    <div className={s.field}><label htmlFor={inputId}>Find active salon · name, profile name, ID or permitted phone</label><div className={s.salonSearchRow}>
      <input id={inputId} autoFocus autoComplete="off" spellCheck={false} role="combobox" aria-autocomplete="list" aria-controls={listId} aria-expanded={visible} aria-describedby={statusId} aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined} value={query} maxLength={100} placeholder="Salon name, profile name or salon ID" onFocus={() => setOpen(true)} onChange={e => change(e.target.value)} onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); setOpen(false); setActive(-1); }
        else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && search.results.length) { e.preventDefault(); setOpen(true); setActive(index => e.key === "ArrowDown" ? (index + 1) % search.results.length : (index <= 0 ? search.results.length : index) - 1); }
        else if (e.key === "Enter") { e.preventDefault(); if (visible && active >= 0) choose(search.results[active]);else searchNow(); }
      }}/>
      <button type="button" className={s.primary} disabled={query.trim().length<2} onClick={searchNow}>Search salons</button>
    </div></div>
    <p id={statusId} className={s.muted} role="status">{search.phase === "idle" ? "Type at least two characters to search automatically, or press Search salons. Then choose a salon below." : search.phase === "loading" ? "Searching active salons…" : search.phase === "complete" ? search.results.length ? `${search.results.length} matching salon${search.results.length === 1 ? "" : "s"}. Choose one to continue.` : "No active salons found. Try the salon ID, profile name or a different spelling." : "Salon search could not load. Try again."}</p>
    {search.phase === "error" && <div><p role="alert">{search.error}</p><button type="button" onClick={searchNow}>Retry salon search</button></div>}
    <div id={listId} role="listbox" aria-label="Matching active salons" className={s.searchResults} hidden={!visible}>{search.results.map((salon, index) => <button type="button" role="option" id={`${listId}-${index}`} aria-selected={active === index} key={salon.id} onClick={() => choose(salon)} onFocus={() => setActive(index)}>
      <strong>{salon.name}</strong>{salon.profile_name&&salon.profile_name!==salon.name&&<small>Profile: {salon.profile_name}</small>}<small>{[salon.city, salon.phone].filter(Boolean).join(" · ")}</small><small>Salon ID: {salon.id}</small>
    </button>)}</div>
  </div>;
}

export type GrantInitial={salon?:SelectedSalon;term?:SalonMembership;mode:'new'|'renew'|'replace'};
export function GrantForm({plans,initial,busy,close,submit}:{plans:MembershipPlan[];initial:GrantInitial;busy:boolean;close:()=>void;submit:(input:Omit<MembershipMutation,'request_id'>&{action:string})=>Promise<void>}) {
  const [salon,setSalon]=useState<SelectedSalon|undefined>(initial.salon),[error,setError]=useState('');
  const [key,setKey]=useState(initial.term?.plan_key??'growth'),[months,setMonths]=useState(1),[source,setSource]=useState('manual'),[method,setMethod]=useState('bank');
  const renewalStart=initial.term?.renewal_starts_at??initial.term?.ends_at;const termEnd=renewalStart?new Date(renewalStart):new Date();
  const [start,setStart]=useState(localTime(initial.mode==='renew'&&termEnd>new Date()?termEnd:new Date()));
  const [amount,setAmount]=useState<number|null>(null),[custom,setCustom]=useState(false);
  const pl=plans.find(x=>x.key===key),config=pl?.published_config;
  const price=months===12?config?.annual_cents:months===1?config?.monthly_cents:null;
  async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!salon||!config||!pl?.selling||!pl.published_version){setError('Choose a salon and a published plan open for enrollment.');return;}const f=new FormData(e.currentTarget);if(e.currentTarget.querySelector('[aria-invalid="true"]')){setError('Correct the payment amount.');return;}setError('');const exactStart=initial.mode==='renew'&&renewalStart&&start===localTime(new Date(renewalStart))?renewalStart:new Date(start).toISOString();await submit({action:'grant',salon_id:salon.id,key,version_id:pl.published_version,source,months,starts_at:exactStart,replace_id:initial.mode==='replace'?initial.term?.id:null,amount_cents:custom?amount:price,payment_method:method,payment_reference:f.get('reference'),reason:f.get('reason')});}
  let endText='';try{const d=new Date(start);const originalDay=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(originalDay,last));endText=date(d.toISOString());}catch{/* invalid input is caught by native required validation */}
  return <form onSubmit={save} className={s.panel}><div className={s.subheading}><h2>{initial.mode==='renew'?'Renew membership':initial.mode==='replace'?'Replace current plan':'Assign plan to a salon'}</h2><button type="button" onClick={close}>Close</button></div><fieldset disabled={busy} className={s.fieldset}>
    {!salon?<SalonPicker onSelect={selected=>{setSalon(selected);setError('');}}/>:<div className={s.selectedSalon}><strong>{salon.name}</strong>{salon.profile_name&&salon.profile_name!==salon.name&&<small>Profile: {salon.profile_name}</small>}<small>Salon ID: {salon.id}</small>{!initial.salon&&<button type="button" onClick={()=>{setSalon(undefined);setError('');}}>Change salon</button>}</div>}
    <div className={s.formGrid}><Field label="Plan"><select value={key} onChange={e=>{setKey(e.target.value as typeof key);setCustom(false);}}>{plans.map(x=><option key={x.key} value={x.key} disabled={!x.selling||!x.published_version}>{x.published_config?.name??x.config.name}{!x.selling?' · enrollment closed':''}</option>)}</select></Field><Field label="Duration"><select value={months} onChange={e=>{setMonths(Number(e.target.value));setCustom(false);}}>{[1,3,6,12].map(x=><option key={x} value={x}>{x} month{x>1?'s':''}</option>)}</select></Field><Field label="Starts · your local time"><input type="datetime-local" required value={start} disabled={initial.mode==='replace'} onChange={e=>setStart(e.target.value)}/></Field><Field label="Grant / payment source"><select value={source} onChange={e=>setSource(e.target.value)}><option value="manual">Manual access · no payment</option><option value="paid_manual">Payment verified by admin</option><option value="trial">Trial · no payment</option><option value="gift">Gift · no payment</option></select></Field></div>
    {source==='paid_manual'&&<div className={s.formGrid}><Field label="Payment method"><select value={method} onChange={e=>setMethod(e.target.value)}>{config?.payment_methods.map(x=><option key={x} value={x}>{x}</option>)}</select></Field><Field label="Payment reference / receipt"><input name="reference" required minLength={3} maxLength={200}/></Field><label className={s.check}><input type="checkbox" checked={custom} onChange={e=>setCustom(e.target.checked)}/>Custom received amount</label>{custom?<MoneyField label="Received amount · USD" value={amount} setValue={setAmount}/>:<p>Received amount: <strong>{price===null||price===undefined?'Set a custom amount for this duration':membershipMoney(price)}</strong></p>}</div>}
    <Field label="Reason"><input name="reason" required minLength={3} maxLength={1000} defaultValue={initial.mode==='renew'?'Membership renewal':initial.mode==='replace'?'Replace current membership':'Membership allocation'}/></Field>
    {initial.mode==='replace'&&<Notice>This ends the active term immediately and starts fresh allowances. No refund, transfer of unused credit or cancellation of separate plugin subscriptions is performed.</Notice>}
    <details className={s.advanced}><summary>Benefits & transition checks</summary>{config&&<PlanBenefits config={config}/>}<p>Separate plugin subscriptions remain unchanged. Check existing recurring charges and prepaid periods before granting a paid membership to avoid duplicate billing. This admin workflow does not cancel external subscriptions.</p></details>
    <div className={s.saveBar}><span className={s.muted}>{salon?.name??'Choose salon'} · {config?.name??'Unpublished'} · through {endText||'—'} · {source==='paid_manual'?'Payment record only':'No payment collected'}</span><button className={s.primary} disabled={!salon||!pl?.selling||!config||source==='paid_manual'&&((custom?amount:price)==null||!config.payment_methods.includes(method as 'bank'|'cash'|'other'))}>{initial.mode==='replace'?'End old term & grant new plan':'Confirm membership'}</button></div>{error&&<p role="alert">{error}</p>}
  </fieldset></form>;
}

export function CreditAdjustment({ membership, balances, busy, saving=busy, close, command }: {
  membership: SalonMembership;
  balances?: MembershipDetail["balances"];
  saving?: boolean;
  busy: boolean;
  close: () => void;
  command: Command;
}) {
  const [resource, setResource] = useState("sms");
  const [direction, setDirection] = useState("add");
  const [amount, setAmount] = useState("");
  const current = balances?.find(b => b.resource === resource)?.balance
    ?? (resource === "sms" ? membership.sms_balance : resource === "campaign" ? membership.campaign_balance : null);
  const delta = (direction === "add" ? 1 : -1) * Number(amount);
  const next = current == null ? null : current + delta;
  return <form className={s.inlineForm} onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const result = await command({action:"adjust_credit", membership_id:membership.id, resource, delta, reason:form.get("reason")});
    if (result) close();
  }}>
    <div className={s.subheading}>
      <h2>Adjust balance · {membership.salon_name}</h2>
      <button type="button" onClick={close} disabled={saving}>Close</button>
    </div>
    <fieldset className={s.fieldset} disabled={busy}>
      <div className={s.quickFields}>
        <Field label="Credit service"><select value={resource} onChange={e=>setResource(e.target.value)}>{usageResourceKeys.map(k=><option key={k} value={k}>{resourceLabels[k]}</option>)}</select></Field>
        <Field label="Adjustment type"><select value={direction} onChange={e=>setDirection(e.target.value)}><option value="add">Add units</option><option value="remove">Remove units</option></select></Field>
        <Field label="Credit adjustment"><input type="number" inputMode="numeric" required step={1} min={1} max={10000000} value={amount} onChange={e=>setAmount(e.target.value)}/></Field>
        <Field label="Reason"><input name="reason" required minLength={3} maxLength={1000}/></Field>
      </div>
      <div className={s.subheading}>
        <span aria-live="polite">{next == null ? "Balance will be checked before saving." : `Balance: ${current?.toLocaleString("en-US")} → ${next.toLocaleString("en-US")}`} · No payment is collected.</span>
        <button className={s.primary} disabled={!delta || (next != null && next < 0)}>Apply adjustment</button>
      </div>
      {next != null && next < 0 && <p role="alert">This exceeds the available balance.</p>}
    </fieldset>
  </form>;
}

export function TermDetail({detail,busy,canManage,close,command,renew,replace,onTicket}:{detail:MembershipDetail;busy:boolean;canManage:boolean;close:()=>void;command:Command;renew:()=>void;replace:()=>void;onTicket:(t:MembershipSupport)=>void}) {
  const [action,setAction]=useState(''),m=detail.membership;
  return <section className={s.panel}><div className={s.subheading}><div><h2>{m.salon_name} · {m.config.name}</h2><p>{m.effective_status} · {date(m.starts_at)} — {date(m.ends_at)}</p></div><button onClick={close}>Close</button></div><p className={s.muted}>Version {m.version_id.slice(0,8)} · {m.source} · {membershipMoney(m.amount_cents)} recorded{m.payment_reference?` · ${m.payment_method}: ${m.payment_reference}`:''}</p>
    {canManage&&<div className={s.toolbar}><button disabled={busy} onClick={renew}>Renew</button>{m.effective_status==='active'&&<><button disabled={busy} onClick={replace}>Change plan</button><button onClick={()=>setAction(action==='credit'?'':'credit')}>Adjust credit</button><button onClick={()=>setAction(action==='support'?'':'support')}>Create service request</button></>}{['active','scheduled'].includes(m.effective_status)&&<button onClick={()=>setAction(action==='cancel'?'':'cancel')}>End access…</button>}</div>}
    <div className={s.balances}>{detail.balances.filter(b=>usageResourceKeys.includes(b.resource as typeof usageResourceKeys[number])).map(b=><div key={b.resource}><strong>{b.balance.toLocaleString()}</strong><span>{resourceLabels[b.resource]}</span><small>Period grant {b.amount} · resets / ends {date(b.ends_at)}</small></div>)}</div>{!detail.balances.length&&<p>No currently active allowance period.</p>}
    {action==='credit'&&<CreditAdjustment key={m.id} membership={m} balances={detail.balances} busy={busy} close={()=>setAction('')} command={command}/>}
    {action&&action!=='credit'&&<form className={s.inlineForm} onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);const common={membership_id:m.id,reason:String(f.get('reason'))};const result=await command(action==='support'?{...common,action:'create_support',kind:f.get('kind'),subject:f.get('subject')}:{...common,action:'cancel'});if(result)setAction('');}}><fieldset className={s.fieldset} disabled={busy}><div className={s.formGrid}>
      {action==='support'&&<><Field label="Service"><select name="kind"><option value="setup">Setup</option><option value="training">Training</option><option value="support">Technical support</option></select></Field><Field label="Request"><input name="subject" required minLength={3} maxLength={200}/></Field></>}
      {action==='cancel'&&<Notice>Access ends immediately. Data and history are retained. This does not refund payments or stop separate recurring charges.</Notice>}<Field label="Reason"><input name="reason" required minLength={3} maxLength={1000}/></Field></div><button className={s.primary}>{action==='support'?'Create request':'Confirm end of access'}</button></fieldset></form>}
    <details className={s.advanced}><summary>Service requests ({detail.support.length})</summary>{detail.support.map(t=><div className={s.row} key={t.id}><span>{t.subject} · {t.state}</span>{canManage&&!['completed','cancelled'].includes(t.state)&&<button onClick={()=>onTicket(t)}>Update</button>}</div>)}</details><details className={s.advanced}><summary>Term history</summary><EventList events={detail.events}/></details>
  </section>;
}
function EventList({events}:{events:MembershipEvent[]}) {return events.length?<div>{events.map(e=><details className={s.event} key={e.id}><summary><strong>{e.action.replaceAll('_',' ')}</strong> · {date(e.created_at)}<small>{e.reason}</small></summary><p className={s.muted}>Actor: {e.actor_user_id} · Membership: {e.membership_id??'Plan configuration'}</p><pre>{JSON.stringify(e.details,null,2)}</pre></details>)}</div>:<p>No changes recorded.</p>;}
export function ActivityPanel({initial,canManage,onTicket}:{initial:MembershipWorkspace;canManage:boolean;onTicket:(t:MembershipSupport)=>void}){
 const [kind,setKind]=useState('support'),[query,setQuery]=useState(''),[status,setStatus]=useState('open'),[page,setPage]=useState(1),[items,setItems]=useState<unknown[]>(initial.support.slice(0,25)),[total,setTotal]=useState<number|null>(initial.support.length<100?initial.support.length:null),[busy,setBusy]=useState(false),[error,setError]=useState('');const seq=useRef(0);
 async function load(k=kind,q=query,st=status,pg=page){const n=++seq.current;setBusy(true);try{const r=await membershipActivityAction(k,q,st,pg);if(n!==seq.current)return;if(r.data){setItems(r.data.items);setTotal(r.data.total);setError('');}else setError(r.error??'Unable to load.');}catch(e){if(n===seq.current)setError(errorMessage(e));}finally{if(n===seq.current)setBusy(false);}}
 return <section className={s.panel}><div className={s.toolbar}><h2>{kind==='support'?'Technical service queue':'Membership history'}</h2><button aria-pressed={kind==='support'} onClick={()=>{setKind('support');setItems([]);setTotal(null);setPage(1);void load('support',query,status,1);}}>Service requests</button><button aria-pressed={kind==='history'} onClick={()=>{setKind('history');setItems([]);setTotal(null);setPage(1);void load('history',query,status,1);}}>All history</button></div><form className={s.toolbar} onSubmit={e=>{e.preventDefault();setPage(1);void load(kind,query,status,1);}}><input aria-label="Search membership activity" value={query} maxLength={100} onChange={e=>setQuery(e.target.value)} placeholder="Salon, action, reason or technician"/>{kind==='support'&&<select aria-label="Service status" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);void load(kind,query,e.target.value,1);}}>{['open','all','requested','assigned','scheduled','in_progress','completed','cancelled'].map(x=><option value={x} key={x}>{x.replaceAll('_',' ')}</option>)}</select>}<button disabled={busy}>Search</button></form>{error&&<p role="alert">{error}</p>}{kind==='history'?<EventList events={items as MembershipEvent[]}/>:items.length?(items as MembershipSupport[]).map(t=><div className={s.row} key={t.id}><div><strong>{t.salon_name} · {t.subject}</strong><small>{t.kind} · {t.state} · {t.assignee||'Unassigned'}{t.scheduled_at?` · ${date(t.scheduled_at)}`:''}</small></div>{canManage&&!['completed','cancelled'].includes(t.state)&&<button onClick={()=>onTicket(t)}>Update</button>}</div>):<p>No matching service requests.</p>}<div className={s.toolbar}><button disabled={busy||page===1} onClick={()=>{setPage(page-1);void load(kind,query,status,page-1);}}>Previous</button><span>Page {page}{total===null?'':` · ${total} results`}</span><button disabled={busy||(total!==null?page*25>=total:items.length<25)} onClick={()=>{setPage(page+1);void load(kind,query,status,page+1);}}>Next</button>{total===null&&items.length>=100&&<button onClick={()=>{setPage(1);void load(kind,query,status,1);}}>Load full queue</button>}</div></section>;
}
export function SupportEditor({ticket,busy,close,submit}:{ticket:MembershipSupport;busy:boolean;close:()=>void;submit:(input:Omit<MembershipMutation,'request_id'>&{action:string})=>Promise<void>}) {
  const [state,setState]=useState(ticket.state);const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
  return <dialog ref={ref} onCancel={close} className={s.dialog} aria-labelledby="support-title"><form onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);await submit({action:'update_support',support_id:ticket.id,revision:ticket.revision,state,assignee:f.get('assignee'),scheduled_at:f.get('scheduled_at')?new Date(String(f.get('scheduled_at'))).toISOString():null,note:f.get('note'),reason:f.get('reason')});}}><div className={s.subheading}><h2 id="support-title">{ticket.subject}</h2><button type="button" onClick={close}>Close</button></div><p>{ticket.salon_name} · {ticket.kind}</p><fieldset disabled={busy} className={s.fieldset}><div className={s.formGrid}><Field label="Status"><select value={state} onChange={e=>setState(e.target.value as MembershipSupport['state'])}>{['requested','assigned','scheduled','in_progress','completed','cancelled'].map(x=><option value={x} key={x}>{x.replaceAll('_',' ')}</option>)}</select></Field><Field label="Assigned technician"><input name="assignee" maxLength={120} defaultValue={ticket.assignee} required={['assigned','scheduled','in_progress','completed'].includes(state)}/></Field><Field label="Appointment · local time"><input name="scheduled_at" type="datetime-local" required={state==='scheduled'} defaultValue={ticket.scheduled_at?localTime(new Date(ticket.scheduled_at)):''}/></Field></div><Field label="Work notes"><textarea name="note" maxLength={2000} defaultValue={ticket.note}/></Field><Field label="Change reason"><input name="reason" minLength={3} maxLength={1000} required defaultValue="Technical service update"/></Field><Notice>Record the completed work and technician. Setup and training are managed as tasks, not minute quotas.</Notice><button className={s.primary}>Save service update</button></fieldset></form></dialog>;
}
