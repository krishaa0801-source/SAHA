const mongoose = require('mongoose');

// Snapshotted from the address the customer confirmed AT CHECKOUT (see
// Payment.checkoutAddress and routes/payments.js fulfillPayment) — NOT
// read from the live User.address, since checkout lets the customer edit
// the delivery address for just this order without touching their saved
// profile. Same principle as basePrice/tierMultiplier below either way: a
// later profile edit, or even account deletion, must never alter what an
// already-placed order says it shipped to. This is what an eventual
// ShipPrime shipment (POST /v1/forward) would read deliveryAddress from.
const shippingAddressSchema = new mongoose.Schema(
  {
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    houseNumber: { type: String, default: '' },
    buildingName: { type: String, default: '' },
    street: { type: String, default: '' },
    locality: { type: String, default: '' },
    landmark: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    pincode: { type: String, default: '' },
  },
  { _id: false }
);

// Tracks the real ShipPrime forward shipment for this order (see
// server/services/shipprime.js createForwardShipment) — 'not_created' is
// the only status this app can currently produce: real shipment creation
// needs a package weight (ShipPrime's POST /v1/forward requires
// `weightGrams`, > 0), and nothing in this project's Product/Order model
// tracks a garment's weight, so calling that endpoint would mean
// inventing a number. This subdocument exists so the data model is ready
// the moment that's added — see docs/ for the exact blocker — without
// ever having silently pretended a shipment was created when none was.
const shipmentSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['not_created', 'created', 'failed'], default: 'not_created' },
    blockedReason: { type: String, default: '' },
    awb: { type: String, default: '' },
    courier: { type: String, default: '' },
    labelUrl: { type: String, default: '' },
    shipprimeOrderId: { type: String, default: '' },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    productId: { type: String, default: '' },
    // The specific physical garment this order was fulfilled with (see
    // models/InventoryUnit.js), snapshotted the moment the order is
    // created — same principle as basePrice/tierMultiplier below: a later
    // admin change (or the unit being retired) must never rewrite which
    // physical item this historical order actually used. Empty string for
    // every order placed before unit-aware booking shipped — there's no
    // honest way to know which physical copy fulfilled those, so it's
    // left blank rather than guessed (see
    // docs/physical-unit-inventory-feasibility-audit.md Section 13).
    unitId: { type: String, default: '' },
    name: { type: String, required: true },
    category: { type: String, default: '' },
    size: { type: String, required: true },
    from: { type: String, required: true },
    to: { type: String, required: true },
    days: { type: Number, required: true },
    // Snapshotted at order time from services/pricing.js's
    // calculateRentalPrice(), so a later change to the product's base
    // price (or, in theory, the tier rules) never rewrites history —
    // this order stays priced exactly as it was charged.
    basePrice: { type: Number, required: true },
    tierMultiplier: { type: Number, required: true },
    tierLabel: { type: String, required: true },
    // rentalTotal is the rental-only charge (basePrice × tierMultiplier ×
    // qty) — what `total` used to mean before security deposits existed.
    // `total` now means what it always displayed as everywhere in the UI
    // ("Total Paid"): rentalTotal + securityDeposit, this line's full
    // share of the actual Razorpay charge.
    rentalTotal: { type: Number, required: true },
    securityDeposit: { type: Number, required: true, default: 0 },
    total: { type: Number, required: true },
    status: { type: String, enum: ['confirmed', 'completed', 'cancelled'], default: 'confirmed' },
    // Deposit lifecycle — only meaningful once status is 'completed' (see
    // server/routes/admin/orders.js, the only place these change after
    // creation). depositNote is an internal admin reason (e.g. "Minor
    // stain") and must never be sent to a customer-facing endpoint — see
    // routes/orders.js's .select('-depositNote').
    depositStatus: { type: String, enum: ['pending', 'refunded', 'forfeited', 'partially_refunded'], default: 'pending' },
    depositRefundAmount: { type: Number, default: 0 },
    depositNote: { type: String, default: '' },
    razorpayOrderId: { type: String, default: '' },
    razorpayPaymentId: { type: String, default: '' },
    shippingAddress: { type: shippingAddressSchema, default: () => ({}) },
    shipment: { type: shipmentSchema, default: () => ({ status: 'not_created', blockedReason: 'Product weight data not available — see server/services/shipprime.js createForwardShipment.' }) },
  },
  { timestamps: true }
);

// The admin dashboard's "recent orders" query sorts by createdAt across
// ALL users (server/routes/admin/dashboard.js), so the per-user index
// above doesn't help it — this does.
orderSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Order', orderSchema);
