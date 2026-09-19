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
    // Set only by server/services/addressVerification.js, after BOTH a
    // Geoapify city/state/pincode consistency check and a ShipPrime
    // serviceability check pass — never set directly from client input.
    // Any subsequent edit to `address` must re-verify before this can be
    // true again (see routes/auth.js PUT /me) — a verified flag that
    // silently survived an unverified edit would be worse than no flag
    // at all.
    addressVerified: { type: Boolean, default: false },
    addressVerifiedAt: { type: Date, default: null },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
