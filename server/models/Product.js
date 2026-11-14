const mongoose = require('mongoose');

const SIZE_ENUM = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

// Saha Fit Match data for ONE size, all in INCHES (validated in
// server/services/fitMatch/garmentInput.js). Ranges are the BODY
// measurements the size accommodates — for stretch garments, the stretched
// range (BRD: "Bust 32–36"). `length` is the garment's shoulder-to-hem
// length. Every field is optional and null by default: products that
// predate Fit Match simply have no fit data and get "insufficient data"
// rather than an invented recommendation.
const sizeFitSchema = new mongoose.Schema(
  {
    bustMin: { type: Number, default: null, min: 0 },
    bustMax: { type: Number, default: null, min: 0 },
    waistMin: { type: Number, default: null, min: 0 },
    waistMax: { type: Number, default: null, min: 0 },
    hipMin: { type: Number, default: null, min: 0 },
    hipMax: { type: Number, default: null, min: 0 },
    length: { type: Number, default: null, min: 0 },
  },
  { _id: false }
);

// One row per size the product is offered in. `quantity` is display-only
// (shown in the admin UI and product sidebar) — it does NOT feed the
// booking engine. Availability is still governed entirely by
// server/services/booking.js + BookedDate, which blocks a date range for
// a size the moment ANY confirmed booking exists for it, same as before
// this schema changed — that decision was made deliberately so the
// race-safe booking guarantees never had to change.
const sizeSchema = new mongoose.Schema(
  {
    size: { type: String, enum: SIZE_ENUM, required: true },
    quantity: { type: Number, min: 0, default: 0 },
    fit: { type: sizeFitSchema, default: undefined },
  },
  { _id: false }
);

// Garment-level Fit Match characteristics (BRD v1.0 §4.2).
const fitProfileSchema = new mongoose.Schema(
  {
    stretchLevel: { type: String, enum: ['NONE', 'LOW', 'MEDIUM', 'HIGH', null], default: null },
    fitType: { type: String, enum: ['BODYCON', 'FITTED', 'REGULAR', 'RELAXED', 'OVERSIZED', null], default: null },
    lengthType: { type: String, enum: ['MINI', 'ABOVE_KNEE', 'KNEE', 'MIDI', 'MAXI', 'FLOOR', null], default: null },
  },
  { _id: false }
);

const galleryImageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    thumbnailUrl: { type: String, required: true },
    order: { type: Number, required: true },
  },
  { _id: false }
);

// Denormalized from Review (see routes/admin/reviews.js's
// recomputeProductRating) rather than aggregated live on every read —
// the public product LIST endpoint returns up to 500 products per
// request, so a live $avg over Reviews for each one isn't worth it.
const ratingSchema = new mongoose.Schema(
  {
    average: { type: Number, default: 0 },
    count: { type: Number, default: 0 },
  },
  { _id: false }
);

// The catalog's authoritative source of truth. _id is a generated hex
// string (see server/routes/admin/products.js) rather than a Mongo
// ObjectId — every existing `productId: String` reference in Cart, Order,
// Booking, and BookedDate already expects a plain string, so nothing
// downstream needed to change when this model moved from the old
// hardcoded-generator schema to a real admin-managed one.
const productSchema = new mongoose.Schema(
  {
    _id: { type: String },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true }, // Category.slug
    brand: { type: String, default: '', trim: true },
    description: { type: String, default: '', trim: true },
    // Optional free-text search attributes (Style Vault search matches
    // them alongside name/brand/description and the Fit Match length).
    // Empty for products that predate them — nothing reads them as
    // required.
    color: { type: String, default: '', trim: true, maxlength: 60 },
    material: { type: String, default: '', trim: true, maxlength: 60 },
    // Base Rental Price — a flat one-time fee, not a daily rate. The
    // actual charge for a given rental is this × a tier multiplier from
    // services/pricing.js (1x for 1-2 days, 1.3x for 3-7, 1.5x for 8+),
    // never × number of days.
    price: { type: Number, required: true, min: 0 },
    // Refundable Security Deposit — entirely separate from the rental
    // price above (server/services/pricing.js keeps the two apart end to
    // end: coupons discount the rental price only, never this). Defaults
    // to 0 purely so products that predate this field still read cleanly;
    // the admin form itself requires a positive value on every create/edit.
    securityDeposit: { type: Number, required: true, min: 0, default: 0 },
    sizes: { type: [sizeSchema], default: [] },
    image: { type: String, required: true }, // hanger PNG URL (Cloudinary — see server/services/imageProcessor.js)
    galleryImages: { type: [galleryImageSchema], default: [] },
    status: { type: String, enum: ['available', 'rented', 'hidden'], default: 'available' },
    rating: { type: ratingSchema, default: () => ({ average: 0, count: 0 }) },
    // The garment's left-to-right slot on its clothing rod, 1-based and
    // sequential *within a category* — a "rod" on public/vault.html IS one
    // Category (see its renderVault()), so two products in different
    // categories legitimately share a number. Owned end to end by
    // server/services/rodOrder.js, which is the only place that ever
    // writes it; nothing else should set it directly.
    //
    // `null` (products that predate this field) is a valid state on
    // purpose: the { rodPosition: 1, createdAt: -1 } sort below puts
    // un-numbered products first in newest-first order — exactly the order
    // the vault showed before rod positions existed — so an un-backfilled
    // rod looks unchanged until something numbers it.
    rodPosition: { type: Number, default: null, min: 1 },
    // Saha Fit Match — see fitProfileSchema / sizeFitSchema above.
    fitProfile: { type: fitProfileSchema, default: undefined },
  },
  { timestamps: true }
);

// Covers the public list's category filter and the admin dashboard's
// status-filtered "recently added" query (server/routes/admin/dashboard.js,
// server/routes/products.js).
productSchema.index({ category: 1 });
productSchema.index({ status: 1, createdAt: -1 });
// Covers both halves of rod ordering: server/services/rodOrder.js reading
// one whole rod in order, and the public list's `sort=rod`
// (server/services/productQuery.js).
productSchema.index({ category: 1, rodPosition: 1 });

module.exports = mongoose.model('Product', productSchema);
module.exports.SIZE_ENUM = SIZE_ENUM;
