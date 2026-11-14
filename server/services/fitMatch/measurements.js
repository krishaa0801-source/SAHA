// Unit handling + validation for Saha Fit Match (Saha Fit Match BRD v1.0
// §4.1: "In inches or cm; normalized to inches in calculation layer").
//
// Every number that reaches the calculation layer (engine.js, length.js)
// has been through here and is in INCHES. Nothing here guesses: a value
// that is missing, non-numeric, zero, negative or outside the plausibility
// bounds is reported as an error, never coerced into something usable.

const CM_PER_INCH = 2.54;
const UNITS = ['in', 'cm'];
const PREFERRED_FITS = ['FITTED', 'REGULAR', 'RELAXED'];

// Plausibility bounds, in inches. Bust/waist/hip/height are the ranges the
// previous Fit Match form already enforced (bust & waist 20–60 in, hip
// 20–70 in, height 100–250 cm) — kept as-is rather than re-invented.
const USER_BOUNDS_IN = {
  bust: [20, 60],
  waist: [20, 60],
  hip: [20, 70],
  height: [100 / CM_PER_INCH, 250 / CM_PER_INCH],
};

// Shoulder-to-floor height must sit inside this fraction of total height.
// Anatomically it's ~0.82; the band is deliberately wide and exists only to
// reject typos (e.g. entering total height twice, or a value in the wrong
// unit) — it never adjusts a value.
const SHOULDER_HEIGHT_RATIO_BOUNDS = [0.7, 0.92];

// Garment-side sanity bounds (inches) for the admin form — again purely to
// catch typos like "340" for "34.0".
const GARMENT_BOUNDS_IN = {
  range: [10, 80],
  length: [10, 80],
};

const LABELS = {
  bust: 'Bust',
  waist: 'Waist',
  hip: 'Hips',
  height: 'Height',
  shoulderHeight: 'Shoulder height',
};

// Converted values are rounded to 6 decimal places so binary floating point
// noise from the cm conversion (86.36 / 2.54 = 34.00000000000001) can never
// push a value across one of the BRD's exact 0.5" / 1" / 2" boundaries.
// Six places is far below anything a tape measure can resolve.
function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function toInches(value, unit) {
  return round6(unit === 'cm' ? value / CM_PER_INCH : value);
}

function fromInches(value, unit) {
  return unit === 'cm' ? value * CM_PER_INCH : value;
}

// Accepts a JS number, or a string that is exactly a plain decimal number
// (a leading minus is parsed so callers can say "must be greater than 0"
// rather than "not a number"). Anything else (empty, "34in", "1e3", null,
// booleans, arrays) → null.
function parseStrictNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(raw)) return Number(raw);
  return null;
}

function unitLabel(unit) {
  return unit === 'cm' ? 'cm' : 'inches';
}

function formatBound(inches, unit) {
  const v = fromInches(inches, unit);
  return String(Math.round(v * 10) / 10);
}

// Validates a customer's measurement submission.
// Returns { ok, errors, values, inches, unit, preferredFit }:
//   values — as entered, in `unit` (what gets stored)
//   inches — the same values normalized to inches (what gets calculated)
function validateUserMeasurements(input) {
  const body = input || {};
  const errors = {};
  const values = {};
  const inches = {};

  const unit = body.unit;
  if (!UNITS.includes(unit)) {
    errors.unit = 'Choose inches or centimetres.';
    return { ok: false, errors };
  }

  for (const field of ['bust', 'waist', 'hip', 'height', 'shoulderHeight']) {
    const n = parseStrictNumber(body[field]);
    if (n === null) {
      errors[field] = `${LABELS[field]} is required and must be a number.`;
      continue;
    }
    if (n <= 0) {
      errors[field] = `${LABELS[field]} must be greater than 0.`;
      continue;
    }
    values[field] = n;
    inches[field] = toInches(n, unit);
  }

  for (const field of ['bust', 'waist', 'hip', 'height']) {
    if (errors[field] || inches[field] === undefined) continue;
    const [lo, hi] = USER_BOUNDS_IN[field];
    if (inches[field] < lo - 1e-9 || inches[field] > hi + 1e-9) {
      errors[field] = `${LABELS[field]} must be between ${formatBound(lo, unit)} and ${formatBound(hi, unit)} ${unitLabel(unit)}.`;
    }
  }

  if (!errors.shoulderHeight && !errors.height && inches.shoulderHeight !== undefined && inches.height !== undefined) {
    const ratio = inches.shoulderHeight / inches.height;
    const [lo, hi] = SHOULDER_HEIGHT_RATIO_BOUNDS;
    if (ratio < lo || ratio > hi) {
      errors.shoulderHeight =
        'Shoulder height (shoulder to floor) looks unrealistic for your total height — please re-measure from the top of your shoulder to the floor.';
    }
  }

  let preferredFit = null;
  if (body.preferredFit !== undefined && body.preferredFit !== null && body.preferredFit !== '') {
    if (!PREFERRED_FITS.includes(body.preferredFit)) errors.preferredFit = 'Choose Fitted, Regular or Relaxed.';
    else preferredFit = body.preferredFit;
  }

  const ok = Object.keys(errors).length === 0;
  return { ok, errors, values, inches, unit, preferredFit };
}

// Reads a stored FitMatchProfile document into inches for the engine.
// Two stored shapes exist:
//   - current: `unit` set, every measurement stored in that unit;
//   - legacy (saved by the pre-BRD form): no `unit`, bust/waist/hip in
//     inches, height in cm, no shoulderHeight / preferredFit.
// Returns null for anything that can't be read safely.
function profileToInches(profile) {
  if (!profile) return null;
  const read = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  if (UNITS.includes(profile.unit)) {
    const out = {};
    for (const f of ['bust', 'waist', 'hip', 'height', 'shoulderHeight']) {
      const v = read(profile[f]);
      out[f] = v === null ? null : toInches(v, profile.unit);
    }
    return out;
  }
  return {
    bust: read(profile.bust),
    waist: read(profile.waist),
    hip: read(profile.hip),
    height: read(profile.height) === null ? null : toInches(profile.height, 'cm'),
    shoulderHeight: null,
  };
}

module.exports = {
  CM_PER_INCH,
  UNITS,
  PREFERRED_FITS,
  USER_BOUNDS_IN,
  SHOULDER_HEIGHT_RATIO_BOUNDS,
  GARMENT_BOUNDS_IN,
  round6,
  toInches,
  fromInches,
  parseStrictNumber,
  validateUserMeasurements,
  profileToInches,
};
