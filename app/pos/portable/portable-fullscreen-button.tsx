"use client";

import { useWorkspaceTranslation } from "@/components/workspace-language";
import { useCallback, useEffect, useState } from "react";
import { desktopDevice } from "@/lib/portable-device-storage";
import { browserFullscreenSupported } from "@/lib/portable-fullscreen";

function FullscreenIcon({ active }: { active: boolean }) {
  return (
    <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
      <path
        d={active ? "M4 8h4V4m8 0v4h4M4 16h4v4m8 0v-4h4" : "M8 4H4v4m12-4h4v4M8 20H4v-4m16 0v4h-4"}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

export function PortableFullscreenButton({ cornerExit = false, settingRow = false }: { cornerExit?: boolean; settingRow?: boolean }) {
  const __vt = useWorkspaceTranslation();

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isSupported, setIsSupported] = useState(false);

  useEffect(() => {
    const native = desktopDevice()?.windowControls;
    const unsubscribe = native?.onFullscreen(setIsFullscreen);
    function handleFullscreenChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }

    const readyTimer = window.setTimeout(() => {
      setIsSupported(Boolean(native || browserFullscreenSupported()));
      if (native) void native.fullscreen().then(setIsFullscreen).catch(() => undefined); else handleFullscreenChange();
    }, 0);

    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () => {
      window.clearTimeout(readyTimer);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      unsubscribe?.();
    };
  }, []);

  const enterFullscreen = useCallback(() => {
    const native = desktopDevice()?.windowControls;
    if (native) { void native.fullscreen(true).then(setIsFullscreen).catch(() => undefined); return; }
    const target =
      document.querySelector<HTMLElement>("[data-portable-pos-shell]") ??
      document.documentElement;

    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }

    if (!browserFullscreenSupported()) return;
    void target.requestFullscreen?.().catch(() => undefined);
  }, []);

  if (!isSupported || (cornerExit && !isFullscreen)) {
    return null;
  }

  const button = (
    <button
      aria-label={__vt(isFullscreen ? "Exit full view" : "Enter full view")}
      aria-pressed={isFullscreen}
      className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-zinc-600 transition hover:bg-zinc-100 active:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-emerald-700"
      data-portable-fullscreen-button
      onClick={enterFullscreen}
      title={__vt(isFullscreen ? "Exit full view" : "Full view")}
      type="button"
    >
      <FullscreenIcon active={isFullscreen} />
    </button>
  );
  return cornerExit ? <div className="portable-fullscreen-corner" data-portable-fullscreen-corner>{button}</div> : settingRow ? <div className="device-list-row"><span>{__vt("Full view")}</span>{button}</div> : button;
}
