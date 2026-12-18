'use client';

import {isReylumiIOSClient} from './ios-client';
import {bookingCheckoutUrl} from './booking-checkout-url';

function nativePaymentBridge() {
  const native = window as unknown as {__reylumiNativePayments?: number; webkit?: {messageHandlers?: {reylumi?: {postMessage(message: unknown): void}}}};
  return native.__reylumiNativePayments === 1 ? native.webkit?.messageHandlers?.reylumi : undefined;
}

/** Hosted WKWebView cancels scripted external navigations. Keep the same
 * Checkout session in the receipt UI for an explicit tap if Safari did not open. */
export function openBookingPayment(value: string) {
  const url = bookingCheckoutUrl(value);
  if (!url) throw new Error('The secure payment link is invalid. Please try again.');
  if (!isReylumiIOSClient(navigator.userAgent)) {
    window.location.assign(url);
    return 'browser';
  }
  try { nativePaymentBridge()?.postMessage({action: 'open-payment', url}); }
  catch { /* The receipt offers the same validated link without resubmitting. */ }
  return 'native';
}

/** Only Stripe's hosted pages may leave the native app through the payment bridge. */
export function openMarketPayment(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['checkout.stripe.com', 'billing.stripe.com', 'connect.stripe.com'].includes(url.hostname)) {
    throw new Error('The secure payment link is invalid. Please try again.');
  }
  if (isReylumiIOSClient(navigator.userAgent)) {
    const bridge = nativePaymentBridge();
    if (!bridge) {
      window.alert('Please update Reylumi to open subscription management and Stripe setup in Safari.');
      return false;
    }
    // Connect OAuth binds state to a browser cookie. Start it from the website
    // in the external browser, so a WKWebView cookie is never assumed shared.
    if (url.hostname === 'connect.stripe.com') bridge.postMessage({action: 'open-market-website'});
    else bridge.postMessage({action: 'open-payment', url: url.href});
  } else {
    window.location.assign(url.href);
  }
  return true;
}
