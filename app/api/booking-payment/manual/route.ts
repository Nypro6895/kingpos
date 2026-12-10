import { cancelManualBookingDeposit, startManualBookingDepositCheckout } from "@/lib/manual-booking-deposit";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function POST(request: Request) {
  try {
    const input = await request.json();
    if (typeof input.token !== "string" || typeof input.receiptEmail !== "string") return Response.json({ ok: false, message: "Enter your receipt email." }, { status: 400, headers });
    return Response.json(await startManualBookingDepositCheckout(input.token, input.receiptEmail), { headers });
  } catch (error) { return Response.json({ ok: false, message: error instanceof Error ? error.message : "Payment could not open. Please retry." }, { status: 400, headers }); }
}

export async function DELETE(request: Request) {
  try {
    const input = await request.json();
    if (typeof input.token !== "string") return Response.json({ ok: false, message: "Invalid payment link." }, { status: 400, headers });
    return Response.json(await cancelManualBookingDeposit(input.token), { headers });
  } catch (error) { return Response.json({ ok: false, message: error instanceof Error ? error.message : "The hold could not be cancelled. Please retry." }, { status: 400, headers }); }
}
