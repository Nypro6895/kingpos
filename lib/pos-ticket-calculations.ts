import type { PosPayment } from "@/types/pos-payment";
import type {
  PosTicketDiscountType,
  PosTicketTipType,
} from "@/types/pos-ticket";

type TicketCalculationItem = {
  line_total: number;
};

type TicketCalculationPayment = Pick<PosPayment, "amount">;

type TicketCalculationInput = {
  discountType?: PosTicketDiscountType;
  discountValue?: number;
  items?: TicketCalculationItem[];
  payments?: TicketCalculationPayment[];
  taxRate?: number;
  tipType?: PosTicketTipType;
  tipValue?: number;
};

// Match PostgreSQL numeric(p, scale) nearest rounding, including decimal ties.
// Shift the decimal representation before rounding (10.075 * 100 is 1007.499...).
function units(value: number, scale = 2) {
  const numeric = Number(value);
  const scaled = numeric * 10 ** scale;
  if (Number.isSafeInteger(scaled)) return scaled;
  if (!Number.isFinite(numeric)) return Number.NaN;
  const [mantissa, exponent = "0"] = Math.abs(numeric).toString().split("e");
  const result = Math.round(Number(mantissa + "e" + (Number(exponent) + scale)));
  return Number.isSafeInteger(result) ? Math.sign(numeric) * result : Number.NaN;
}

// Rates are hundredths of a percent, except tax which has four decimal places.
// The product can exceed the safe integer range even when the result fits.
function percentageCents(cents: number, rate: number, divisor = 10_000) {
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(rate)) return Number.NaN;
  const magnitude = Math.abs(cents);
  const adjusted = magnitude * rate + divisor / 2;
  const rounded = Number.isSafeInteger(adjusted)
    ? Math.floor(adjusted / divisor)
    : Number((BigInt(magnitude) * BigInt(rate) + BigInt(divisor / 2)) / BigInt(divisor));
  return Number.isSafeInteger(rounded) ? Math.sign(cents) * rounded : Number.NaN;
}

export function calculateTicketTotals({
  discountType = "fixed_amount",
  discountValue = 0,
  items = [],
  payments = [],
  taxRate = 0,
  tipType = "fixed_amount",
  tipValue = 0,
}: TicketCalculationInput) {
  const subtotal = items.reduce((sum, item) => sum + units(item.line_total), 0);
  const discount = units(discountValue);
  const tax = units(taxRate, 4);
  const tip = units(tipValue);
  const discountCents = subtotal <= 0 || discount <= 0 ? 0 : Math.min(subtotal,
    discountType === "percentage" ? percentageCents(subtotal, discount) : discount);
  const taxable = subtotal - discountCents;
  const taxCents = taxable <= 0 || tax <= 0 ? 0 : percentageCents(taxable, tax, 1_000_000);
  const afterTax = taxable + taxCents;
  const tipCents = tip <= 0 ? 0 : tipType === "percentage" ? percentageCents(afterTax, tip) : tip;
  const total = afterTax + tipCents;
  const paid = payments.reduce((sum, payment) => sum + units(payment.amount), 0);

  return {
    discount_amount: discountCents / 100,
    discount_type: discountType,
    discount_value: discount / 100,
    paid: paid / 100,
    remaining: (total - paid) / 100,
    subtotal: subtotal / 100,
    tax_amount: taxCents / 100,
    tax_rate: tax / 10_000,
    taxable_amount: taxable / 100,
    tip_amount: tipCents / 100,
    tip_type: tipType,
    tip_value: tip / 100,
    total: total / 100,
  };
}
