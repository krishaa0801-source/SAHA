// Saha Fit Match — dress length vs. customer height (BRD v1.0 §5).
//
// BRD: Length_Ratio = Dress length / user height, evaluated "against user
// height from shoulder". Measuring convention (confirmed with Saha):
//   dress length = garment measured from the top of the shoulder to the
//                  hem, entered per size by the admin (inches);
//   user height  = the customer's shoulder-to-floor height.
// Both are in inches by the time they reach here (see measurements.js).
//
// Kept entirely separate from the bust/waist/hip result: the BRD defines
// no rule for how length changes the overall recommendation, so it never
// does.

const { round6 } = require('./measurements');

// BRD ratio bands. The BRD's ranges share their endpoints (Mini 0.55–0.68,
// Knee 0.68–0.72 …), so a boundary convention is needed: every band is
// lower-inclusive, upper-exclusive — [min, max) — except the last, which
// includes 0.90. That makes every ratio in [0.45, 0.90] land in exactly
// one band with no gaps or overlaps. Ratios outside it are reported as
// BELOW_RANGE / ABOVE_RANGE rather than forced into a band.
const LENGTH_BANDS = [
  { key: 'SUPER_MINI', label: 'Super Mini', min: 0.45, max: 0.55 },
  { key: 'MINI', label: 'Mini', min: 0.55, max: 0.68 },
  { key: 'KNEE', label: 'Knee Length', min: 0.68, max: 0.72 },
  { key: 'MIDI', label: 'Midi', min: 0.72, max: 0.82 },
  { key: 'MAXI', label: 'Maxi', min: 0.82, max: 0.9 },
];

const LENGTH_TYPES = ['MINI', 'ABOVE_KNEE', 'KNEE', 'MIDI', 'MAXI', 'FLOOR'];

// Which BRD band each admin Length Type is designed to land in. ABOVE_KNEE
// and FLOOR are admin options in BRD §4.2 but have no ratio range in §5, so
// they map to nothing and a length check for them returns
// INSUFFICIENT_DATA rather than an invented threshold.
const LENGTH_TYPE_BAND = {
  MINI: 'MINI',
  KNEE: 'KNEE',
  MIDI: 'MIDI',
  MAXI: 'MAXI',
  ABOVE_KNEE: null,
  FLOOR: null,
};

const LENGTH_STATUS = {
  SUITABLE: 'SUITABLE',
  SHORTER: 'SHORTER',
  LONGER: 'LONGER',
  INSUFFICIENT_DATA: 'INSUFFICIENT_DATA',
};

// Returns { key, label, position } — position orders bands from shortest
// (BELOW_RANGE = -1) to longest (ABOVE_RANGE = bands.length).
function classifyLengthRatio(ratio) {
  const r = round6(ratio);
  if (r < LENGTH_BANDS[0].min) return { key: 'BELOW_RANGE', label: 'shorter than Super Mini', position: -1 };
  const last = LENGTH_BANDS.length - 1;
  for (let i = 0; i < LENGTH_BANDS.length; i += 1) {
    const band = LENGTH_BANDS[i];
    if (r >= band.min && (r < band.max || (i === last && r <= band.max))) {
      return { key: band.key, label: band.label, position: i };
    }
  }
  return { key: 'ABOVE_RANGE', label: 'longer than Maxi', position: LENGTH_BANDS.length };
}

function insufficient(message, reason) {
  return { status: LENGTH_STATUS.INSUFFICIENT_DATA, message, reason, ratio: null, band: null };
}

function isPositiveNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

// garmentLength      — shoulder-to-hem, inches (per size)
// userShoulderHeight — shoulder-to-floor, inches
// lengthType         — the admin's designed length for the garment
function evaluateLength({ garmentLength, userShoulderHeight, lengthType }) {
  if (!isPositiveNumber(userShoulderHeight)) {
    return insufficient('Length: add your shoulder-to-floor height in Fit Match to check length.', 'USER_SHOULDER_HEIGHT_MISSING');
  }
  if (!lengthType || !LENGTH_TYPES.includes(lengthType)) {
    return insufficient('Length: insufficient data for this outfit.', 'LENGTH_TYPE_MISSING');
  }
  if (!isPositiveNumber(garmentLength)) {
    return insufficient('Length: insufficient data for this outfit.', 'GARMENT_LENGTH_MISSING');
  }
  const designedBand = LENGTH_TYPE_BAND[lengthType];
  if (!designedBand) {
    return insufficient('Length: insufficient data for this outfit.', 'NO_RATIO_RANGE_FOR_LENGTH_TYPE');
  }

  const ratio = round6(garmentLength / userShoulderHeight);
  const band = classifyLengthRatio(ratio);
  const designed = LENGTH_BANDS.findIndex((b) => b.key === designedBand);
  const designedLabel = LENGTH_BANDS[designed].label;

  let status;
  let message;
  if (band.position === designed) {
    status = LENGTH_STATUS.SUITABLE;
    message = `Length: Suitable for your height — sits at ${designedLabel.toLowerCase()} length on you.`;
  } else if (band.position < designed) {
    status = LENGTH_STATUS.SHORTER;
    message = `Length: Likely shorter than intended for your height — designed as ${designedLabel.toLowerCase()}, sits ${band.label.toLowerCase().startsWith('shorter') ? band.label : `at ${band.label.toLowerCase()} length`} on you.`;
  } else {
    status = LENGTH_STATUS.LONGER;
    message = `Length: Likely longer than intended for your height — designed as ${designedLabel.toLowerCase()}, sits ${band.label.toLowerCase().startsWith('longer') ? band.label : `at ${band.label.toLowerCase()} length`} on you.`;
  }
  return { status, message, reason: null, ratio, band: band.key };
}

module.exports = {
  LENGTH_BANDS,
  LENGTH_TYPES,
  LENGTH_TYPE_BAND,
  LENGTH_STATUS,
  classifyLengthRatio,
  evaluateLength,
};
