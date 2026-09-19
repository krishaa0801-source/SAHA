// Geoapify integration — PIN/postal-code validation and normalization
// only. This is deliberately NOT where delivery-time/serviceability comes
// from (see docs/delivery-logistics-feasibility-audit.md Section 5/7):
// Geoapify answers "is this a real, recognized location, and what is it
// called" — ShipPrime (once its API contract is actually available — see
// the same doc) is the sole source of truth for "can we ship there and
// how long will it take." Never conflate the two here.
//
// Verified against Geoapify's real, published Geocoding API before this
// shipped: https://apidocs.geoapify.com/docs/geocoding/ — base URL,
// auth-via-query-param, postcode search params (text + type=postcode +
// filter=countrycode), and the response shape below were all confirmed
// against a live test call, not assumed.
const PinLocationCache = require('../models/PinLocationCache');
const logger = require('../utils/logger');

const GEOAPIFY_BASE_URL = 'https://api.geoapify.com/v1/geocode/search';
const REQUEST_TIMEOUT_MS = 8000;
const PIN_RE = /^[1-9]\d{5}$/; // Indian PIN: 6 digits, first digit non-zero

function isValidPinFormat(pin) {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

// Never let the raw API key or a raw upstream error body reach a log line
// or an HTTP response — this is the one place that's allowed to see
// either. Callers only ever get back the sanitized shape below.
function safeLogError(context, err) {
  logger.error(`[geocoding] ${context}:`, err && err.message ? err.message : 'unknown error');
}

// Looks up one PIN, cache-first. Returns:
//   { valid: true,  pin, city, state, country, source: 'cache'|'geoapify' }
//   { valid: false, pin, source: 'cache'|'geoapify' }
//   { valid: null,  pin, error: 'unavailable' }   — Geoapify itself failed/timed out
// `valid: null` is deliberately distinct from `valid: false` — the first
// means "we couldn't check," the second means "we checked and it's not a
// real PIN." Callers must not treat those the same way (see
// routes/location.js).
async function lookupPin(pin) {
  if (!isValidPinFormat(pin)) {
    return { valid: false, pin, source: 'format' };
  }

  const cached = await PinLocationCache.findOne({ pin }).lean();
  if (cached) {
    return {
      valid: cached.valid,
      pin,
      city: cached.city,
      state: cached.state,
      country: cached.country,
      source: 'cache',
    };
  }

  const apiKey = process.env.GEOAPIFY_API_KEY;
  if (!apiKey) {
    safeLogError('lookupPin', new Error('GEOAPIFY_API_KEY is not configured'));
    return { valid: null, pin, error: 'unavailable' };
  }

  let response;
  try {
    const url = `${GEOAPIFY_BASE_URL}?text=${encodeURIComponent(pin)}&type=postcode&filter=countrycode:in&limit=1&apiKey=${apiKey}`;
    response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    // Network failure or timeout — genuinely "couldn't check," not "not a
    // real PIN." See the isValidPinFormat/valid:null contract above.
    safeLogError('lookupPin request failed', err);
    return { valid: null, pin, error: 'unavailable' };
  }

  if (!response.ok) {
    // A 4xx here means something is wrong with OUR request (bad key,
    // quota exceeded, malformed params) — not that the PIN is invalid.
    // Never surface the raw response body (it can echo back the request,
    // including the key, in some providers' error payloads).
    safeLogError('lookupPin non-OK response', new Error(`HTTP ${response.status}`));
    return { valid: null, pin, error: 'unavailable' };
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    safeLogError('lookupPin JSON parse failed', err);
    return { valid: null, pin, error: 'unavailable' };
  }

  const feature = data.features && data.features[0];
  const props = feature && feature.properties;

  // No match = a syntactically valid but non-existent PIN — a real,
  // cacheable "no."
  if (!props) {
    await PinLocationCache.updateOne(
      { pin },
      { $set: { pin, valid: false, city: '', state: '', country: '', lat: null, lon: null } },
      { upsert: true }
    );
    return { valid: false, pin, source: 'geoapify' };
  }

  const result = {
    pin,
    city: props.city || props.county || '',
    state: props.state || '',
    country: props.country || '',
    lat: typeof props.lat === 'number' ? props.lat : null,
    lon: typeof props.lon === 'number' ? props.lon : null,
  };

  await PinLocationCache.updateOne(
    { pin },
    { $set: { pin, valid: true, ...result } },
    { upsert: true }
  );

  return { valid: true, pin, city: result.city, state: result.state, country: result.country, source: 'geoapify' };
}

module.exports = { isValidPinFormat, lookupPin };
