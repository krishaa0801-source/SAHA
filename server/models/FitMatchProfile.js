const mongoose = require('mongoose');

// One profile per user. Uniqueness is enforced by findOneAndUpdate's
// upsert in routes/fitMatch.js (keyed on userId from the session, never
// from the request body) rather than relying on the schema-level unique
// index alone to prevent duplicates under a race — the index is still
// here as a hard backstop at the DB layer.
//
// Measurements are stored exactly as the customer entered them, in `unit`
// ('in' or 'cm'); server/services/fitMatch/measurements.js normalizes to
// inches for calculation. Range checks live there too (they're
// unit-dependent), so the schema only guards against non-positive values.
//
// Legacy profiles saved by the pre-BRD form have no `unit` (bust/waist/hip
// in inches, height in cm) plus `shoulderWidth` / `recommendedSize`, which
// the BRD engine doesn't use. Those fields are kept, not deleted, so
// existing data is preserved; profileToInches() reads both shapes.
const fitMatchProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    unit: { type: String, enum: ['in', 'cm'] },
    bust: { type: Number, required: true, min: 0 },
    waist: { type: Number, required: true, min: 0 },
    hip: { type: Number, required: true, min: 0 },
    height: { type: Number, required: true, min: 0 },
    // Top of shoulder to floor — the denominator of the BRD's dress
    // Length_Ratio (server/services/fitMatch/length.js).
    shoulderHeight: { type: Number, min: 0 },
    preferredFit: { type: String, enum: ['FITTED', 'REGULAR', 'RELAXED', null], default: null },
    measuredAt: { type: Date },
    // Legacy (pre-BRD) — read-only history, see above.
    shoulderWidth: { type: Number },
    recommendedSize: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('FitMatchProfile', fitMatchProfileSchema);
