"use client";
import { useCallback, useEffect, useState, useTransition } from "react";
import { useTransientOverlay } from "@/components/overlay-dismissal";

import { useRouter } from "next/navigation";
import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import { WorkspaceNavigationIcon as Icon } from "@/components/workspace-navigation-icon";
import { OwnerCampaignDialog } from "@/components/owner-campaign-dialog";
import {
  DEFAULT_OWNER_CAMPAIGN_SETTINGS,
  type CampaignCreativeTarget,
  type CampaignWallet,
  type OwnerCampaignSettings,
  type OwnerCampaign,
} from "@/types/owner-campaign";
import {
  creditUnits,
  displayCredits,
  formatCredits,
} from "@/lib/campaign-credit-display";
import { canRunAgainOwnerCampaign } from "@/lib/owner-campaign-rules";
import { campaignLifetimeCosts } from "@/lib/campaign-report";
import { money } from "@/lib/owner-campaign-rules";
import { campaignIsActive, campaignStatus } from "@/lib/campaign-status";
import { isReylumiIOSClient } from "@/lib/ios-client";
import { useCampaignWebHandoff } from "@/lib/campaign-web-handoff";
import {
  changeOwnerCampaignAction,
  loadOwnerCampaignAction,
  loadOwnerCampaignsAction,
  fundSavedCampaignAction,
  saveCampaignLimitAction,
  loadCampaignPostsAction,
} from "./actions";
import { campaignWalletAction } from "./credit-actions";
import { useScopedMarketActions } from "@/app/market/scoped-market-client";
import { CreateCampaign } from "./create-campaign";
import { CreditPanel, type CreditView } from "./credit-panel";
import { CampaignModal } from "./campaign-modal";
import { CampaignPreview } from "./campaign-preview";
import { CampaignResults } from "./campaign-results";
import { CampaignPostContent } from "./campaign-post-content";
import styles from "./campaign-ui.module.css";
const emptyWallet: CampaignWallet = {
  available_credits: 0,
  reserved_credits: 0,
  welcome_credits: 0,
  installed: true,
  auto_topup_enabled: false,
  topup_credits: 500,
  threshold_credits: 100,
  monthly_limit_cents: 3000,
  payment_ready: false,
  has_payment_method: false,
};
type Tab = "campaigns" | "history" | "settings";
type CreativeDraft = {
  target: CampaignCreativeTarget;
  previous?: OwnerCampaign;
  prepare?: () => Promise<CampaignCreativeTarget>;
};
export function CampaignWorkspace({
  initialCampaigns,
  initialActive,
  initialError,
  wallet = emptyWallet,
  settings = DEFAULT_OWNER_CAMPAIGN_SETTINGS,
  location,
  initialTab = "campaigns",
  initialCreditView,
  initialHasMore = false,
}: {
  initialCampaigns: OwnerCampaign[];
  initialActive?: OwnerCampaign[];
  initialError: string;
  wallet?: CampaignWallet;
  settings?: OwnerCampaignSettings;
  location?: { city: string; state: string; country: string };
  initialTab?: Tab;
  initialCreditView?: CreditView;
  initialHasMore?: boolean;
}) {
  const {
    changeOwnerCampaignAction,
    loadOwnerCampaignsAction,
    loadOwnerCampaignAction,
    fundSavedCampaignAction,
    saveCampaignLimitAction,
    loadCampaignPostsAction,
    campaignWalletAction,
  } = useScopedMarketActions();

  const t = useWorkspaceTranslation(),
    router = useRouter();
  const { isNative, canOpenWebsite, openWebsite } = useCampaignWebHandoff();
  const nativeClientNow = useCallback(
    () => isNative || isReylumiIOSClient(navigator.userAgent),
    [isNative],
  );
  const [tab, setTab] = useState<Tab>(initialTab),
    [campaigns, setCampaigns] = useState(initialCampaigns),
    [active, setActive] = useState(
      initialActive ?? initialCampaigns.filter(campaignIsActive),
    ),
    [balance, setBalance] = useState(wallet),
    [walletSource, setWalletSource] = useState(wallet),
    [hasMore, setHasMore] = useState(initialHasMore),
    [message, setMessage] = useState(initialError),
    [busy, start] = useTransition();
  if (walletSource !== wallet) {
    setWalletSource(wallet);
    setBalance(wallet);
  }
  const [preview, setPreview] = useState<string | null>(null);
  const [resume, setResume] = useState<OwnerCampaign | null>(null),
    [resumeError, setResumeError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [choose, setChoose] = useState(false),
    [newCreative, setNewCreative] = useState(false),
    [draft, setDraft] = useState<CreativeDraft | null>(null),
    [posts, setPosts] = useState<CampaignCreativeTarget[] | null>(null),
    [postError, setPostError] = useState(""),
    [showPosts, setShowPosts] = useState(false),
    [detail, setDetail] = useState<OwnerCampaign | null>(null),
    [edit, setEdit] = useState<OwnerCampaign | null>(null),
    [cap, setCap] = useState(0),
    [keep, setKeep] = useState(false),
    [creditView, setCreditView] = useState<CreditView | undefined>(
      initialCreditView,
    ),
    [cancel, setCancel] = useState<OwnerCampaign | null>(null);
  useTransientOverlay(() => setChoose(false), choose);
  useTransientOverlay(() => setNewCreative(false), newCreative);
  useTransientOverlay(() => setDraft(null), Boolean(draft));
  useTransientOverlay(() => setShowPosts(false), showPosts);
  useTransientOverlay(() => setDetail(null), Boolean(detail));
  useTransientOverlay(() => setEdit(null), Boolean(edit));
  useTransientOverlay(() => setCancel(null), Boolean(cancel));
  const refresh = useCallback(async () => {
    const [latest, working, w] = await Promise.all([
      loadOwnerCampaignsAction(),
      loadOwnerCampaignsAction(0, true),
      campaignWalletAction(),
    ]);
    setNow(Date.now());
    setCampaigns(latest.campaigns);
    setActive(working.campaigns);
    setHasMore(latest.hasMore);
    setBalance(w);
    router.refresh();
  }, [router]);
  const detailId = detail?.id;
  useEffect(() => {
    let mounted = true;
    const update = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const [result, w, current] = await Promise.all([
          loadOwnerCampaignsAction(0, true),
          campaignWalletAction(),
          detailId ? loadOwnerCampaignAction(detailId) : Promise.resolve(null),
        ]);
        if (mounted) {
          setNow(Date.now());
          setActive(result.campaigns);
          setBalance(w);
          if (current)
            setDetail((previous) =>
              previous?.id === current.id ? current : previous,
            );
        }
      } catch {
        if (mounted)
          setMessage("Updates are delayed. Refresh to see the latest results.");
      }
    };
    const timer = setInterval(() => void update(), 30000);
    document.addEventListener("visibilitychange", update);
    return () => {
      mounted = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [detailId]);
  const text = (s: string) => <WorkspaceText text={s} />;
  const change = useCallback(
    (c: OwnerCampaign, action: "pause" | "resume" | "cancel") => {
      const current = campaignStatus(c, Date.now());
      if (
        (action === "pause" && !current.canPause) ||
        (action === "resume" && (nativeClientNow() || !current.canResume))
      ) {
        setNow(Date.now());
        setMessage(
          "This action is no longer available. Refresh this campaign before trying again.",
        );
        return;
      }
      start(async () => {
        try {
          const result = await changeOwnerCampaignAction(
            c.id,
            action,
            action === "resume"
              ? current.ownerPaused
                ? c.pause_episode_id
                : null
              : undefined,
            action === "resume" && !current.ownerPaused
              ? "non_owner"
              : undefined,
          );
          setMessage(result.message);
          if (result.ok) {
            setCancel(null);
            setDetail(null);
            setResume(null);
            await refresh();
          } else if (action === "resume") setResumeError(result.message);
        } catch {
          const message = "Your request could not finish. Refresh and retry.";
          setMessage(message);
          if (action === "resume") setResumeError(message);
        }
      });
    },
    [refresh, nativeClientNow],
  );
  const requestResume = useCallback(
    (c: OwnerCampaign) => {
      if (nativeClientNow()) return;
      if (campaignStatus(c, Date.now()).resumeNewPeriod) {
        setDetail(null);
        setEdit(null);
        setResumeError("");
        setResume(c);
      } else change(c, "resume");
    },
    [change, nativeClientNow],
  );
  function playback(c: OwnerCampaign, primary = false) {
    const state = campaignStatus(c, now),
      className = primary ? styles.button : undefined;
    if (state.canPause)
      return (
        <button
          className={className}
          disabled={busy}
          onClick={() => change(c, "pause")}
        >
          {text("Pause")}
        </button>
      );
    if (!isNative && state.canResume)
      return (
        <button
          className={className}
          disabled={busy}
          onClick={() => requestResume(c)}
        >
          {text(state.resumeNewPeriod ? "Resume in new period" : "Resume")}
        </button>
      );
    return null;
  }
  function fund(c: OwnerCampaign) {
    if (nativeClientNow()) return;
    if (
      balance.available_credits < c.total_price_cents &&
      (!balance.auto_topup_enabled || balance.payment_blocked)
    ) {
      setCreditView("add");
      return;
    }
    start(async () => {
      try {
        const result = await fundSavedCampaignAction(c.id);
        setMessage(result.message);
        if (result.ok) await refresh();
      } catch {
        setMessage("Your ad could not start. Please retry.");
      }
    });
  }
  function runAgain(c: OwnerCampaign) {
    if (nativeClientNow() || !canRunAgainOwnerCampaign(c)) return;
    setDraft({
      target: {
        sourceType: c.source_type,
        sourceId: c.source_id,
        salonId: c.salon_id,
        title: c.title,
      },
      previous: c,
    });
  }
  function selectPosts() {
    setChoose(false);
    setShowPosts(true);
    setPosts(null);
    setPostError("");
    loadCampaignPostsAction()
      .then(setPosts)
      .catch(() =>
        setPostError("Published posts could not load. Please retry."),
      );
  }
  function openEdit(c: OwnerCampaign) {
    setDialogError("");
    setDetail(null);
    setEdit(c);
    setCap(
      displayCredits(c.cycle_credit_limit ?? c.daily_price_cents * c.days),
    );
    setKeep(c.keep_running === true);
  }
  function status(c: OwnerCampaign) {
    return campaignStatus(c, now).label;
  }
  function area(c: OwnerCampaign) {
    return [
      ...new Set(
        [
          c.location,
          c.area === "neighborhood" ? c.city : "",
          c.area !== "country" ? c.state : "",
          c.country,
        ].filter(Boolean),
      ),
    ].join(", ");
  }
  function stats(c: OwnerCampaign, compact = false) {
    if (compact)
      return (
        <div className={styles.listStats} aria-label={t("Campaign results")}>
          <span>
            <strong>{c.views.toLocaleString()}</strong> {text("views")}
          </span>
          <span>
            <strong>{c.clicks.toLocaleString()}</strong> {text("clicks")}
          </span>
          <span>
            <strong>{c.bookings.toLocaleString()}</strong>{" "}
            {text("booked customers")}
          </span>
        </div>
      );
    return (
      <div className={styles.stats}>
        {[
          ["Views", c.views],
          ["Unique clicks", c.clicks],
          ["Customers who booked", c.bookings],
        ].map(([name, value]) => (
          <div key={name}>
            <strong>{Number(value).toLocaleString()}</strong>
            <span>{text(String(name))}</span>
          </div>
        ))}
      </div>
    );
  }
  function costs(c: OwnerCampaign) {
    const cost = campaignLifetimeCosts(c);
    const unit = (value: number | null) =>
      value === null
        ? t("Not available")
        : new Intl.NumberFormat("en-US", {
            style: "currency",
            currency: "USD",
            minimumFractionDigits: 2,
            maximumFractionDigits: 4,
          }).format(value / 100);
    return (
      <>
        <div className={styles.detailRow}>
          <span>{text("Advertising value used · all time")}</span>
          <strong>{money(c.spent_cents)}</strong>
        </div>
        <div className={styles.detailRow}>
          <span>{text("Cost per recorded view")}</span>
          <strong>{unit(cost.perView)}</strong>
        </div>
        <div className={styles.detailRow}>
          <span>{text("Cost per attributed customer who booked")}</span>
          <strong>{unit(cost.perBookedCustomer)}</strong>
        </div>
        <p>
          {text(
            "Values include promotional credits. They are not cash purchases, revenue or profit.",
          )}
        </p>
      </>
    );
  }
  const totals = active.reduce(
    (sum, c) => ({
      views: sum.views + c.views,
      clicks: sum.clicks + c.clicks,
      bookings: sum.bookings + c.bookings,
    }),
    { views: 0, clicks: 0, bookings: 0 },
  );
  const low =
    !balance.auto_topup_enabled &&
    balance.low_credit_reminders !== false &&
    balance.available_credits <= balance.threshold_credits;
  return (
    <main className={isNative ? `${styles.page} ${styles.management}` : styles.page}>
      <header className={styles.heading}>
        <h1>{text("Your salon, discovered")}</h1>
        <p>{text(isNative
          ? "Review campaign results, pause delivery or cancel a campaign here."
          : "Create an ad so more customers discover your salon.")}</p>
        {canOpenWebsite && tab !== "settings" && !creditView ? (
          <button
            className={styles.link}
            type="button"
            onClick={() => {
              if (!openWebsite()) setMessage("The campaign website could not open. Please reopen Campaigns and try again.");
            }}
          >
            {text("Open Reylumi website")}
          </button>
        ) : null}
      </header>
      <div className={styles.nav} aria-label={t("Campaign workspace")}>
        {(
          [
            ["campaigns", "list", "Campaigns"],
            ["history", "receipt", "History"],
            ["settings", "gear", "Settings"],
          ] as const
        ).map(([id, icon, name]) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} />
            <span>{text(name)}</span>
          </button>
        ))}
        {!isNative ? (
          <button
            className={styles.create}
            onClick={() => { if (!nativeClientNow()) setChoose(true); }}
            disabled={!settings.enabled}
          >
            <Icon name="plus" />
            <span>{text("Create new")}</span>
          </button>
        ) : null}
      </div>
      {message ? (
        <p className={styles.notice} role="status">
          {text(message)}
          <button
            className={styles.link}
            disabled={busy}
            onClick={() =>
              start(async () => {
                try {
                  await refresh();
                  setMessage("");
                } catch {
                  setMessage("Campaigns could not load. Please retry.");
                }
              })
            }
          >
            {text("Refresh")}
          </button>
        </p>
      ) : null}
      {low && tab !== "settings" ? (
        <div className={styles.notice}>
          <strong>
            {text(
              balance.available_credits === 0
                ? "No credits for your next ad period"
                : "Ad credits are running low",
            )}
          </strong>
          <div>
            {text(
              isNative
                ? "Funded ads keep their reserved credits."
                : "Funded ads keep their reserved credits. Add credits to continue with a new period.",
            )}
          </div>
          {!isNative ? (
            <button className={styles.link} onClick={() => setCreditView("add")}>
              {text("Add credits →")}
            </button>
          ) : null}
        </div>
      ) : null}
      {tab === "settings" ? (
        <CreditPanel wallet={balance} onRefresh={refresh} />
      ) : tab === "history" ? (
        <>
          {campaigns.length ? (
            campaigns.map((c) => (
              <article
                key={c.id}
                className={`${styles.history} ${styles.postCampaign}`}
              >
                <CampaignPostContent
                  id={c.id}
                  sourceId={c.source_id}
                  title={c.title}
                  onPreview={() => setPreview(c.id)}
                >
                  <div className={styles.historyTitle}>
                    <h3>{c.title}</h3>
                    <span className={styles.status}>{text(status(c))}</span>
                  </div>
                  <small className={styles.muted}>{area(c)}</small>
                </CampaignPostContent>
                <div className={styles.historyBody}>
                  <small>
                    {area(c)} · {new Date(c.created_at).toLocaleDateString()}
                    <br />
                    {formatCredits(c.spent_cents)} {text("credits used")}
                    {c.run_again_of ? <> · {text("Repeat run")}</> : null}
                  </small>
                  <div className={styles.historyActions}>
                    <button onClick={() => setDetail(c)}>
                      {text("Details")}
                    </button>
                    {!isNative && canRunAgainOwnerCampaign(c, now) ? (
                      <button
                        disabled={!settings.enabled}
                        onClick={() => runAgain(c)}
                      >
                        {text("Run again")}
                      </button>
                    ) : campaignIsActive(c) ? (
                      !isNative && c.status === "awaiting_payment" ? (
                        <button disabled={busy} onClick={() => fund(c)}>
                          {text(
                            c.approved_at
                              ? "Start approved ad"
                              : "Reserve & submit",
                          )}
                        </button>
                      ) : (
                        playback(c)
                      )
                    ) : null}
                  </div>
                </div>
              </article>
            ))
          ) : (
            <div className={styles.empty}>
              {text("Your campaigns will appear here.")}
            </div>
          )}
          {hasMore ? (
            <button
              className={styles.link}
              disabled={busy}
              onClick={() =>
                start(async () => {
                  try {
                    const result = await loadOwnerCampaignsAction(
                      campaigns.length,
                    );
                    setCampaigns([
                      ...campaigns,
                      ...result.campaigns.filter(
                        (c) => !campaigns.some((old) => old.id === c.id),
                      ),
                    ]);
                    setHasMore(result.hasMore);
                  } catch {
                    setMessage("History could not load. Please retry.");
                  }
                })
              }
            >
              {text("Load more")}
            </button>
          ) : null}
        </>
      ) : (
        <>
          {active.length ? (
            <>
              <details className={`${styles.section} ${styles.postTotals}`}>
                <summary>
                  {text("Your campaign results")}{" "}
                  <span className={styles.muted}>
                    {active.length} {text("open campaigns")}
                  </span>
                </summary>
                <p className={styles.muted}>
                  {text("Open campaigns · lifetime results")}
                </p>
                <div className={styles.stats}>
                  {[
                    ["Views", totals.views],
                    ["Unique clicks", totals.clicks],
                    ["Customers who booked", totals.bookings],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <strong>{Number(value).toLocaleString()}</strong>
                      <span>{text(String(label))}</span>
                    </div>
                  ))}
                </div>
              </details>
              {active.map((c) => (
                <article
                  className={`${styles.section} ${styles.postCampaign}`}
                  key={c.id}
                >
                  <CampaignPostContent
                    id={c.id}
                    sourceId={c.source_id}
                    title={c.title}
                    onPreview={() => setPreview(c.id)}
                  >
                    <div className={styles.row}>
                      <h3>{c.title}</h3>
                      <span className={styles.status}>{text(status(c))}</span>
                    </div>
                    <small className={styles.muted}>
                      {text("Location")}: {area(c)}
                    </small>
                  </CampaignPostContent>
                  {stats(c, true)}
                  <div className={styles.row}>
                    <small className={styles.muted}>
                      {text("Used")} {formatCredits(c.spent_cents)} /{" "}
                      {formatCredits(c.total_price_cents)} {text("credits")}
                    </small>
                    <button className={styles.link} onClick={() => openEdit(c)}>
                      {text("Settings")}
                    </button>
                  </div>
                  <div className={styles.row}>
                    <button
                      className={styles.link}
                      onClick={() => setDetail(c)}
                    >
                      {text("View results →")}
                    </button>
                    {!isNative && canRunAgainOwnerCampaign(c, now) ? (
                      <button
                        className={styles.button}
                        disabled={!settings.enabled}
                        onClick={() => runAgain(c)}
                      >
                        {text("Run again")}
                      </button>
                    ) : !isNative && c.status === "awaiting_payment" ? (
                      <button
                        className={styles.button}
                        disabled={busy}
                        onClick={() => fund(c)}
                      >
                        {text(
                          c.approved_at
                            ? "Start approved ad"
                            : "Reserve & submit",
                        )}
                      </button>
                    ) : (
                      playback(c, true)
                    )}
                  </div>
                </article>
              ))}
            </>
          ) : isNative ? (
            <section className={styles.empty}>
              {text("Your campaigns will appear here.")}
            </section>
          ) : (
            <section className={styles.empty}>
              <h2>{text("Your next customer could discover you here.")}</h2>
              <p>
                {text(
                  "Choose a published post or add a new photo and message.",
                )}
              </p>
              <button
                className={styles.primary}
                disabled={!settings.enabled}
                onClick={() => { if (!nativeClientNow()) setChoose(true); }}
              >
                {text("Create your first ad")}
              </button>
            </section>
          )}
          <p className={styles.caption}>
            {text(
              "Bookings attributed to ads are not confirmed revenue. Results vary by audience and availability.",
            )}
          </p>
        </>
      )}
      {preview ? (
        <CampaignPreview
          key={preview}
          id={preview}
          onClose={() => setPreview(null)}
        />
      ) : null}
      {!isNative && choose ? (
        <CampaignModal
          title="What would you like to promote?"
          onClose={() => setChoose(false)}
        >
          <button
            className={`${styles.primary} ${styles.full}`}
            onClick={selectPosts}
          >
            {text("Choose a published post")}
          </button>
          <div className={styles.actions}>
            <button
              className={`${styles.button} ${styles.full}`}
              onClick={() => {
                setChoose(false);
                setNewCreative(true);
              }}
            >
              {text("Add a new photo & message")}
            </button>
          </div>
        </CampaignModal>
      ) : null}
      {!isNative && showPosts ? (
        <CampaignModal
          title="Choose your salon post"
          onClose={() => setShowPosts(false)}
        >
          {postError ? (
            <p role="alert" className={styles.error}>
              {text(postError)}
              <button className={styles.link} onClick={selectPosts}>
                {text("Try again")}
              </button>
            </p>
          ) : posts === null ? (
            <p>{text("Loading posts…")}</p>
          ) : posts.length ? (
            posts.map((post) => (
              <button
                key={`${post.sourceType}:${post.sourceId}`}
                className={`${styles.button} ${styles.full}`}
                style={{ marginBottom: 10 }}
                onClick={() => {
                  setShowPosts(false);
                  setDraft({ target: post });
                }}
              >
                {post.title}
              </button>
            ))
          ) : (
            <p>
              {text(
                "Publish a salon post first, or create an ad with a new photo.",
              )}
            </p>
          )}
        </CampaignModal>
      ) : null}
      {!isNative && newCreative ? (
        <CreateCampaign
          onClose={() => setNewCreative(false)}
          onCreated={(target, prepare) => {
            setNewCreative(false);
            setDraft({ target, prepare });
          }}
        />
      ) : null}
      {!isNative && draft ? (
        <OwnerCampaignDialog
          target={draft.target}
          prepareCreative={draft.prepare}
          previous={draft.previous}
          settings={settings}
          initialLocation={location}
          initialStep="setup"
          availableCredits={balance.available_credits}
          automaticPurchases={
            balance.auto_topup_enabled && !balance.payment_blocked
          }
          onClose={() => setDraft(null)}
          onSaved={(result) => {
            setDraft(null);
            void refresh().catch(() =>
              setMessage("Your ad was saved. Refresh to see it."),
            );
            if (
              result?.status === "awaiting_payment" &&
              (!balance.auto_topup_enabled || balance.payment_blocked)
            )
              setCreditView("add");
          }}
        />
      ) : null}
      {detail ? (
        <CampaignModal
          title="Campaign results"
          status={status(detail)}
          onClose={() => setDetail(null)}
        >
          <h3>{detail.title}</h3>
          <p>{area(detail)}</p>
          {detail.status === "rejected" && detail.review_note ? (
            <p role="status">{detail.review_note}</p>
          ) : null}
          {stats(detail)}
          {costs(detail)}
          <CampaignResults
            id={detail.id}
            revision={`${detail.views}:${detail.clicks}:${detail.likes}:${detail.comments}:${detail.bookings}:${detail.status}`}
          />
          <div className={styles.detailRow}>
            <span>{text("Credits used")}</span>
            <strong>
              {formatCredits(detail.spent_cents)} /{" "}
              {formatCredits(detail.total_price_cents)}
            </strong>
          </div>
          {campaignIsActive(detail) ? (
            <button className={styles.button} onClick={() => openEdit(detail)}>
              {text("Settings & credit limit")}
            </button>
          ) : null}
          {!isNative && canRunAgainOwnerCampaign(detail, now) ? (
            <button
              className={styles.primary}
              disabled={!settings.enabled}
              onClick={() => {
                setDetail(null);
                runAgain(detail);
              }}
            >
              {text("Run again")}
            </button>
          ) : null}
        </CampaignModal>
      ) : null}
      {edit ? (
        <CampaignModal
          title="Campaign settings"
          busy={busy}
          onClose={() => setEdit(null)}
        >
          <h3>{edit.title}</h3>
          {dialogError ? (
            <p role="alert" className={styles.error}>
              {text(dialogError)}
            </p>
          ) : null}
          <p>
            {text("Location")}: {area(edit)}
          </p>
          {edit.owner_paused_at && edit.status === "paused" ? (
            <p>
              {text(
                "Unused credits stay reserved for this campaign while paused. Resume continues its remaining period. Cancel returns unused credits to your salon balance.",
              )}
            </p>
          ) : null}
          {isNative || edit.status === "completed" ? (
            <>
              {edit.status === "completed" ? (
                <p>
                  {text(
                    "This period is settled. Your campaign stays paused until you resume it in a new period.",
                  )}
                </p>
              ) : null}
              <div className={styles.detailRow}>
                <span>{text("Maximum credits per period")}</span>
                <strong>
                  {formatCredits(
                    edit.cycle_credit_limit ??
                      edit.daily_price_cents * edit.days,
                  )}
                </strong>
              </div>
              <p>
                {text(
                  edit.keep_running
                    ? edit.status === "completed"
                      ? "Keep running is on for periods after you resume."
                      : "Keep running is on."
                    : "Keep running is off.",
                )}
              </p>
              {playback(edit, true)}
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (nativeClientNow()) return;
                start(async () => {
                  try {
                    const result = await saveCampaignLimitAction(
                      edit.id,
                      creditUnits(cap),
                      keep,
                    );
                    setMessage(result.message);
                    if (result.ok) {
                      setEdit(null);
                      await refresh();
                    } else setDialogError(result.message);
                  } catch {
                    setDialogError(
                      "Your credit limit could not save. Please retry.",
                    );
                  }
                });
              }}
            >
              <label className={styles.field}>
                {text("Maximum credits per period")}
                <input
                  type="number"
                  min="1.2"
                  max={displayCredits(edit.daily_price_cents * edit.days)}
                  step="1.2"
                  required
                  value={cap}
                  onChange={(e) => setCap(Number(e.target.value))}
                />
              </label>
              <p>
                {text(
                  "The limit cannot be below credits already used in this period. Unused credits return to your balance when the ad ends.",
                )}
              </p>
              <label className={styles.switch}>
                {text(
                  "Keep running in the same period length and credit limit",
                )}
                <input
                  type="checkbox"
                  checked={keep}
                  onChange={(e) => setKeep(e.target.checked)}
                />
              </label>
              <p>
                {text(
                  "Each next period requires enough credits. Automatic purchases require separate permission in Settings.",
                )}
              </p>
              <button
                className={`${styles.primary} ${styles.full}`}
                disabled={busy}
              >
                {text("Save settings")}
              </button>
            </form>
          )}
          <button
            className={isNative ? `${styles.link} ${styles.full}` : styles.link}
            disabled={busy}
            onClick={() => {
              setEdit(null);
              setCancel(edit);
            }}
          >
            {text("Cancel this campaign")}
          </button>
        </CampaignModal>
      ) : null}
      {cancel ? (
        <CampaignModal
          title="Cancel this campaign?"
          busy={busy}
          onClose={() => setCancel(null)}
        >
          <p>
            {text(
              "This ad will end. Unused reserved credits return to your salon balance. Its results remain in History.",
            )}
          </p>
          <button
            className={`${styles.primary} ${styles.full}`}
            disabled={busy}
            onClick={() => change(cancel, "cancel")}
          >
            {text("Cancel campaign")}
          </button>
        </CampaignModal>
      ) : null}
      {!isNative && resume ? (
        <CampaignModal
          title="Resume in a new period?"
          busy={busy}
          onClose={() => setResume(null)}
        >
          <h3>{resume.title}</h3>
          {resumeError ? (
            <p className={styles.error} role="alert">
              {text(resumeError)}
            </p>
          ) : null}
          <p>
            {text(
              "This starts a new period with this campaign's saved duration and credit limit. Credits are reserved only if the request is accepted.",
            )}
          </p>
          <div className={styles.detailRow}>
            <span>{text("Maximum credits per period")}</span>
            <strong>
              {formatCredits(
                resume.cycle_credit_limit ??
                  resume.daily_price_cents * resume.days,
              )}
            </strong>
          </div>
          <div className={styles.detailRow}>
            <span>{text("Period")}</span>
            <strong>
              {resume.days} {text("days")}
            </strong>
          </div>
          <div className={styles.detailRow}>
            <span>{text("Available credits")}</span>
            <strong>{formatCredits(balance.available_credits)}</strong>
          </div>
          <p>
            {text(
              "Your Keep running preference stays unchanged. If credits or eligibility are unavailable, the campaign stays paused.",
            )}
          </p>
          <button
            className={`${styles.primary} ${styles.full}`}
            disabled={busy}
            onClick={() => change(resume, "resume")}
          >
            {text("Resume campaign")}
          </button>
        </CampaignModal>
      ) : null}
      {creditView ? (
        <CreditPanel
          wallet={balance}
          initialView={creditView}
          onClose={() => setCreditView(undefined)}
          onRefresh={refresh}
        />
      ) : null}
    </main>
  );
}
