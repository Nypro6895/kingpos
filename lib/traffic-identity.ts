// The verified context owner compares identity. Analytics receives only the
// transition, never the old or new viewer. Allow sibling effects to mount.
let notify: (() => void) | undefined;

export function notifyTrafficIdentityChange() {
  queueMicrotask(() => notify?.());
}

export function observeTrafficIdentityChange(listener: () => void) {
  notify = listener;
  return () => { if (notify === listener) notify = undefined; };
}
