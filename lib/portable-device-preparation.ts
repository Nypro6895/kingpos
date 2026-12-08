"use client";

/** Preparation never enrolls an ID. Bound both the cross-window wait and HTTP. */
export async function preparePortableDevice(timeoutMs = 12000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const options = { credentials: "same-origin" as const, cache: "no-store" as const, signal: controller.signal };
  const ready = async () => {
    const response = await fetch("/api/pos/portable/device", options);
    if (!response.ok) throw Error("This device could not be prepared. Reload and try again.");
    return (await response.json()).ok === true;
  };
  try {
    // An existing preparation lock must never block an already prepared device.
    if (await ready()) return;
    const prepare = async () => {
      if (await ready()) return;
      const response = await fetch("/api/pos/portable/device", { ...options, method: "POST" });
      if (!response.ok || !await ready()) throw Error("This browser could not keep the device cookies. Allow cookies and try again.");
    };
    if (navigator.locks) await navigator.locks.request("kingpos:prepare-portable-device", { signal: controller.signal }, prepare);
    else await prepare();
  } catch (cause) {
    if (controller.signal.aborted) throw Error("Device preparation timed out. No sign-in was started. Check the connection and try again.");
    throw cause instanceof Error ? cause : Error("Connect to prepare this device. No sign-in was started.");
  } finally { clearTimeout(timer); }
}
