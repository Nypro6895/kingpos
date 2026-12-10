import { portableAppleTouchDevice } from "./portable-install-environment";
import { portableNativePlatform } from "./portable-native-platform";

export type PortableFullscreenMode = "ios" | "standalone" | "browser" | "embedded" | "unsupported";

/** Presentation only. Never authorizes a role or changes its session. */
export function portableFullscreenMode(environment: {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  standalone: boolean;
  native: boolean;
  enabled: boolean;
  requestAvailable: boolean;
}): PortableFullscreenMode {
  if (environment.native) return "embedded";
  if (portableAppleTouchDevice(environment)) return environment.standalone ? "standalone" : "ios";
  return environment.enabled && environment.requestAvailable ? "browser" : "unsupported";
}

export function readPortableFullscreenMode(): PortableFullscreenMode {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof navigator === "undefined") return "unsupported";
  return portableFullscreenMode({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone: Boolean(window.matchMedia?.("(display-mode: standalone)").matches) ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    native: Boolean(portableNativePlatform(navigator.userAgent)) || window.location.protocol === "reylumi-app:",
    enabled: document.fullscreenEnabled === true,
    requestAvailable: typeof document.documentElement.requestFullscreen === "function",
  });
}

export function browserFullscreenSupported(): boolean {
  return readPortableFullscreenMode() === "browser";
}

export function subscribePortableFullscreenMode(changed: () => void): () => void {
  const mode = window.matchMedia?.("(display-mode: standalone)");
  mode?.addEventListener("change", changed);
  return () => mode?.removeEventListener("change", changed);
}
