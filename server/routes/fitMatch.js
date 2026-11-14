const express = require('express');
const FitMatchProfile = require('../models/FitMatchProfile');
const Product = require('../models/Product');
const requireAuth = require('../middleware/requireAuth');
const logger = require('../utils/logger');
const { validateUserMeasurements, CM_PER_INCH } = require('../services/fitMatch/measurements');
const { evaluateProductForUser } = require('../services/fitMatch');

const router = express.Router();

// Shapes a stored profile for the form. Legacy (pre-BRD) profiles have no
// `unit` and stored height in cm with everything else in inches, so they're
// presented in inches (height converted) and flagged `needsUpdate` — the
// customer still has to add shoulder height before the length check works.
function toPublicProfile(profile) {
  if (!profile) return null;
  const legacy = !profile.unit;
  const height = legacy ? Math.round((profile.height / CM_PER_INCH) * 10) / 10 : profile.height;
  return {
    unit: legacy ? 'in' : profile.unit,
    bust: profile.bust,
    waist: profile.waist,
    hip: profile.hip,
    height,
    shoulderHeight: profile.shoulderHeight ?? null,
    preferredFit: profile.preferredFit ?? null,
    measuredAt: profile.measuredAt || profile.updatedAt,
    needsUpdate: legacy || !profile.shoulderHeight,
  };
}

// GET — the logged-in user's saved measurements, or { profile: null }.
// Every query below is scoped to req.session.userId, which comes from the
// server-side session, never from anything the client sends — there is no
// way to read or write another user's profile.
router.get('/', requireAuth, async (req, res) => {
  try {
    const profile = await FitMatchProfile.findOne({ userId: req.session.userId }).lean();
    res.json({ profile: toPublicProfile(profile) });
  } catch (err) {
    res.status(500).json({ error: 'Could not load your Fit Match profile.' });
  }
});

// PUT — create-or-update in one idempotent call (a user only ever has one
// profile). Values are stored as entered, in the chosen unit, with the
// date measured; see server/services/fitMatch/measurements.js for the
// validation rules.
router.put('/', requireAuth, async (req, res) => {
  const check = validateUserMeasurements(req.body);
  if (!check.ok) {
    const fields = check.errors;
    return res.status(400).json({ error: Object.values(fields)[0], fields });
  }
  try {
    const { values, unit, preferredFit } = check;
    const profile = await FitMatchProfile.findOneAndUpdate(
      { userId: req.session.userId },
      {
        $set: {
          userId: req.session.userId,
          unit,
          bust: values.bust,
          waist: values.waist,
          hip: values.hip,
          height: values.height,
          shoulderHeight: values.shoulderHeight,
          preferredFit,
          measuredAt: new Date(),
        },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ profile: toPublicProfile(profile) });
  } catch (err) {
    logger.error('Save Fit Match profile error:', err.message);
    res.status(500).json({ error: 'Could not save your Fit Match profile.' });
  }
});

// GET /products/:productId — the BRD evaluation of every offered size of
// one product against the logged-in user's saved measurements. Computed
// here on every request (never trusted from the browser). Hidden products
// are treated as not found, same as the public product endpoints.
router.get('/products/:productId', requireAuth, async (req, res) => {
  try {
    const [profile, product] = await Promise.all([
      FitMatchProfile.findOne({ userId: req.session.userId }).lean(),
      Product.findOne({ _id: String(req.params.productId), status: { $ne: 'hidden' } })
        .select('sizes fitProfile')
        .lean(),
    ]);
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    if (!profile) return res.json({ profile: null, result: null });
    const result = evaluateProductForUser(product, profile);
    res.json({ profile: toPublicProfile(profile), result });
  } catch (err) {
    logger.error('Fit Match evaluation error:', err.message);
    res.status(500).json({ error: 'Could not calculate your fit for this outfit.' });
  }
});

module.exports = router;
