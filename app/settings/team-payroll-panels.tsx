"use client";
import { PayrollTaxItemFields } from "@/app/payroll/payroll-tax-item-fields";
import { payrollTaxSettingsFromForm } from "@/lib/payroll-tax-settings";
import { salonSetupHref } from "@/lib/salon-setup-navigation";
import { StaffHoursBooking } from "./staff-hours-booking";
import { StaffAvailabilityEditor } from "@/app/booking-setup/booking-setup-editors";
import { SettingsReorderList, useSettingsMenuDismissal } from "./settings-reorder-list";
import "./settings-team-compact.css";
import { PluginMarketSettings } from "./plugin-market-settings";
import {SettingsDetails} from "@/app/settings/settings-child-pages";

import { getStaffLegalName, staffHasPersonalAccount } from "@/lib/staff-legal-name";
import Link from "next/link";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useEffect, useRef, useState } from "react";
import type { StaffPayrollSetting } from "@/types/payroll";
import {
  saveDirectStaff,
  runDirectStaffRequest,
  saveDirectPayroll,
} from "./direct-settings-actions";
import {
  Field,
  SettingsFieldGroup,
  SettingsEditSection,
  SettingsIdentity,

  Check,
  Select,
  InlineForm,
  text,
  number,
  checked,
  type DirectData,
} from "./direct-settings-ui";
import type { StaffDirectoryMember } from "@/lib/staff";
import { StaffPublicProfileEditor } from "@/app/staff/staff-public-profile-editor";
import { saveSettingsPublicTeam } from "./settings-extra-actions";
import { DeleteUnusedButton } from "./delete-unused-button";
import { resetDirectStaffPasscode } from "./direct-pos-actions";
import { saveStaffCustomerContacts } from "./staff-customer-contact-actions";
export function TeamSettingsPanel({
  data,
  onSaved,
}: {
  data: Extract<DirectData, { kind: "staff-team" }>;
  onSaved: () => Promise<void>;
}) {
  const __vt = useWorkspaceTranslation();
  const root=useRef<HTMLDivElement>(null);useSettingsMenuDismissal(root);

  const [addRevision, setAddRevision] = useState(0);
  const [savedStaffId, setSavedStaffId] = useState("");
  const [query,setQuery]=useState("");
  const [addingStaff,setAddingStaff]=useState(false);
  const [invitingStaff,setInvitingStaff]=useState(false);
  const [arrangingTeam,setArrangingTeam]=useState(false);
  function editor(staff?: StaffDirectoryMember) {
    return (
      <InlineForm
        key={staff?.id ?? "new"}
        label={__vt(staff ? "Save staff" : "Create staff")}
        onSaved={async () => {
          await onSaved();
          if (!staff) {setAddRevision(value=>value+1);setAddingStaff(false);}
        }}
        save={async (form) => {
          const common = {
            display_name: text(form, "display_name"),
            first_name: text(form, "first_name") || null,
            last_name: text(form, "last_name") || null,
            phone: text(form, "phone") || null,
            email: text(form, "email") || null,
            job_title: text(form, "job_title") || null,
            address_line1: staff?.address_line1,
            address_line2: staff?.address_line2,
            city: staff?.city,
            state: staff?.state,
            postal_code: staff?.postal_code,
            is_active: checked(form, "is_active"),
            pos_enabled: checked(form, "pos_enabled"),
            online_booking_enabled: staff?.online_booking_enabled ?? checked(form, "online_booking_enabled"),
          };
          const result = await saveDirectStaff(
            data.salonId,
            staff
              ? {
                  ...common,
                  staff_id: staff.id,
                  online_booking_enabled: staff.online_booking_enabled,
                  salon_profile_content_posting_enabled: checked(
                    form,
                    "salon_profile_content_posting_enabled",
                  ),
                }
              : common,
          );
          if(result.ok)setSavedStaffId(!staff && common.is_active && common.online_booking_enabled ? result.staffId : "");
          return result;
        }}
      >
        <SettingsFieldGroup title="Staff identity & contact">
        <Field
          name="display_name"
          label={__vt("Display name")}
          value={staff?.display_name}
          required
        />
        <div className="grid gap-3 sm:grid-cols-2">
          {staff && staffHasPersonalAccount(staff) ? (
            <p className="text-sm text-zinc-600 sm:col-span-2">
              <WorkspaceText text="Legal name:" /> {getStaffLegalName(staff) || <WorkspaceText text="Not set" />}<br />
              <WorkspaceText text="Legal name is managed by this person in Personal." />
            </p>
          ) : <>
            <Field name="first_name" label={__vt("Legal first name")} value={staff?.first_name} />
            <Field name="last_name" label={__vt("Legal last name")} value={staff?.last_name} />
          </>}
          <Field name="email" label={__vt("Email")} type="email" value={staff?.email} />
          <Field name="phone" label={__vt("Phone")} type="tel" value={staff?.phone} />
        </div>
        <Field name="job_title" label={__vt("Position")} value={staff?.job_title} />
        </SettingsFieldGroup>
        <SettingsFieldGroup title="Staff access & booking">
        <Check
          name="is_active"
          label={__vt("Active staff")}
          checked={staff?.is_active ?? true}
        />
        <Check
          name="pos_enabled"
          label={__vt("Allow POS access")}
          checked={staff?.pos_enabled ?? true}
        />
        {!staff?<Check name="online_booking_enabled" label={__vt("Allow online booking")} checked/>:null}
        {!staff?<p className="text-sm text-zinc-600"><WorkspaceText text="If online booking is on, save this person first, then choose their services and booking hours."/></p>:null}
        {staff && (
          <>
            
            <Check
              name="salon_profile_content_posting_enabled"
              label={__vt("Allow salon content posts")}
              checked={staff.salon_profile_content_posting_enabled}
            />
          </>
        )}
        </SettingsFieldGroup>
      </InlineForm>
    );
  }
  return (
    <div ref={root} className="settings-team-compact settings-team-panel">
      {savedStaffId && !data.staff.some(s=>s.id===savedStaffId && (!s.is_active || !s.online_booking_enabled || data.setup.readinessByStaffId[s.id]?.ready))?<aside className="salon-setup-guide settings-page-persistent" role="status"><p><WorkspaceText text="Staff saved. Choose their services and booking hours to start accepting online appointments."/></p><a href={salonSetupHref(data.salonId,"staff-team",`staff-${savedStaffId}`)}><WorkspaceText text="Continue setting up this staff member"/> →</a></aside>:null}
      <div className="settings-team-toolbar"><label className="settings-team-search"><span className="sr-only"><WorkspaceText text="Search staff"/></span><input type="search" value={query} placeholder={__vt("Search staff")} onChange={event=>setQuery(event.target.value)}/></label>{data.canManage&&<><button type="button" className="settings-team-new" onClick={()=>setAddingStaff(true)}>+ <WorkspaceText text="New"/></button><details className="settings-row-menu"><summary aria-label={__vt("Team actions")}>⋯</summary><div><button type="button" onClick={event=>{setInvitingStaff(true);event.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Invite staff"/></button>{data.canManagePublicTeam&&<button type="button" onClick={event=>{setArrangingTeam(true);event.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Arrange public team"/></button>}</div></details></>}</div>

      {data.canManage && (
        <>
          <div className="settings-team-create" hidden={!addingStaff} key={addRevision}><div className="settings-team-mode"><strong><WorkspaceText text="New staff"/></strong><button type="button" className="settings-team-text" onClick={()=>setAddingStaff(false)}><WorkspaceText text="Close"/></button></div>{editor()}</div>
          <div hidden={!invitingStaff}><SettingsDetails inline open={invitingStaff} onToggle={event=>setInvitingStaff(event.currentTarget.open)}>
            <summary className="cursor-pointer text-sm font-semibold">
              <WorkspaceText text="Invite staff" />
            </summary>
            <div className="mt-3">
              <InlineForm
                label={__vt("Send invitation")}
                save={(form) =>
                  runDirectStaffRequest(data.salonId, {
                    action: "invite",
                    email: text(form, "email"),
                    name: text(form, "name"),
                    staffId: text(form,"staff_id")||undefined,
                  })
                }
                onSaved={onSaved}
              >
                <Select name="staff_id" label={__vt("Staff profile")} value="" options={[["","Create a new staff profile"],...data.staff.filter(s=>!s.account_user_id&&!s.user_id).map(s=>[s.id,s.display_name] as const)]}/><Field name="name" label={__vt("Staff name (for new profile)")} />
                <Field name="email" label={__vt("Email")} type="email" required />
              </InlineForm>
            </div>
          </SettingsDetails></div>
        </>
      )}
      {!data.staff.length && (
        <p className="text-sm text-zinc-500"><WorkspaceText text="No staff yet." /></p>
      )}

      {query && !data.staff.some(staff=>[staff.display_name,staff.staff_profile_display_name,staff.job_title].join(" ").toLocaleLowerCase().includes(query.toLocaleLowerCase()))&&<p role="status"><WorkspaceText text="No matching staff."/></p>}
      {data.staff.map((staff) => (
        <div key={staff.id} hidden={Boolean(query)&&![staff.display_name,staff.staff_profile_display_name,staff.job_title].join(" ").toLocaleLowerCase().includes(query.toLocaleLowerCase())}><SettingsEditSection inline id={`staff-${staff.id}`} key={staff.id} title={staff.staff_profile_display_name||staff.display_name} action={data.canManage?"Manage":"View"} closeOnSave={false} heading={<SettingsIdentity name={staff.staff_profile_display_name||staff.display_name} imageUrl={staff.staff_profile_avatar_url} subtitle={[__vt(staff.job_title||"Staff"),__vt(staff.is_active?"Active":"Inactive"),__vt(data.setup.readinessByStaffId[staff.id]?.ready?"Online ready":staff.online_booking_enabled?"Needs setup":"Online off")].join(" · ")}/>}>
          <div className="mt-3 grid gap-3">
            <p className="text-sm text-zinc-600"><WorkspaceText text={staff.connected_user?`${staff.connected_user.email||staff.connected_user.display_name||staff.connected_user.id} is linked to this staff profile`:staffHasPersonalAccount(staff)?"An app account is linked to this staff profile":`No app account is linked${staff.email?` · Contact: ${staff.email}`:""}`} /></p>
            {data.canManage ? (
              <>
                {editor(staff)}
                  {data.setup.staff.find(member=>member.id===staff.id)?<StaffHoursBooking key={`booking-${staff.id}`} salonId={data.salonId} member={data.setup.staff.find(member=>member.id===staff.id)!} setup={data.setup} canManageOnline={data.canManageStaffOnlineBooking} onSaved={onSaved}/>:null}
                <SettingsDetails inline><summary className="cursor-pointer text-sm font-semibold"><WorkspaceText text="Public staff profile · photo, bio & specialties" /></summary><div className="settings-team-public-profile"><StaffPublicProfileEditor expectedSalonId={data.salonId} staffId={staff.id} displayName={staff.staff_profile_display_name||staff.display_name} avatarUrl={staff.staff_profile_avatar_url} bio={staff.public_bio} jobTitle={staff.job_title} specialties={staff.specialties} canEditSalonRole showPasscodeControls={false} onSaved={onSaved}/></div></SettingsDetails>
                {data.setup.staff.some(member=>member.id===staff.id)&&<SettingsDetails inline id={`staff-hours-${staff.id}`}><summary><WorkspaceText text="Working hours & time off"/></summary><StaffAvailabilityEditor settingsMode selectedStaffId={staff.id} staff={data.setup.staff.filter(member=>member.id===staff.id)} availabilityRules={data.setup.availabilityRules} timeBlocks={data.setup.timeBlocks} timezone={data.setup.timezone} readinessByStaffId={data.setup.readinessByStaffId} canManage={data.setup.permissions.canManageAvailability} onSaved={onSaved} expectedSalonId={data.salonId}/></SettingsDetails>}

                <DeleteUnusedButton kind="staff" id={staff.id} name={staff.display_name} expectedSalonId={data.salonId} onDeleted={onSaved}/>
                <SettingsDetails>
                  <summary className="cursor-pointer text-sm font-semibold">
                    <WorkspaceText text="Reset POS passcode" />
                  </summary>
                  <div className="mt-3">
                    <InlineForm
                      save={(form) =>
                        resetDirectStaffPasscode(data.salonId, staff.id, form)
                      }
                      onSaved={onSaved}
                      label={__vt("Reset passcode")}
                    >
                      <Field
                        name="passcode"
                        label={__vt("New passcode (4–8 digits)")}
                        type="password"
                        required
                      />
                    </InlineForm>
                  </div>
                </SettingsDetails>
              </>
            ) : (
              <p className="text-sm text-zinc-500"><WorkspaceText text="Read-only for your role." /></p>
            )}
          </div>
        </SettingsEditSection></div>
      ))}
      {data.canManage&&data.canManagePublicTeam&&<PublicTeamOrder data={data} onSaved={onSaved} arranging={arrangingTeam} onArranging={setArrangingTeam}/>}
      {data.canManageCustomerContacts && <SettingsDetails inline className="settings-team-contact-permission"><summary><WorkspaceText text="Customer contact access"/><small><WorkspaceText text={data.customerContactsVisible===true?"On":"Off"}/></small></summary><InlineForm
        label={__vt("Save customer contact settings")}
        disabled={data.customerContactsVisible === null}
        save={form => saveStaffCustomerContacts(data.salonId, checked(form, "customer_contacts_visible"))}
        onSaved={onSaved}
      >
        <Check name="customer_contacts_visible" label={__vt("Staff can view customer contact details")} checked={data.customerContactsVisible === true} />
        <p className="text-xs text-zinc-500"><WorkspaceText text="Show customer phone numbers, email addresses and contact links to staff. When off, schedules and pay remain available; customer lookup requires a full phone number." /></p>
        {data.customerContactsVisible === null && <p role="alert" className="text-sm text-red-700"><WorkspaceText text="Customer contact settings could not load. Please reload." /></p>}
      </InlineForm></SettingsDetails>}
      {data.requests
        .filter((r) => r.status === "pending")
        .map((request) => (
          <div
            className="settings-team-request"
            key={request.id}
          >
            <p className="text-sm font-semibold">
              <WorkspaceText text={request.staff?.display_name ??
                request.account?.display_name ??
                request.target_email_normalized ??
                "Staff request"} />
            </p>
            <p className="text-sm text-zinc-500">
              <WorkspaceText text={request.direction === "salon_invite"
                ? "Invitation pending"
                : "Application pending"} />
              {request.requested_job_title
                ? ` · ${request.requested_job_title}`
                : ""}
            </p>
            {request.message && <p className="text-sm"><WorkspaceText text={request.message} /></p>}
            {data.canManage && (
              <div className="settings-request-actions">
                {(request.direction === "staff_application"
                  ? (["accept", "decline"] as const)
                  : (["resend", "revoke"] as const)
                ).map((action) => (
                  <InlineForm actionOnly
                    key={action}
                    label={__vt({
                        accept: "Accept",
                        decline: "Decline",
                        resend: "Resend invitation",
                        revoke: "Revoke invitation",
                      }[action])}
                    save={() =>
                      runDirectStaffRequest(data.salonId, {
                        action,
                        requestId: request.id,
                      })
                    }
                    onSaved={onSaved}
                  >
                    <span className="sr-only">{action} <WorkspaceText text="staff request" /></span>
                  </InlineForm>
                ))}
              </div>
            )}
          </div>
        ))}
    </div>
  );
}

function TeamPayrollTaxItemFields({ setting }: { setting: StaffPayrollSetting | null }) {
  const host = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<Partial<StaffPayrollSetting>>(setting ?? {});
  useEffect(() => {
    const form = host.current?.closest("form");
    if (!form) return;
    const update = () => {
      const fields = new FormData(form);
      setCurrent(previous => ({ ...previous,
        pay_type: fields.get("pay_type") === "fixed" ? "fixed" : "commission",
        apply_tax_to_fixed_pay: fields.get("apply_tax_to_fixed_pay") === "on" || fields.get("apply_tax_to_fixed_pay") === "true",
        tax_rate: Number(fields.get("tax_rate") ?? 0),
      }));
    };
    form.addEventListener("change", update);
    return () => form.removeEventListener("change", update);
  }, []);
  return <div ref={host}><PayrollTaxItemFields setting={current} /></div>;
}

function PublicTeamOrder({data,onSaved,arranging,onArranging}:{data:Extract<DirectData,{kind:"staff-team"}>;onSaved:()=>Promise<void>;arranging:boolean;onArranging:(value:boolean)=>void}){
 const t=useWorkspaceTranslation();
 const area=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(arranging)area.current?.scrollIntoView({block:"nearest",behavior:"auto"});},[arranging]);
 const initial=[...data.staff].sort((a,b)=>(a.profile_display_order??0)-(b.profile_display_order??0)).map(staff=>staff.id);
 const [ids,setIds]=useState(initial),[baseline,setBaseline]=useState(initial),[open,setOpen]=useState(false);
 const dirty=JSON.stringify(ids)!==JSON.stringify(baseline);
 const incoming=JSON.stringify(initial);
 const [seen,setSeen]=useState(incoming);
 if(seen!==incoming){
  setSeen(incoming);
  // Refresh membership without discarding an order the owner is still arranging.
  // Recording this source now also prevents it replacing a later acknowledged save.
  setIds(dirty?[...ids.filter(id=>initial.includes(id)),...initial.filter(id=>!ids.includes(id))]:initial);
  setBaseline(initial);
 }
 return <div ref={area}><SettingsDetails inline className="settings-public-team-order" open={open||arranging} onToggle={event=>{setOpen(event.currentTarget.open);if(!event.currentTarget.open)onArranging(false);}}><summary><WorkspaceText text="Public team order"/><small>{ids.length} <WorkspaceText text="staff"/></small></summary>
  <InlineForm draftOnly changed={dirty} label={t("Save public team order")} onSaved={async()=>{setBaseline([...ids]);onArranging(false);await onSaved();}} onCancel={()=>{setIds([...baseline]);onArranging(false);}} save={()=>saveSettingsPublicTeam(data.salonId,ids.flatMap((id,index)=>{const staff=data.staff.find(member=>member.id===id);return staff?[{staffId:id,profileDisplayOrder:index,onlineBookingEnabled:staff.online_booking_enabled,salonProfileContentPostingEnabled:staff.salon_profile_content_posting_enabled}]:[];}))}>
   <div className="settings-team-mode"><span><WorkspaceText text={arranging?"Drag to reorder":"Order on the salon website"}/></span>{arranging?<button type="button" className="settings-team-text" onClick={()=>onArranging(false)}><WorkspaceText text="Close arranging"/></button>:<details className="settings-row-menu"><summary aria-label={t("Public team actions")}>⋯</summary><div><button type="button" onClick={event=>{onArranging(true);event.currentTarget.closest("details")?.removeAttribute("open");}}><WorkspaceText text="Arrange public team"/></button></div></details>}</div>
   <SettingsReorderList items={ids.flatMap(id=>{const staff=data.staff.find(member=>member.id===id);return staff?[{id,label:staff.staff_profile_display_name||staff.display_name,detail:staff.public_profile_visible?"Visible on the salon website":"Hidden on the salon website"}]:[];})} arranging={arranging} onReorder={setIds}/>
  </InlineForm>
 </SettingsDetails></div>;
}

export function PayrollSettingsPanel({
  data,
  onSaved,
}: {
  data: Extract<DirectData, { kind: "payroll" }>;
  onSaved: () => Promise<void>;
}) {
  const __vt = useWorkspaceTranslation();

  if (!data.canManage)
    return (
      <p className="text-sm text-zinc-500">
        <WorkspaceText text="Payroll settings are read-only for your role." />
      </p>
    );
  return (
    <div className="settings-team-compact settings-payroll-panel">
      {data.canManagePlugins && <PluginMarketSettings key={data.salonId} salonId={data.salonId} group="payroll" />}
      <SettingsEditSection inline title={__vt("Pay cycle")} summary={[__vt(data.schedule.cycle_type==="biweekly"?"Every two weeks":data.schedule.cycle_type==="semi_monthly"?"Twice monthly":"Monthly"),...(data.schedule.biweekly_anchor_date?[data.schedule.biweekly_anchor_date]:[])].join(" · ")}>
      <InlineForm
        label={__vt("Save pay cycle")}
        save={(form) =>
          saveDirectPayroll(data.salonId, {
            cycleType: text(form, "cycle_type") as
              "monthly" | "semi_monthly" | "biweekly",
            biweeklyAnchorDate: text(form, "anchor") || null,
          })
        }
        onSaved={onSaved}
      >
        <Select
          name="cycle_type"
          label={__vt("Pay cycle")}
          value={data.schedule.cycle_type}
          options={[
            ["monthly", "Monthly"],
            ["semi_monthly", "Twice monthly"],
            ["biweekly", "Every two weeks"],
          ]}
        />
        <Field
          name="anchor"
          label={__vt("Anchor date (required for every two weeks)")}
          type="date"
          value={data.schedule.biweekly_anchor_date}
        />
      </InlineForm>
      </SettingsEditSection>
      {data.staff.map((row) => {
        const s = row.setting;
        return (
          <SettingsEditSection inline key={row.staff.id} title={row.staffProfileDisplayName||row.staff.display_name} heading={<SettingsIdentity name={row.staffProfileDisplayName||row.staff.display_name} subtitle={s?.pay_type==="fixed"?__vt("Fixed pay"):__vt("Commission")+" · "+(s?.commission_rate??60)+"%"}/>}>
            <div className="mt-3">
              <InlineForm
                save={(form) =>
                  saveDirectPayroll(data.salonId, {
                    staffId: row.staff.id,
                    itemTaxSettings: payrollTaxSettingsFromForm(form),
                    expectedSettingId:s?.id??null,expectedUpdatedAt:s?.updated_at??null,
                    effectiveFrom: text(form, "effective_from"),
                    payType:
                      text(form, "pay_type") === "fixed"
                        ? "fixed"
                        : "commission",
                    commissionRate: number(form, "commission_rate"),
                    fixedPayAmount: number(form, "fixed_pay_amount"),
                    checkRate: number(form, "check_rate"),
                    taxRate: number(form, "tax_rate"),
                    taxTips: text(form, "tax_tips") === "true",
                    taxBonus: text(form, "tax_bonus") === "true",
                    cashToTaxCompany: Boolean(s?.cash_to_tax_company),
                    applyTaxToFixedPay: checked(form, "apply_tax_to_fixed_pay"),
                    tipPayoutMethod:
                      text(form, "tip_payout_method") === "check"
                        ? "check"
                        : "cash",
                    bonusPayoutMethod:
                      text(form, "bonus_payout_method") === "check"
                        ? "check"
                        : "cash",
                  })
                }
                onSaved={onSaved}
              >
                <SettingsFieldGroup title="Pay details">
                <Field
                  name="effective_from"
                  label={__vt("Effective from")}
                  type="date"
                  value={s?.effective_from ?? data.today}
                  required
                />
                <p className="text-sm text-zinc-600">
                  <WorkspaceText text="Legal name:" /> {getStaffLegalName(row.staff) || <WorkspaceText text="Not set" />} {" · "}
                  {staffHasPersonalAccount(row.staff) ? <WorkspaceText text="Managed in Personal" /> : <Link className="underline" href="/staff"><WorkspaceText text="Edit staff" /></Link>}
                </p>
                <Select
                  name="pay_type"
                  label={__vt("Pay type")}
                  value={s?.pay_type ?? "commission"}
                  options={[
                    ["commission", "Commission"],
                    ["fixed", "Fixed pay"],
                  ]}
                />
                <Field
                  name="commission_rate"
                  label={__vt("Commission (%)")}
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  value={s?.commission_rate ?? 60}
                  required
                />
                <Field
                  name="fixed_pay_amount"
                  label={__vt("Fixed pay ($)")}
                  type="number"
                  step="0.01"
                  min={0}
                  value={s?.fixed_pay_amount ?? 0}
                  required
                />
                <Field
                  name="check_rate"
                  label={__vt("Check share (%)")}
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  value={s?.check_rate ?? 60}
                  required
                />
                </SettingsFieldGroup>
                <SettingsDetails inline><summary><WorkspaceText text="Tax company settings" /></summary><SettingsFieldGroup title="Tax company settings">
                <Field
                  name="tax_rate"
                  label={__vt("Default tax rate (%)")}
                  type="number"
                  step="0.01"
                  min={0}
                  max={100}
                  value={s?.tax_rate ?? 0}
                  required
                />
                <input type="hidden" name="cash_to_tax_company" value={String(Boolean(s?.cash_to_tax_company))} />
                <TeamPayrollTaxItemFields setting={s} />
                <Check
                  name="apply_tax_to_fixed_pay"
                  label={__vt("Default tax on fixed pay")}
                  checked={s?.apply_tax_to_fixed_pay}
                />
                </SettingsFieldGroup>
                </SettingsDetails>
                <SettingsDetails inline><summary><WorkspaceText text="Tip & bonus payouts"/></summary><SettingsFieldGroup title="Tip & bonus payouts">
                <Select
                  name="tip_payout_method"
                  label={__vt("Tip payout")}
                  value={s?.tip_payout_method ?? "cash"}
                  options={[
                    ["cash", "Cash"],
                    ["check", "Check"],
                  ]}
                />
                <Select
                  name="bonus_payout_method"
                  label={__vt("Bonus payout")}
                  value={s?.bonus_payout_method ?? "check"}
                  options={[
                    ["cash", "Cash"],
                    ["check", "Check"],
                  ]}
                />
                </SettingsFieldGroup></SettingsDetails>
              </InlineForm>
            </div>
          </SettingsEditSection>
        );
      })}
    </div>
  );
}
