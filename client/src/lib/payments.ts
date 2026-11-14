import { CartTotals } from './cart';
import { Order } from './orders';
import { Address } from './auth';

export async function getRazorpayKey(): Promise<string> {
  const res = await fetch('/api/payments/key', { credentials: 'include' });
  const data = await res.json();
  return data.key_id;
}

export class CheckoutApiError extends Error {
  fields?: Record<string, string>;
  status?: number;
  constructor(message: string, fields?: Record<string, string>, status?: number) {
    super(message);
    this.fields = fields;
    this.status = status;
  }
}

export type CheckoutContact = { name: string; phone: string; address: Address };

// Advisory-only check for the checkout page's "Confirm Address" button —
// runs the real Geoapify + ShipPrime pipeline (server/services/
// addressVerification.js) without creating anything. POST /create-order
// below re-runs the identical check server-side regardless, so this is
// purely for fast UI feedback, never the actual gate.
// `summary` is the order total for THIS address (delivery is priced by its
// PIN) — exactly what create-order will charge.
export async function confirmAddressRequest({ name, phone, address }: CheckoutContact): Promise<{ confirmed: true; city: string; state: string; summary: CartTotals | null } | { confirmed: false; error?: string; fields?: Record<string, string> }> {
  const res = await fetch('/api/payments/confirm-address', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    credentials: 'include',
    body: JSON.stringify({ name, phone, address }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.confirmed) {
    return { confirmed: false, error: data?.error, fields: data?.fields };
  }
  return { confirmed: true, city: data.city, state: data.state, summary: data.summary || null };
}

// Takes no amount/currency/receipt — the server prices this entirely from
// the signed-in user's own cart. `summary` is the same server-computed
// breakdown as CartState.totals, returned here too so the checkout flow
// has it without an extra round trip. The address/phone/name passed here
// are the CHECKOUT-confirmed contact (not necessarily the saved profile
// address — see components/ConfirmOrderModal.tsx) — the server
// independently re-validates them via Geoapify+ShipPrime regardless of
// whatever confirm-address already returned.
export async function createRazorpayOrder(contact: CheckoutContact): Promise<{ order_id: string; amount: number; currency: string; summary: CartTotals }> {
  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(contact),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new CheckoutApiError(data?.error || 'Could not start payment. Please try again.', data?.fields, res.status);
  }
  return res.json();
}

export type VerifyPaymentInput = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

export type VerifyPaymentResult = {
  success: boolean;
  orders: Order[];
};

// On success, the server has already created the Order documents from
// the cart it just charged — `orders` here is exactly that, so the
// confirmation page can show what was just booked without a second
// round trip.
export async function verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
  const res = await fetch('/api/payments/verify-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  return { success: res.ok && Boolean(data.success), orders: data.orders || [] };
}
