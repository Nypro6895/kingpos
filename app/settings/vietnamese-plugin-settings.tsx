"use client";

import { useEffect, useState } from "react";
import { VietnamesePluginPanel } from "@/app/market/vietnamese-plugin-panel";
import { MarketTargetProvider } from "@/app/market/scoped-market-client";
import type { VietnamesePluginState } from "@/types/vietnamese-plugin";
import { loadVietnamesePluginSettings } from "./plugin-management-actions";
import { SettingsChildPage } from "./settings-child-pages";
import { PluginManageLink } from "./plugin-settings-row";

export function VietnamesePluginSettings({salonId}: {salonId: string}) {
  const [state, setState] = useState<VietnamesePluginState | null>(null);
  const [message, setMessage] = useState("Đang tải…");
  useEffect(() => {
    let current = true;
    loadVietnamesePluginSettings(salonId).then(result => {
      if (!current) return;
      if (result.state) { setState(result.state); setMessage(""); }
      else setMessage(result.error ?? "Không thể tải tùy chọn tiếng Việt.");
    }).catch(() => { if (current) setMessage("Không thể tải tùy chọn tiếng Việt."); });
    return () => { current = false; };
  }, [salonId]);
  return <SettingsChildPage id="vietnamese-plugin-settings" title="Tiếng Việt">
    {state ? <MarketTargetProvider salonId={salonId}><VietnamesePluginPanel key={salonId} initialState={state} onChange={setState} bankCheckout paymentsAvailable={false}/></MarketTargetProvider> : <p role="status">{message}</p>}
    <PluginManageLink pluginName="Tiếng Việt" salonId={salonId} />
  </SettingsChildPage>;
}
