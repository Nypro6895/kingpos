"use client";
import { SectionError } from "../_components/optional-section";
import { AdvertisingInsights } from "./advertising-insights";
import { CampaignPreview } from "./campaign-preview";
import {
  type AdvertisingLimits,
  type AdvertisingReportRow,
} from "@/types/advertising-report";
/* eslint-disable @next/next/no-img-element -- Campaign thumbnail preserves GIF animations. */
import { useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Campaign } from "@/types/explore-advertising";
import { campaignStatus } from "@/lib/explore-advertising-rules";
import { CampaignForm } from "./campaign-form";
import { saveCampaignAction, deleteCampaignAction } from "./actions";
import styles from "./advertising.module.css";
const tabs = [
  ["running", "Running"],
  ["draft", "Saved"],
  ["stopped", "Stopped"],
  ["insights", "Reports & limits"],
] as const;
const formats = {
  popup: "Popup",
  placement: "Sidebar / feed",
  ticker: "Announcement",
};
export function CampaignManager({
  canReviewSalonAds,
  initialCampaigns,
  error,
  report,
  limits,
}: {
  canReviewSalonAds: boolean;
  initialCampaigns: Campaign[];
  error: string;
  report: AdvertisingReportRow[] | null;
  limits: AdvertisingLimits | null;
}) {
  const router = useRouter();
  const [localCampaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const campaigns = localCampaigns ?? initialCampaigns;
  const dirty = useRef(false);
  const [saving, setSaving] = useState(false);
  function canLeave() {
    if (saving || (dirty.current && !window.confirm("Discard unsaved campaign changes?"))) return false;
    dirty.current = false;
    return true;
  }
  const [tab, setTab] = useState<string>("running");
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [previewCampaign, setPreviewCampaign] = useState<Campaign | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const merge = (campaign: Campaign) => {
    dirty.current = false;
    setCampaigns((current) => [
      campaign,
      ...(current ?? initialCampaigns).filter((item) => item.id !== campaign.id),
    ]);
    setEditing(null);
    setTab(campaignStatus(campaign));
    setVersion((current) => current + 1);
    setNotice("Campaign saved.");
    router.refresh();
  };
  async function updateStatus(
    campaign: Campaign,
    status: NonNullable<Campaign["status"]>,
  ) {
    setBusy(campaign.id);
    setNotice("");
    const form = new FormData();
    for (const [key, value] of Object.entries(campaign))
      if (value !== null && value !== undefined && typeof value !== "boolean")
        form.set(key, Array.isArray(value) ? value.join(",") : String(value));
    form.set("status", status);
    if (campaign.closeButton) form.set("closeButton", "on");
    try {
      const result = await saveCampaignAction(
        { ok: false, message: "", id: campaign.id },
        form,
      );
      if (!result.ok) throw new Error(result.message);
      merge({ ...campaign, status, enabled: status === "running" });
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Unable to update campaign.",
      );
    } finally {
      setBusy(null);
    }
  }
  async function remove(campaign: Campaign) {
    if (!confirm(`Delete “${campaign.name}”?`)) return;
    setBusy(campaign.id);
    try {
      const form = new FormData();
      form.set("id", campaign.id);
      await deleteCampaignAction(form);
      setCampaigns((current) =>
        (current ?? initialCampaigns).filter((item) => item.id !== campaign.id),
      );
      setNotice("Campaign deleted.");
      router.refresh();
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Unable to delete campaign.",
      );
    } finally {
      setBusy(null);
    }
  }
  const visible = campaigns.filter(
    (campaign) => campaignStatus(campaign) === tab,
  );
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div>
          <span className={styles.eyebrow}>EXPLORE</span>
          <h1>Platform advertising</h1>
          <p>
            Manage Reylumi placements, popups and announcements.
          </p>
        </div>
        {tab !== "new" && !editing && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          className={styles.primary}
          disabled={Boolean(busy)}
          onClick={() => {
            if (!canLeave()) return;
            setEditing(null);
            setPreviewCampaign(null);
            setVersion((v) => v + 1);
            setTab("new");
            setNotice("");
          }}
        >
          + Create campaign
        </button>
        {canReviewSalonAds && <Link className="admin-touch-link dashboard-link" href="/admin/plugins/campaigns">Salon ad reviews →</Link>}
        </div>}
      </header>
      <nav className={styles.tabs} aria-label="Campaign status">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            disabled={Boolean(busy) || saving}
            aria-current={!editing && tab === key ? "page" : undefined}
            onClick={() => {
              if (!canLeave()) return;
              setEditing(null);
              setPreviewCampaign(null);
              setTab(key);
              setNotice("");
            }}
          >
            {label}
            {!error && key !== "insights" ? (
              <span>
                {campaigns.filter((c) => campaignStatus(c) === key).length}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      {notice ? (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      ) : null}
      {previewCampaign ? (
        <CampaignPreview
          campaign={previewCampaign}
          onClose={() => setPreviewCampaign(null)}
        />
      ) : tab === "insights" ? (
        <AdvertisingInsights
          campaigns={campaigns}
          rows={report}
          key={limits ? "loaded" : "unavailable"}
          limits={limits}
        />
      ) : tab === "new" || editing ? (
        <CampaignForm
          key={editing?.id ?? `new-${version}`}
          campaign={editing ?? undefined}
          onSaved={merge}
          onDirty={() => { dirty.current = true; }}
          onSaving={setSaving}
          onCancel={() => {
            if (!canLeave()) return;
            setEditing(null);
            if (tab === "new") setTab("draft");
          }}
        />
      ) : error ? <SectionError message={error} /> : (
        <>
          <div className={styles.listHeader}>
            <span>
              {visible.length} campaign{visible.length === 1 ? "" : "s"}
            </span>
            <span>Campaign · Format · Schedule · Actions</span>
          </div>
          {visible.length ? (
            <div className={styles.list}>
              {visible.map((campaign) => (
                <article key={campaign.id} className={styles.row}>
                  <div className={styles.thumbnail}>
                    {campaign.imageUrl ? (
                      <img src={campaign.imageUrl} alt="" />
                    ) : (
                      <span>{campaign.kind === "ticker" ? "Aa" : "✦"}</span>
                    )}
                  </div>
                  <div className={styles.identity}>
                    <h2>{campaign.name}</h2>
                    <p>{campaign.text || "No message added"}</p>
                    <span>{formats[campaign.kind]}</span>
                  </div>
                  <div className={styles.schedule}>
                    {campaign.startsAt
                      ? `From ${new Date(campaign.startsAt).toLocaleString("en-US", { timeZone: "America/Chicago" })}`
                      : "No start restriction"}
                    <small>
                      {campaign.endsAt
                        ? `Until ${new Date(campaign.endsAt).toLocaleString("en-US", { timeZone: "America/Chicago" })}`
                        : "No end restriction"}{" "}
                      · Chicago time
                    </small>
                  </div>
                  <div className={styles.actions}>
                    <button onClick={() => setPreviewCampaign(campaign)}>
                      Preview
                    </button>
                    <button
                      disabled={busy === campaign.id}
                      onClick={() => {
                        setEditing(campaign);
                        setNotice("");
                      }}
                    >
                      Edit
                    </button>
                    <button
                      disabled={busy === campaign.id}
                      onClick={() =>
                        updateStatus(
                          campaign,
                          campaign.enabled ? "stopped" : "running",
                        )
                      }
                    >
                      {busy === campaign.id
                        ? "Working…"
                        : campaign.enabled
                          ? "Stop"
                          : "Run"}
                    </button>
                    <button
                      className={styles.delete}
                      disabled={busy === campaign.id}
                      onClick={() => remove(campaign)}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className={styles.empty}>
              <span>✦</span>
              <h2>
                No {tabs.find(([key]) => key === tab)?.[1].toLowerCase()}{" "}
                campaigns yet
              </h2>
              <p>
                Create a campaign, save it for later, or start it when you are
                ready.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
