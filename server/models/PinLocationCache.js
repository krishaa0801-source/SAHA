const mongoose = require('mongoose');

// Caches Geoapify's answer for one PIN code so repeated lookups of the
// same PIN (extremely common — Indian PINs cluster heavily, and the same
// shopper often re-checks their own PIN across visits) never re-consume
// paid Geoapify quota. See server/services/geocoding.js, the only writer/
// reader of this collection.
//
// No expiry: a PIN's geographic identity is effectively permanent (unlike
// ShipPrime's serviceability/transit-time answer, which genuinely can
// change and would need a real TTL once that integration exists) — see
// docs/delivery-logistics-feasibility-audit.md Section 15 for why the two
// have different cache lifetimes.
const pinLocationCacheSchema = new mongoose.Schema(
  {
    pin: { type: String, required: true },
    valid: { type: Boolean, required: true },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    country: { type: String, default: '' },
    lat: { type: Number, default: null },
    lon: { type: Number, default: null },
  },
  { timestamps: true }
);

pinLocationCacheSchema.index({ pin: 1 }, { unique: true });

module.exports = mongoose.model('PinLocationCache', pinLocationCacheSchema);
