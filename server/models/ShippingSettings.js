const mongoose = require('mongoose');

// Singleton admin-configurable shipping defaults — always the one document
// with _id: 'default'. This is genuinely internal business policy (how
// long YOUR team takes to pack and hand a parcel to the courier), not
// something any external API provides, so unlike the Geoapify/ShipPrime
// integrations this is deliberately just a plain admin setting with a
// sensible starting default, editable from the admin panel.
const shippingSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'default' },
    // Days between an order being confirmed and the parcel actually being
    // handed to the courier — added on top of ShipPrime's outbound
    // transit estimate (see services/logisticsBuffer.js) to get the full
    // dispatch buffer. Product.prepDays (if ever added) would override
    // this per-product; no product-level override exists yet — every
    // product uses this single default for now.
    defaultPrepDays: { type: Number, required: true, default: 1, min: 0 },
  },
  { timestamps: true }
);

shippingSettingsSchema.statics.getSettings = async function () {
  let doc = await this.findById('default');
  if (!doc) doc = await this.create({ _id: 'default' });
  return doc;
};

module.exports = mongoose.model('ShippingSettings', shippingSettingsSchema);
