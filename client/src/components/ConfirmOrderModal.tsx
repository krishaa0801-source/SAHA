import { useEffect, useRef, useState } from 'react';
import { CartState, CartTotals } from '../lib/cart';
import { fmtRs } from '../lib/cartMath';
import { Address, EMPTY_ADDRESS } from '../lib/auth';
import { confirmAddressRequest, CheckoutContact } from '../lib/payments';

type Step = 'address' | 'summary';

type Props = {
  cart: CartState;
  initialName: string;
  initialPhone: string;
  initialAddress: Address;
  submitting: boolean;
  submitLabel: string;
  onConfirmPay: (contact: CheckoutContact) => void;
  onClose: () => void;
};

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

const ADDRESS_FIELDS: { key: keyof Address; label: string; placeholder: string; required: boolean }[] = [
  { key: 'houseNumber', label: 'House / Flat / Building No. *', placeholder: '12A', required: true },
  { key: 'buildingName', label: 'Building / Society Name *', placeholder: 'ABC Society', required: true },
  { key: 'street', label: 'Street / Road *', placeholder: 'MG Road', required: true },
  { key: 'locality', label: 'Area / Locality *', placeholder: 'Baner', required: true },
  { key: 'landmark', label: 'Landmark', placeholder: 'Near XYZ Mall (optional)', required: false },
];

// The whole checkout-address sequence lives in this one modal: an
// editable address form (Step 1, pre-filled from the user's saved
// address but never auto-trusted — create-order saves the validated
// address back to the account), a "Confirm Address" step that runs the real Geoapify +
// ShipPrime check (Step 2 — server/routes/payments.js POST
// /confirm-address, same pipeline create-order re-runs for real), then
// Order Summary + Pay Now (Step 3/4). Nothing here is cached from a
// profile-level "verified" flag — profile no longer has one (see
// client/src/pages/AccountPage.tsx) — this always validates the address
// that will actually be used for THIS order, exactly once per checkout
// attempt, fresh.
export default function ConfirmOrderModal({ cart, initialName, initialPhone, initialAddress, submitting, submitLabel, onConfirmPay, onClose }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>('address');
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const [address, setAddress] = useState<Address>(initialAddress || EMPTY_ADDRESS);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [confirmedPlace, setConfirmedPlace] = useState<{ city: string; state: string } | null>(null);
  // Server totals for the confirmed address — delivery is priced by its PIN,
  // so this (not the cart page's figure) is what Pay Now charges.
  const [addressTotals, setAddressTotals] = useState<CartTotals | null>(null);

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>('input, button')?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateAddressField(key: keyof Address, value: string) {
    setAddress((a) => ({ ...a, [key]: value }));
    setFieldErrors((f) => ({ ...f, [key]: '' }));
  }

  async function handleConfirmAddress() {
    const missing: Record<string, string> = {};
    if (!name.trim()) missing.name = 'Full name is required.';
    for (const f of ADDRESS_FIELDS) {
      if (f.required && !address[f.key].trim()) missing[f.key] = `${f.label.replace(' *', '')} is required.`;
    }
    if (!address.city.trim()) missing.city = 'City is required.';
    if (!address.state.trim()) missing.state = 'State is required.';
    if (!/^[1-9]\d{5}$/.test(address.pincode.trim())) missing.pincode = 'Pincode must contain exactly 6 digits.';
    if (Object.keys(missing).length) {
      setFieldErrors(missing);
      return;
    }

    setConfirming(true);
    setConfirmError('');
    setFieldErrors({});
    try {
      const result = await confirmAddressRequest({ name, phone, address });
      if (!result.confirmed) {
        setFieldErrors(result.fields || {});
        setConfirmError(result.error || 'Please check your address details.');
        return;
      }
      setConfirmedPlace({ city: result.city, state: result.state });
      setAddressTotals(result.summary);
      setStep('summary');
    } catch {
      setConfirmError('Could not confirm this address right now. Please try again.');
    } finally {
      setConfirming(false);
    }
  }

  const totals = addressTotals || cart.totals;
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
        aria-label="Checkout"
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
        {step === 'address' ? (
          <>
            <h2 className="font-['Playfair_Display'] text-2xl mb-1" style={{ color: '#C9A36B' }}>
              Delivery Address
            </h2>
            <p className="text-xs mb-5" style={{ color: 'rgba(239,224,205,0.5)' }}>
              Enter or edit the address for this order. We’ll save it to your account so it’s filled in next time.
            </p>

            <div className="mb-4">
              <label className="field-label">Full Name *</label>
              <input className={`field-input ${fieldErrors.name ? 'field-invalid' : ''}`} value={name} onChange={(e) => { setName(e.target.value); setFieldErrors((f) => ({ ...f, name: '' })); }} placeholder="Recipient's full name" />
              {fieldErrors.name && <p className="field-error">{fieldErrors.name}</p>}
            </div>

            <div className="mb-4">
              <label className="field-label">Mobile Number *</label>
              <input
                className={`field-input ${fieldErrors.phone ? 'field-invalid' : ''}`}
                value={phone}
                onChange={(e) => { setPhone(e.target.value); setFieldErrors((f) => ({ ...f, phone: '' })); }}
                placeholder="98765 43210"
                inputMode="tel"
              />
              {fieldErrors.phone && <p className="field-error">{fieldErrors.phone}</p>}
            </div>

            {ADDRESS_FIELDS.map((f) => (
              <div className="mb-4" key={f.key}>
                <label className="field-label">{f.label}</label>
                <input
                  className={`field-input ${fieldErrors[f.key] ? 'field-invalid' : ''}`}
                  value={address[f.key]}
                  onChange={(e) => updateAddressField(f.key, e.target.value)}
                  placeholder={f.placeholder}
                />
                {fieldErrors[f.key] && <p className="field-error">{fieldErrors[f.key]}</p>}
              </div>
            ))}

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="field-label">City *</label>
                <input className={`field-input ${fieldErrors.city ? 'field-invalid' : ''}`} value={address.city} onChange={(e) => updateAddressField('city', e.target.value)} placeholder="Pune" />
                {fieldErrors.city && <p className="field-error">{fieldErrors.city}</p>}
              </div>
              <div>
                <label className="field-label">State *</label>
                <input className={`field-input ${fieldErrors.state ? 'field-invalid' : ''}`} value={address.state} onChange={(e) => updateAddressField('state', e.target.value)} placeholder="Maharashtra" />
                {fieldErrors.state && <p className="field-error">{fieldErrors.state}</p>}
              </div>
            </div>

            <div className="mb-5">
              <label className="field-label">Pincode *</label>
              <input
                className={`field-input ${fieldErrors.pincode ? 'field-invalid' : ''}`}
                value={address.pincode}
                onChange={(e) => updateAddressField('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="411044"
                maxLength={6}
                inputMode="numeric"
              />
              {fieldErrors.pincode && <p className="field-error">{fieldErrors.pincode}</p>}
            </div>

            {confirmError && (
              <div className="text-xs mb-4 font-bold" style={{ color: '#f87171' }}>
                ✕ {confirmError}
              </div>
            )}

            <div className="flex flex-col gap-3">
              <button
                onClick={handleConfirmAddress}
                disabled={confirming}
                className="w-full px-6 py-3.5 rounded-sm font-bold text-xs uppercase tracking-[0.15em] transition-all flex items-center justify-center gap-2 disabled:opacity-70"
                style={{ background: '#C9A36B', color: '#453c2e' }}
              >
                <span className="material-symbols-outlined text-base">{confirming ? 'hourglass_top' : 'verified'}</span>
                {confirming ? 'Confirming address & checking delivery…' : 'Confirm Address'}
              </button>
              <button
                onClick={onClose}
                disabled={confirming}
                className="w-full px-6 py-3 rounded-sm font-bold text-xs uppercase tracking-[0.15em] border disabled:opacity-50"
                style={{ borderColor: 'rgba(201,163,107,0.3)', color: 'rgba(239,224,205,0.6)' }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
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
              {confirmedPlace && (
                <p className="text-xs mt-2 font-bold" style={{ color: '#4ade80' }}>
                  ✓ Address confirmed — delivery available to {confirmedPlace.city}, {confirmedPlace.state}
                </p>
              )}
              <button onClick={() => setStep('address')} disabled={submitting} className="text-xs mt-2 font-bold uppercase tracking-wider underline disabled:opacity-50" style={{ color: '#C9A36B' }}>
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
                <span>{fmtRs(totals.subtotal + totals.rentalCharges)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span style={{ color: 'rgba(239,224,205,0.6)' }}>Security Deposit (refundable)</span>
                <span>{fmtRs(totals.securityDeposit)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span style={{ color: 'rgba(239,224,205,0.6)' }}>Delivery Charges</span>
                <span>{totals.deliveryCharge ? fmtRs(totals.deliveryCharge) : 'Free'}</span>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between text-sm">
                  <span style={{ color: 'rgba(239,224,205,0.6)' }}>Discount</span>
                  <span>−{fmtRs(totals.discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold mt-2 pt-2" style={{ borderTop: '1px solid rgba(201,163,107,0.2)', color: '#fdd397' }}>
                <span>Total</span>
                <span>{fmtRs(totals.total)}</span>
              </div>
            </section>

            <div className="flex flex-col gap-3 mt-6">
              <button
                onClick={() => onConfirmPay({ name, phone, address })}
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
          </>
        )}
      </div>
    </div>
  );
}
