import type { TodayDashboard } from "./today-dashboard";
import { getTodayDashboardPermissionsIdentity, getTodayDashboardSections, type TodayDashboardSection } from "./today-dashboard-sections";

export type TodaySectionReadState = { refreshing: boolean; error: boolean; updatedAt?: string; offline?: boolean };
export type TodaySectionReadStates = Partial<Record<TodayDashboardSection, TodaySectionReadState>>;
const order: readonly TodayDashboardSection[] = ["bookings", "waiting", "staff", "financials", "extras"];

/** Two operational reads get the first slots. A failed read settles its own
 * placeholder, so optional data cannot be held forever by a broken service. */
export function getTodayPrioritySections(dashboard: TodayDashboard): TodayDashboardSection[] {
  const sections = getTodayDashboardSections(dashboard);
  const operationalPending = dashboard.pendingSections?.sections?.some(section => section === "bookings" || section === "waiting");
  return order.filter(section => sections.includes(section) && (!operationalPending || section === "bookings" || section === "waiting"));
}

/** The admitted scope owns both DTOs. The fresh shell must agree before a
 * retained complete frame can supply its content; the saved timestamp stays. */
export function retainedTodayFrame(shell: TodayDashboard | undefined, full: TodayDashboard | undefined): TodayDashboard | undefined {
  if (!full || full.noAccess) return shell;
  if (!shell) return full;
  if (shell.noAccess || shell.date !== full.date || shell.timezone !== full.timezone || shell.dayView.currentDate !== full.dayView.currentDate
    || shell.dayView.isCurrentDate !== full.dayView.isCurrentDate || shell.salonId !== full.salonId
    || getTodayDashboardPermissionsIdentity(shell.permissions) !== getTodayDashboardPermissionsIdentity(full.permissions)) return shell;
  return full;
}
