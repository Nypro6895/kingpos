const bookingPath = /^\/book\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;
const bookingQuery = new Set(["serviceId", "staffId", "date", "startAt", "inspiration", "lookId", "source"]);

// Public booking navigation only. Never forward account, redirect or capability tokens.
export function bookingAppPath(value: string): string | null {
  if (value.length > 4096 || /[\u0000-\u0020\\]/.test(value)) return null;
  let url: URL;
  try { url = new URL(value, "https://reylumi.com"); } catch { return null; }
  if (url.protocol !== "https:" || !["reylumi.com", "www.reylumi.com"].includes(url.hostname) ||
      url.username || url.password || url.port || url.hash) return null;
  const match = bookingPath.exec(url.pathname);
  if (!match) return null;
  const query = new URLSearchParams();
  for (const [key, item] of url.searchParams) {
    if (!bookingQuery.has(key)) continue;
    if (query.has(key) || item.length > 256 || /[\u0000-\u001f\u007f]/.test(item)) return null;
    query.set(key, item);
  }
  return `/book/${match[1].toLowerCase()}${query.size ? `?${query}` : ""}`;
}

export function bookingAppLinks(value: string) {
  const path = bookingAppPath(value);
  if (!path) return null;
  const browser = new URL(path, "https://reylumi.com");
  browser.searchParams.set("openIn", "browser");
  return {
    ios: `reylumi-booking://${path.slice(1)}`,
    android: `intent://${path.slice(1)}#Intent;scheme=reylumi-booking;package=com.reylumi.android;S.browser_fallback_url=${encodeURIComponent(browser.href)};end`,
    browser: browser.href,
  };
}

export function bookingLinkPlatform(userAgent: string, standalone = false, maxTouchPoints = 0): "ios" | "android" | null {
  if (standalone || /Reylumi(?:IOS|Android)\//.test(userAgent)) return null;
  if (/Android/i.test(userAgent)) return "android";
  // iPadOS Safari can identify as Macintosh when requesting desktop sites.
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)) return "ios";
  return null;
}
