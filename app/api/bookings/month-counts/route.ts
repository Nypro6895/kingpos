import { headers } from "next/headers";
import { readBookingMonthCounts } from "@/app/bookings/actions";
import { getCurrentBusinessContext, isSalonManageContext } from "@/lib/current-context";
import { getExperienceContext } from "@/lib/experience-context";
import { runWithReadAbortSignal, runWithReadContext } from "@/lib/read-context-scope";

const responseHeaders = {"Cache-Control": "private, no-store", Vary: "Cookie"};

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const months = query.getAll("month"), scopes = query.getAll("scope");
  if (months.length !== 1 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(months[0]) || scopes.length !== 1 || !scopes[0])
    return Response.json({error: "Choose a valid month and workspace."}, {status: 400, headers: responseHeaders});
  return runWithReadContext(() => runWithReadAbortSignal(request.signal, async () => {
    try {
      if ((await headers()).get("x-reylumi-auth-unavailable") === "1")
        return Response.json({error: "Reconnect to load booking dates."}, {status: 503, headers: responseHeaders});
      const context = await getCurrentBusinessContext();
      if (!context.user || !isSalonManageContext(context) || !context.currentSalon)
        return Response.json({error: "Salon access required."}, {status: 401, headers: responseHeaders});
      const scope = getExperienceContext(context).scope;
      if (scope !== scopes[0]) return Response.json({error: "Your workspace changed."}, {status: 409, headers: responseHeaders});
      // Reuse the original reader's fresh booking.view check, exact salon
      // clock, excluded statuses and 5,000-row bound. No client actor is used.
      const result = await readBookingMonthCounts(months[0]);
      if (result.error) return Response.json({error: result.error}, {status: 503, headers: responseHeaders});
      return Response.json({...result, scope}, {headers: responseHeaders});
    } catch {
      return Response.json({error: "Booking markers could not be loaded."}, {status: 503, headers: responseHeaders});
    }
  }));
}
