const mongoose = require('mongoose');

// One garment hanging in one place on one rod.
//
// This is the join between Product and Category ("rod") that lets a single
// clothing item hang on several rods at once WITHOUT duplicating the
// product record — Product._id appears once per rod it is assigned to, and
// each row carries its own `position` on that rod.
//
//   product | rod          | position
//   --------|--------------|---------
//   123     | date-night   | 4
//   123     | work-chic    | 8
//   123     | vacay        | 2
//
// Positions are scoped to `rod`, so moving the item on one rod cannot
// disturb its slot on any other — two different rods holding the same
// position number is normal and correct.
//
// Relationship to Product.category: `category` is still the product's
// PRIMARY rod and keeps every meaning it already had (it is snapshotted
// onto Order lines in services/pricing.js and is what coupon
// restrictedCategories matches against in services/couponService.js), so
// none of that behaviour changed. server/services/rodOrder.js maintains
// the invariant that a product's primary category always has a row here,
// which is why a product that only ever hangs on one rod behaves exactly
// as it did before rod assignments existed.
const rodAssignmentSchema = new mongoose.Schema(
  {
    // Product._id is a generated hex STRING, not an ObjectId (see
    // models/Product.js) — same as every other productId reference in
    // Cart/Order/Booking/BookedDate.
    product: { type: String, required: true },
    rod: { type: String, required: true }, // Category.slug
    position: { type: Number, required: true, min: 1 },
  },
  { timestamps: true }
);

// The structural guarantee that one garment can't be hung twice in the
// same place. Everything that writes assignments goes through
// services/rodOrder.js, but this is what makes it impossible regardless.
rodAssignmentSchema.index({ product: 1, rod: 1 }, { unique: true });
// Reading one rod in order (the admin Rod Order screen, the public list).
rodAssignmentSchema.index({ rod: 1, position: 1 });
// "which rods is this garment on" — the product form and the batch lookup
// that attaches rods to a product list without an N+1.
rodAssignmentSchema.index({ product: 1 });

module.exports = mongoose.model('RodAssignment', rodAssignmentSchema);
