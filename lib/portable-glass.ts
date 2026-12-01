import rose from "@/public/pos/backgrounds/rose.svg";
import ocean from "@/public/pos/backgrounds/ocean.svg";
import peach from "@/public/pos/backgrounds/peach.svg";
import lavender from "@/public/pos/backgrounds/lavender.svg";

/** Static imports put every wallpaper in the existing verified offline build
 * manifest; switching backgrounds offline needs no new worker/cache policy. */
const asset = (image: string | { src: string }): string => typeof image === "string" ? image : image.src;
/** Device-local presentation only. Never contains salon, identity or receipt data. */
export const PORTABLE_GLASS_KEY = "reylumi-portable-glass-v1";
export const PORTABLE_GLASS_CHANGED = "reylumi:portable-glass-changed";
export const PORTABLE_WALLPAPERS = [
  { id: "rose", name: "Rose mist", image: asset(rose) },
  { id: "ocean", name: "Ocean mist", image: asset(ocean) },
  { id: "peach", name: "Peach glow", image: asset(peach) },
  { id: "lavender", name: "Lavender", image: asset(lavender) },
] as const;
export type PortableWallpaper = typeof PORTABLE_WALLPAPERS[number]["id"];
export type PortableGlassPreferences = {
  version: 1;
  wallpaper: PortableWallpaper;
  clarity: "balanced" | "readable";
  customerMatch: boolean;
  customerWallpaper: PortableWallpaper;
};
export const DEFAULT_PORTABLE_GLASS: PortableGlassPreferences = {
  version: 1, wallpaper: "rose", clarity: "balanced", customerMatch: true, customerWallpaper: "rose",
};
export function normalizePortableGlass(input: unknown): PortableGlassPreferences {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const wallpaper = (id: unknown) => PORTABLE_WALLPAPERS.find(item => item.id === id)?.id ?? "rose";
  return { version: 1, wallpaper: wallpaper(value.wallpaper), clarity: value.clarity === "readable" ? "readable" : "balanced",
    customerMatch: value.customerMatch !== false, customerWallpaper: wallpaper(value.customerWallpaper) };
}
export function portableGlassEligible(userAgent: string, width: number, nativeIOS = false): boolean {
  // An iPad Safari/browser qualifies; the native Reylumi app and phone surfaces do not.
  return !nativeIOS && !/ReylumiIOS\//i.test(userAgent) && !/iPhone|iPod|Android|Windows Phone/i.test(userAgent) && width >= 768;
}
export function portableGlassWallpaper(preferences: PortableGlassPreferences, scope: "workspace" | "customer") {
  const id = scope === "customer" && !preferences.customerMatch ? preferences.customerWallpaper : preferences.wallpaper;
  return PORTABLE_WALLPAPERS.find(item => item.id === id) ?? PORTABLE_WALLPAPERS[0];
}
