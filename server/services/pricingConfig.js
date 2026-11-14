// Loads the admin-configurable pricing policy (models/PricingSettings.js)
// and keeps services/pricing.js's synchronous tier math in step with it.
// Every path that prices money awaits refreshPricingConfig() first (see
// services/cartResolver.js), so the cart, the checkout summary and the
// Razorpay amount always use the same, current settings. A short cache
// keeps that from being a database read per request; an admin save
// refreshes it immediately.
const PricingSettings = require('../models/PricingSettings');
const { setRentalTiers, getRentalTiers, deliveryChargeForPin } = require('./pricing');

const CACHE_MS = 30 * 1000;

let cached = null; // { tiers, deliveryGroups }
let loadedAt = 0;

function apply(doc) {
  cached = {
    tiers: doc.tiers.map((t) => ({ fromDay: t.fromDay, multiplier: t.multiplier })),
    deliveryGroups: doc.deliveryGroups.map((g) => ({ name: g.name, charge: g.charge, pincodes: [...g.pincodes] })),
  };
  loadedAt = Date.now();
  setRentalTiers(cached.tiers);
  return cached;
}

async function refreshPricingConfig({ force = false } = {}) {
  if (!force && cached && Date.now() - loadedAt < CACHE_MS) return cached;
  return apply(await PricingSettings.getSettings());
}

async function getDeliveryCharge(pin) {
  const { deliveryGroups } = await refreshPricingConfig();
  return deliveryChargeForPin(pin, deliveryGroups);
}

// The public view of the tiers — what the Style Vault drawer needs to
// show the right rental price for the dates a customer picks. Delivery
// groups are deliberately NOT exposed; a PIN's charge is looked up one PIN
// at a time (GET /api/location/delivery-buffer).
async function getPublicTiers() {
  await refreshPricingConfig();
  return getRentalTiers().map((t) => ({ min: t.min, max: t.max === Infinity ? null : t.max, multiplier: t.multiplier, label: t.label }));
}

const PIN_PATTERN_RE = /^[1-9]\d{0,5}\*$|^[1-9]\d{5}$/;

// Validates an admin submission. Returns { errors: string[], value }.
function validateSettings(body) {
  const errors = [];

  const rawTiers = Array.isArray(body?.tiers) ? body.tiers : [];
  const tiers = rawTiers.map((t) => ({ fromDay: Number(t?.fromDay), multiplier: Number(t?.multiplier) }));
  if (!tiers.length) errors.push('Add at least one pricing tier.');
  tiers.forEach((t, i) => {
    if (!Number.isInteger(t.fromDay) || t.fromDay < 1) errors.push(`Tier ${i + 1}: the starting day must be a whole number of 1 or more.`);
    if (!Number.isFinite(t.multiplier) || t.multiplier <= 0 || t.multiplier > 10) errors.push(`Tier ${i + 1}: the multiplier must be between 0.01 and 10.`);
  });
  const sorted = [...tiers].sort((a, b) => a.fromDay - b.fromDay);
  if (sorted.length && sorted[0].fromDay !== 1) errors.push('The first tier must start at day 1.');
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].fromDay === sorted[i - 1].fromDay) errors.push(`Two tiers start on day ${sorted[i].fromDay}.`);
  }

  const rawGroups = Array.isArray(body?.deliveryGroups) ? body.deliveryGroups : [];
  const deliveryGroups = rawGroups.map((g, i) => {
    const name = String(g?.name || '').trim().slice(0, 80);
    const charge = Number(g?.charge);
    const pincodes = (Array.isArray(g?.pincodes) ? g.pincodes : String(g?.pincodes || '').split(/[\s,]+/))
      .map((p) => String(p).trim())
      .filter(Boolean);
    if (!name) errors.push(`Delivery group ${i + 1}: give it a name.`);
    if (!Number.isFinite(charge) || charge < 0 || charge > 100000) errors.push(`Delivery group ${i + 1}: the charge must be ₹0 or more.`);
    if (!pincodes.length) errors.push(`Delivery group ${i + 1}: add at least one PIN code.`);
    const bad = pincodes.filter((p) => !PIN_PATTERN_RE.test(p));
    if (bad.length) errors.push(`Delivery group ${i + 1}: "${bad.slice(0, 3).join('", "')}" ${bad.length === 1 ? 'is not' : 'are not'} a 6-digit PIN or a prefix ending in * (e.g. 4006*).`);
    return { name, charge: Math.round(charge), pincodes: [...new Set(pincodes)] };
  });

  return { errors, value: { tiers: sorted, deliveryGroups } };
}

async function getSettingsForAdmin() {
  const doc = await PricingSettings.getSettings();
  return {
    tiers: [...doc.tiers].sort((a, b) => a.fromDay - b.fromDay).map((t) => ({ fromDay: t.fromDay, multiplier: t.multiplier })),
    deliveryGroups: doc.deliveryGroups.map((g) => ({ name: g.name, charge: g.charge, pincodes: [...g.pincodes] })),
  };
}

async function saveSettings(value) {
  const doc = await PricingSettings.getSettings();
  doc.tiers = value.tiers;
  doc.deliveryGroups = value.deliveryGroups;
  await doc.save();
  apply(doc);
  return getSettingsForAdmin();
}

module.exports = { refreshPricingConfig, getDeliveryCharge, getPublicTiers, validateSettings, getSettingsForAdmin, saveSettings };
