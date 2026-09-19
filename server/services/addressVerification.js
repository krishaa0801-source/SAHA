// Validates + cross-checks a customer's structured delivery address —
// used by both POST /api/auth/verify-address (the Profile page's
// "VERIFY ADDRESS" button) and PUT /api/auth/me (which must independently
// re-run this before saving, never trust a client-sent verified flag —
// see routes/auth.js). Reuses the ALREADY-VERIFIED Geoapify and ShipPrime
// integrations (services/geocoding.js, services/shipprime.js) rather than
// inventing any new API call shape.
//
// IMPORTANT, and worth being honest about: this does NOT verify that the
// customer actually lives at this address. Geoapify's postcode search
// only confirms the pincode is real and tells us its city/state — that's
// then compared against what the customer typed, as a plausibility
// check, not proof of residence. Street/building/locality/landmark are
// required for a complete shipping address but are NOT independently
// cross-checked against anything — Geoapify's postcode-level search
// (the endpoint actually verified against their docs — see
// geocoding.js) does not return reliable street-level data to compare
// against arbitrary free text, and inventing a stricter check here would
// mean claiming a capability that was never confirmed.
const { lookupPin } = require('./geocoding');
const { getDeliveryEstimate } = require('./shipprime');

const PINCODE_RE = /^[1-9]\d{5}$/;
const REQUIRED_FIELDS = ['houseNumber', 'buildingName', 'street', 'locality', 'city', 'state', 'pincode'];
const FIELD_LABELS = {
  houseNumber: 'House / Flat No.',
  buildingName: 'Building / Society Name',
  street: 'Street / Road',
  locality: 'Area / Locality',
  city: 'City',
  state: 'State',
  pincode: 'Pincode',
};

function normalizeAddressInput(raw) {
  const out = {};
  for (const key of [...REQUIRED_FIELDS, 'landmark']) {
    out[key] = String((raw && raw[key]) || '').trim().replace(/\s+/g, ' ');
  }
  return out;
}

// Format/completeness checks only — no network calls. Returns
// {fields: Record<string,string>} with per-field messages, empty object
// if everything passes.
function validateAddressFields(address) {
  const errors = {};
  for (const key of REQUIRED_FIELDS) {
    if (!address[key]) errors[key] = `${FIELD_LABELS[key]} is required.`;
  }
  if (address.pincode && !PINCODE_RE.test(address.pincode)) {
    errors.pincode = 'Pincode must contain exactly 6 digits.';
  }
  for (const key of REQUIRED_FIELDS) {
    if (!errors[key] && address[key].length > 200) errors[key] = `${FIELD_LABELS[key]} is too long.`;
  }
  if (address.landmark && address.landmark.length > 200) errors.landmark = 'Landmark is too long.';
  return errors;
}

// ShipPrime's own documented address-phone rule (see the real
// POST /v1/forward contract confirmed in services/shipprime.js): exactly
// 10 digits, no spaces/+/country code. Applied here, not invented fresh —
// this address is what eventually becomes a ShipPrime shipment's
// deliveryAddress.phone.
function validatePhone(phone) {
  const digitsOnly = String(phone || '').replace(/\D/g, '');
  const normalized = digitsOnly.length === 12 && digitsOnly.startsWith('91') ? digitsOnly.slice(2) : digitsOnly;
  if (normalized.length !== 10) {
    return { error: 'Enter a valid 10-digit phone number.', normalized: null };
  }
  return { error: null, normalized };
}

function foldForCompare(s) {
  return String(s || '').toLowerCase().replace(/[^a-z]/g, '');
}

// Best-effort plausibility check, not an exact-match requirement —
// Geoapify legitimately returns "Pune District" for a customer who typed
// "Pune", "Bengaluru" for "Bangalore", etc. A match is either string
// containing the other after folding to bare letters.
function looksConsistent(entered, geoapifyValue) {
  const a = foldForCompare(entered);
  const b = foldForCompare(geoapifyValue);
  if (!a || !b) return true; // nothing to compare against — don't fail on Geoapify's absence
  return a.includes(b) || b.includes(a);
}

// The full pipeline: field validation -> Geoapify cross-check ->
// ShipPrime serviceability. Returns:
//   { ok: true, city, state, phone }                                — passed everything
//   { ok: false, stage: 'fields', fields: {...} }                   — required/format errors
//   { ok: false, stage: 'geoapify', reason, message }               — mismatch or Geoapify unavailable
//   { ok: false, stage: 'shipprime', reason, message }              — not serviceable or unavailable
async function verifyAddress(rawAddress, rawPhone) {
  const address = normalizeAddressInput(rawAddress);
  const fieldErrors = validateAddressFields(address);
  const { error: phoneError, normalized: phone } = validatePhone(rawPhone);
  if (phoneError) fieldErrors.phone = phoneError;
  if (Object.keys(fieldErrors).length) {
    return { ok: false, stage: 'fields', fields: fieldErrors };
  }

  const location = await lookupPin(address.pincode);
  if (location.valid === null) {
    return { ok: false, stage: 'geoapify', reason: 'unavailable', message: 'Could not verify this pincode right now. Please try again shortly.' };
  }
  if (!location.valid) {
    return { ok: false, stage: 'geoapify', reason: 'invalid-pincode', message: 'That doesn’t look like a valid Indian pincode.' };
  }
  const cityMatches = looksConsistent(address.city, location.city);
  const stateMatches = looksConsistent(address.state, location.state);
  if (!cityMatches || !stateMatches) {
    return {
      ok: false,
      stage: 'geoapify',
      reason: 'mismatch',
      message: 'Please check your address. The location information does not match the entered pincode.',
      geoapifyCity: location.city,
      geoapifyState: location.state,
    };
  }

  const origin = process.env.SHIPPRIME_ORIGIN_PIN;
  if (!origin) {
    return { ok: false, stage: 'shipprime', reason: 'unavailable', message: 'Could not check delivery availability right now. Please try again shortly.' };
  }
  const estimate = await getDeliveryEstimate({ pickupPincode: origin, deliveryPincode: address.pincode });
  if (estimate.available === null) {
    return { ok: false, stage: 'shipprime', reason: 'unavailable', message: 'Could not check delivery availability right now. Please try again shortly.' };
  }
  if (!estimate.available) {
    return { ok: false, stage: 'shipprime', reason: 'not-serviceable', message: 'Sorry, delivery is currently unavailable to this pincode.' };
  }

  return { ok: true, city: location.city, state: location.state, phone };
}

module.exports = { normalizeAddressInput, validateAddressFields, validatePhone, verifyAddress, REQUIRED_FIELDS };
