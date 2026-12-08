"use client";

import { getAppLocalHost } from "@/lib/app-local-host";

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
    channel.port1.onmessage = event => { if (event.data?.ok === true && event.data[field] === true) done(); else done(new PortablePreparedSessionError()); };
    try { worker.postMessage(message, [channel.port2]); } catch { done(new PortablePreparedSessionError()); }
  });
}
async function transition(registration: ServiceWorkerRegistration, deadline: number): Promise<void> {
  const previous = registration.active ?? registration.waiting ?? registration.installing;
  if (!knownWorker(previous)) return;
  let current = registration;
  try {
    // Login has no offline shell to update its old controlling worker for it.
    current = await bounded(navigator.serviceWorker.register(previous.scriptURL, { scope: registration.scope, updateViaCache: "none" }), deadline, 4000);
    await bounded(current.update(), deadline, 4000);
  } catch { /* A compatible already-active worker can still acknowledge safely. */ }
  await acknowledge(await activated(current, deadline), deadline);
}
type CachedEntry = { cache?: string; grant?: { kind?: string; viewerId?: unknown; scope?: unknown; generation?: unknown } };
type PreparedMetadata = { entries?: Record<string, CachedEntry>; identity?: string; portableIdentity?: string; revisions?: Record<string, unknown> };
const portableEntry = (path: string, row: CachedEntry) => row.grant?.kind === "portable" || portablePath(path);
const identity = (row: CachedEntry) => row.grant ? JSON.stringify([row.grant.viewerId, row.grant.scope, row.grant.generation]) : null;
async function clearLegacyPreparedDocuments(): Promise<void> {
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  for (const realm of ["pos", "web"]) {
    const prefix = `reylumi-offline-${realm}-v1-`, name = prefix + "index";
    if (!names.includes(name)) continue;
    const cache = await caches.open(name), key = new URL("/__experience-offline__/" + realm, location.origin).href, response = await cache.match(key);
    if (!response) continue;
    const meta = await response.json() as PreparedMetadata;
    if (!meta || !meta.entries || typeof meta.entries !== "object" || Array.isArray(meta.entries)) throw new PortablePreparedSessionError();
    const rows = Object.entries(meta.entries), removed = rows.filter(([path, row]) => portableEntry(path, row));
    if (!removed.length && !meta.portableIdentity && !meta.revisions?.portable) continue;
    const retained = rows.filter(([path, row]) => !portableEntry(path, row)), entries = Object.fromEntries(retained), revisions = { ...meta.revisions };
    delete revisions.portable; delete meta.portableIdentity;
    if (removed.some(([, row]) => identity(row) === meta.identity) && !retained.some(([, row]) => identity(row) === meta.identity)) delete meta.identity;
    await cache.put(key, Response.json({ ...meta, revisions, entries }));
    const retainedCaches = new Set(retained.map(([, row]) => row.cache));
    for (const [, row] of removed) if (row.cache?.startsWith(prefix + "page-") && !retainedCaches.has(row.cache)) await caches.delete(row.cache);
  }
  await caches.delete("kingpos-portable-shell-v1");
}
let resetting: Promise<void> | null = null;
/** Clear prepared HTML before enrolling a different Portable authority; drafts and Owner data stay intact. */
export function resetPortablePreparedSession(): Promise<void> {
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
  if (getAppLocalHost().isNative || !("serviceWorker" in navigator)) return;
  const deadline = Date.now() + TOTAL_WAIT;
  try {
    const registrations = await bounded(navigator.serviceWorker.getRegistrations(), deadline, 3000);
    const workers = registrations.map(registration => registration.active).filter(knownWorker);
    await Promise.all(workers.map(worker => acknowledge(worker, deadline, { kind: "portable-session-resume", scope, generation }, "portableSessionResume", 8500)));
  } catch { throw new PortablePreparedSessionError(); }
}
