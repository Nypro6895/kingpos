import type { PortableBookAppointment } from "@/app/pos/portable/actions";
export const PORTABLE_BOOKING_TICKET = "kingpos:booking-ticket";
export type BookingTicketRequest = { appointment: PortableBookAppointment; respond: (error?: string) => void; isCurrent?:()=>boolean };
export async function openBookingInPortablePos(appointment: PortableBookAppointment) {
  await new Promise<void>((resolve,reject)=>{
    let current=true;
    const timer=setTimeout(()=>{current=false;reject(new Error("POS did not confirm this ticket. Check Saved tickets before trying again."));},45000);
    window.dispatchEvent(new CustomEvent<BookingTicketRequest>(PORTABLE_BOOKING_TICKET, {
      detail:{appointment,isCurrent:()=>current,respond:error=>{
        if(!current)return;current=false;clearTimeout(timer);
        if(error)reject(new Error(error));else resolve();
      }},
    }));
  });
  window.history.pushState(null, "", "/pos/portable");
}
