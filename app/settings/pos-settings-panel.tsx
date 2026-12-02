"use client";
import "./settings-salon-compact.css";
import {SettingsDetails} from "@/app/settings/settings-child-pages";

import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { PluginMarketSettings } from "./plugin-market-settings";
import { DeviceInputSettings, CustomerDisplayPreferencesEditor } from "@/app/pos/portable/device-input-settings";
import { WindowsPosDownloadLinks } from "@/components/windows-pos-download";
import { PortableNativeModeSettings } from "@/app/pos/portable/portable-native-mode-settings";
import { PortablePairSettings } from "@/app/pos/settings/portable-pair-settings";
import { SettingsGroupForm } from "@/app/pos/settings/settings-group-form";
import { normalizeWorkspacePreferences } from "@/lib/pos-workspace-preferences";
import {
  saveDirectPosGroup,
} from "./direct-pos-actions";
import {
  Field,
  Check,
  inputClass,
  type DirectData,
} from "./direct-settings-ui";

export function PosSettingsPanel({
  data,
}: {
  data: Extract<DirectData, { kind: "pos-display" }>;
  onSaved: () => Promise<void>;
}) {
  const __vt = useWorkspaceTranslation();

  const v = data.view,
    p = normalizeWorkspacePreferences(data.snapshot.workspace_preferences);
  if (!data.canManage)
    return (
      <p className="text-sm text-zinc-500">
        <WorkspaceText text="You do not have permission to change POS settings." />
      </p>
    );
  const save = (form: FormData) => saveDirectPosGroup(data.salonId, form);
  return (
    <div className="settings-pos-compact grid gap-4">
      <PortableNativeModeSettings />
      {data.canManagePlugins && <PluginMarketSettings key={data.salonId} salonId={data.salonId} group="pos" />}
      <SettingsDetails inline open>
        <summary className="cursor-pointer font-semibold">
          <WorkspaceText text="Staff check-in & turns" /><small className="settings-row-meta"><WorkspaceText text={v.staffCheckInEnabled ? "On" : "Off"}/></small>
        </summary>
        <SettingsGroupForm showCancel
          group="staff"
          snapshot={data.snapshot}
          saveAction={save}
        >
          <Check
            name="staff_check_in_enabled"
            label={__vt("Enable staff check-in")}
            checked={v.staffCheckInEnabled}
          />
          <Field
            name="large_turn_threshold"
            label={__vt("Large turn threshold ($)")}
            type="number"
            min={1}
            value={v.largeTurnThreshold}
            required
          />
        </SettingsGroupForm>
      </SettingsDetails>
      <SettingsDetails inline>
        <summary className="cursor-pointer font-semibold">
          <WorkspaceText text="Checkout & workspace" /><small className="settings-row-meta"><WorkspaceText text="Tips"/> · <WorkspaceText text="Services"/> · <WorkspaceText text="Customer"/></small>
        </summary>
        <SettingsGroupForm showCancel
          group="checkout"
          snapshot={data.snapshot}
          saveAction={save}
        >
          <div className="grid grid-cols-2 gap-3">
            {v.tipSuggestions.map((tip, i) => (
              <Field
                key={i}
                name={`tip_suggestion_${i + 1}`}
                label={__vt(`Tip suggestion ${i + 1} (%)`)}
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={tip}
              />
            ))}
          </div>
          {(
            [
              ["showStaff", "Show staff"],
              ["showServices", "Show services"],
              ["showAddOns", "Show add-ons"],
              ["showCustomer", "Show customer"],
              ["showTip", "Show tips"],
              ["showDiscount", "Show discounts"],
            ] as const
          ).map(([name, label]) => (
            <Check key={name} name={name} label={__vt(label)} checked={p[name]} />
          ))}
          <Field
            name="idleMinutes"
            label={__vt("Idle timeout (minutes)")}
            type="number"
            min={1}
            max={60}
            value={p.idleMinutes}
          />
          <Field
            name="idleWarningSeconds"
            label={__vt("Idle warning (seconds)")}
            type="number"
            min={15}
            max={300}
            value={p.idleWarningSeconds}
          />
        </SettingsGroupForm>
      </SettingsDetails>
      <SettingsDetails inline>
        <summary className="cursor-pointer font-semibold">
          <WorkspaceText text="Customer display" /><small className="settings-row-meta"><WorkspaceText text="Salon settings"/> · <WorkspaceText text="This device"/></small>
        </summary>
        <SettingsDetails inline className="settings-pos-local"><summary><WorkspaceText text="This device" /></summary><CustomerDisplayPreferencesEditor /></SettingsDetails>
        <SettingsDetails inline className="settings-pos-salon"><summary><WorkspaceText text="Salon settings" /></summary>
        <SettingsGroupForm showCancel
          group="display"
          snapshot={data.snapshot}
          saveAction={save}
        >
          <Field
            name="app_download_url"
            label={__vt("Customer app link")}
            type="url"
            value={v.appDownloadUrl}
          />
          <Field
            name="customer_promo_title"
            label={__vt("Welcome title")}
            value={v.customerPromoTitle}
          />
          <Field
            name="customer_promo_body"
            label={__vt("Welcome message")}
            value={v.customerPromoBody}
          />
          <Field
            name="customer_left_ad_text"
            label={__vt("Left promotion text")}
            value={v.customerLeftAdText}
          />
          <Field
            name="customer_right_ad_text"
            label={__vt("Right promotion text")}
            value={v.customerRightAdText}
          />
          {(
            [
              [
                "customer_show_salon_name",
                "Salon name",
                v.customerShowSalonName,
              ],
              [
                "customer_show_customer_name",
                "Customer name",
                v.customerShowCustomerName,
              ],
              [
                "customer_show_receipt_status",
                "Receipt status",
                v.customerShowReceiptStatus,
              ],
              [
                "customer_show_service_name",
                "Service names",
                v.customerShowServiceName,
              ],
              [
                "customer_show_staff_name",
                "Staff names",
                v.customerShowStaffName,
              ],
              ["customer_show_barcode", "Barcode", v.customerShowBarcode],
            ] as const
          ).map(([name, label, checked]) => (
            <Check
              name={name}
              key={name}
              label={__vt(`Show ${label.toLowerCase()}`)}
              checked={checked}
            />
          ))}
          {(
            [
              [
                "customer_background_image",
                "Background image",
                v.customerBackgroundImagePath,
              ],
              [
                "customer_left_ad_image",
                "Left promotion image",
                v.customerLeftAdImagePath,
              ],
              [
                "customer_right_ad_image",
                "Right promotion image",
                v.customerRightAdImagePath,
              ],
            ] as const
          ).map(([name, label, path]) => (
            <div
              className="settings-pos-image-row grid gap-2 border-t border-zinc-100 pt-3"
              key={name}
            >
              <input
                type="hidden"
                name={`current_${name}_path`}
                value={path ?? ""}
              />
              <label className="settings-pos-image-field">
                <span><WorkspaceText text={label} /></span>
                <input
                  className={inputClass}
                  name={`${name}_file`}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                />
              </label>
              <Check name={`remove_${name}`} label={__vt("Remove saved image")} />
            </div>
          ))}
        </SettingsGroupForm>
        </SettingsDetails>
      </SettingsDetails>
      {data.canManagePortable?<SettingsDetails inline>
        <summary className="cursor-pointer font-semibold"><WorkspaceText text="Device pairs" /></summary>
        <div className="mt-3"><PortablePairSettings salonId={data.salonId}/></div>
      </SettingsDetails>:null}
      <SettingsDetails inline>
        <summary className="cursor-pointer font-semibold">
          <WorkspaceText text="Windows app & devices" />
        </summary>
        <div className="mt-3 grid gap-4">
          <DeviceInputSettings />
          {data.installer ? (
            <WindowsPosDownloadLinks href={data.installer}/>
          ) : (
            <p className="text-sm text-zinc-500">
              <WorkspaceText text="Windows download is unavailable." />
            </p>
          )}
          <p className="text-sm text-zinc-600"><WorkspaceText text="Use one ID and 4-digit passcode on the POS and customer screen. Manage both together in Device pairs above." /></p>
        </div>
      </SettingsDetails>
    </div>
  );
}
