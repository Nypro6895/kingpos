import type { listStaffLinkCodeCandidates } from "@/app/staff/staff-link-code-actions";

export async function getSignupStaffLinkOffer(
  destination: string,
  load: typeof listStaffLinkCodeCandidates,
  deadline = 2_500,
) {
  if (destination !== "/activity") return null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      load(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadline); }),
    ]);
    return result?.ok && result.data.length === 1 ? result.data[0] : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
