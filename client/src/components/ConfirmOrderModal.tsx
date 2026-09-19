import { useEffect, useRef } from 'react';
import { CartState } from '../lib/cart';
import { fmtRs } from '../lib/cartMath';
import { Address } from '../lib/auth';

type Props = {
  cart: CartState;
  name: string;
  phone: string;
  address: Address;
  submitting: boolean;
  submitLabel: string;
  onEditAddress: () => void;
  onConfirm: () => void;
  onClose: () => void;
};

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

// The one confirmation step between "Proceed to Checkout" and actually
// opening Razorpay — every field here comes straight from data the app
// already fetched (cart totals from GET /api/cart, address from GET
// /api/auth/me), never hardcoded. The backend still re-validates
// everything independently when onConfirm's caller hits
// POST /api/payments/create-order (see server/routes/payments.js
// requireVerifiedAddress) — this screen is a review step for the
// customer, not the actual authority on what gets charged.
export default function ConfirmOrderModal({ cart, name, phone, address, submitting, submitLabel, onEditAddress, onConfirm, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    dialogRef.current?.querySelector<HTMLElement>('button')?.focus();
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rental period shown for the cart as a whole: earliest start to latest
  // end across every line, since a single confirmation screen covers the
  // whole order — each item's own dates are still shown per line below.
  const starts = cart.items.map((it) => it.from).filter(Boolean).sort();
  const ends = cart.items.map((it) => it.to).filter(Boolean).sort();
  const overallFrom = starts[0];
  const overallTo = ends[ends.length - 1];

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Confirm your order"
        style={{
          background: '#3D1A38',
          border: '1px solid rgba(201,163,107,0.3)',
          borderRadius: '4px',
          maxWidth: '480px',
          width: '100%',
          maxHeight: '88vh',
          overflowY: 'auto',
          padding: '28px 24px',
          color: '#efe0cd',
        }}
      >
        <h2 className="font-['Playfair_Display'] text-2xl mb-5" style={{ color: '#C9A36B' }}>
          Confirm Your Order
        </h2>

        <section className="mb-5">
          <h3 className="font-bold text-xs uppercase tracking-widest mb-2" style={{ color: 'rgba(201,163,107,0.7)' }}>
            Delivery Address
          </h3>
          <p className="text-sm font-bold">{name}</p>
          <p className="text-sm mb-1" style={{ color: 'rgba(239,224,205,0.7)' }}>
            +91 {phone}
          </p>
          <p className="text-sm" style={{ color: 'rgba(239,224,205,0.85)' }}>
            {address.houseNumber}, {address.buildingName}
            <br />
            {address.street}, {address.locality}
            {address.landmark ? <><br />Near {address.landmark}</> : null}
            <br />
            {address.city}, {address.state} — {address.pincode}
          </p>
          <button onClick={onEditAddress} disabled={submitting} className="text-xs mt-2 font-bold uppercase tracking-wider underline disabled:opacity-50" style={{ color: '#C9A36B' }}>
            Edit Address
          </button>
        </section>

        <hr className="divider" />

        {overallFrom && overallTo && (
          <section className="my-5">
            <h3 className="font-bold text-xs uppercase tracking-widest mb-2" style={{ color: 'rgba(201,163,107,0.7)' }}>
              Rental Period
            </h3>
            <p className="text-sm">
              {fmtDate(overallFrom)} to {fmtDate(overallTo)}
            </p>
          </section>
        )}

        <hr className="divider" />

        <section className="my-5">
          <h3 className="font-bold text-xs uppercase tracking-widest mb-3" style={{ color: 'rgba(201,163,107,0.7)' }}>
            Items
          </h3>
          <div className="flex flex-col gap-3">
            {cart.items.map((it) => (
              <div key={it.cartId} className="flex justify-between text-sm gap-3">
                <div>
                  <div className="font-bold">{it.name}</div>
                  <div style={{ color: 'rgba(239,224,205,0.55)', fontSize: '0.72rem' }}>
                    Size {it.size} · {it.from && it.to ? `${fmtDate(it.from)} – ${fmtDate(it.to)}` : 'Dates not set'}
                    {it.qty > 1 ? ` × ${it.qty}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <hr className="divider" />

        <section className="my-5 flex flex-col gap-1.5">
          <div className="flex justify-between text-sm">
            <span style={{ color: 'rgba(239,224,205,0.6)' }}>Rental Charges</span>
            <span>{fmtRs(cart.totals.subtotal + cart.totals.rentalCharges)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span style={{ color: 'rgba(239,224,205,0.6)' }}>Security Deposit (refundable)</span>
            <span>{fmtRs(cart.totals.securityDeposit)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span style={{ color: 'rgba(239,224,205,0.6)' }}>Delivery Charges</span>
            <span>{fmtRs(cart.totals.deliveryCharge)}</span>
          </div>
          {cart.totals.discount > 0 && (
            <div className="flex justify-between text-sm">
              <span style={{ color: 'rgba(239,224,205,0.6)' }}>Discount</span>
              <span>−{fmtRs(cart.totals.discount)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-bold mt-2 pt-2" style={{ borderTop: '1px solid rgba(201,163,107,0.2)', color: '#fdd397' }}>
            <span>Total</span>
            <span>{fmtRs(cart.totals.total)}</span>
          </div>
        </section>

        <div className="flex flex-col gap-3 mt-6">
          <button
            onClick={onConfirm}
            disabled={submitting}
            className="w-full px-6 py-3.5 rounded-sm font-bold text-xs uppercase tracking-[0.15em] transition-all flex items-center justify-center gap-2 disabled:opacity-70"
            style={{ background: '#C9A36B', color: '#453c2e' }}
          >
            <span className="material-symbols-outlined text-base">lock</span>
            {submitLabel}
          </button>
          <button
            onClick={onClose}
            disabled={submitting}
            className="w-full px-6 py-3 rounded-sm font-bold text-xs uppercase tracking-[0.15em] border disabled:opacity-50"
            style={{ borderColor: 'rgba(201,163,107,0.3)', color: 'rgba(239,224,205,0.6)' }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
