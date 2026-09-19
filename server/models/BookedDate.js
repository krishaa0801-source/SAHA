const mongoose = require('mongoose');

// The actual race-condition guard. MongoDB has no built-in way to reject
// a new document whose date RANGE overlaps an existing document's range
// — a unique index can only reject an exact duplicate key. So instead of
// storing one row per booking and hoping a transaction catches the
// overlap (it won't — two transactions inserting two different Booking
// documents never touch the same document, so MongoDB's write-conflict
// detection never fires, even if their date ranges overlap), every
// booked date is decomposed into one row per calendar day.
//
// The unique index below turns "is Aug 12 already booked for unit 1047"
// into an exact-key lookup, which MongoDB *does* enforce atomically
// under concurrency — the storage engine itself guarantees that of two
// simultaneous inserts for the same (unitId, date), exactly one succeeds
// and the other gets a duplicate-key error. That guarantee is what makes
// reserveBooking() in server/services/booking.js safe against two
// customers being assigned the same physical garment for overlapping
// dates at the same instant.
//
// unitId (not productId) is the key now — see
// docs/physical-unit-inventory-feasibility-audit.md Section 11. Keying on
// productId alone (the pre-unit design) meant booking ANY size of a
// product blocked the entire product for those dates; keying on unitId
// lets two different physical units of the SAME product be booked for the
// SAME day by two different customers, which is exactly correct — they're
// different garments. productId is kept as a plain (non-unique-index)
// field purely for querying (e.g. the admin dashboard's "currently
// rented" stat below) — unitId is the sole authoritative inventory key.
const bookedDateSchema = new mongoose.Schema({
  // Required on every row this app creates going forward (reserveBooking
  // always assigns a unit before writing BookedDate — see
  // services/booking.js). NOT marked `required` at the Mongo level via a
  // hard schema constraint that would break existing data: pre-unit
  // BookedDate rows created before this field existed have no unitId at
  // all, and Mongoose only validates documents on write, never on read —
  // those rows stay exactly as they are, untouched (see the migration
  // notes in scripts/migrateProductsToInventoryUnits.js and
  // docs/physical-unit-inventory-feasibility-audit.md Section 13 for why
  // fabricating a unit for them would be dishonest, not a fix).
  unitId: { type: String, ref: 'InventoryUnit', default: null },
  productId: { type: String, ref: 'Product', required: true },
  date: { type: String, required: true }, // YYYY-MM-DD, one document per occupied calendar day
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
});

// A PARTIAL index, not a sparse one — verified empirically before this
// shipped, because the two behave differently for a compound key: sparse
// only skips a document when EVERY indexed field is missing, so a legacy
// row (missing unitId, but `date` always present) would still be indexed
// as unitId:null and collide with every OTHER legacy row sharing that
// date across the whole catalog. A partial index with an explicit
// $exists filter is the correct tool — it excludes any document lacking
// unitId from the constraint entirely, regardless of what else the
// document has.
bookedDateSchema.index({ unitId: 1, date: 1 }, { unique: true, partialFilterExpression: { unitId: { $exists: true } } });
// The admin dashboard's "currently rented" stat (BookedDate.distinct
// ('productId', { date: today })) filters on `date` alone — this is what
// that query actually uses.
bookedDateSchema.index({ date: 1 });
// "every blocked day for this product, across all its units" — used by
// the unit-aware getMonthAvailability() to aggregate per-unit rows back
// into a single per-day product view.
bookedDateSchema.index({ productId: 1, date: 1 });

module.exports = mongoose.model('BookedDate', bookedDateSchema);
