"use client";
export type NativeNotificationStatus = { supported: boolean; authorization: "notDetermined" | "authorized" | "denied" | "provisional"; registered: boolean };
declare global { interface Window { __reylumiNativeNotifications?: { request(action: "status" | "requestPermission"): Promise<NativeNotificationStatus> } } }
const unsupported: NativeNotificationStatus = { supported: false, authorization: "notDetermined", registered: false };
export async function getNativeNotificationStatus(): Promise<NativeNotificationStatus> {
  if (typeof window === "undefined" || !window.__reylumiNativeNotifications) return unsupported;
  return window.__reylumiNativeNotifications.request("status");
}
// Call only from the user's explicit Settings action, never on mount/login.
export async function requestNativeNotificationPermission(): Promise<NativeNotificationStatus> {
  if (typeof window === "undefined" || !window.__reylumiNativeNotifications) return unsupported;
  return window.__reylumiNativeNotifications.request("requestPermission");
}
