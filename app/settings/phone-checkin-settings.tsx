"use client";

import { useState, useTransition } from "react";
import { useWorkspaceTranslation } from "@/components/workspace-language";
import { SettingsDetails } from "./settings-child-pages";
import { PluginManageLink } from "./plugin-settings-row";
import { setPhoneCheckinSettings } from "./plugin-management-actions";
import styles from "./booking-deposit-settings.module.css";

export function PhoneCheckinSettings({salonId, initialInstalled}: {salonId: string; initialInstalled: boolean}) {
  const t = useWorkspaceTranslation();
  const [installed, setInstalled] = useState(initialInstalled);
  const [message, setMessage] = useState("");
  const [busy, start] = useTransition();
  return <SettingsDetails id="phone-checkin-settings">
    <summary>{t("Check in customers by phone")} · {t(installed ? "Active" : "Off")}</summary>
    <section className={styles.panel} aria-label={t("Phone Checkin settings")} aria-busy={busy}>
      <p>{t("Phone Checkin uses your existing POS staff, turn and service settings.")}</p>
      <p>{t("Removing Phone Checkin keeps existing tickets available to settle at POS. Adding it again restores access.")}</p>
      <button type="button" className={styles.save} disabled={busy} onClick={() => {
        setMessage("");
        start(async () => {
          try {
            const result = await setPhoneCheckinSettings(salonId, !installed);
            if (result.error) setMessage(result.error);
            else if ("installed" in result) { setInstalled(Boolean(result.installed)); setMessage(result.installed ? "Phone Checkin added." : "Phone Checkin removed. Existing tickets are kept."); }
          } catch { setMessage("Could not confirm the change. Refresh before trying again."); }
        });
      }}>{t(busy ? "Saving…" : installed ? "Remove from Reylumi" : "Add to Reylumi")}</button>
      <div><PluginManageLink pluginName="Phone Checkin" salonId={salonId} /></div>
      {message && <p role="status">{t(message)}</p>}
    </section>
  </SettingsDetails>;
}
