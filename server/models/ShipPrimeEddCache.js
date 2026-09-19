const mongoose = require('mongoose');

// Caches ShipPrime's /v1/forward/edd answer for one pickup->delivery PIN
// pair. TTL is 24 hours — NOT indefinite like PinLocationCache — because
// ShipPrime's own documentation says these figures "come from delivered
// ShipPrime shipments over the trailing 90 days and are recomputed once a
// day," so a cache older than a day is genuinely stale, unlike a PIN's
// permanent geographic identity (see server/models/PinLocationCache.js).
const shipPrimeEddCacheSchema = new mongoose.Schema(
  {
    key: { type: String, required: true }, // `${pickupPincode}:${deliveryPincode}`
    pickupPincode: { type: String, required: true },
    deliveryPincode: { type: String, required: true },
    minDays: { type: Number, required: true },
    maxDays: { type: Number, required: true },
    basedOn: { type: String, default: '' }, // CITY | STATE | ZONE | NETWORK — confidence, most to least specific
    zone: { type: String, default: '' }, // empty = ShipPrime's own "pincode may be unrecognized" hint
    fetchedAt: { type: Date, required: true },
  },
  { timestamps: true }
);

shipPrimeEddCacheSchema.index({ key: 1 }, { unique: true });

module.exports = mongoose.model('ShipPrimeEddCache', shipPrimeEddCacheSchema);
