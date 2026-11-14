// Validation for the admin's per-product fit data (BRD v1.0 §4.2), plus the
// "is this product's fit profile complete?" check the admin list shows.
//
// Storage convention — every garment measurement is in INCHES:
//   Product.fitProfile      { stretchLevel, fitType, lengthType }
//   Product.sizes[].fit     { bustMin, bustMax, waistMin, waistMax,
//                             hipMin, hipMax, length }
// `length` is the garment's shoulder-to-hem length for that size.
//
// Nothing is ever defaulted or estimated: a blank field stays null and the
// product is flagged incomplete until the admin fills it in.

const { parseStrictNumber, GARMENT_BOUNDS_IN } = require('./measurements');
const { LENGTH_TYPES } = require('./length');

const STRETCH_LEVELS = ['NONE', 'LOW', 'MEDIUM', 'HIGH'];
const FIT_TYPES = ['BODYCON', 'FITTED', 'REGULAR', 'RELAXED', 'OVERSIZED'];

const RANGE_FIELDS = [
  ['bust', 'Bust'],
  ['waist', 'Waist'],
  ['hip', 'Hips'],
];

function isBlank(v) {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

// One size's fit block. Returns { fit, errors: [message] }.
function parseSizeFit(raw, sizeName) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fit = { bustMin: null, bustMax: null, waistMin: null, waistMax: null, hipMin: null, hipMax: null, length: null };
  const errors = [];
  const [lo, hi] = GARMENT_BOUNDS_IN.range;

  for (const [key, label] of RANGE_FIELDS) {
    const minRaw = src[`${key}Min`];
    const maxRaw = src[`${key}Max`];
    if (isBlank(minRaw) && isBlank(maxRaw)) continue;
    const min = parseStrictNumber(minRaw);
    const max = parseStrictNumber(maxRaw);
    if (min === null || max === null) {
      errors.push(`Size ${sizeName}: enter both a ${label.toLowerCase()} minimum and maximum (inches), or leave both blank.`);
      continue;
    }
    if (min < lo || min > hi || max < lo || max > hi) {
      errors.push(`Size ${sizeName}: ${label.toLowerCase()} range must be between ${lo} and ${hi} inches.`);
      continue;
    }
    if (min > max) {
      errors.push(`Size ${sizeName}: ${label.toLowerCase()} minimum can't be greater than its maximum.`);
      continue;
    }
    fit[`${key}Min`] = min;
    fit[`${key}Max`] = max;
  }

  if (!isBlank(src.length)) {
    const length = parseStrictNumber(src.length);
    const [llo, lhi] = GARMENT_BOUNDS_IN.length;
    if (length === null || length < llo || length > lhi) {
      errors.push(`Size ${sizeName}: shoulder-to-hem length must be a number between ${llo} and ${lhi} inches.`);
    } else {
      fit.length = length;
    }
  }

  return { fit, errors };
}

// The garment-level block. Returns { fitProfile, errors: [message] }.
function parseFitProfile(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fitProfile = { stretchLevel: null, fitType: null, lengthType: null };
  const errors = [];
  const pick = (value, allowed, key, label) => {
    if (isBlank(value)) return;
    if (!allowed.includes(value)) errors.push(`Choose a valid ${label}.`);
    else fitProfile[key] = value;
  };
  pick(src.stretchLevel, STRETCH_LEVELS, 'stretchLevel', 'stretch level');
  pick(src.fitType, FIT_TYPES, 'fitType', 'fit type');
  pick(src.lengthType, LENGTH_TYPES, 'lengthType', 'length type');
  return { fitProfile, errors };
}

function hasAnyRange(fit) {
  return Boolean(fit) && RANGE_FIELDS.some(([key]) => fit[`${key}Min`] != null || fit[`${key}Max`] != null);
}

// BRD §4.2 marks Stretch Level and Fit Type as required. They're only
// enforced once the admin has started entering ranges, so existing
// products (none of which have fit data yet) can still be edited for
// unrelated reasons without being forced through the fit form.
function crossCheck(fitProfile, sizes) {
  const errors = [];
  if ((sizes || []).some((s) => hasAnyRange(s.fit))) {
    if (!fitProfile.stretchLevel) errors.push('Choose a stretch level — required once body ranges are entered.');
    if (!fitProfile.fitType) errors.push('Choose a fit type — required once body ranges are entered.');
  }
  return errors;
}

// For the admin list/form: what's still missing before Fit Match can give
// this product a full recommendation. `body` covers bust/waist/hip + the
// two required garment fields; `length` covers the separate length check.
function fitProfileStatus(product) {
  const fp = product.fitProfile || {};
  const offered = (product.sizes || []).filter((s) => s.quantity > 0);
  const missing = [];
  if (!fp.stretchLevel) missing.push('stretch level');
  if (!fp.fitType) missing.push('fit type');
  const sizesMissingRanges = offered
    .filter((s) => RANGE_FIELDS.some(([key]) => !(s.fit && s.fit[`${key}Min`] > 0 && s.fit[`${key}Max`] > 0)))
    .map((s) => s.size);
  if (sizesMissingRanges.length) missing.push(`body ranges for ${sizesMissingRanges.join(', ')}`);
  const bodyComplete = missing.length === 0;

  const lengthMissing = [];
  if (!fp.lengthType) lengthMissing.push('length type');
  const sizesMissingLength = offered.filter((s) => !(s.fit && s.fit.length > 0)).map((s) => s.size);
  if (sizesMissingLength.length) lengthMissing.push(`shoulder-to-hem length for ${sizesMissingLength.join(', ')}`);

  return { bodyComplete, lengthComplete: lengthMissing.length === 0, missing: [...missing, ...lengthMissing] };
}

module.exports = { STRETCH_LEVELS, FIT_TYPES, parseSizeFit, parseFitProfile, crossCheck, fitProfileStatus };
