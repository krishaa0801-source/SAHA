const mongoose = require('mongoose');

// The confirmed-rental record. Field names deliberately mirror Order's
// (user/productId/from/to) since a Booking is created alongside its
// Order at the same moment — see server/services/booking.js.
//
// Overlap rejection itself is NOT enforced here (a Mongoose schema can't
// express "no other document with an intersecting date range") — it's
// enforced by BookedDate's unique index. This collection is the
// human-readable record; BookedDate is the mechanism.
const bookingSchema = new mongoose.Schema(
  {
    productId: { type: String, ref: 'Product', required: true, index: true },
    // The specific physical garment this booking actually reserved (see
    // models/InventoryUnit.js) — `null` on every booking made before
    // unit-aware reservation shipped, since there's no honest way to
    // retroactively say which physical copy fulfilled a historical order
    // (see docs/physical-unit-inventory-feasibility-audit.md Section 13).
    // A new booking always sets this; the field stays optional purely for
    // that historical compatibility.
    unitId: { type: String, ref: 'InventoryUnit', default: null, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    from: { type: String, required: true }, // rental start date, YYYY-MM-DD
    to: { type: String, required: true }, // rental end date, YYYY-MM-DD (inclusive)
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    paymentStatus: { type: String, enum: ['paid', 'refunded'], default: 'paid' },
    status: { type: String, enum: ['confirmed', 'cancelled', 'completed'], default: 'confirmed' },
  },
  { timestamps: true }
);

bookingSchema.index({ productId: 1, from: 1, to: 1 });
// The admin Unit Detail view's current/upcoming/history queries (see
// routes/admin/units.js) all filter on unitId + date range.
bookingSchema.index({ unitId: 1, from: 1, to: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
