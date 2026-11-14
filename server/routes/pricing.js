const express = require('express');
const { getPublicTiers } = require('../services/pricingConfig');

const router = express.Router();

// Public — the current rental pricing tiers (Admin > Pricing & Delivery),
// so the Style Vault drawer shows the same rental price the cart and
// checkout charge. Delivery groups are not exposed here; a PIN's delivery
// charge comes from GET /api/location/delivery-buffer.
router.get('/tiers', async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ tiers: await getPublicTiers() });
  } catch (err) {
    res.status(500).json({ error: 'Could not load pricing.' });
  }
});

module.exports = router;
