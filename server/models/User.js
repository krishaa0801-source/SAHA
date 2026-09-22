const mongoose = require('mongoose');

// Replaces the old flat address/city/pin strings with the structured
// shape ShipPrime's real address fields actually need (see
// server/services/shipprime.js createForwardShipment — pickupAddress/
// deliveryAddress require exactly this breakdown, not a single free-text
// line). Nothing in the schema enforces completeness here — an account
// can exist with an empty address — that's enforced at the route layer
// (server/routes/auth.js) only when the customer actually submits the
// Delivery Address section, so unrelated profile edits (e.g. just
// changing a name) are never blocked by an incomplete address.
const addressSchema = new mongoose.Schema(
  {
    houseNumber: { type: String, default: '', trim: true },
    buildingName: { type: String, default: '', trim: true },
    street: { type: String, default: '', trim: true },
    locality: { type: String, default: '', trim: true },
    landmark: { type: String, default: '', trim: true }, // optional, never required
    city: { type: String, default: '', trim: true },
    state: { type: String, default: '', trim: true },
    pincode: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    fname: { type: String, required: true, trim: true },
    lname: { type: String, default: '', trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, default: '', trim: true },
    address: { type: addressSchema, default: () => ({}) },
    // No verified/confirmed flag stored here on purpose — address
    // validation against Geoapify/ShipPrime now happens at CHECKOUT, not
    // on the profile, and always re-runs fresh for the order actually
    // being placed rather than trusting a cached flag from whenever the
    // profile was last saved (see server/services/addressVerification.js
    // and client/src/components/CheckoutAddressStep.tsx).
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
