// Single source of truth for every rupee this app charges. Nothing here
// ever accepts a price or total from the client — every number is
// derived from a Product document fetched from MongoDB plus the dates/
// qty/coupon the client asked for.
//
// TAX_RATE is a placeholder until the business defines real policy — it's
// conservative (0% never overcharges a customer) and is a one-line change
// once you have a real number. The old frontend math never charged tax
// either, so this doesn't change what anyone pays today.
//
// Security deposits are tracked entirely separately from rental pricing:
// they're added to the grand total AFTER discount and tax are computed
// (coupons never reduce a deposit, and it's never taxed), and every
// per-line figure keeps the two apart (lineRentalCharge vs.
// lineSecurityDeposit) so a refund/forfeit later never has to guess which
// part of a line's total was which.

const TAX_RATE = 0; // e.g. 0.05 for 5% GST — ask the business before enabling.

// Tiered rental pricing. This replaced the old "price per day × number of
// days" model — a rental is a ONE-TIME flat fee for the whole date range,
// chosen by which bucket the day count falls in. The buckets are admin-
// editable (Admin > Pricing & Delivery, models/PricingSettings.js) and
// pushed in here by services/pricingConfig.js via setRentalTiers(); until
// then — and in tests — they're the original fixed tiers below.
//
// Tiers are given as starting days ([{fromDay, multiplier}]); each one
// runs to the day before the next starts and the last is open-ended, so
// the ranges can never overlap or leave a gap.
function tierLabel(min, max) {
  if (max === Infinity) return `${min}+ Days`;
  if (min === max) return `${min} Day${min === 1 ? '' : 's'}`;
  return `${min}–${max} Days`;
}

function buildTiers(starts) {
  const sorted = [...starts].sort((a, b) => a.fromDay - b.fromDay);
  return sorted.map((t, i) => {
    const min = t.fromDay;
    const max = i + 1 < sorted.length ? sorted[i + 1].fromDay - 1 : Infinity;
    return { min, max, multiplier: t.multiplier, label: tierLabel(min, max) };
  });
}

const DEFAULT_TIER_STARTS = [
  { fromDay: 1, multiplier: 1 },
  { fromDay: 3, multiplier: 1.3 },
  { fromDay: 8, multiplier: 1.5 },
];

let rentalTiers = buildTiers(DEFAULT_TIER_STARTS);

function setRentalTiers(starts) {
  rentalTiers = buildTiers(starts);
}

function getRentalTiers() {
  return rentalTiers;
}

// Order matters: the first tier whose range contains `days` wins.
function getPricingTier(days) {
  return rentalTiers.find((t) => days >= t.min && days <= t.max) || rentalTiers[rentalTiers.length - 1];
}

// Delivery is free unless the PIN falls in an admin-defined delivery
// group (Admin > Pricing & Delivery). A group's pincodes are exact 6-digit
// PINs or prefixes ending in "*"; the first matching group wins. Pure —
// the groups are passed in, so this never touches the database itself.
function pinMatches(pattern, pin) {
  const p = String(pattern || '').trim();
  if (!p) return false;
  if (p.endsWith('*')) return pin.startsWith(p.slice(0, -1));
  return p === pin;
}

function deliveryChargeForPin(pin, groups) {
  const cleanPin = String(pin || '').trim();
  if (!/^[1-9]\d{5}$/.test(cleanPin)) return 0;
  const group = (groups || []).find((g) => (g.pincodes || []).some((p) => pinMatches(p, cleanPin)));
  return group ? Math.max(0, Number(group.charge) || 0) : 0;
}

// THE one place the app turns a product's base price + a day count into
// money. Every rental total anywhere — cart, checkout, Razorpay amount,
// Order records, admin displays — must go through this (directly or via
// priceLine below) so they can never disagree.
function calculateRentalPrice(basePrice, days) {
  const tier = getPricingTier(days);
  return { basePrice, days, tierLabel: tier.label, tierMultiplier: tier.multiplier, total: basePrice * tier.multiplier };
}

const { computeDiscount } = require('./couponService');
const { getDetailImage } = require('../utils/productImage');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Returns the inclusive day count for a rental, or null if the range is
// missing, malformed, or backwards — callers must treat null as a reject.
function diffDays(from, to) {
  if (typeof from !== 'string' || typeof to !== 'string') return null;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return null;
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end < start) return null;
  return Math.round((end - start) / 86400000) + 1;
}

// Validates one cart line against its authoritative Product document.
// Returns a priced line, or { error } if the request can't be honored —
// callers decide whether that's a 400 (new item) or a silent drop
// (existing cart item whose product/size became unavailable).
function priceLine({ product, size, qty, from, to }) {
  if (!product || product.status === 'hidden') {
    return { error: 'That item is no longer available.' };
  }
  const safeQty = Math.max(1, Math.min(5, Number(qty) || 1));
  // product.sizes is [{size, quantity}]. quantity does NOT make booking
  // multi-unit-aware (see models/Product.js) — the date-range exclusivity
  // in services/booking.js is unchanged — but a size with quantity 0 is
  // simply not offered at all, so it's excluded here too (this is what
  // makes an unavailable size actually disabled, not just visually
  // greyed out on the frontend). `sizeNames` — what's sent back to the
  // client — stays a plain string[] of the sizes that ARE offered (see
  // client/src/lib/cart.ts CartItem.sizes).
  const sizeNames = product.sizes.filter((s) => s.quantity > 0).map((s) => s.size);
  if (!size || !sizeNames.includes(size)) {
    return { error: `Size "${size}" isn't available for ${product.name}.` };
  }
  const days = diffDays(from, to);
  if (days === null) {
    return { error: 'Choose a valid rental start and end date.' };
  }

  const unitPricing = calculateRentalPrice(product.price, days);
  // lineSubtotal/lineRentalCharge keep their old names (calculateTotals
  // and every consumer of it — CartSummary's "Subtotal"/"Rental Charges"
  // rows — sum these two independently) but now mean something new:
  // lineSubtotal is the base price × qty, and lineRentalCharge is the
  // tier premium on top of it (0 for the 1x tier). The two still always
  // add up to lineTotal.
  const lineSubtotal = unitPricing.basePrice * safeQty;
  const lineRentalCharge = (unitPricing.total - unitPricing.basePrice) * safeQty;
  // Security deposit scales with qty (each physical unit rented needs its
  // own deposit) but is completely untouched by the day count/tier — it's
  // a flat refundable hold, not rental revenue.
  const unitSecurityDeposit = product.securityDeposit || 0;
  const lineSecurityDeposit = unitSecurityDeposit * safeQty;

  return {
    productId: product._id,
    name: product.name,
    brand: product.brand,
    category: product.category,
    image: getDetailImage(product), // detail/gallery photo, never the hanger listing image (see GarmentPhoto.jsx)
    sizes: sizeNames,
    size,
    qty: safeQty,
    from,
    to,
    days,
    unitPrice: product.price,
    basePrice: unitPricing.basePrice,
    tierLabel: unitPricing.tierLabel,
    tierMultiplier: unitPricing.tierMultiplier,
    lineSubtotal,
    lineRentalCharge,
    lineTotal: lineSubtotal + lineRentalCharge, // rental only — deposit is never folded into this
    unitSecurityDeposit,
    lineSecurityDeposit,
  };
}

// Aggregates already-priced lines (from priceLine) into the order summary.
// `total` is the exact amount charged via Razorpay. `coupon` must already
// be a *validated* Coupon document (or null) — see services/couponService.js
// findValidCoupon(); this function never looks anything up itself, it only
// applies a discount it's handed. `deliveryCharge` is the order's charge
// for its delivery PIN (deliveryChargeForPin) — 0 means free delivery.
function calculateTotals(lines, coupon, deliveryChargeForOrder = 0) {
  let subtotal = 0;
  let rentalCharges = 0;
  let securityDeposit = 0;
  lines.forEach((l) => {
    subtotal += l.lineSubtotal;
    rentalCharges += l.lineRentalCharge;
    securityDeposit += l.lineSecurityDeposit;
  });

  const deliveryCharge = lines.length ? Math.max(0, Number(deliveryChargeForOrder) || 0) : 0;
  // `base` — what coupons discount and what tax is computed on — is
  // rental-only, same as before security deposits existed. Deposit is
  // added to `total` afterward, untouched by either.
  const base = subtotal + rentalCharges;
  const discount = computeDiscount(coupon, base);

  const taxableBase = Math.max(base + deliveryCharge - discount, 0);
  const tax = Math.round(taxableBase * TAX_RATE);
  const total = taxableBase + tax + securityDeposit;

  return { subtotal, rentalCharges, deliveryCharge, discount, tax, securityDeposit, total };
}

module.exports = {
  TAX_RATE,
  DEFAULT_TIER_STARTS,
  buildTiers,
  setRentalTiers,
  getRentalTiers,
  getPricingTier,
  deliveryChargeForPin,
  calculateRentalPrice,
  diffDays,
  priceLine,
  calculateTotals,
};
