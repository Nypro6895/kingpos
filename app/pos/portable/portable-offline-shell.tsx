"use client";
import { desktopDevice } from "@/lib/portable-device-storage";
import { lockExperienceOffline, prepareExperienceOfflinePath } from "@/lib/experience-offline-client";
import { registerPortableOfflineAdmission } from "@/lib/portable-offline-admission";
import { useEffect, useRef } from "react";
import { usePortableWorkspaceState } from "./portable-workspace-state";
import { resumePortablePreparedSession } from "@/lib/portable-session-cache";
import { readPortableSessionDenial, portableSessionDenialKey, PORTABLE_SESSION_DENIED, type PortableSessionDenied } from "@/lib/portable-session-denial";

export function PortableOfflineShell() {
  const workspace = usePortableWorkspaceState();
  const admissionScope = workspace?.scope;
  const generation = workspace?.enrollmentGeneration;
  const admissionState = useRef<{ scope: string; generation?: string; revoked: boolean } | null>(null);
  useEffect(() => {
    if (!admissionScope||readPortableSessionDenial(admissionScope,generation)!=="clear") return;
    if (admissionState.current?.scope !== admissionScope||admissionState.current?.generation!==generation) admissionState.current = { scope: admissionScope, generation, revoked: false };
    if (admissionState.current.revoked) return;
    const release = registerPortableOfflineAdmission();
    // Online logout can leave the old shell mounted until server navigation.
    // Activity reveal must not re-admit that revoked shell in the meantime.
    const revoke = () => { admissionState.current = { scope: admissionScope, generation, revoked: true }; release(); };
    const denied=(event:Event)=>{
      if(event.type==="storage"){if((event as StorageEvent).key!==portableSessionDenialKey(admissionScope,generation)||readPortableSessionDenial(admissionScope,generation)!=="denied")return;}
      else{const detail=(event as CustomEvent<PortableSessionDenied>).detail;if(detail?.scope!==admissionScope||detail.generation!==generation)return;}
      revoke();
    };
    window.addEventListener("kingpos:portable-lock", revoke);
    window.addEventListener(PORTABLE_SESSION_DENIED,denied);window.addEventListener("storage",denied);
    return () => { window.removeEventListener("kingpos:portable-lock", revoke);window.removeEventListener(PORTABLE_SESSION_DENIED,denied);window.removeEventListener("storage",denied); release(); };
  }, [admissionScope,generation]);
  const scope = workspace?.offlineEnabled ? workspace.scope : undefined;
  useEffect(() => {
    if (!scope||readPortableSessionDenial(scope,generation)!=="clear") return;
    if (admissionState.current?.scope === scope && admissionState.current.revoked) return;
    const native = desktopDevice()?.offline;
    let active = true, running = false;
    const prepare = async () => {
      if (!navigator.onLine || !active || running || document.visibilityState !== "visible"||readPortableSessionDenial(scope,generation)!=="clear") return;
      running = true;
      try {
        if (native) {
          await native.prepare(scope, performance.getEntriesByType("resource").map(entry => entry.name));
          return;
        }
        if (!generation) return;
        await resumePortablePreparedSession(scope, generation);
        if (!active) return;
        await prepareExperienceOfflinePath(location.pathname + location.search, { scope });
      } catch { /* Local commands still work if shell caching is unavailable. */ }
      finally { running = false; }
    };
    const lock = () => {
      active = false;
      native?.lock();
      lockExperienceOffline();
    };
    const denied=(event:Event)=>{
      if(event.type==="storage"){if((event as StorageEvent).key!==portableSessionDenialKey(scope,generation)||readPortableSessionDenial(scope,generation)!=="denied")return;}
      else{const detail=(event as CustomEvent<PortableSessionDenied>).detail;if(detail?.scope!==scope||detail.generation!==generation)return;}
      active=false;
    };
    const timer = setTimeout(() => { void prepare(); }, 3000);
    const retry = setInterval(() => { void prepare(); }, 60000);
    window.addEventListener("online", prepare);
    window.addEventListener("kingpos:portable-lock", lock);
    window.addEventListener(PORTABLE_SESSION_DENIED,denied);window.addEventListener("storage",denied);
    return () => { active = false; clearTimeout(timer); clearInterval(retry); window.removeEventListener("online", prepare); window.removeEventListener("kingpos:portable-lock", lock);window.removeEventListener(PORTABLE_SESSION_DENIED,denied);window.removeEventListener("storage",denied); };
  }, [scope,generation]);
  return scope ? <span hidden data-experience-offline-scope={scope} /> : null;
}
