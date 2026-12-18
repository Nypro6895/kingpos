"use client";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { marketTargetHref } from "@/lib/market-target-url";
import { isReylumiIOSClient } from "@/lib/ios-client";
import { useScopedMarketActions } from "@/app/market/scoped-market-client";
import {
  campaignQuote,
  money,
  validateCampaignLocation,
} from "@/lib/owner-campaign-rules";
import type {
  CampaignArea,
  OwnerCampaignSettings,
} from "@/types/owner-campaign";
import type { CampaignCreativeTarget } from "@/types/owner-campaign";
import styles from "./owner-campaign.module.css";
import {
  creditUnits,
  displayCredits,
  formatCredits,
} from "@/lib/campaign-credit-display";
import type { OwnerCampaign } from "@/types/owner-campaign";

export function OwnerCampaignDialog({
  target,
  settings,
  initialLocation,
  onClose,
  onSaved,
  availableCredits = 0,
  initialStep = "intro",
  previous,
  automaticPurchases = false,
  prepareCreative,
}: {
  target: CampaignCreativeTarget;
  prepareCreative?: () => Promise<CampaignCreativeTarget>;
  availableCredits?: number;
  initialStep?: "intro" | "setup";
  settings: OwnerCampaignSettings;
  initialLocation?: { city: string; state: string; country: string };
  onClose: () => void;
  onSaved?: (result?: { status?: string; id?: string }) => void;
  previous?: OwnerCampaign;
  automaticPurchases?: boolean;
}) {
  const { createOwnerCampaignAction, runAgainOwnerCampaignAction } =
    useScopedMarketActions(target.salonId ?? undefined);
  const __vt = useWorkspaceTranslation();

  const [step, setStep] = useState<"intro" | "setup" | "payment" | "saved">(
    previous ? "payment" : initialStep,
  );
  const [id] = useState(() => crypto.randomUUID());
  const [area, setArea] = useState<CampaignArea>(previous?.area ?? "city");
  const [location, setLocation] = useState(
    previous?.location ?? initialLocation?.city ?? "",
  );
  const [country, setCountry] = useState(
    previous?.country ?? initialLocation?.country ?? "United States",
  );
  const [region, setRegion] = useState(
    previous?.state ?? initialLocation?.state ?? "",
  );
  const [city, setCity] = useState(
    previous?.city ?? initialLocation?.city ?? "",
  );
  const [days, setDays] = useState(
    previous?.days ?? Math.min(3, settings.maxDays),
  );
  const baseViews = Math.min(
    settings.maxDailyViews,
    Math.max(
      100,
      Math.floor((settings.dailyPriceCents * settings.viewsPerDollar) / 100),
    ),
  );
  const [views, setViews] = useState(previous?.daily_views ?? baseViews);
  const [keepRunning, setKeepRunning] = useState(
    previous?.keep_running === true,
  );
  const [savedMessage, setSavedMessage] = useState("Your campaign is saved.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [photoState, setPhotoState] = useState<
    "preparing" | "ready" | "failed"
  >(prepareCreative ? "preparing" : "ready");
  useEffect(() => {
    if (!prepareCreative) return;
    let active = true;
    void prepareCreative().then(
      () => {
        if (active) setPhotoState("ready");
      },
      () => {
        if (active) setPhotoState("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [prepareCreative]);
  const ref = useRef<HTMLDialogElement>(null);
  useNativeDialogNavigation(ref);
  const opener = useRef<HTMLElement | null>(null);
  let quote = { dailyCents: 0, totalCents: 0 },
    quoteError = "";
  try {
    quote = campaignQuote(settings, views, days, area);
  } catch (error) {
    quoteError =
      previous && (views < 100 || views > settings.maxDailyViews)
        ? "This campaign's daily view limit is no longer available. Create a new campaign to choose a supported limit."
        : error instanceof Error
          ? error.message
          : "Campaign options changed. Refresh and review the new credit estimate.";
  }
  const [limit, setLimit] = useState<number | null>(
    previous?.cycle_credit_limit ??
      (previous ? previous.daily_price_cents * previous.days : null),
  );
  const creditLimit = previous
    ? (limit ?? quote.totalCents)
    : Math.min(limit ?? quote.totalCents, quote.totalCents);
  const rerunError =
    quoteError ||
    (!Number.isSafeInteger(creditLimit) ||
    creditLimit < 1 ||
    creditLimit > quote.totalCents
      ? "Choose a credit limit within the estimate."
      : "");
  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    const element = ref.current;
    element?.showModal();
    return () => {
      element?.close();
      opener.current?.focus();
    };
  }, []);
  async function save() {
    if (isReylumiIOSClient(navigator.userAgent)) {
      setError("This advertising action is unavailable in the app.");
      return;
    }
    if (previous && rerunError) {
      setError(rerunError);
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (prepareCreative) setPhotoState("preparing");
      const readyTarget = prepareCreative
        ? await prepareCreative().catch((error) => {
            setPhotoState("failed");
            throw error;
          })
        : target;
      setPhotoState("ready");
      if (isReylumiIOSClient(navigator.userAgent)) throw new Error("This advertising action is unavailable in the app.");
      const result = previous
        ? await runAgainOwnerCampaignAction({
            id,
            previousId: previous.id,
            days,
            creditLimit,
            settingsVersion: settings.version,
          })
        : await createOwnerCampaignAction({
            id,
            settingsVersion: settings.version,
            target: readyTarget,
            area,
            location,
            country: area === "country" ? location : country,
            state: region,
            city,
            dailyViews: views,
            days,
            keepRunning,
            creditLimit,
          });
      if (!result.ok) setError(result.message);
      else {
        setSavedMessage(result.message);
        setStep("saved");
        onSaved?.({ status: result.status, id: result.id });
      }
    } catch {
      setError("Please try again. Your choices are still here.");
    } finally {
      setBusy(false);
    }
  }
  return createPortal(
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="campaign-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className={styles.modal}>
        {prepareCreative ? (
          <p className={styles.note} role="status" aria-live="polite">
            <WorkspaceText
              text={
                photoState === "ready"
                  ? "Photo ready"
                  : photoState === "failed"
                    ? "Photo upload needs a retry. Save again when you are ready."
                    : "Preparing your photo… You can keep choosing your audience."
              }
            />
          </p>
        ) : null}
        <header className={styles.modalHeader}>
          <span className={styles.eyebrow}>
            <WorkspaceText text="REYLUMI · GROW YOUR BUSINESS" />
          </span>
          <button
            className={styles.close}
            aria-label={__vt("Close campaign")}
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        {step === "intro" ? (
          <>
            <div className={styles.spark}>↗</div>
            <h2 id="campaign-title">
              <WorkspaceText text="Your next customer" />
              <br />
              <WorkspaceText text="could love this post." />
            </h2>
            <p className={styles.muted}>
              <WorkspaceText text="Bring “" />
              <WorkspaceText text={target.title || "Your new post"} />
              <WorkspaceText text="” to more people near you." />
            </p>
            <div className={styles.example}>
              <strong>
                <WorkspaceText text="Reach customers browsing Reylumi in your chosen area." />
              </strong>
              <p className={styles.muted}>
                <WorkspaceText text="Set a credit ceiling and review your ad before submitting. Views and bookings are not guaranteed." />
              </p>
            </div>
            <p className={styles.pitch}>
              <WorkspaceText text="Reach more people from" />{" "}
              <strong>
                {formatCredits(quote.dailyCents)}{" "}
                <WorkspaceText text="credits per day." />
              </strong>
            </p>
            <div className={styles.actions}>
              <button className={styles.secondary} onClick={onClose}>
                <WorkspaceText text="Not now" />
              </button>
              <button
                className={styles.primary}
                disabled={!settings.enabled}
                onClick={() => setStep("setup")}
              >
                <WorkspaceText text="Get more people" /> <span>→</span>
              </button>
            </div>
          </>
        ) : step === "setup" ? (
          <>
            <span className={styles.step}>
              <WorkspaceText text="1 of 2 · Your audience" />
            </span>
            <h2 id="campaign-title">
              <WorkspaceText text="Reach the right people." />
            </h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                try {
                  validateCampaignLocation(
                    area,
                    location,
                    area === "country" ? location : country,
                    region,
                    city,
                  );
                  setError("");
                  setStep("payment");
                } catch (error) {
                  setError(
                    error instanceof Error
                      ? error.message
                      : "Check your location.",
                  );
                }
              }}
            >
              <label className={styles.label}>
                <WorkspaceText text="Advertising location" />
                <select
                  value={area}
                  onChange={(event) => {
                    const next = event.target.value as CampaignArea;
                    setArea(next);
                    setLocation(
                      next === "country"
                        ? country
                        : next === "state"
                          ? region
                          : next === "city"
                            ? city
                            : "",
                    );
                  }}
                >
                  <option value="city">
                    <WorkspaceText text="City" />
                  </option>
                  <option value="neighborhood">
                    <WorkspaceText text="Neighborhood" />
                  </option>
                  <option value="zipcode">
                    <WorkspaceText text="ZIP / postal code" />
                  </option>
                  <option value="state">
                    <WorkspaceText text="State / region" />
                  </option>
                  <option value="country">
                    <WorkspaceText text="Country" />
                  </option>
                </select>
              </label>
              <label className={styles.label}>
                <WorkspaceText
                  text={
                    area === "zipcode"
                      ? "ZIP / postal code"
                      : area.charAt(0).toUpperCase() + area.slice(1)
                  }
                />
                <input
                  required
                  maxLength={120}
                  value={location}
                  placeholder={__vt(
                    area === "city" ? "e.g. Chicago" : "Enter your area",
                  )}
                  onChange={(event) => setLocation(event.target.value)}
                />
              </label>
              {area !== "country" ? (
                <div className={styles.twoColumns}>
                  <label className={styles.label}>
                    <WorkspaceText text="Country" />
                    <input
                      required
                      maxLength={80}
                      value={country}
                      onChange={(event) => setCountry(event.target.value)}
                    />
                  </label>
                  {area !== "state" ? (
                    <label className={styles.label}>
                      <WorkspaceText text="State / region" />
                      <input
                        required
                        maxLength={120}
                        value={region}
                        placeholder={__vt("e.g. Illinois")}
                        onChange={(event) => setRegion(event.target.value)}
                      />
                    </label>
                  ) : null}
                </div>
              ) : null}
              {area === "neighborhood" ? (
                <label className={styles.label}>
                  <WorkspaceText text="City" />
                  <input
                    required
                    maxLength={120}
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  />
                </label>
              ) : null}
              <fieldset className={styles.fieldset}>
                <legend>
                  <WorkspaceText text="Daily view limit" />
                </legend>
                <div className={styles.choices}>
                  {[
                    ...new Set([
                      baseViews,
                      Math.min(baseViews * 3, settings.maxDailyViews),
                      Math.min(baseViews * 6, settings.maxDailyViews),
                    ]),
                  ].map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={views === value}
                      onClick={() => setViews(value)}
                    >
                      <strong>{value.toLocaleString()}</strong>
                      <small>
                        {formatCredits(
                          campaignQuote(settings, value, days, area).dailyCents,
                        )}{" "}
                        <WorkspaceText text="credits / day" />
                      </small>
                    </button>
                  ))}
                </div>
                <details className={styles.customChoice}>
                  <summary>
                    <WorkspaceText text="Choose a different daily limit" />
                  </summary>
                  <label className={styles.label}>
                    <WorkspaceText text="Daily view limit" />
                    <input
                      type="number"
                      required
                      min={100}
                      max={settings.maxDailyViews}
                      step={1}
                      value={views}
                      onChange={(event) =>
                        setViews(
                          Math.max(
                            100,
                            Math.min(
                              settings.maxDailyViews,
                              Math.round(Number(event.target.value)) || 100,
                            ),
                          ),
                        )
                      }
                    />
                  </label>
                </details>
                <small className={styles.muted}>
                  <WorkspaceText text="A maximum, not a guarantee. A smaller area may get fewer views." />
                </small>
              </fieldset>
              <fieldset className={styles.fieldset}>
                <legend>
                  <WorkspaceText text="How many days?" />
                </legend>
                <div className={styles.choices}>
                  {[
                    ...new Set([
                      Math.min(3, settings.maxDays),
                      Math.min(7, settings.maxDays),
                      Math.min(14, settings.maxDays),
                    ]),
                  ].map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={days === value}
                      onClick={() => setDays(value)}
                    >
                      {value} <WorkspaceText text="days" />
                    </button>
                  ))}
                </div>
                <details className={styles.customChoice}>
                  <summary>
                    <WorkspaceText text="Choose a different duration" />
                  </summary>
                  <label className={styles.label}>
                    <WorkspaceText text="Number of days" />
                    <input
                      type="number"
                      required
                      min={1}
                      max={settings.maxDays}
                      value={days}
                      onChange={(event) =>
                        setDays(
                          Math.max(
                            1,
                            Math.min(
                              settings.maxDays,
                              Math.round(Number(event.target.value)) || 1,
                            ),
                          ),
                        )
                      }
                    />
                  </label>
                </details>
              </fieldset>
              <label className={styles.label}>
                <WorkspaceText text="Maximum credits for this campaign" />
                <input
                  type="number"
                  min="1.2"
                  max={displayCredits(quote.totalCents)}
                  step="1.2"
                  required
                  value={displayCredits(creditLimit)}
                  onChange={(event) => {
                    try {
                      setLimit(creditUnits(Number(event.target.value)));
                      setError("");
                    } catch {
                      setError("Choose a credit amount in steps of 1.2.");
                    }
                  }}
                />
              </label>
              <p className={styles.note}>
                <WorkspaceText text="The campaign stops at this limit, even if your salon still has credits. A smaller limit may end the ad sooner." />
              </p>
              {error ? (
                <p role="alert" className={styles.error}>
                  <WorkspaceText text={error} />
                </p>
              ) : null}
              <div className={styles.total}>
                <span>
                  <WorkspaceText text="Credit limit ·" /> {days}{" "}
                  <WorkspaceText text="days" />
                </span>
                <strong>
                  {formatCredits(creditLimit)} <WorkspaceText text="credits" />{" "}
                  · {money(creditLimit)}
                </strong>
              </div>
              <p className={styles.note}>
                <WorkspaceText text="Credits pay for qualifying views. Unused credits return to your salon balance, not automatically to your card. View limits are maximums, not delivery promises." />
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => setStep("intro")}
                >
                  <WorkspaceText text="Back" />
                </button>
                <button className={styles.primary}>
                  <WorkspaceText text="Continue →" />
                </button>
              </div>
            </form>
          </>
        ) : step === "payment" && previous ? (
          <>
            <h2 id="campaign-title">
              <WorkspaceText text="Run again" />
            </h2>
            <p className={styles.muted}>
              <WorkspaceText text="Keep the same ad and audience. Only adjust the duration and credit limit." />
            </p>
            <div className={styles.summary}>
              <p>
                <span>
                  <WorkspaceText text="Post" />
                </span>
                <strong>
                  {target.title || <WorkspaceText text="Your post" />}
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Audience" />
                </span>
                <strong>
                  {[
                    ...new Set(
                      [
                        location,
                        area === "neighborhood" ? city : "",
                        area !== "country" ? region : "",
                        country,
                      ].filter(Boolean),
                    ),
                  ].join(", ")}
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Daily limit" />
                </span>
                <strong>
                  {views.toLocaleString()} <WorkspaceText text="views" />
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Keep running" />
                </span>
                <strong>
                  <WorkspaceText text={keepRunning ? "On" : "Off"} />
                </strong>
              </p>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <div className={styles.twoColumns} style={{ alignItems: "end" }}>
                <label className={styles.label}>
                  <WorkspaceText text="Number of days" />
                  <input
                    type="number"
                    required
                    min={1}
                    max={settings.maxDays}
                    step={1}
                    value={days}
                    disabled={busy}
                    onChange={(event) => {
                      setDays(Number(event.target.value));
                      setError("");
                    }}
                  />
                </label>
                <label className={styles.label}>
                  <WorkspaceText text="Maximum credits for this campaign" />
                  <input
                    type="number"
                    required
                    min="1.2"
                    max={
                      quoteError ? undefined : displayCredits(quote.totalCents)
                    }
                    step="1.2"
                    value={displayCredits(creditLimit)}
                    disabled={busy}
                    onChange={(event) => {
                      try {
                        setLimit(creditUnits(Number(event.target.value)));
                        setError("");
                      } catch {
                        setError("Choose a credit amount in steps of 1.2.");
                      }
                    }}
                  />
                </label>
              </div>
              {!quoteError ? (
                <p className={styles.note}>
                  <WorkspaceText text="Current estimate:" />{" "}
                  {formatCredits(quote.dailyCents)}{" "}
                  <WorkspaceText text="credits / day" /> ·{" "}
                  {formatCredits(quote.totalCents)}{" "}
                  <WorkspaceText text="credits total" />
                </p>
              ) : null}
              <p className={styles.note}>
                <WorkspaceText text="The new run starts when enough credits are available. No admin review is needed; both runs stay in History." />
              </p>
              <div className={styles.paymentNotice}>
                <strong>
                  {formatCredits(availableCredits)}{" "}
                  <WorkspaceText text="credits available" />
                </strong>
                <p>
                  <WorkspaceText
                    text={
                      availableCredits >= creditLimit
                        ? "Your credits cover this run. They will be reserved and your ad will start right away."
                        : automaticPurchases
                          ? "This run will wait for an automatic credit purchase within your existing limit, then start without another review."
                          : `You need ${formatCredits(Math.max(0, creditLimit - availableCredits))} more credits. Save your ad now and add credits in Campaigns.`
                    }
                  />
                </p>
              </div>
              {error || rerunError ? (
                <p role="alert" className={styles.error}>
                  <WorkspaceText text={error || rerunError} />
                </p>
              ) : null}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy}
                  onClick={onClose}
                >
                  <WorkspaceText text="Cancel" />
                </button>
                <button
                  className={styles.primary}
                  disabled={busy || !settings.enabled || Boolean(rerunError)}
                >
                  <WorkspaceText text={busy ? "Saving…" : "Run again"} />
                </button>
              </div>
            </form>
          </>
        ) : step === "payment" ? (
          <>
            <span className={styles.step}>
              <WorkspaceText text="2 of 2 · Review your ad" />
            </span>
            <h2 id="campaign-title">
              <WorkspaceText text="Ready when you are." />
            </h2>
            <div className={styles.summary}>
              <p>
                <span>
                  <WorkspaceText text="Post" />
                </span>
                <strong>
                  <WorkspaceText text={target.title || "Your post"} />
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Audience" />
                </span>
                <strong>
                  {[
                    ...new Set(
                      [
                        location,
                        area === "neighborhood" ? city : "",
                        area !== "country" ? region : "",
                        country,
                      ].filter(Boolean),
                    ),
                  ].join(", ")}
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Daily limit" />
                </span>
                <strong>
                  {views.toLocaleString()} <WorkspaceText text="views" />
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Duration" />
                </span>
                <strong>
                  {days} <WorkspaceText text="days" />
                </strong>
              </p>
              <p>
                <span>
                  <WorkspaceText text="Total limit" />
                </span>
                <strong>
                  {formatCredits(creditLimit)} <WorkspaceText text="credits" />{" "}
                  · {money(creditLimit)}
                </strong>
              </p>
            </div>
            <div className={styles.paymentNotice}>
              <strong>
                {formatCredits(availableCredits)}{" "}
                <WorkspaceText text="credits available" />
              </strong>
              <p>
                <WorkspaceText
                  text={
                    availableCredits >= creditLimit
                      ? "Your credits cover this ad. We’ll set them aside and review your ad before it starts."
                      : automaticPurchases
                        ? "Your ad will wait for an automatic credit purchase within your existing limit. It starts only after enough credits and review."
                        : `You need ${formatCredits(Math.max(0, creditLimit - availableCredits))} more credits. Save your ad now and add credits in Campaigns.`
                  }
                />
              </p>
            </div>
            <label
              className={styles.note}
              style={{ display: "block", marginTop: 18 }}
            >
              <input
                type="checkbox"
                checked={keepRunning}
                onChange={(event) => setKeepRunning(event.target.checked)}
              />{" "}
              <WorkspaceText text="Keep this ad running in" /> {days}
              <WorkspaceText text="-day blocks at" />{" "}
              {formatCredits(creditLimit)}{" "}
              <WorkspaceText text="credits each. Stop anytime." />
            </label>
            <p className={styles.note}>
              <WorkspaceText text="Continued ads need enough credits. Automatic credit purchases require a saved card and your separate permission in Credits." />
            </p>
            {error ? (
              <p role="alert" className={styles.error}>
                <WorkspaceText text={error} />
              </p>
            ) : null}
            <div className={styles.actions}>
              <button
                className={styles.secondary}
                disabled={busy}
                onClick={() => setStep("setup")}
              >
                <WorkspaceText text="Back" />
              </button>
              <button
                className={styles.primary}
                disabled={busy || creditLimit < 1}
                onClick={() => void save()}
              >
                <WorkspaceText
                  text={
                    busy
                      ? "Saving…"
                      : availableCredits >= creditLimit
                        ? "Reserve credits & submit for review"
                        : "Save ad · credits needed"
                  }
                />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className={styles.spark}>✓</div>
            <h2 id="campaign-title">
              <WorkspaceText text="Your campaign is saved." />
            </h2>
            <p className={styles.muted}>
              <WorkspaceText text={savedMessage} />
            </p>
            <div className={styles.actions}>
              <button className={styles.secondary} onClick={onClose}>
                <WorkspaceText text="Done" />
              </button>
              <Link
                className={styles.primary}
                href={marketTargetHref(
                  "/campaigns",
                  target.salonId ?? undefined,
                )}
                onClick={onClose}
              >
                <WorkspaceText text="View campaign →" />
              </Link>
            </div>
          </>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
