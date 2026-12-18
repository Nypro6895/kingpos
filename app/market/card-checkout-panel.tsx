"use client";
import { useScopedMarketActions } from "./scoped-market-client";
import { refreshMarketExperience } from "@/lib/refresh-market-experience";
import { useCallback, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ActionFeedback } from "@/components/action-feedback";
import type { StripeEmbeddedCheckout } from "@stripe/stripe-js";
import type { MarketBankBillingState } from "@/types/market-bank-billing";
import { marketQuote } from "@/lib/market-commerce";
import { cardMoney, CARD_PLUGINS } from "@/lib/market-card-rules";
import { openMarketPayment } from "@/lib/open-market-payment";
import { CHECK_WRITER_PRINTING_AVAILABLE, CHECK_WRITER_UNAVAILABLE_MESSAGE } from "@/lib/check-writer-availability";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import styles from "./market.module.css";

import { isReylumiIOSClient } from "@/lib/ios-client";
import { isMarketCheckoutURL } from "@/lib/market-checkout-url";
export function CardCheckoutPanel({
  pluginId,
  billingState,
  hasActiveSubscription,
  ready = false,
  automaticTax,
  experienceScope,
  accessRevision,
  onMarketRefresh,
  taxReturnPath,
  expectedSalonId,
}: {
  pluginId: string;
  pluginName: string;
  billingState: MarketBankBillingState;
  hasActiveSubscription: boolean;
  ready?: boolean;
  automaticTax?: {
    enabled: boolean;
    price_behavior: "inclusive" | "exclusive";
  };
  onStateChange: (state: MarketBankBillingState) => void;
  experienceScope?: string;
  accessRevision?: string;
  onMarketRefresh?: () => void;
  taxReturnPath?: string;
  expectedSalonId?: string;
}) {
  const { startCardCheckout, refreshCardPurchase, manageCardSubscription } =
    useScopedMarketActions(billingState.salon_id ?? undefined);
  const t = useWorkspaceTranslation();

  const router = useRouter(),
    mount = useRef<HTMLDivElement>(null),
    checkout = useRef<StripeEmbeddedCheckout | null>(null),
    alive = useRef(true),
    generation = useRef(0),
    pending = useRef(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [opened, setOpened] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState("");
  const verifiedRevision = useRef(accessRevision),
    retryForeground = useRef<(() => void) | undefined>(undefined);
  const refreshMarket = useCallback(
    () =>
      refreshMarketExperience({
        scope: experienceScope,
        refresh: onMarketRefresh,
        fallback: () => router.refresh(),
      }),
    [experienceScope, onMarketRefresh, router],
  );
  useEffect(() => {
    alive.current = true;
    const epoch = generation.current;
    return () => {
      alive.current = false;
      generation.current = epoch + 1;
      pending.current = false;
      checkout.current?.destroy();
      checkout.current = null;
      setBusy(false);
      setOpened(false);
      setCheckoutUrl("");
    };
  }, [pluginId, billingState.salon_id, experienceScope]);
  useEffect(() => {
    if (!checkoutUrl) return;
    const epoch = generation.current;
    let cancelled = false,
      waiting = false,
      attempts = 0,
      attemptRevision: string | undefined;
    const nativeGeneration = window.__reylumiAppLocalContext?.generation;
    const current = () =>
      !cancelled &&
      alive.current &&
      generation.current === epoch &&
      nativeGeneration === window.__reylumiAppLocalContext?.generation;
    const check = () => {
      if (
        !current() ||
        document.visibilityState === "hidden" ||
        pending.current
      )
        return;
      waiting = false;
      attempts++;
      attemptRevision = verifiedRevision.current;
      pending.current = true;
      void refreshCardPurchase(pluginId, expectedSalonId)
        .then((result) => {
          if (current()) {
            retryForeground.current = undefined;
            setMessage(result.message);
            if (result.activationHref) {
              router.push(result.activationHref);
              router.refresh();
            }
            refreshMarket();
          }
        })
        .catch(() => {
          if (!current()) return;
          // Foreground can precede native admission. Only a later verified page read
          // may trigger one retry of this status read; Checkout is never restarted.
          if (attempts < 2) {
            waiting = true;
            setMessage("Checking your account before checking payment status…");
          } else {
            retryForeground.current = undefined;
            setMessage("Payment status could not be checked. Please retry.");
          }
        })
        .finally(() => {
          if (current()) {
            pending.current = false;
            retry();
          }
        });
    };
    const retry = () => {
      if (
        waiting &&
        verifiedRevision.current &&
        verifiedRevision.current !== attemptRevision
      )
        check();
    };
    const refresh = () => {
      if (waiting) {
        retry();
        return;
      }
      if (pending.current) return;
      attempts = 0;
      retryForeground.current = retry;
      check();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("reylumi:foreground", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      retryForeground.current = undefined;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("reylumi:foreground", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [
    checkoutUrl,
    pluginId,
    billingState.salon_id,
    experienceScope,
    refreshMarket,
    router,
    expectedSalonId,
    refreshCardPurchase,
  ]);
  useEffect(() => {
    verifiedRevision.current = accessRevision;
    retryForeground.current?.();
  }, [accessRevision]);
  const item = billingState.catalog.find((item) => item.plugin_id === pluginId);
  if (hasActiveSubscription && pluginId !== "booksms") return null;
  if (hasActiveSubscription)
    return (
      <section aria-label={t("Manage card subscription")}>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy}
          onClick={async () => {
            if (pending.current) return;
            const attempt = generation.current;
            const current = () =>
              alive.current && generation.current === attempt;
            pending.current = true;
            setBusy(true);
            try {
              const result = await manageCardSubscription(pluginId);
              if (current()) {
                if (result.url) openMarketPayment(result.url);
                else
                  setMessage(result.error ?? "Billing portal could not open.");
              }
            } catch {
              if (current()) setMessage("Billing portal could not open.");
            } finally {
              if (current()) {
                pending.current = false;
                setBusy(false);
              }
            }
          }}
        >
          {t("Manage subscription")}
        </button>
        <p role="status"><WorkspaceText text={message} /></p>
      </section>
    );
  if (!item) return null;
  const supported =
    CARD_PLUGINS.some((id) => id === pluginId) &&
    item.fulfillment_ready &&
    item.published;
  const quote = supported
    ? marketQuote(
        item.price_cents,
        automaticTax?.enabled ? 0 : billingState.settings.tax_bps,
        billingState.settings.fee_bps,
        billingState.settings.fixed_fee_cents,
      )
    : null;
  async function buy() {
    if (busy || opened || pending.current || !alive.current) return;
    const attempt = generation.current,
      current = () => alive.current && generation.current === attempt;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const external =
        Boolean(taxReturnPath) || isReylumiIOSClient(navigator.userAgent);
      const result = await startCardCheckout(
        pluginId,
        external,
        taxReturnPath,
        expectedSalonId,
      );
      if (!current()) return;
      if (result.complete) {
        setMessage(result.message ?? "Payment confirmed.");
        if (result.activationHref) {
          router.push(result.activationHref);
          router.refresh();
        }
        refreshMarket();
        return;
      }
      if (result.billingPortalUrl) {
        setCheckoutUrl(result.billingPortalUrl);
        setOpened(true);
        setMessage(result.message ?? "Review your subscription payment.");
        openMarketPayment(result.billingPortalUrl);
        return;
      }
      if (result.checkoutUrl) {
        if (!isMarketCheckoutURL(result.checkoutUrl))
          throw Error("Invalid checkout link.");
        setCheckoutUrl(result.checkoutUrl);
        setOpened(true);
        if (taxReturnPath) openMarketPayment(result.checkoutUrl);
        setMessage(
          external
            ? "Continue in Safari to review the total and complete payment. Return here to check your access."
            : "Continue to secure checkout to review the total and complete payment.",
        );
        return;
      }
      if (external)
        throw Error(
          result.message ?? "Safari checkout is unavailable. Please retry.",
        );
      if (!result.clientSecret || !result.publishableKey)
        throw Error(result.message ?? "Card checkout is unavailable.");
      const { loadStripe } = await import("@stripe/stripe-js/pure");
      if (!current() || !mount.current) return;
      const stripe = await loadStripe(result.publishableKey);
      if (!current() || !mount.current) return;
      if (!stripe) throw Error("Card form could not load.");
      const embedded = await stripe.createEmbeddedCheckoutPage({
        clientSecret: result.clientSecret,
        onComplete: async () => {
          if (!current()) return;
          const done = await refreshCardPurchase(pluginId, expectedSalonId);
          if (current()) {
            setMessage(done.message);
            if (done.activationHref) {
              router.push(done.activationHref);
              router.refresh();
            }
            refreshMarket();
          }
        },
      });
      if (!current() || !mount.current) {
        embedded.destroy();
        return;
      }
      checkout.current = embedded;
      setOpened(true);
      embedded.mount(mount.current);
    } catch (error) {
      if (current())
        setMessage(
          error instanceof Error ? error.message : "Payment could not start.",
        );
    } finally {
      if (current()) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  async function checkPaymentStatus() {
    if (busy || pending.current || !alive.current) return;
    const attempt = generation.current,
      current = () => alive.current && generation.current === attempt;
    retryForeground.current = undefined;
    pending.current = true;
    setBusy(true);
    try {
      const result = await refreshCardPurchase(pluginId, expectedSalonId);
      if (current()) {
        setMessage(result.message);
        if (result.activationHref) {
          router.push(result.activationHref);
          router.refresh();
        }
        refreshMarket();
      }
    } catch (error) {
      if (current())
        setMessage(
          error instanceof Error
            ? error.message
            : "Payment status could not be checked. Please retry.",
        );
    } finally {
      if (current()) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <section aria-label={t("Card payment")} style={{ margin: "16px 0" }}>
      {quote ? (
        <>
          <p>
            <strong>
              {cardMoney(quote.totalCents)} {t("/ month")}
              {automaticTax?.enabled &&
              automaticTax.price_behavior === "exclusive"
                ? ` ${t("+ applicable tax")}`
                : ""}
            </strong>{" "}
            {t("· renews monthly until canceled")}
          </p>
          {automaticTax?.enabled ? (
            <p>
              {t("Price")} {cardMoney(quote.baseCents)} {t("· Fees")}{" "}
              {cardMoney(quote.feeCents)} ·{" "}
              {t(automaticTax.price_behavior === "inclusive"
                ? "Applicable tax is included."
                : "Tax is added based on your location.")}{" "}
              {t("Your final total is shown at checkout before you confirm.")}
            </p>
          ) : (
            quote.taxCents + quote.feeCents > 0 && (
              <p>
                {t("Price")} {cardMoney(quote.baseCents)} {t("· Tax")}{" "}
                {cardMoney(quote.taxCents)} {t("· Fees")} {cardMoney(quote.feeCents)}
              </p>
            )
          )}
        </>
      ) : (
        <p>
          {pluginId === "print-check" && !CHECK_WRITER_PRINTING_AVAILABLE
            ? <WorkspaceText text={CHECK_WRITER_UNAVAILABLE_MESSAGE} />
            : t("Paid purchases are currently unavailable.")}
        </p>
      )}
      <div ref={mount} />
      {!opened && supported && (pluginId !== "print-check" || CHECK_WRITER_PRINTING_AVAILABLE) && (
        <button type="button" className={styles.primary} disabled={busy || !ready} onClick={buy}>
          {t(busy
            ? "Preparing secure payment…"
            : ready
              ? taxReturnPath
                ? "Pay with card"
                : "Buy with card"
              : "Card payments not available yet")}
        </button>
      )}
      <p role="status"><WorkspaceText text={message} /></p>
      {checkoutUrl && (
        <a
          href={checkoutUrl}
          rel="noreferrer"
          className="my-3 inline-flex min-h-11 items-center rounded-lg bg-zinc-950 px-4 text-white"
        >
          {t("Continue to secure checkout")}
        </a>
      )}
      {opened && (
        <button
          type="button"
          className={styles.secondary}
          disabled={busy}
          aria-busy={busy}
          onClick={checkPaymentStatus}
        >
          <ActionFeedback pending={busy} pendingLabel={t("Checking…")}>
            {t("Check payment status")}
          </ActionFeedback>
        </button>
      )}
    </section>
  );
}
