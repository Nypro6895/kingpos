export type PublicBookingContact = {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  email?: string | null;
};

export function splitPublicBookingName(value: string) {
  const [firstName = "", ...rest] = value.trim().split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

export function publicBookingContactErrors(contact: PublicBookingContact, required: { name: boolean; phone: boolean; email: boolean }) {
  const errors: Partial<Record<"firstName" | "phone" | "email", string>> = {};
  if (required.name && ![contact.firstName, contact.lastName].some(value => value?.trim())) errors.firstName = "Enter your full name.";
  const phone = contact.phone?.trim() ?? "";
  if ((required.phone || phone) && phone.replace(/\D/g, "").length < 7) errors.phone = "Enter a valid phone number.";
  const email = contact.email?.trim() ?? "";
  if ((required.email || email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address.";
  return errors;
}
