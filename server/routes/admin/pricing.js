const express = require('express');
const logger = require('../../utils/logger');
const { validateSettings, getSettingsForAdmin, saveSettings } = require('../../services/pricingConfig');

const router = express.Router();

// Admin > Pricing & Delivery: the global rental pricing tiers and the
// delivery-charge PIN groups (models/PricingSettings.js). Base rental price
// and security deposit stay per product (Admin > Products).
router.get('/', async (req, res) => {
  try {
    res.json(await getSettingsForAdmin());
  } catch (err) {
    logger.error('Load pricing settings failed:', err);
    res.status(500).json({ error: 'Could not load pricing settings.' });
  }
});

router.put('/', async (req, res) => {
  try {
    const { errors, value } = validateSettings(req.body);
    if (errors.length) return res.status(400).json({ error: errors.join(' '), errors });
    res.json(await saveSettings(value));
  } catch (err) {
    logger.error('Save pricing settings failed:', err);
    res.status(500).json({ error: 'Could not save pricing settings.' });
  }
});

module.exports = router;
