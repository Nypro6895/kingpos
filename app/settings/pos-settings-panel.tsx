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
import { serviceCategoryColor } from "@/lib/pos-service-catalog";
import { DEFAULT_CUSTOMER_DISPLAY_RECEIPT_BACKGROUND_URL, DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL } from "@/lib/pos-display-default-assets";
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
  allowPortable = false,
}: {
  data: Extract<DirectData, { kind: "pos-display" }>;
  allowPortable?: boolean;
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
      {allowPortable && <a className="inline-flex min-h-11 items-center font-medium text-teal-700" href="/pos/portable">
        <WorkspaceText text="Open Portable POS" />　›
      </a>}
      <PortableNativeModeSettings showOpenLink={false} />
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
          <div className="grid gap-2">
            <p className="font-medium"><WorkspaceText text="Tip presets" /></p>
            <p className="text-sm text-zinc-600">
              <WorkspaceText text="The POS uses these values as dollar amounts. The customer screen uses the first three values above zero as percentages, or 15%, 18%, and 20% if all are zero." />
            </p>
            <div className="grid grid-cols-2 gap-3">
              {v.tipSuggestions.map((tip, i) => (
                <Field
                  key={i}
                  name={`tip_suggestion_${i + 1}`}
                  label={`${__vt("Tip option")} ${i + 1}`}
                  type="number"
                  min={0}
                  step="0.01"
                  value={tip}
                />
              ))}
            </div>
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
          <Check name="serviceCategoriesEnabled" label={__vt("Group and color services by category")} checked={p.serviceCategoriesEnabled} />
          {data.serviceCategories === null ? (
            <p role="status" className="text-sm text-zinc-600"><WorkspaceText text="Category colors could not load. Your saved colors are kept." /></p>
          ) : (data.serviceCategories ?? []).length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {(data.serviceCategories ?? []).map(category => (
                <label key={category} className="flex min-w-0 items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 break-words">{category}</span>
                  <input
                    aria-label={`${__vt("Category color")} · ${category}`}
                    className="h-11 w-14 shrink-0 rounded border border-zinc-200"
                    defaultValue={serviceCategoryColor(category, p.serviceCategoryColors)}
                    name={`serviceCategoryColor:${category}`}
                    type="color"
                  />
                </label>
              ))}
            </div>
          )}
          <p className="text-sm text-zinc-600">
            <WorkspaceText text="Tickets stay open until you choose Save for later, Submit or Reset. Recovery copies are kept automatically." />
          </p>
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
                v.customerBackgroundImageUrl,
                DEFAULT_CUSTOMER_DISPLAY_RECEIPT_BACKGROUND_URL,
              ],
              [
                "customer_left_ad_image",
                "Left promotion image",
                v.customerLeftAdImagePath,
                v.customerLeftAdImageUrl,
                DEFAULT_CUSTOMER_DISPLAY_PROMO_SLIDE_URL,
              ],
              [
                "customer_right_ad_image",
                "Right promotion image",
                v.customerRightAdImagePath,
                v.customerRightAdImageUrl,
                null,
              ],
            ] as const
          ).map(([name, label, path, currentUrl, fallbackUrl]) => (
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
              {(currentUrl || fallbackUrl) && <figure className="grid min-w-0 gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img loading="lazy" className="max-h-32 max-w-full rounded-md object-contain" src={currentUrl || fallbackUrl || undefined} alt={__vt(label)} />
                <figcaption className="text-xs text-zinc-500"><WorkspaceText text={currentUrl ? "Current custom image" : "Default image"} /></figcaption>
              </figure>}
              {path && <Check name={`remove_${name}`} label={__vt("Remove saved image")} />}
            </div>
          ))}
        </SettingsGroupForm>
        </SettingsDetails>
      </SettingsDetails>
      {data.canManagePortable?<SettingsDetails inline id="device-pairs">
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
          {data.canManagePortable && <p className="text-sm text-zinc-600"><WorkspaceText text="Use one ID and 4-digit passcode on the POS and customer screen. Manage both together in Device pairs above." /></p>}
        </div>
      </SettingsDetails>
      <SettingsDetails inline>
        <summary><WorkspaceText text="Data & sync" /></summary>
        <div className="grid gap-2 text-sm text-zinc-600">
          <p><WorkspaceText text="Tickets save on the device and upload when connected. Check the sync icon for progress." /></p>
          <p><WorkspaceText text="Reports update after each device reconnects." /></p>
          <p><WorkspaceText text="Closing the app keeps saved tickets. Do not clear app or browser data before upload finishes." /></p>
        </div>
      </SettingsDetails>
    </div>
  );
}
