// ShipPrime integration. Verified against ShipPrime's own Postman
// collection documentation (shared directly, not scraped) plus live test
// calls before any of this shipped — every endpoint, field name, and
// error code below is real, not assumed.
//
// CONFIRMED ARCHITECTURE (this is now settled, not an open question):
//   - GET /v1/forward/edd  → a delivery-time ESTIMATE (minDays/maxDays),
//     safe/read-only, usable pre-checkout for calendar display. A
//     successful response does NOT confirm real serviceability (their
//     own docs say so explicitly).
//   - Real serviceability is confirmed by `422 NOT_SERVICEABLE — No
//     courier could be assigned for the route`, which is only returned
//     by the actual shipment-creation endpoints (POST /v1/forward,
//     POST /v1/returns) — i.e. serviceability is resolved at DISPATCH
//     time, not at browse time. This maps directly onto this app's
//     existing architecture: POST /v1/forward belongs at the exact
//     moment fulfillPayment() already runs reserveBooking() (see
//     server/routes/payments.js) — "advisory check now, authoritative
//     check at commit time" is already this app's pattern for date
//     conflicts (hasAvailableUnit vs. reserveBooking in
//     server/services/booking.js); ShipPrime slots into the same shape.
//   - CONFIRMED: there is NO return-side (reverse-pickup) estimate
//     endpoint. The Returns folder only has Create/Track/Cancel AWB. Any
//     return-transit-time figure has to come from an admin-configured
//     default, not ShipPrime — do not fabricate one by mirroring the
//     forward estimate without an explicit decision to do so.
//
// createForwardShipment() is written to the exact documented
// POST /v1/forward contract and IS now wired into checkout fulfillment
// (see server/routes/payments.js fulfillPayment) — it creates a real
// AWB + shipping label in the merchant's ShipPrime account, a genuine
// side-effecting production action, unlike getDeliveryEstimate
// (read-only) above.
//
// weightGrams: a flat DEFAULT_ITEM_WEIGHT_GRAMS per garment is used
// (explicitly authorized — no per-garment weight exists in the Product
// model, so this is a deliberate approximation, not a real measurement).
// pickupAddress: still requires SHIPPRIME_ORIGIN_NAME/PHONE/ADDRESS1/
// CITY/STATE env vars in addition to the existing SHIPPRIME_ORIGIN_PIN —
// see getOriginAddress() below. If those aren't set, shipment creation is
// skipped (Order.shipment.status stays 'not_created' with a reason) — the
// payment/order itself is never blocked by this.
const ShipPrimeEddCache = require('../models/ShipPrimeEddCache');
const logger = require('../utils/logger');

const SHIPPRIME_BASE_URL = process.env.SHIPPRIME_BASE_URL || 'https://api.shipprime.live';
const REQUEST_TIMEOUT_MS = 8000;
// Explicitly authorized flat default (no real per-garment weight exists
// anywhere in this project's Product model) — see the file header above.
const DEFAULT_ITEM_WEIGHT_GRAMS = 500;
// ShipPrime recomputes these once a day (their own docs) — a cache older
// than that is stale, unlike PinLocationCache's effectively-permanent PIN
// identity (see server/models/PinLocationCache.js).
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PIN_RE = /^[1-9]\d{5}$/;

function isValidPinFormat(pin) {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

// Never let the raw Bearer token or a raw upstream error body reach a log
// line or an HTTP response.
function safeLogError(context, err) {
  logger.error(`[shipprime] ${context}:`, err && err.message ? err.message : 'unknown error');
}

function toResult(record, source) {
  // Empty zone is ShipPrime's own documented hint that the pincode "may
  // be wrong even though the call succeeded" — treated as unavailable
  // here, matching the caution their own docs urge, not an invented rule.
  if (!record.zone) {
    return { available: false, reason: 'unrecognized-pincode' };
  }
  return {
    available: true,
    minDays: record.minDays,
    maxDays: record.maxDays,
    basedOn: record.basedOn,
    zone: record.zone,
    source,
  };
}

// Estimated delivery days for one pickup(warehouse)->delivery(customer)
// PIN pair. Returns:
//   { available: true,  minDays, maxDays, basedOn, zone, source }
//   { available: false, reason: 'unrecognized-pincode' | 'invalid-pincode-format' }
//   { available: null,  error: 'unavailable' }   — ShipPrime itself failed/timed out/misconfigured
// `available: null` is deliberately distinct from `available: false` —
// the first means "we couldn't check," the second means "we checked and
// this route doesn't look real." Callers must not conflate those (same
// contract as services/geocoding.js lookupPin's valid:null vs valid:false).
async function getDeliveryEstimate({ pickupPincode, deliveryPincode }) {
  if (!isValidPinFormat(pickupPincode) || !isValidPinFormat(deliveryPincode)) {
    return { available: false, reason: 'invalid-pincode-format' };
  }

  const cacheKey = `${pickupPincode}:${deliveryPincode}`;
  const cached = await ShipPrimeEddCache.findOne({ key: cacheKey }).lean();
  if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < CACHE_TTL_MS) {
    return toResult(cached, 'cache');
  }

  const apiKey = process.env.SHIPPRIME_API_KEY;
  if (!apiKey) {
    safeLogError('getDeliveryEstimate', new Error('SHIPPRIME_API_KEY is not configured'));
    return { available: null, error: 'unavailable' };
  }

  let response;
  try {
    const url = `${SHIPPRIME_BASE_URL}/v1/forward/edd?pickupPincode=${encodeURIComponent(pickupPincode)}&deliveryPincode=${encodeURIComponent(deliveryPincode)}`;
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    safeLogError('getDeliveryEstimate request failed', err);
    return { available: null, error: 'unavailable' };
  }

  if (!response.ok) {
    // A non-OK response means something is wrong with OUR request (bad
    // token, malformed pincode, quota) — not that the route doesn't
    // exist. Never surface the raw response body (could echo request
    // details back).
    safeLogError('getDeliveryEstimate non-OK response', new Error(`HTTP ${response.status}`));
    return { available: null, error: 'unavailable' };
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    safeLogError('getDeliveryEstimate JSON parse failed', err);
    return { available: null, error: 'unavailable' };
  }

  if (data.status !== 'SUCCESS' || typeof data.minDays !== 'number' || typeof data.maxDays !== 'number') {
    safeLogError('getDeliveryEstimate unexpected response shape', new Error(data.status || 'missing status/minDays/maxDays'));
    return { available: null, error: 'unavailable' };
  }

  const record = {
    key: cacheKey,
    pickupPincode,
    deliveryPincode,
    minDays: data.minDays,
    maxDays: data.maxDays,
    basedOn: data.basedOn || '',
    zone: data.zone || '',
    fetchedAt: new Date(),
  };
  await ShipPrimeEddCache.updateOne({ key: cacheKey }, { $set: record }, { upsert: true });

  return toResult(record, 'shipprime');
}

// ShipPrime's documented error shape: success is {status:"SUCCESS",...},
// failure is {status:"FAILED", code:"<CODE>", message:"<human-readable>"}
// (401 is the one documented exception — no `code` field). This maps
// their codes to what a caller needs to decide on, without ever passing
// ShipPrime's raw message through to a customer-facing response.
const SHIPPRIME_ERROR_CODES = {
  BAD_REQUEST: { httpStatus: 400, retryable: false },
  VALIDATION_ERROR: { httpStatus: 400, retryable: false },
  FORBIDDEN: { httpStatus: 403, retryable: false },
  NOT_FOUND: { httpStatus: 404, retryable: false },
  DUPLICATE_CLIENT_REFERENCE: { httpStatus: 409, retryable: false },
  CANCEL_FAILED: { httpStatus: 409, retryable: false },
  // The real serviceability signal — see the file header comment above.
  NOT_SERVICEABLE: { httpStatus: 422, retryable: false },
  INVALID_PREFERRED_TPL: { httpStatus: 400, retryable: false },
  INTERNAL_ERROR: { httpStatus: 500, retryable: true },
  RETURN_ORDER_CREATE_FAILED: { httpStatus: 500, retryable: true },
  TRANSACTION_BEGIN_FAILED: { httpStatus: 500, retryable: true },
  TRANSACTION_COMMIT_FAILED: { httpStatus: 500, retryable: true },
};

// Creates a real forward (outbound) shipment: a real AWB + printable
// label in the merchant's ShipPrime account. This is a genuine,
// side-effecting production action — NOT invoked by anything in this
// codebase yet (see the file header comment). When it IS wired into
// checkout, it belongs at the same moment reserveBooking() runs, inside
// the same "this order is now real and committed" step — never
// speculatively, and never more than once per order (clientReferenceId
// should be derived deterministically from the Order, e.g. `SAHA-
// ${order._id}`, so a retried call is naturally idempotent rather than
// creating a duplicate shipment — see DUPLICATE_CLIENT_REFERENCE above).
//
// Returns:
//   { ok: true, awb, courier, orderId, labelUrl }
//   { ok: false, notServiceable: true }                        — 422 NOT_SERVICEABLE
//   { ok: false, duplicateReference: true }                    — 409 DUPLICATE_CLIENT_REFERENCE (already created — safe to treat as success and look the shipment up by clientReferenceId if that lookup is ever added)
//   { ok: false, retryable: bool, code, error: 'shipprime-error' } — any other documented failure
//   { ok: false, error: 'unavailable' }                        — network/timeout/misconfigured
async function createForwardShipment({
  clientReferenceId,
  paymentMethod, // 'PREPAID' | 'COD'
  collectibleAmount, // required & > 0 when paymentMethod === 'COD'; omit/ignore for PREPAID
  weightGrams,
  declaredValue,
  preferredTpls, // optional array of courier codes configured for this shop
  items, // [{name, sku, quantity, price, hsnCode?, imageUrl?}], 1-50 entries
  pickupAddress, // seller warehouse — {name, phone, address1, address2?, city, state, pincode, country:'India'}
  deliveryAddress, // buyer — same shape
}) {
  const apiKey = process.env.SHIPPRIME_API_KEY;
  if (!apiKey) {
    safeLogError('createForwardShipment', new Error('SHIPPRIME_API_KEY is not configured'));
    return { ok: false, error: 'unavailable' };
  }

  const body = {
    clientReferenceId,
    paymentMethod,
    weightGrams,
    declaredValue,
    items,
    pickupAddress,
    deliveryAddress,
  };
  if (paymentMethod === 'COD') body.collectibleAmount = collectibleAmount;
  if (preferredTpls && preferredTpls.length) body.preferredTpls = preferredTpls;

  let response;
  try {
    response = await fetch(`${SHIPPRIME_BASE_URL}/v1/forward`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    safeLogError('createForwardShipment request failed', err);
    return { ok: false, error: 'unavailable' };
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    safeLogError('createForwardShipment JSON parse failed', err);
    return { ok: false, error: 'unavailable' };
  }

  if (!response.ok || data.status !== 'SUCCESS') {
    const code = data.code || (response.status === 401 ? 'UNAUTHORIZED' : 'UNKNOWN');
    safeLogError('createForwardShipment failed', new Error(`HTTP ${response.status} ${code}`));
    if (code === 'NOT_SERVICEABLE') return { ok: false, notServiceable: true };
    if (code === 'DUPLICATE_CLIENT_REFERENCE') return { ok: false, duplicateReference: true };
    const meta = SHIPPRIME_ERROR_CODES[code];
    return { ok: false, error: 'shipprime-error', code, retryable: meta ? meta.retryable : false };
  }

  return { ok: true, awb: data.awb, courier: data.courier, orderId: data.orderId, labelUrl: data.labelUrl };
}

// The warehouse pickupAddress ShipPrime's POST /v1/forward actually
// requires — a PIN alone (SHIPPRIME_ORIGIN_PIN) is not enough; their
// documented address object needs name/phone/address1/city/state too.
// Returns null (never a partially-filled object) if any required piece
// is missing, so a caller can cleanly skip shipment creation rather than
// send a request ShipPrime would reject anyway.
function getOriginAddress() {
  const name = process.env.SHIPPRIME_ORIGIN_NAME;
  const phone = process.env.SHIPPRIME_ORIGIN_PHONE;
  const address1 = process.env.SHIPPRIME_ORIGIN_ADDRESS1;
  const city = process.env.SHIPPRIME_ORIGIN_CITY;
  const state = process.env.SHIPPRIME_ORIGIN_STATE;
  const pincode = process.env.SHIPPRIME_ORIGIN_PIN;
  if (!name || !phone || !address1 || !city || !state || !pincode) return null;
  return {
    name,
    phone,
    address1,
    address2: process.env.SHIPPRIME_ORIGIN_ADDRESS2 || '',
    city,
    state,
    pincode,
    country: 'India',
  };
}

module.exports = { isValidPinFormat, getDeliveryEstimate, createForwardShipment, getOriginAddress, DEFAULT_ITEM_WEIGHT_GRAMS };
