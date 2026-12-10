"use client";
import { PayrollTaxItemFields } from "@/app/payroll/payroll-tax-item-fields";
import { payrollTaxSettingsFromForm } from "@/lib/payroll-tax-settings";
import { nextPayrollSettingPeriod, payrollSettingPeriod, requirePayrollSettingBoundary } from "@/lib/payroll-setting-period";
import { PluginMarketSettings } from "./plugin-market-settings";
import { SettingsDetails } from "@/app/settings/settings-child-pages";

import { getStaffLegalName, staffHasPersonalAccount } from "@/lib/staff-legal-name";
import Link from "next/link";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useEffect, useRef, useState } from "react";
import type { StaffPayrollSetting } from "@/types/payroll";
import {
  saveDirectPayroll,
} from "./direct-settings-actions";
import {
  Field,
  SettingsFieldGroup,
  SettingsEditSection,
  SettingsIdentity,
  SettingsReadRow,

  Check,
  Select,
  InlineForm,
  text,
  number,
  checked,
  type DirectData,
} from "./direct-settings-ui";
import { staffTeamSettingsHref } from "@/lib/staff-settings-navigation";
export { TeamSettingsPanel } from "./staff-team-panel";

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

export function PayrollSettingsPanel({
  data,
  onSaved,
}: {
  data: Extract<DirectData, { kind: "payroll" }>;
  onSaved: () => Promise<void>;
}) {
  const __vt = useWorkspaceTranslation();
  const requests = useRef(new Map<string, { signature: string; id: string }>());
  const payCycle = __vt(data.schedule.cycle_type === "biweekly" ? "Every two weeks" : data.schedule.cycle_type === "semi_monthly" ? "Twice monthly" : "Monthly");
  const hasPayCycleDate = data.schedule.cycle_type !== "biweekly" || Boolean(data.schedule.biweekly_anchor_date);
  const today = data.today;
  const currentPeriod = today && hasPayCycleDate ? payrollSettingPeriod(data.schedule, today) : null;
  const nextPeriod = today && hasPayCycleDate ? nextPayrollSettingPeriod(data.schedule, today) : null;

  if (!data.canManage) {
    return <div className="settings-team-compact settings-payroll-panel grid gap-3">
      <SettingsReadRow label="Pay cycle" value={payCycle} />
      {data.schedule.cycle_type === "biweekly" && <SettingsReadRow label="Anchor date" value={data.schedule.biweekly_anchor_date} />}
      {data.staff.map(row => {
        const name = row.staffProfileDisplayName || row.staff.display_name;
        const setting = row.setting;
        return <SettingsDetails inline id={`staff-payroll-${row.staff.id}`} key={row.staff.id}>
          <summary><SettingsIdentity name={name} subtitle={__vt(setting ? setting.pay_type === "fixed" ? "Fixed pay" : "Commission" : "Payroll Missing Setup")} /></summary>
          {setting ? <div className="grid gap-2">
            <SettingsReadRow label="Legal name" value={getStaffLegalName(row.staff)} />
            <SettingsReadRow label="Effective from" value={setting.effective_from} />
            {setting.pay_type === "fixed" ? <SettingsReadRow label="Fixed pay ($)" value={setting.fixed_pay_amount} /> : <SettingsReadRow label="Commission (%)" value={setting.commission_rate} />}
            <SettingsReadRow label="Check share (%)" value={setting.check_rate} />
            <SettingsReadRow label="Default tax rate (%)" value={setting.tax_rate} />
            <SettingsReadRow label="Tip payout" value={__vt(setting.tip_payout_method === "check" ? "Check" : "Cash")} />
            <SettingsReadRow label="Bonus payout" value={__vt(setting.bonus_payout_method === "check" ? "Check" : "Cash")} />
          </div> : <p className="text-sm text-zinc-600"><WorkspaceText text="Payroll Missing Setup" /></p>}
        </SettingsDetails>;
      })}
    </div>;
  }
  return (
    <div className="settings-team-compact settings-payroll-panel">
      {data.canManagePlugins && <PluginMarketSettings key={data.salonId} salonId={data.salonId} group="payroll" />}
      <SettingsEditSection inline title={__vt("Pay cycle")} summary={[payCycle,...(data.schedule.biweekly_anchor_date?[data.schedule.biweekly_anchor_date]:[])].join(" · ")}>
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
      {!nextPeriod && <p role="status" className="text-sm text-zinc-600"><WorkspaceText text={hasPayCycleDate ? "The salon date could not be loaded. Reload before editing staff pay." : "Set the pay cycle start date before editing staff pay."} /></p>}
      {currentPeriod && nextPeriod && data.staff.map((row) => {
        const s = row.setting;
        const staffId = row.staff.id;
        return (
          <SettingsEditSection inline id={`staff-payroll-${staffId}`} key={staffId} title={row.staffProfileDisplayName||row.staff.display_name} heading={<SettingsIdentity name={row.staffProfileDisplayName||row.staff.display_name} subtitle={s?.pay_type==="fixed"?__vt("Fixed pay"):__vt("Commission")+" · "+(s?.commission_rate??60)+"%"}/>}>
            <div className="mt-3">
              <InlineForm
                save={async (form) => {
                  const effectiveFrom = text(form, "effective_from");
                  try {
                    requirePayrollSettingBoundary(data.schedule, effectiveFrom);
                  } catch {
                    return { ok: false, error: __vt("Choose the first day of a pay period.") };
                  }
                  if (effectiveFrom <= currentPeriod.startDate && !window.confirm(
                    `${__vt("Apply these changes to the whole pay period starting on")} ${effectiveFrom}? ${__vt("Published statements stay the same until you publish an update.")}`,
                  )) return { ok: false, error: __vt("Changes have not been saved.") };
                  const input = {
                    staffId,
                    itemTaxSettings: payrollTaxSettingsFromForm(form),
                    expectedSettingId:s?.id??null,expectedUpdatedAt:s?.updated_at??null,
                    effectiveFrom,
                    notifyStaff: checked(form, "notify_staff"),
                    payType:
                      text(form, "pay_type") === "fixed"
                        ? "fixed" as const
                        : "commission" as const,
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
                        ? "check" as const
                        : "cash" as const,
                    bonusPayoutMethod:
                      text(form, "bonus_payout_method") === "check"
                        ? "check" as const
                        : "cash" as const,
                  };
                  const signature = JSON.stringify(input);
                  const previous = requests.current.get(staffId);
                  const requestId = previous?.signature === signature ? previous.id : crypto.randomUUID();
                  requests.current.set(staffId, { signature, id: requestId });
                  const result = await saveDirectPayroll(data.salonId, { ...input, requestId });
                  if (result.ok) requests.current.delete(staffId);
                  return result;
                }}
                onSaved={onSaved}
              >
                <SettingsFieldGroup title="Pay details">
                <Field
                  name="effective_from"
                  label={__vt("Effective from")}
                  type="date"
                  value={nextPeriod.startDate}
                  required
                />
                <p className="text-sm text-zinc-600"><WorkspaceText text="Choose the first day of a pay period." /></p>
                <p className="text-sm text-zinc-600">
                  <WorkspaceText text="Legal name:" /> {getStaffLegalName(row.staff) || <WorkspaceText text="Not set" />} {" · "}
                  {staffHasPersonalAccount(row.staff) ? <WorkspaceText text="Managed in Personal" /> : <Link className="underline" href={staffTeamSettingsHref(data.salonId, { staff: staffId }, `staff-${staffId}`)}><WorkspaceText text="Edit staff" /></Link>}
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
                <Check name="notify_staff" label={__vt("Notify Staff about these changes")} />
              </InlineForm>
            </div>
          </SettingsEditSection>
        );
      })}
    </div>
  );
}
