// The web notification shell only needs to detect an installed host.
// Keep the native transport and offline store out of that shared bundle.
export function nativeAvailable() {
  return typeof window !== "undefined" && Boolean(window.__reylumiAppLocalTransport && window.__reylumiAppLocalContext);
}
