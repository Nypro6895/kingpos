"use client";

import { getAppLocalHost } from "@/lib/app-local-host";
import { desktopDevice } from "@/lib/portable-device-storage";

export const PORTABLE_CACHE_RELOAD_MESSAGE = "Reload this POS or customer screen to finish updating before signing in. No new session was started.";
class PortablePreparedSessionError extends Error {
  readonly requiresReload = true;
  constructor() { super(PORTABLE_CACHE_RELOAD_MESSAGE); this.name = "PortablePreparedSessionError"; }
}
const TOTAL_WAIT = 10000;
const portablePath = (value: string) => /^\/pos\/portable(?:[/?]|$)/.test(value);
function knownWorker(worker?: ServiceWorker | null): worker is ServiceWorker {
  if (!worker) return false;
  try { const url = new URL(worker.scriptURL); return url.origin === location.origin && ["/portable-sw.js", "/experience-sw.js"].includes(url.pathname); } catch { return false; }
}
function bounded<T>(value: Promise<T>, deadline: number, cap = TOTAL_WAIT): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new PortablePreparedSessionError()), Math.max(1, Math.min(cap, deadline - Date.now())));
    value.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
function activated(registration: ServiceWorkerRegistration, deadline: number): Promise<ServiceWorker> {
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!knownWorker(worker)) return Promise.reject(new PortablePreparedSessionError());
  if (worker.state === "activated") return Promise.resolve(worker);
  return new Promise<ServiceWorker>((resolve, reject) => {
    const finish = (error?: Error) => { clearTimeout(timer); worker.removeEventListener("statechange", changed); if (error) reject(error); else resolve(registration.active ?? worker); };
    const changed = () => { if (worker.state === "activated") finish(); else if (worker.state === "redundant") finish(new PortablePreparedSessionError()); };
    const timer = setTimeout(() => finish(new PortablePreparedSessionError()), Math.max(1, Math.min(5000, deadline - Date.now())));
    worker.addEventListener("statechange", changed); changed();
  });
}
function acknowledge(worker: ServiceWorker, deadline: number, message: object = { kind: "portable-session-transition" }, field = "portableSessionTransition", timeout = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const done = (error?: Error) => { clearTimeout(timer); channel.port1.close(); channel.port2.close(); if (error) reject(error); else resolve(); };
    const timer = setTimeout(() => done(new PortablePreparedSessionError()), Math.max(1, Math.min(timeout, deadline - Date.now())));
    channel.port1.onmessage = event => { if (event.data?.ok === true && event.data[field] === true && event.data.denialProtocol === 1) done(); else done(new PortablePreparedSessionError()); };
    try { worker.postMessage(message, [channel.port2]); } catch { done(new PortablePreparedSessionError()); }
  });
}
async function currentWorker(registration: ServiceWorkerRegistration, deadline: number): Promise<ServiceWorker | null> {
  const previous = registration.active ?? registration.waiting ?? registration.installing;
  if (!knownWorker(previous)) return null;
  let current = registration;
  try {
    // Login has no offline shell to update its old controlling worker for it.
    current = await bounded(navigator.serviceWorker.register(previous.scriptURL, { scope: registration.scope, updateViaCache: "none" }), deadline, 4000);
    await bounded(current.update(), deadline, 4000);
  } catch { /* A compatible already-active worker can still acknowledge safely. */ }
  return activated(current, deadline);
}
async function transition(registration: ServiceWorkerRegistration, deadline: number): Promise<void> {
  const worker = await currentWorker(registration, deadline);
  if (worker) await acknowledge(worker, deadline);
}
type PortableBinding = { scope: string; generation: string };
type CachedEntry = { cache?: string; portableSession?: PortableBinding; grant?: { kind?: string; viewerId?: unknown; scope?: unknown; generation?: unknown } };
type PreparedMetadata = { entries?: Record<string, CachedEntry>; identity?: string; portableIdentity?: string; revisions?: Record<string, unknown>; portableAccepted?: PortableBinding; portableRevoked?: Record<string, boolean> };
const portableEntry = (path: string, row: CachedEntry) => row.grant?.kind === "portable" || portablePath(path);
const identity = (row: CachedEntry) => row.grant ? JSON.stringify([row.grant.viewerId, row.grant.scope, row.grant.generation]) : null;
const sameBinding = (left: PortableBinding | undefined, right: PortableBinding) => left?.scope === right.scope && left.generation === right.generation;
const htmlAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function legacyEnrollmentInHtml(html: string, binding: PortableBinding): boolean {
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const editors = markup.match(/<[^>]*\bdata-portable-session-editor(?:\s|=|>)[^>]*>/g) ?? [];
  if (editors.some(tag => tag.includes('data-portable-session-scope="' + htmlAttribute(binding.scope) + '"') && tag.includes('data-portable-session-generation="' + htmlAttribute(binding.generation) + '"'))) return true;
  // Pre33ab pages carry the same exact props in JSON-encoded Flight records.
  // Read only literal push data; never evaluate cached JavaScript.
  let flight = "";
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const literal = script[1].trim().match(/^self\.__next_f\.push\((\[[\s\S]*\])\);?$/);
    if (!literal) continue;
    try { const chunk = JSON.parse(literal[1]); if (chunk[0] === 1 && typeof chunk[1] === "string") flight += chunk[1]; } catch { /* Unrecognized script is not enrollment proof. */ }
  }
  for (const line of flight.split("\n")) {
    const record = line.match(/^[\da-f]+:(.*)$/i); if (!record) continue;
    try {
      const stack: unknown[] = [JSON.parse(record[1])]; let inspected = 0;
      while (stack.length && inspected++ < 100000) {
        const value = stack.pop(); if (!value || typeof value !== "object") continue;
        if (!Array.isArray(value) && (value as { scope?: unknown }).scope === binding.scope && (value as { enrollmentGeneration?: unknown }).enrollmentGeneration === binding.generation) return true;
        stack.push(...Object.values(value));
      }
    } catch { /* A partial/non-JSON Flight record is not enrollment proof. */ }
  }
  return false;
}
/** Old33ab workers cannot understand tombstones. Remove only an immutable
 * legacy page container whose SSR editor proves the exact revoked enrollment.
 * Do not rewrite its shared index: another tab may be admitting the next ID. */
async function retireLegacyEnrollmentHtml(binding: PortableBinding): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  for (const realm of ["pos", "web"]) {
    const prefix = `reylumi-offline-${realm}-v1-`, indexName = prefix + "index";
    if (!names.includes(indexName)) continue;
    const index = await caches.open(indexName), response = await index.match(new URL("/__experience-offline__/" + realm, location.origin).href);
    const meta = await response?.json() as PreparedMetadata | undefined;
    for (const [path, row] of Object.entries(meta?.entries ?? {})) {
      if (!portableEntry(path, row) || row.portableSession || row.grant?.scope !== binding.scope || !row.cache?.startsWith(prefix + "page-") || !names.includes(row.cache)) continue;
      const page = await caches.open(row.cache), cached = await page.match(new URL(path, location.origin).href);
      if (!cached) continue;
      if (!legacyEnrollmentInHtml(await cached.text(), binding)) continue;
      // Prepared page containers are UUID-named and contain one document.
      // Refuse to delete a repurposed/shared container.
      const keys = await page.keys();
      if (keys.length === 1 && keys[0].url === new URL(path, location.origin).href) await caches.delete(row.cache);
    }
  }
}
async function clearLegacyPreparedDocuments(binding?: PortableBinding): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  for (const realm of ["pos", "web"]) {
    const prefix = `reylumi-offline-${realm}-v1-`, name = prefix + "index";
    if (!names.includes(name)) continue;
    const cache = await caches.open(name), key = new URL("/__experience-offline__/" + realm, location.origin).href, response = await cache.match(key);
    if (!response) continue;
    const meta = await response.json() as PreparedMetadata;
    if (!meta || !meta.entries || typeof meta.entries !== "object" || Array.isArray(meta.entries)) throw new PortablePreparedSessionError();
    const rows = Object.entries(meta.entries), newerSameId = binding && meta.portableAccepted?.scope === binding.scope && !sameBinding(meta.portableAccepted, binding);
    const remove = (path: string, row: CachedEntry) => portableEntry(path, row) && (!binding || sameBinding(row.portableSession, binding) || !row.portableSession && !newerSameId && row.grant?.scope === binding.scope);
    const removed = rows.filter(([path, row]) => remove(path, row));
    if (!binding && !removed.length && !meta.portableIdentity && !meta.revisions?.portable && !meta.portableAccepted) continue;
    const retained = rows.filter(([path, row]) => !remove(path, row)), entries = Object.fromEntries(retained), revisions = { ...meta.revisions };
    if (!retained.some(([path, row]) => portableEntry(path, row))) { delete revisions.portable; delete meta.portableIdentity; }
    if (!binding || sameBinding(meta.portableAccepted, binding)) delete meta.portableAccepted;
    if (binding) meta.portableRevoked = { ...meta.portableRevoked, [JSON.stringify([binding.scope, binding.generation])]: true };
    if (removed.some(([, row]) => identity(row) === meta.identity) && !retained.some(([, row]) => identity(row) === meta.identity)) delete meta.identity;
    await cache.put(key, Response.json({ ...meta, revisions, entries }));
    const retainedCaches = new Set(retained.map(([, row]) => row.cache));
    for (const [, row] of removed) if (row.cache?.startsWith(prefix + "page-") && !retainedCaches.has(row.cache)) await caches.delete(row.cache);
  }
  if (!binding) await caches.delete("kingpos-portable-shell-v1");
}
/** Persist a confirmed loss for exactly this ID enrollment; newer sessions and drafts stay intact. */
export async function revokePortablePreparedSession(scope: string, enrollmentGeneration: string): Promise<void> {
  if (getAppLocalHost().isNative || desktopDevice()?.session) return;
  if (!scope || scope.length > 8192 || !enrollmentGeneration || enrollmentGeneration.length > 128) throw new PortablePreparedSessionError();
  const binding = { scope, generation: enrollmentGeneration }, deadline = Date.now() + TOTAL_WAIT;
  try {
    await bounded(retireLegacyEnrollmentHtml(binding), deadline);
    if ("serviceWorker" in navigator) {
      const registrations = await bounded(navigator.serviceWorker.getRegistrations(), deadline, 3000);
      const known = registrations.filter(registration => knownWorker(registration.active ?? registration.waiting ?? registration.installing));
      const controller = navigator.serviceWorker.controller;
      if (controller && (!knownWorker(controller) || !known.some(registration => [registration.active, registration.waiting, registration.installing].some(worker => worker?.scriptURL === controller.scriptURL)))) throw new PortablePreparedSessionError();
      await Promise.all(known.map(async registration => {
        const worker = await currentWorker(registration, deadline);
        if (worker) await acknowledge(worker, deadline, { kind: "portable-session-revoke", ...binding }, "portableSessionRevoke");
      }));
      // A controlling worker owns the index commit queue. Direct CacheStorage
      // writes here could otherwise overwrite a simultaneous new G2 admission.
      if (known.length) return;
    }
    await bounded(clearLegacyPreparedDocuments(binding), deadline);
  } catch {
    await bounded(retireLegacyEnrollmentHtml(binding), deadline).catch(() => {});
    throw new PortablePreparedSessionError();
  }
}
let resetting: Promise<void> | null = null;
/** Clear prepared HTML before enrolling a different Portable authority, or once
 * before PIN entry in a fresh browser document. Open DOM, drafts, Owner data and
 * native/Windows durable stores stay intact; this creates no idle/expiry timer.
 * An old controlling worker cannot gain the new policy until an online update.
 */
export function resetPortablePreparedSession(): Promise<void> {
  if (desktopDevice()?.session) return Promise.resolve();
  if (resetting) return resetting;
  const deadline = Date.now() + TOTAL_WAIT;
  const operation = (async () => {
    try {
      // The app-local host has its own native vault/admission lifecycle.
      if (!getAppLocalHost().isNative && "serviceWorker" in navigator) {
        const controller = navigator.serviceWorker.controller;
        const registrations = await bounded(navigator.serviceWorker.getRegistrations(), deadline, 3000);
        const known = registrations.filter(registration => knownWorker(registration.active ?? registration.waiting ?? registration.installing));
        if (controller && (!knownWorker(controller) || !known.some(registration => [registration.active, registration.waiting, registration.installing].some(worker => worker?.scriptURL === controller.scriptURL)))) throw new PortablePreparedSessionError();
        await Promise.all(known.map(registration => transition(registration, deadline)));
      }
      await bounded(clearLegacyPreparedDocuments(), deadline);
    } catch { throw new PortablePreparedSessionError(); }
  })();
  resetting = operation.finally(() => { resetting = null; });
  return resetting;
}

/** Resume offline HTML preparation only after the currently signed-in ID generation is confirmed. */
export async function resumePortablePreparedSession(scope: string, generation: string): Promise<void> {
  if (getAppLocalHost().isNative || desktopDevice()?.session || !("serviceWorker" in navigator)) return;
  const deadline = Date.now() + TOTAL_WAIT;
  try {
    const registrations = await bounded(navigator.serviceWorker.getRegistrations(), deadline, 3000);
    await Promise.all(registrations.map(async registration => {
      const worker = await currentWorker(registration, deadline);
      if (worker) await acknowledge(worker, deadline, { kind: "portable-session-resume", scope, generation, denialProtocol: 1 }, "portableSessionResume", 8500);
    }));
  } catch { throw new PortablePreparedSessionError(); }
}
