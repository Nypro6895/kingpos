/** Admission compatibility only; this value is never authentication or a grant. */
export const PORTABLE_SESSION_CLIENT_PROTOCOL = 3;

export const PORTABLE_SESSION_UPGRADE_MESSAGE =
  "Reload this POS or customer screen to update before signing in. No new session was started.";

export function supportsPortableSessionProtocol(value: unknown): boolean {
  return value === PORTABLE_SESSION_CLIENT_PROTOCOL || value === String(PORTABLE_SESSION_CLIENT_PROTOCOL);
}
