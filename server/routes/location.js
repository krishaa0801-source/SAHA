const express = require('express');
const { lookupPin } = require('../services/geocoding');
const { resolveDeliveryBuffer } = require('../services/logisticsBuffer');
const { getDeliveryCharge } = require('../services/pricingConfig');
const { locationLimiter } = require('../middleware/rateLimiters');

const router = express.Router();

// Public — a shopper checking their delivery PIN doesn't require being
// signed in, same as GET /api/products/:id/availability. Purely a
// location-identity check (see services/geocoding.js) — this does NOT
// tell the customer whether delivery is actually possible or how long it
// would take; see GET /delivery-buffer below for that.
router.get('/pin/:pin', locationLimiter, async (req, res) => {
  try {
    const pin = String(req.params.pin || '').trim();
    const result = await lookupPin(pin);

    if (result.valid === null) {
      // Couldn't check — genuinely different from "checked, not real."
      return res.status(503).json({ error: 'Could not verify this PIN code right now. Please try again shortly.' });
    }

    if (!result.valid) {
      return res.status(404).json({ valid: false, error: 'That doesn’t look like a valid Indian PIN code.' });
    }

    res.json({ valid: true, pin: result.pin, city: result.city, state: result.state });
  } catch (err) {
    res.status(500).json({ error: 'Could not verify this PIN code. Please try again.' });
  }
});

// Public — resolves the full dispatch buffer for one PIN in a single call
// (Geoapify validation + ShipPrime estimate + admin prep-days — see
// services/logisticsBuffer.js). The frontend calendar calls this ONCE
// when a PIN is entered/changed, then applies the returned
// dispatchBufferDays itself with pure date math for every subsequent
// month render — this route must never be called per calendar day or per
// month navigation (see docs/delivery-logistics-feasibility-audit.md
// Section 15 on caching/performance).
router.get('/delivery-buffer', locationLimiter, async (req, res) => {
  try {
    const pin = String(req.query.pin || '').trim();
    const result = await resolveDeliveryBuffer({ customerPin: pin });

    if (!result.ok) {
      // Every failure reason maps to a distinct, honest customer message
      // — never a raw internal error, never a guessed buffer.
      const MESSAGES = {
        'invalid-pin': 'That doesn’t look like a valid Indian PIN code.',
        'not-serviceable': 'We couldn’t confirm delivery to this PIN right now.',
        'location-check-unavailable': 'Could not verify this PIN right now. Please try again shortly.',
        'estimate-unavailable': 'Could not check delivery timing right now. Please try again shortly.',
        'origin-not-configured': 'Delivery estimates are not available right now.',
      };
      const status = result.reason === 'invalid-pin' || result.reason === 'not-serviceable' ? 404 : 503;
      return res.status(status).json({ ok: false, reason: result.reason, error: MESSAGES[result.reason] || 'Could not check delivery for this PIN.' });
    }

    res.json({
      ok: true,
      city: result.city,
      state: result.state,
      dispatchBufferDays: result.dispatchBufferDays,
      minTransitDays: result.minTransitDays,
      maxTransitDays: result.maxTransitDays,
      mumbai: result.mumbai,
      pickupDays: result.pickupDays,
      pickupDate: result.pickupDate,
      deliveryByDate: result.deliveryByDate,
      // This PIN's delivery charge (Admin > Pricing & Delivery; 0 = free)
      // — the same figure the cart and checkout charge for it.
      deliveryCharge: await getDeliveryCharge(pin),
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not check delivery for this PIN. Please try again.' });
  }
});

module.exports = router;
