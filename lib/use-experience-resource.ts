"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  experienceResourceCache,
  ExperienceResourceInvalidatedError,
  getExperienceResourceIdentity,
  type ExperienceResourceFetcher,
} from "@/lib/experience-resource-cache";
import { EXPERIENCE_OFFLINE_AUTHORIZATION_EVENT, isExperienceSnapshotContextAuthorized, readExperienceSnapshot, writeExperienceSnapshot, redactStaffContactSnapshots } from "./experience-persistent-cache";
import { subscribeExperienceNativeReadModel } from "./experience-native-readmodels";
import { canAutomaticallyRefreshRead, subscribeReadRefresh } from "./read-refresh-scheduler";
import { STAFF_CONTACTS_WITHDRAWN_EVENT, STAFF_CONTACTS_VERIFIED_EVENT, isStaffContactResource, staffCustomerContactsWithdrawn, withoutStaffCustomerContacts } from "./staff-customer-contact-privacy";

export type UseExperienceResourceOptions<T> = {
  scope: string;
  key: string;
  tags?: readonly string[];
  initialData: T;
  initialUpdatedAt?: number;
  initialEtag?: string;
  freshForMs?: number;
  retainForMs?: number;
  enabled?: boolean;
  fetcher: ExperienceResourceFetcher<T>;
  persistence?: { domain: string; params?: unknown; retainForMs?: number; endpoint?: string };
};

/** Warm reads render immediately; current authorization is still checked by every refresh. */
export function useExperienceResource<T>(options: UseExperienceResourceOptions<T>) {
  const { scope, key, initialData, initialUpdatedAt, initialEtag, freshForMs, retainForMs, fetcher, enabled = true } = options;
  const identity = getExperienceResourceIdentity({ scope, key });
  const context = useMemo(() => ({ scope, key }), [scope, key]);
  const tagKey = JSON.stringify(options.tags ?? []);
  const tags = useMemo<readonly string[]>(() => JSON.parse(tagKey), [tagKey]);
  const policy = useMemo(() => ({ tags, freshForMs, retainForMs }), [tags, freshForMs, retainForMs]);
  const persistenceKey = JSON.stringify(options.persistence ?? null);
  const persistence = useMemo<UseExperienceResourceOptions<T>["persistence"]>(() => JSON.parse(persistenceKey), [persistenceKey]);
  const initial = useMemo(() => ({ identity, data: initialData, updatedAt: initialUpdatedAt ?? Date.now() }), [identity, initialData, initialUpdatedAt]);
  const seedTimestamp = initial.updatedAt;
  const fetcherRef = useRef(fetcher);
  useEffect(() => { fetcherRef.current = fetcher; }, [fetcher]);
  const subscribe = useCallback((listener: () => void) => experienceResourceCache.subscribe(context, listener), [context]);
  useSyncExternalStore(subscribe, experienceResourceCache.getRevision, () => 0);
  const [requestState, setRequestState] = useState<{ identity: string; refreshing: boolean; error: unknown; data?: T; updatedAt?: number; discardInitial?: boolean }>({ identity, refreshing: false, error: undefined });
  const available = typeof window === "undefined" || experienceResourceCache.isAvailable(context);
  const snapshot = experienceResourceCache.get<T>(context);
  // Do not carry a former account's local state into the first render of a new scope.
  const request = requestState.identity === identity ? requestState : undefined;
  const snapshotWins = snapshot && snapshot.updatedAt >= (request?.updatedAt ?? 0) && (request?.discardInitial || snapshot.updatedAt >= seedTimestamp);
  const requestWins = request?.data !== undefined && (request.discardInitial || (request.updatedAt ?? 0) >= seedTimestamp);
  const rawData = available ? (snapshotWins ? snapshot.data : requestWins ? request.data : request?.discardInitial ? undefined : initialData) : undefined;
  const staffContacts = Boolean(options.persistence && isStaffContactResource(options.persistence.domain));
  const data = staffContacts && staffCustomerContactsWithdrawn(scope) ? withoutStaffCustomerContacts(rawData) : rawData;

  const refresh = useCallback(async () => {
    if (!enabled || !experienceResourceCache.isAvailable(context)) return undefined;
    setRequestState(previous => ({ ...(previous.identity === identity ? previous : {}), identity, refreshing: true, error: undefined }));
    try {
      const result = await experienceResourceCache.load(context, fetcherRef.current, { ...policy, force: true });
      setRequestState(previous => previous.identity === identity ? { identity, refreshing: false, error: undefined, data: result, updatedAt: Date.now(), discardInitial: previous.discardInitial } : previous);
      return result;
    } catch (error) {
      setRequestState(previous => previous.identity === identity ? { ...previous, refreshing: false, error: error instanceof ExperienceResourceInvalidatedError ? undefined : error } : previous);
      return undefined;
    }
  }, [enabled, context, identity, policy]);

  // Focus, visibility and Activity reveal often arrive in the same frame.
  // Automatic reads respect freshness; explicit refresh still forces a read.
  const ensureFresh = useCallback(async () => {
    if (!enabled || !canAutomaticallyRefreshRead() || !experienceResourceCache.isAvailable(context)) return;
    if (experienceResourceCache.get<T>(context)?.fresh) return;
    setRequestState(previous => ({ ...(previous.identity === identity ? previous : {}), identity, refreshing: true, error: undefined }));
    try {
      const result = await experienceResourceCache.load(context, fetcherRef.current, policy);
      setRequestState(previous => previous.identity === identity ? { ...previous, refreshing: false, error: undefined, data: result,
        updatedAt: experienceResourceCache.get<T>(context)?.updatedAt ?? Date.now() } : previous);
    } catch (error) {
      setRequestState(previous => previous.identity === identity
        ? { ...previous, refreshing: false, error: error instanceof ExperienceResourceInvalidatedError ? undefined : error }
        : previous);
    }
  }, [enabled, context, identity, policy]);

  useEffect(() => {
    if (!staffContacts) return;
    const withdraw = (event: Event) => {
      if ((event as CustomEvent<{scope?: string}>).detail?.scope !== scope) return;
      void redactStaffContactSnapshots(scope);
      const current = experienceResourceCache.get<T>(context);
      experienceResourceCache.forget(context);
      const safe = withoutStaffCustomerContacts(current?.data ?? data ?? initialData);
      experienceResourceCache.seed(context, safe, policy, Date.now());
      setRequestState({ identity, refreshing: false, error: undefined, data: safe, updatedAt: Date.now() });
    };
    const verified = (event: Event) => { if ((event as CustomEvent<{scope?: string}>).detail?.scope === scope) void refresh(); };
    window.addEventListener(STAFF_CONTACTS_WITHDRAWN_EVENT, withdraw);
    window.addEventListener(STAFF_CONTACTS_VERIFIED_EVENT, verified);
    return () => { window.removeEventListener(STAFF_CONTACTS_WITHDRAWN_EVENT, withdraw); window.removeEventListener(STAFF_CONTACTS_VERIFIED_EVENT, verified); };
  }, [staffContacts, scope, context, identity, policy, refresh, data, initialData]);

  useEffect(() => {
    experienceResourceCache.seed(context, initialData, policy, seedTimestamp, initialEtag);
  }, [context, initialData, initialEtag, policy, seedTimestamp]);

  useEffect(() => {
    if (!persistence) return;
    let active = true, restored = false, restoring = false, newest = 0;
    const savedContext = { scope, domain: persistence.domain, params: persistence.params };
    const save = () => {
      if (!active || !restored || !isExperienceSnapshotContextAuthorized(savedContext)) return;
      const current = experienceResourceCache.get<T>(context);
      if (current && current.updatedAt >= newest) { newest = current.updatedAt; void writeExperienceSnapshot({ ...savedContext, data: current.data, updatedAt: current.updatedAt, revision: current.etag, retainForMs: persistence.retainForMs }); }
    };
    const restore = async () => {
      if (!active || restoring || !isExperienceSnapshotContextAuthorized(savedContext)) return;
      restoring = true;
      const saved = await readExperienceSnapshot<T>(savedContext);
      if (!active || !isExperienceSnapshotContextAuthorized(savedContext)) { restoring = false; return; }
      if (saved) {
        newest = saved.updatedAt;
        const current = experienceResourceCache.get<T>(context);
        if (saved.updatedAt > Math.max(seedTimestamp, current?.updatedAt ?? 0)) {
          experienceResourceCache.seed(context, saved.data, policy, saved.updatedAt, saved.revision);
          setRequestState(previous => previous.identity === identity ? { ...previous, data: saved.data, updatedAt: saved.updatedAt } : previous);
        }
      }
      restoring = false; restored = true; save();
    };
    const authorized = () => { if (!isExperienceSnapshotContextAuthorized(savedContext)) { restored = false; newest = 0; } else void restore(); };
    const unsubscribe = experienceResourceCache.subscribe(context, event => { if (event === "updated") save(); });
    window.addEventListener(EXPERIENCE_OFFLINE_AUTHORIZATION_EVENT, authorized); void restore();
    return () => { active = false; unsubscribe(); window.removeEventListener(EXPERIENCE_OFFLINE_AUTHORIZATION_EVENT, authorized); };
  }, [context, identity, persistence, policy, scope, seedTimestamp]);

  useEffect(() => {
    if (!enabled || !persistence?.endpoint) return;
    return subscribeExperienceNativeReadModel({ scope, key: identity, endpoint: persistence.endpoint, onSnapshot: (snapshot, receivedAt) => {
      if (!isExperienceSnapshotContextAuthorized({ scope, domain: persistence.domain, params: persistence.params })) return;
      const current = experienceResourceCache.get<T>(context)?.data as { updatedAt?: string } | undefined;
      if (current?.updatedAt && Date.parse(current.updatedAt) > Date.parse(snapshot.updatedAt)) return;
      const seeded = !experienceResourceCache.isLoading(context) && experienceResourceCache.seed(context, snapshot as T, policy, receivedAt, `"${snapshot.revision}"`);
      // A newer foreground GET keeps its request identity and can still win.
      // While it is pending, the earlier native full read can replace older
      // initial markup without cancelling that current authorized request.
      if (!seeded && experienceResourceCache.isAvailable(context)) setRequestState(previous => {
        if (previous.identity !== identity || (previous.updatedAt ?? seedTimestamp) >= receivedAt) return previous;
        const existing = previous.data as { updatedAt?: string } | undefined;
        if (existing?.updatedAt && Date.parse(existing.updatedAt) > Date.parse(snapshot.updatedAt)) return previous;
        return { ...previous, data: snapshot as T, updatedAt: receivedAt };
      });
    } });
  }, [context, enabled, identity, persistence, policy, scope, seedTimestamp]);

  useEffect(() => {
    if (!enabled || !available || !experienceResourceCache.isAvailable(context)) return;
    const current = experienceResourceCache.get<T>(context);
    if (!current?.fresh) void ensureFresh();
  }, [available, context, enabled, ensureFresh]);

  useEffect(() => experienceResourceCache.subscribe(context, event => {
    if (event === "updated") {
      const next = experienceResourceCache.get<T>(context);
      if (next) setRequestState(previous => previous.identity === identity
        ? { ...previous, data: next.data, updatedAt: next.updatedAt } : previous);
    }
    if (event === "reset") {
      setRequestState(previous => previous.identity === identity ? { identity, refreshing: false, error: undefined, discardInitial: true } : previous);
    }
    if ((event === "invalidated" || event === "availability") && enabled && experienceResourceCache.isAvailable(context)) {
      if (!experienceResourceCache.get<T>(context)?.fresh) void ensureFresh();
    }
  }), [context, enabled, identity, ensureFresh]);

  useEffect(() => {
    if (!enabled) return;
    const check = () => {
      if (!experienceResourceCache.isAvailable(context)) return;
      if (!experienceResourceCache.get<T>(context)?.fresh) void ensureFresh();
    };
    return subscribeReadRefresh(check);
  }, [context, enabled, ensureFresh]);

  return { data, available, refreshing: available && (request?.refreshing ?? false), error: available ? request?.error : undefined, refresh, ensureFresh };
}
