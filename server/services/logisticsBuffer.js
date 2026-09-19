// The ONE place that turns a customer PIN into a dispatch buffer —
// calendar, cart, checkout, and booking must all call this, never
// re-derive the number themselves (see docs/delivery-logistics-
// feasibility-audit.md "centralized logistics calculation" guidance).
//
// Pipeline (matches the agreed architecture exactly):
//   customer PIN
//     → Geoapify (services/geocoding.js): is this a real, recognized
//       location? Geoapify NEVER determines courier delivery time.
//     → ShipPrime (services/shipprime.js): the actual transit-time
//       estimate + the real source of truth for serviceability.
//       A successful Geoapify lookup does NOT mean ShipPrime can ship
//       there — ShipPrime's answer always wins on serviceability.
//     → + admin-configured prep time (ShippingSettings)
//     = dispatch buffer, in days
//
// The RETURN side deliberately has no date-based buffer here — see the
// ShippingSettings model and the InventoryUnit status lifecycle
// (available/reserved/.../returning/inspection/cleaning/available in
// models/InventoryUnit.js): a returned unit becomes rentable again only
// when an admin manually confirms it's back and moves its status to
// 'available', not on any estimated date. That's a deliberate product
// decision, not a gap — ShipPrime has no return-estimate endpoint to
// compute one from anyway (confirmed against their real docs).
const { lookupPin } = require('./geocoding');
const { getDeliveryEstimate } = require('./shipprime');
const ShippingSettings = require('../models/ShippingSettings');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDaysToDateString(dateStr, days) {
  if (!DATE_RE.test(dateStr)) return null;
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Resolves the full dispatch-buffer picture for one customer PIN.
// Returns:
//   { ok: true, city, state, prepDays, minTransitDays, maxTransitDays,
//     dispatchBufferDays, basedOn }
//   { ok: false, reason: 'origin-not-configured' }        — SHIPPRIME_ORIGIN_PIN unset
//   { ok: false, reason: 'invalid-pin' }                  — Geoapify: not a real PIN
//   { ok: false, reason: 'location-check-unavailable' }   — Geoapify itself failed
//   { ok: false, reason: 'not-serviceable', city, state } — ShipPrime: zone came back empty
//   { ok: false, reason: 'estimate-unavailable' }         — ShipPrime itself failed
async function resolveDeliveryBuffer({ customerPin }) {
  const originPin = process.env.SHIPPRIME_ORIGIN_PIN;
  if (!originPin) {
    return { ok: false, reason: 'origin-not-configured' };
  }

  const location = await lookupPin(customerPin);
  if (location.valid === null) {
    return { ok: false, reason: 'location-check-unavailable' };
  }
  if (!location.valid) {
    return { ok: false, reason: 'invalid-pin' };
  }

  const estimate = await getDeliveryEstimate({ pickupPincode: originPin, deliveryPincode: customerPin });
  if (estimate.available === null) {
    return { ok: false, reason: 'estimate-unavailable' };
  }
  if (!estimate.available) {
    return { ok: false, reason: 'not-serviceable', city: location.city, state: location.state };
  }

  const settings = await ShippingSettings.getSettings();
  const prepDays = settings.defaultPrepDays;

  // Conservative on purpose: block on maxDays (ShipPrime's 90th-
  // percentile figure), not minDays. Under-blocking risks a garment
  // arriving late for a date already promised to a customer; over-
  // blocking by a day or two in the rare fast case is the safer failure.
  const dispatchBufferDays = prepDays + estimate.maxDays;

  return {
    ok: true,
    city: location.city,
    state: location.state,
    prepDays,
    minTransitDays: estimate.minDays,
    maxTransitDays: estimate.maxDays,
    dispatchBufferDays,
    basedOn: estimate.basedOn,
  };
}

// The earliest calendar date a rental could realistically start, given a
// resolved dispatch buffer and "today."
function earliestStartDate(dispatchBufferDays, todayStr) {
  return addDaysToDateString(todayStr, dispatchBufferDays);
}

// The internal inventory-blocking window for one rental — what actually
// gets reserved in BookedDate (see services/booking.js), NOT what the
// customer sees. Customer-visible dates are exactly rentalFrom/rentalTo,
// unchanged.
function logisticsWindow({ rentalFrom, rentalTo, dispatchBufferDays }) {
  return {
    logisticsFrom: addDaysToDateString(rentalFrom, -dispatchBufferDays),
    logisticsTo: rentalTo, // no return-side extension — see file header comment
  };
}

module.exports = { resolveDeliveryBuffer, earliestStartDate, logisticsWindow, addDaysToDateString };
