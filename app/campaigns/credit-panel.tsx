"use client";
import { useTransientOverlay } from "@/components/overlay-dismissal";
import { marketTargetHref } from "@/lib/market-target-url";
import { useMarketTargetSalon } from "@/app/market/scoped-market-client";
import { useScopedMarketActions } from "@/app/market/scoped-market-client";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import {
  WorkspaceText,
  useWorkspaceTranslation,
} from "@/components/workspace-language";
import type {
  CampaignWallet,
  CampaignLedgerEntry,
} from "@/types/owner-campaign";
import {
  creditUnits,
  displayCredits,
  formatCredits,
} from "@/lib/campaign-credit-display";
import { money } from "@/lib/owner-campaign-rules";
import { openMarketPayment } from "@/lib/open-market-payment";
import { isReylumiIOSClient } from "@/lib/ios-client";
import { useCampaignWebHandoff } from "@/lib/campaign-web-handoff";

import { CampaignModal } from "./campaign-modal";
import styles from "./campaign-ui.module.css";
const iosAutoSetupNotice =
  "New automatic purchases and changes to their setup are unavailable in this iOS app.";
const iosPurchaseNotice =
  "Credit purchases and card setup are unavailable in this app.";
export type CreditView = "add" | "payment" | "auto" | "ledger";
export function CreditPanel({
  wallet,
  initialView,
  onClose,
  onRefresh,
}: {
  wallet: CampaignWallet;
  initialView?: CreditView;
  onClose?: () => void;
  onRefresh?: () => Promise<void>;
}) {
  const salonId = useMarketTargetSalon();
  const {
    buyCampaignCreditsAction,
    saveCampaignTopupAction,
    campaignCardSetupAction,
    campaignPaymentControlAction,
    loadCampaignCardAction,
    loadCampaignLedgerAction,
    saveCampaignRemindersAction,
  } = useScopedMarketActions();

  const t = useWorkspaceTranslation();
  const { isNative, canOpenWebsite, openWebsite } = useCampaignWebHandoff();
  // Recheck on taps and after async replies, including replayed web events.
  const nativeClientNow = () => isNative || isReylumiIOSClient(navigator.userAgent);
  const [view, setView] = useState<CreditView | null>(initialView ?? null),
    [message, setMessage] = useState(""),
    [busy, start] = useTransition();
  useTransientOverlay(() => setView(null), Boolean(view));
  const [pack, setPack] = useState(500),
    [saveCard, setSaveCard] = useState(false),
    [amount, setAmount] = useState(wallet.topup_credits),
    [threshold, setThreshold] = useState(
      displayCredits(wallet.threshold_credits),
    ),
    [limit, setLimit] = useState(displayCredits(wallet.monthly_limit_cents)),
    [consent, setConsent] = useState(false),
    [autoReview, setAutoReview] = useState(false);
  const [card, setCard] = useState<
      Awaited<ReturnType<typeof loadCampaignCardAction>> | undefined
    >(),
    [cardError, setCardError] = useState("");
  const [ledger, setLedger] = useState<CampaignLedgerEntry[]>([]),
    [ledgerMore, setLedgerMore] = useState(false),
    [ledgerError, setLedgerError] = useState("");
  useEffect(() => {
    let active = true;
    if (view === "payment")
      loadCampaignCardAction()
        .then((value) => {
          if (active) setCard(value);
        })
        .catch(() => {
          if (active)
            setCardError("Your saved card could not load. Please retry.");
        });
    if (view === "ledger")
      loadCampaignLedgerAction()
        .then((result) => {
          if (active) {
            setLedger(result.entries as CampaignLedgerEntry[]);
            setLedgerMore(result.hasMore);
          }
        })
        .catch(() => {
          if (active) setLedgerError("Credit history could not load.");
        });
    const refreshCard = () => {
      if (view === "payment" && document.visibilityState === "visible")
        loadCampaignCardAction()
          .then((value) => {
            if (active) {
              setCard(value);
              setCardError("");
            }
          })
          .catch(() => {
            if (active)
              setCardError("Your saved card could not load. Please retry.");
          });
    };
    window.addEventListener("focus", refreshCard);
    document.addEventListener("visibilitychange", refreshCard);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshCard);
      document.removeEventListener("visibilitychange", refreshCard);
    };
  }, [view, loadCampaignCardAction, loadCampaignLedgerAction]);
  function close() {
    setView(null);
    setAutoReview(false);
    setConsent(false);
    onClose?.();
  }
  function run(
    work: () => Promise<{ ok: boolean; message: string; url?: string }>,
    closeAfter = false,
  ) {
    start(async () => {
      try {
        const result = await work();
        setMessage(result.message);
        if (result.ok && result.url) {
          if (nativeClientNow()) {
            setMessage(iosPurchaseNotice);
            return;
          }
          openMarketPayment(result.url);
        } else if (result.ok) {
          await onRefresh?.();
          if (closeAfter) close();
        }
      } catch {
        setMessage("Your request could not finish. Please retry.");
      }
    });
  }
  function startWebCheckout(work: Parameters<typeof run>[0]) {
    if (nativeClientNow()) {
      setMessage(iosPurchaseNotice);
      return;
    }
    run(work);
  }
  const text = (s: string) => <WorkspaceText text={s} />;
  const websiteButton = isNative && canOpenWebsite ? (
    <button
      type="button"
      className={styles.button}
      disabled={busy}
      onClick={() => {
        if (!openWebsite()) {
          setMessage("The campaign website could not open. Please reopen Campaigns and try again.");
        }
      }}
    >
      {text("Open Reylumi website")}
    </button>
  ) : null;
  const nativeCreditOptions = websiteButton ?? <p>{text(iosPurchaseNotice)}</p>;
  const autoSummary = autoReview ? (
    <>
      <div className={styles.detailRow}>
        <span>{text("Buy each time")}</span>
        <strong>
          {formatCredits(amount)} {text("credits")} · {money(amount)}
        </strong>
      </div>
      <div className={styles.detailRow}>
        <span>{text("Monthly maximum")}</span>
        <strong>
          {limit.toLocaleString()} {text("credits")} ·{" "}
          {money(creditUnits(limit))}
        </strong>
      </div>
    </>
  ) : null;
  return (
    <>
      {!initialView && (
        <>
          <section className={styles.section}>
            <h2>{text("Salon credits")}</h2>
            <div className={styles.row}>
              <div>
                <strong>
                  {formatCredits(wallet.available_credits)}{" "}
                  {text("credits available")}
                </strong>
                {(wallet.membership_credits ?? 0) > 0 && (
                  <p>
                    {formatCredits(wallet.membership_credits!)} {text("membership credits")} ·{" "}
                    {formatCredits(wallet.purchased_credits ?? 0)} {text("wallet credits")}.{" "}
                    {text("Membership credits are used first.")}
                    {wallet.membership_credit_ends_at && (
                      <>
                        {" "}{text("Current allowance ends")}{" "}
                        {new Date(wallet.membership_credit_ends_at).toLocaleString("en-US", {
                          dateStyle: "medium", timeStyle: "short",
                        })}.
                      </>
                    )}
                  </p>
                )}
                <p>
                  {text(
                    "Funded ads use their reserved credits. New periods need enough credits to continue.",
                  )}
                </p>
              </div>
              {isNative ? nativeCreditOptions : (
                <button className={styles.button} onClick={() => setView("add")}>
                  {text("Add credits")}
                </button>
              )}
            </div>
            <label className={styles.switch}>
              {text("Automatically buy more credits")}
              <input
                type="checkbox"
                role="switch"
                checked={wallet.auto_topup_enabled}
                disabled={busy || (isNative && !wallet.auto_topup_enabled)}
                onChange={() =>
                  wallet.auto_topup_enabled
                    ? run(() => campaignPaymentControlAction("stop"))
                    : setView("auto")
                }
              />
            </label>
            <p>
              {wallet.auto_topup_enabled
                ? `${formatCredits(wallet.topup_credits)} ${t("credits each time")} · ${formatCredits(wallet.monthly_limit_cents)} ${t("credits maximum per month")}`
                : t(
                    isNative
                      ? iosAutoSetupNotice
                      : "To keep future ads running, choose automatic purchases and a monthly limit.",
                  )}
            </p>
            <div className={styles.actions}>
              <button className={styles.link} onClick={() => setView("auto")}>
                {text("Automatic purchase settings")}
              </button>
              <button className={styles.link} onClick={() => setView("ledger")}>
                {text("Credit history")}
              </button>
            </div>
          </section>
          <section className={styles.section}>
            <h2>{text("Payment method")}</h2>
            <p>
              {text(
                wallet.payment_blocked
                  ? "New payments are blocked."
                  : wallet.has_payment_method
                    ? "A saved card is available."
                    : isNative
                      ? "No saved card."
                      : "Add a card for future credit purchases.",
              )}
            </p>
            <button
              className={styles.button}
              onClick={() => setView("payment")}
            >
              {text("Manage card & payments")}
            </button>
          </section>
          <section className={styles.section}>
            <h2>{text("Reminders")}</h2>
            <label className={styles.switch}>
              {text("Remind me when credits are low")}
              <input
                type="checkbox"
                checked={wallet.low_credit_reminders !== false}
                disabled={busy}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  start(async () => {
                    try {
                      await saveCampaignRemindersAction(enabled);
                      await onRefresh?.();
                    } catch {
                      setMessage("Reminder settings could not save.");
                    }
                  });
                }}
              />
            </label>
            <p>
              {text(
                "Automatic purchases always send a confirmation or a notice when payment needs attention.",
              )}
            </p>
          </section>
          <section className={styles.section}>
            <Link
              className={isNative ? `${styles.link} inline-flex items-center` : styles.link}
              href={marketTargetHref("/market?q=Campaigns", salonId)}
            >
              {text("Manage advertising in Market →")}
            </Link>
          </section>
        </>
      )}
      {message && !view ? (
        <p className={styles.notice} role="status">
          {text(message)}
        </p>
      ) : null}
      {view && (
        <CampaignModal
          title={
            view === "add"
              ? isNative ? "Salon credits" : "Add credits"
              : view === "auto"
                ? autoReview
                  ? "Payment method · Confirm automatic purchases"
                  : "Automatic credit purchases"
                : view === "ledger"
                  ? "Credit history"
                  : "Payment method"
          }
          busy={busy}
          onClose={close}
        >
          {view === "add" ? (
            <>
              <p>
                {formatCredits(wallet.available_credits)}{" "}
                {text("credits available")}
              </p>
              {(wallet.membership_credits ?? 0) > 0 && (
                <p>
                  {formatCredits(wallet.membership_credits!)} {text("included in your membership")} ·{" "}
                  {formatCredits(wallet.purchased_credits ?? 0)} {text("in your wallet")}.
                </p>
              )}
              {isNative ? nativeCreditOptions : (
                <>
                  <div className={styles.chartChoice}>
                    {[500, 1500, 5000].map((n) => (
                      <button
                        key={n}
                        aria-pressed={pack === n}
                        onClick={() => setPack(n)}
                      >
                        {formatCredits(n)} {text("credits")} · {money(n)}
                      </button>
                    ))}
                  </div>
                  <p>
                    {text(
                      "Credits are sold in packs. Unused campaign credits return to your salon balance; cancelling an ad does not refund your card.",
                    )}
                  </p>
                  <button
                    className={`${styles.primary} ${styles.full}`}
                    onClick={() => {
                      setConsent(false);
                      setAutoReview(false);
                      setView("payment");
                    }}
                  >
                    {text("Review payment →")}
                  </button>
                </>
              )}
            </>
          ) : null}
          {view === "auto" && isNative ? (
            <>
              {websiteButton ?? <p className={styles.notice}>{text(iosAutoSetupNotice)}</p>}
              <p>
                {text(
                  wallet.auto_topup_enabled
                    ? "Automatic purchases are on."
                    : "Automatic purchases are off.",
                )}
              </p>
              {wallet.auto_topup_enabled && (
                <>
                  <div className={styles.detailRow}>
                    <span>{text("Buy each time")}</span>
                    <strong>
                      {formatCredits(wallet.topup_credits)} {text("credits")} ·{" "}
                      {money(wallet.topup_credits)}
                    </strong>
                  </div>
                  <div className={styles.detailRow}>
                    <span>{text("Monthly maximum")}</span>
                    <strong>
                      {formatCredits(wallet.monthly_limit_cents)} {text("credits")} ·{" "}
                      {money(wallet.monthly_limit_cents)}
                    </strong>
                  </div>
                </>
              )}
              <p>
                {text(
                  "Existing authorizations and payments already processing are unchanged.",
                )}
              </p>
              <button
                className={styles.link}
                disabled={busy}
                onClick={() => run(() => campaignPaymentControlAction("stop"))}
              >
                {text("Stop automatic payments")}
              </button>
              <br />
              <button
                className={styles.link}
                disabled={busy}
                onClick={() => setView("payment")}
              >
                {text("Manage card & payments")}
              </button>
            </>
          ) : null}
          {view === "auto" && !isNative && !autoReview ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                // Recheck at the event boundary, including hydration/replayed events.
                if (nativeClientNow()) {
                  setMessage(iosAutoSetupNotice);
                  return;
                }
                try {
                  const l = creditUnits(limit),
                    th = creditUnits(threshold);
                  if (l < amount || l > 100000 || th > 5000) throw new Error();
                  setConsent(false);
                  setAutoReview(true);
                } catch {
                  setMessage(
                    "Choose a valid reminder threshold and a monthly limit covering at least one purchase.",
                  );
                }
              }}
            >
              <p>
                {text(
                  "Each campaign keeps its own credit limit. Automatic purchases never raise that limit.",
                )}
              </p>
              <label className={styles.field}>
                {text("Low balance reminder threshold")}
                <input
                  type="number"
                  min="0"
                  max={displayCredits(5000)}
                  step="1.2"
                  required
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                />
              </label>
              <div className={styles.pairs}>
                <label className={styles.field}>
                  {text("Buy each time")}
                  <select
                    value={amount}
                    onChange={(e) => setAmount(Number(e.target.value))}
                  >
                    {[500, 1500, 5000].map((n) => (
                      <option key={n} value={n}>
                        {formatCredits(n)} {t("credits")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  {text("Monthly credit limit")}
                  <input
                    type="number"
                    required
                    min={displayCredits(amount)}
                    max={displayCredits(100000)}
                    step="1.2"
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  />
                </label>
              </div>
              <p>
                {text(
                  "This threshold is used for low-credit reminders when automatic purchases are off. Automatic purchases require an active campaign shortfall and available monthly allowance. A payment still being checked must be resolved before another purchase. Existing reserved credits remain available to their campaigns.",
                )}
              </p>
              <button
                className={`${styles.primary} ${styles.full}`}
                disabled={
                  busy ||
                  !wallet.payment_ready ||
                  !wallet.has_payment_method ||
                  wallet.payment_blocked
                }
              >
                {text("Review payment & confirm →")}
              </button>
              {!wallet.has_payment_method || wallet.payment_blocked ? (
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => {
                    setAutoReview(false);
                    setView("payment");
                  }}
                >
                  {text("Update payment method first →")}
                </button>
              ) : null}
            </form>
          ) : null}
          {view === "auto" && !isNative && autoReview ? (
            <>
              <p>
                {text(
                  "Payment method · $1 = 120 credits. Existing balances and ad prices keep their value.",
                )}
              </p>
              {autoSummary}
              <p>
                {text(
                  "Automatic purchases use your saved card only when an active campaign needs credits. Paused campaigns keep their reserved credits and do not create purchase demand. You can stop future purchases at any time.",
                )}
              </p>
              <label className={styles.switch}>
                {text(
                  "I authorize these automatic purchases within this monthly limit.",
                )}
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
              </label>
              <button
                className={`${styles.primary} ${styles.full}`}
                disabled={!consent || busy}
                onClick={() => {
                  if (nativeClientNow()) {
                    setAutoReview(false);
                    return;
                  }
                  run(
                    () =>
                      saveCampaignTopupAction({
                        enabled: true,
                        amount,
                        threshold: creditUnits(threshold),
                        limit: creditUnits(limit),
                      }),
                    true,
                  );
                }}
              >
                {text(busy ? "Saving…" : "Enable automatic purchases")}
              </button>
              <button
                className={styles.link}
                disabled={busy}
                onClick={() => setAutoReview(false)}
              >
                {text("Back")}
              </button>
            </>
          ) : null}
          {view === "payment" ? (
            <>
              {!isNative && <p>{text("$1 = 120 credits")}</p>}
              <p>
                {text(
                  wallet.payment_blocked
                    ? "New payments are blocked."
                    : card === undefined
                      ? "Loading saved card…"
                      : card
                        ? `${card.brand} •••• ${card.last4}`
                        : "No saved card.",
                )}
              </p>
              {cardError ? (
                <p role="alert" className={styles.error}>
                  {text(cardError)}
                </p>
              ) : null}
              {isNative ? (
                <div className={styles.actions}>{nativeCreditOptions}</div>
              ) : (
                <>
                  <div className={styles.detailRow}>
                    <span>
                      {formatCredits(pack)} {text("credits")}
                    </span>
                    <strong>{money(pack)}</strong>
                  </div>
                  <p>
                    {text(
                      "Review the final total on the secure payment page before paying.",
                    )}
                  </p>
                  <label className={styles.switch}>
                    {text("Save my card for future purchases")}
                    <input
                      type="checkbox"
                      checked={saveCard}
                      onChange={(e) => setSaveCard(e.target.checked)}
                    />
                  </label>
                  <button
                    className={`${styles.primary} ${styles.full}`}
                    disabled={
                      busy || !wallet.payment_ready || wallet.payment_blocked
                    }
                    onClick={() =>
                      startWebCheckout(() => buyCampaignCreditsAction(pack, saveCard))
                    }
                  >
                    {text("Continue to secure payment →")}
                  </button>
                  <div className={styles.divider} />
                  <button
                    className={styles.button}
                    disabled={busy || !wallet.payment_ready}
                    onClick={() => startWebCheckout(campaignCardSetupAction)}
                  >
                    {text(
                      wallet.has_payment_method
                        ? "Replace saved card"
                        : "Add a card securely",
                    )}
                  </button>
                  <p>
                    {text(
                      "Replacing a card does not turn on automatic purchases. Card details are entered on the secure payment page.",
                    )}
                  </p>
                </>
              )}
              <button
                className={styles.link}
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      t(
                        wallet.payment_blocked
                          ? "Allow new payments? Automatic purchases stay off until you enable them."
                          : "Block new payments in Reylumi? Automatic purchases will stop. Payments already processing may still finish.",
                      ),
                    )
                  )
                    run(() =>
                      campaignPaymentControlAction(
                        wallet.payment_blocked ? "unblock" : "block",
                      ),
                    );
                }}
              >
                {text(
                  wallet.payment_blocked
                    ? "Allow new payments"
                    : "Block new payments with this card",
                )}
              </button>
              <br />
              <button
                className={styles.link}
                disabled={busy}
                onClick={() => run(() => campaignPaymentControlAction("stop"))}
              >
                {text("Stop automatic payments")}
              </button>
              <p>
                {text(
                  "Blocking payments here does not lock your bank card. Credits already purchased remain available.",
                )}
              </p>
              <button className={styles.link} onClick={close}>
                {text("Cancel / back to campaigns")}
              </button>
            </>
          ) : null}
          {view === "ledger" ? (
            <>
              {ledgerError ? (
                <p className={styles.error} role="alert">
                  {text(ledgerError)}
                </p>
              ) : !ledger.length ? (
                <p>{text("No credit activity yet.")}</p>
              ) : (
                ledger.map((entry) => (
                  <div key={entry.id} className={styles.detailRow}>
                    <div>
                      {text(
                        {
                          welcome: "Welcome credits",
                          purchase: "Credits added",
                          reserve: "Reserved for ads",
                          release: "Unused credits returned",
                        }[entry.kind],
                      )}
                      <div className={styles.muted}>
                        {new Date(entry.created_at).toLocaleDateString()}
                      </div>
                    </div>
                    <strong>
                      {entry.credits > 0 ? "+" : "−"}
                      {formatCredits(Math.abs(entry.credits))}
                    </strong>
                  </div>
                ))
              )}
              {ledgerMore ? (
                <button
                  className={styles.link}
                  disabled={busy}
                  onClick={() =>
                    start(async () => {
                      try {
                        const result = await loadCampaignLedgerAction(
                          ledger.length,
                        );
                        setLedger([
                          ...ledger,
                          ...(result.entries as CampaignLedgerEntry[]),
                        ]);
                        setLedgerMore(result.hasMore);
                      } catch {
                        setLedgerError("Credit history could not load.");
                      }
                    })
                  }
                >
                  {text("Load more")}
                </button>
              ) : null}
            </>
          ) : null}
          {!wallet.payment_ready && (view === "payment" || view === "auto") ? (
            <p className={styles.notice}>
              {text(
                "Payments are not available right now. Your existing credits remain available.",
              )}
            </p>
          ) : null}
          {message ? (
            <p role="status" className={styles.notice}>
              {text(message)}
            </p>
          ) : null}
        </CampaignModal>
      )}
    </>
  );
}
