/** A known Owner revocation survives a document/worker restart for this ID only. */
export const PORTABLE_SESSION_DENIED = "reylumi:portable-session-denied";
export type PortableSessionDenial = "clear" | "denied" | "unavailable";
export type PortableSessionDenied = { scope: string; generation: string; persisted: boolean };
export function portableSessionDenialKey(scope: string, generation?: string) {
  return generation ? "reylumi:portable-session-denied:v1:" + encodeURIComponent(scope) + ":" + encodeURIComponent(generation) : null;
}
export function readPortableSessionDenial(scope: string, generation?: string): PortableSessionDenial {
  const key=portableSessionDenialKey(scope,generation);
  if(!key||typeof window==="undefined")return "clear";
  try{return window.localStorage.getItem(key)===null?"clear":"denied";}catch{return "unavailable";}
}
/** Failure is explicit: never report a durable denial that was not written. */
export function persistPortableSessionDenial(scope: string, generation?: string): boolean {
  const key=portableSessionDenialKey(scope,generation);
  if(!key||!generation||typeof window==="undefined")return false;
  if(readPortableSessionDenial(scope,generation)==="denied")return true;
  let persisted=false;
  try{window.localStorage.setItem(key,"1");persisted=window.localStorage.getItem(key)!==null;}catch{/* Keep the current session fenced; its UI reports the failed persistence. */}
  window.dispatchEvent(new CustomEvent<PortableSessionDenied>(PORTABLE_SESSION_DENIED,{detail:{scope,generation,persisted}}));
  return persisted;
}
