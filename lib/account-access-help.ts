export const ACCOUNT_ACCESS_ISSUES = [
  { id: "lost-phone", label: "Lost phone or SIM", guidance: "Sign in with your original email and password. If SMS verification blocks you, use an authenticator already enrolled on that account or request recovery. From a safe signed-in device, review sessions before signing out." },
  { id: "lost-mfa", label: "Cannot use two-factor verification", guidance: "Choose another method already enrolled at sign-in. A password reset does not remove two-factor verification. If none is available, use a saved recovery code below or contact support." },
  { id: "lost-email", label: "Cannot access account email", guidance: "If you know your password and can complete two-factor verification, keep your safe signed-in session. Recover your mailbox or ask support to verify a new contact. A phone number alone cannot reset your password." },
  { id: "forgot-account", label: "Forgot account email or password", guidance: "If you can access your account email, use Forgot password. Otherwise use your saved recovery code with the account email or profile phone. A salon check-in phone may differ from your account phone; support will not reveal an email from a phone lookup." },
  { id: "lost-all", label: "Lost email, phone and recovery codes", guidance: "Contact support using a safe email you can access now. Recover or create a safe mailbox first if needed. Support must independently verify the original account owner; a new contact or new account does not grant access to old data." },
  { id: "compromised", label: "Account, SIM or email may be compromised", guidance: "Use a safe device and an email the other person cannot access. Secure your mailbox and carrier account, then report the incident. If a safe session remains, use Secure account in Login Security to revoke other sessions. Never share passwords, SMS codes, authenticator codes or recovery codes with support." },
  { id: "phone-dispute", label: "Phone changed without my permission", guidance: "Report the disputed change using an independent safe email. Receiving an SMS, knowing salon details or creating a new account does not establish ownership of someone else's account. Support must review each account independently." },
  { id: "pending-deletion", label: "Cannot sign in to cancel pending deletion", guidance: "If you can still sign in securely, open Account deletion to cancel before the deadline and before erasure starts. Otherwise contact support promptly and include the scheduled date. Sending a request does not pause deletion or guarantee restoration; a receipt cannot authorize cancellation." },
  { id: "restricted", label: "Suspended, inactive or deleted account", guidance: "Contact support to review the account status. Password reset and phone verification cannot bypass restrictions. Erasure that has started or completed cannot be reversed through account recovery." },
  { id: "business-authority", label: "Salon ownership, employment or representative change", guidance: "Ask support to review business authority separately from personal account access. A co-owner, employee, relative or holder of a salon phone cannot take over another person's account. Provide the relevant business or representative information without passwords or sign-in codes." },
] as const;

export type AccountAccessIssue = typeof ACCOUNT_ACCESS_ISSUES[number]["id"];
export function accountAccessIssue(value: unknown) {
  return ACCOUNT_ACCESS_ISSUES.find(issue => issue.id === value) ?? ACCOUNT_ACCESS_ISSUES[0];
}
export function accountAccessSupportPath(issue: string) {
  return `/contact-support?topic=account-recovery&issue=${encodeURIComponent(accountAccessIssue(issue).id)}`;
}
