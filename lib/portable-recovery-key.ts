import { nativePortableDevice, portableDevice } from "./portable-device-storage";

const PREFIX = "kingpos:portable-draft:v1:";

export function isNativePortableDevice(): boolean {
  if (nativePortableDevice()) return true;
  const device = window as unknown as { __reylumiNativePayments?: number; webkit?: { messageHandlers?: { reylumi?: unknown } } };
  return device.__reylumiNativePayments === 1 && Boolean(device.webkit?.messageHandlers?.reylumi);
}

/** Browser tabs stay independent; an installed app must survive a new WebView. */
export function portableRecoveryStorageKey({ scope, operationScope, tabId, desktop, native, durableNative = false, paired = false, registrationGeneration, storage }: {
  scope: string; operationScope?: string; tabId: string; desktop: boolean; native: boolean; durableNative?: boolean; paired?: boolean; registrationGeneration?:string;
  storage: Pick<Storage, "getItem" | "setItem">;
}) {
  // A revoked document may still own its native writer while suspended. A new
  // ID session gets its own slot; it never takes over that document's claim.
  const generation = registrationGeneration ? ":" + encodeURIComponent(registrationGeneration) : "";
  if (desktop && operationScope) return PREFIX + operationScope + ":desktop" + generation;
  if (durableNative && operationScope) return PREFIX + operationScope + ":native-device" + generation;
  // A paired counter is the same installed workspace after a browser restart.
  // Its scoped draft identity also separates another counter or a handover.
  if (paired && !native) return PREFIX + scope + ":paired-device" + (!desktop&&!durableNative&&registrationGeneration ? ":"+encodeURIComponent(registrationGeneration) : "");
  const legacy = PREFIX + scope + ":" + tabId;
  if (!native) return legacy;
  const slot = "kingpos:portable-native-recovery:v1:" + scope;
  const previous = storage.getItem(slot);
  if (previous?.startsWith(PREFIX + scope + ":") && previous.length <= 2048) return previous;
  // Keep the original key/checkpoint when upgrading an already open ticket.
  // Never guess among another window's old drafts or delete unsubmitted work.
  const key = storage.getItem(legacy) ? legacy : PREFIX + scope + ":native";
  storage.setItem(slot, key);
  return key;
}

/** The vault cannot enumerate rows. Keep only this ID's known local slots in
 * the owned draft, with an existing scoped pointer to find them after reload.
 * The old stable slot is always checked, including upgrades without a pointer.
 */
export function portableRecoveryGenerationSources({ operationScope, desktop, storage }: {
  operationScope: string; desktop: boolean; storage: Pick<Storage, "getItem">;
}): string[] {
  const base = PREFIX + operationScope + (desktop ? ":desktop" : ":native-device");
  const owns = (value: unknown): value is string => typeof value === "string" && value.length <= (desktop ? 1024 : 2048) && !/[\u0000-\u001f\u007f]/.test(value) && (value === base || value.startsWith(base + ":"));
  const keys = new Set<string>([base]);
  const previous = storage.getItem(portableRecoveryGenerationPointer(operationScope, desktop));
  if (owns(previous)) keys.add(previous);
  // Each owned slot carries the complete known list, including metadata-only
  // acknowledged slots. Reading a source never marks, migrates or rewrites it.
  for (const key of keys) {
    try {
      const value = JSON.parse(storage.getItem(key) ?? "null");
      if (Array.isArray(value?.recoveryKeys)) for (const source of value.recoveryKeys) if (owns(source)) keys.add(source);
    } catch { /* Unreadable metadata cannot authorize another ID's storage. */ }
  }
  return [...keys];
}

export function portableRecoveryGenerationPointer(operationScope: string, desktop: boolean): string {
  // Windows accepts draft-prefixed metadata; iOS already permits this exact
  // pointer namespace with a draft-key string value. Neither policy is widened.
  return desktop ? PREFIX + operationScope + ":desktop:recovery-pointer" : "kingpos:portable-native-recovery:v1:" + operationScope;
}

/** Native windows sharing a recovery slot must not overwrite each other's work. */
export async function acquirePortableRecoveryWriter(key: string): Promise<(() => void) | null> {
  const native = nativePortableDevice();
  if (native && portableDevice()) {
    const scope = key.slice(PREFIX.length).split(":").slice(0, 2).join(":");
    const reply = await native.request<{ acquired: boolean; token?: string }>({ action: "writer.acquire", scope, key });
    if (!reply.acquired) return null;
    if (!reply.token) throw new Error("Unable to confirm this POS window's draft storage.");
    let released = false;
    return () => {
      if (released) return;
      released = true;
      void native.request({ action: "writer.release", key, token: reply.token }).catch(() => {});
    };
  }
  if (!navigator.locks) return null;
  return new Promise(resolve => {
    void navigator.locks.request("kingpos:native-draft:" + key, { ifAvailable: true }, async lock => {
      if (!lock) { resolve(null); return; }
      let release!: () => void;
      const released = new Promise<void>(done => { release = done; });
      resolve(release);
      await released;
    }).catch(() => resolve(null));
  });
}
