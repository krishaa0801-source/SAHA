const mongoose = require('mongoose');
const { SIZE_ENUM } = require('./Product');

// Every physical garment your business owns, one document per copy —
// see docs/physical-unit-inventory-feasibility-audit.md for the full
// design rationale. Product stays the catalog listing (name, price,
// images, description); this is the physical inventory behind it.
//
//   Product "Black Suit"
//     InventoryUnit 1047 (size M)
//     InventoryUnit 1048 (size M)
//     InventoryUnit 1049 (size L)
//
// Modeled as its own top-level collection (Option A in the audit above),
// the same shape as RodAssignment's product-join pattern — a top-level
// collection with its own indexes serves "all size-M units of product X
// that are free for date range Y" far better than an embedded array on
// Product would, and keeps unit-status churn off the document every other
// admin product edit also writes to.
const UNIT_STATUSES = [
  'available',
  'reserved',
  'in_transit_to_customer',
  'rented',
  'returning',
  'inspection',
  'cleaning',
  'damaged',
  'maintenance',
  'retired',
];

// Only these statuses mean "physically usable, may be offered for a NEW
// rental" — every other status excludes the unit regardless of whether
// BookedDate has any row for the requested days. Unit STATUS and DATE
// availability are deliberately two separate checks (see the audit doc,
// Section 7) — this list is the status half of that check.
const RENTABLE_STATUSES = ['available'];

const inventoryUnitSchema = new mongoose.Schema(
  {
    // The 4-digit, human-readable inventory tag ("1047") — NOT the Mongo
    // _id (that stays a normal auto-generated ObjectId, same as every
    // other collection here). Globally unique across the whole
    // inventory, admin-assigned, and immutable once set: `immutable`
    // makes Mongoose reject any attempt to change it on an existing
    // document, so the one thing that must never change can't, even by
    // accident.
    unitId: {
      type: String,
      required: true,
      immutable: true,
      match: /^[1-9]\d{3}$/, // exactly 4 digits, first digit non-zero — see the audit's Section 5 for why 1000-9999, not 0000-9999
    },
    // Product._id is a generated hex STRING, not an ObjectId (see
    // models/Product.js) — same convention every other productId
    // reference (Cart/Order/Booking/BookedDate/RodAssignment) already
    // follows.
    productId: { type: String, ref: 'Product', required: true },
    size: { type: String, enum: SIZE_ENUM, required: true },
    status: { type: String, enum: UNIT_STATUSES, default: 'available' },
    // Free-text admin note (e.g. "small stain on left cuff") — deliberately
    // not its own enum; condition doesn't gate bookability the way status
    // does, so it doesn't need one.
    condition: { type: String, default: '', trim: true },
  },
  { timestamps: true }
);

// The actual duplicate-Unit-ID guard — a database-level unique index, not
// merely an application-level check (an app-level "is this ID taken?"
// read-then-write has a race window; the unique index rejects a
// concurrent duplicate atomically, the same mechanism BookedDate already
// relies on for its own uniqueness guarantee).
inventoryUnitSchema.index({ unitId: 1 }, { unique: true });
// The unit-selection algorithm's core query: "size-M units of product X
// that are currently rentable" (services/unitSelection.js).
inventoryUnitSchema.index({ productId: 1, size: 1, status: 1 });
// "every unit of this product" — the admin Units screen's per-product view.
inventoryUnitSchema.index({ productId: 1 });

const InventoryUnit = mongoose.model('InventoryUnit', inventoryUnitSchema);
module.exports = InventoryUnit;
module.exports.UNIT_STATUSES = UNIT_STATUSES;
module.exports.RENTABLE_STATUSES = RENTABLE_STATUSES;
