const mongoose = require('mongoose');

// Singleton admin-configurable pricing policy — always the one document
// with _id: 'default', same pattern as ShippingSettings. Read through
// services/pricingConfig.js (never directly by request handlers), which
// keeps services/pricing.js's synchronous math fed with the current values.

// One rental pricing tier. Tiers are stored by their STARTING day only —
// each tier runs until the day before the next one starts, and the last
// is open-ended — so the admin can never save overlapping or gapped
// ranges. The first tier always starts at day 1.
const tierSchema = new mongoose.Schema(
  {
    fromDay: { type: Number, required: true, min: 1 },
    multiplier: { type: Number, required: true, min: 0.01 },
  },
  { _id: false }
);

// A group of delivery PIN codes sharing one delivery charge. `pincodes`
// holds exact 6-digit PINs ("400050") or prefixes ending in "*" ("4006*").
// A PIN in no group is delivered free.
const deliveryGroupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    charge: { type: Number, required: true, min: 0 },
    pincodes: { type: [String], default: [] },
  },
  { _id: false }
);

// Today's exact tiers (1–2 days 1×, 3–7 days 1.3×, 8+ days 1.5×) — what
// services/pricing.js always used before this became editable, so a fresh
// install charges exactly what it did before.
const DEFAULT_TIERS = [
  { fromDay: 1, multiplier: 1 },
  { fromDay: 3, multiplier: 1.3 },
  { fromDay: 8, multiplier: 1.5 },
];

const pricingSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'default' },
    tiers: { type: [tierSchema], default: () => DEFAULT_TIERS.map((t) => ({ ...t })) },
    deliveryGroups: { type: [deliveryGroupSchema], default: [] },
  },
  { timestamps: true }
);

pricingSettingsSchema.statics.getSettings = async function () {
  let doc = await this.findById('default');
  if (!doc) doc = await this.create({ _id: 'default' });
  return doc;
};

module.exports = mongoose.model('PricingSettings', pricingSettingsSchema);
module.exports.DEFAULT_TIERS = DEFAULT_TIERS;
