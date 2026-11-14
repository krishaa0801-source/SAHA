// Unit tests for BRD v1.0 §5 (length) and §4.1 (units/validation). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyLengthRatio, evaluateLength, LENGTH_STATUS } = require('../../server/services/fitMatch/length');
const { validateUserMeasurements, profileToInches, toInches } = require('../../server/services/fitMatch/measurements');
const { evaluateBodyFit } = require('../../server/services/fitMatch/engine');
const { evaluateProductForUser } = require('../../server/services/fitMatch');
const { applyFitAdjustments } = require('../../server/services/fitMatch/adjustments');

// ---------- length ratio bands ----------

test('length bands: each BRD boundary belongs to exactly one band ([min, max), last inclusive)', () => {
  const cases = [
    [0.4499, 'BELOW_RANGE'],
    [0.45, 'SUPER_MINI'],
    [0.5499, 'SUPER_MINI'],
    [0.55, 'MINI'],
    [0.6799, 'MINI'],
    [0.68, 'KNEE'],
    [0.72, 'MIDI'],
    [0.82, 'MAXI'],
    [0.9, 'MAXI'],
    [0.9001, 'ABOVE_RANGE'],
  ];
  for (const [ratio, key] of cases) assert.equal(classifyLengthRatio(ratio).key, key, `ratio ${ratio}`);
});

test('length bands: no gaps — every ratio from 0.45 to 0.90 classifies into a band', () => {
  for (let i = 4500; i <= 9000; i += 1) {
    const key = classifyLengthRatio(i / 10000).key;
    assert.ok(!['BELOW_RANGE', 'ABOVE_RANGE'].includes(key), `ratio ${i / 10000}`);
  }
});

test('length: ratio = shoulder-to-hem / shoulder height; designed band → SUITABLE', () => {
  // 100 / 130 = 0.769 → MIDI
  const r = evaluateLength({ garmentLength: 100, userShoulderHeight: 130, lengthType: 'MIDI' });
  assert.equal(r.status, LENGTH_STATUS.SUITABLE);
  assert.equal(r.band, 'MIDI');
});

test('length: falls in a shorter band than designed → SHORTER', () => {
  // 85 / 130 = 0.654 → MINI, designed MIDI
  assert.equal(evaluateLength({ garmentLength: 85, userShoulderHeight: 130, lengthType: 'MIDI' }).status, LENGTH_STATUS.SHORTER);
});

test('length: falls in a longer band than designed → LONGER', () => {
  // 110 / 130 = 0.846 → MAXI, designed KNEE
  assert.equal(evaluateLength({ garmentLength: 110, userShoulderHeight: 130, lengthType: 'KNEE' }).status, LENGTH_STATUS.LONGER);
});

test('length: missing garment length → INSUFFICIENT_DATA', () => {
  const r = evaluateLength({ garmentLength: null, userShoulderHeight: 130, lengthType: 'MIDI' });
  assert.equal(r.status, LENGTH_STATUS.INSUFFICIENT_DATA);
  assert.equal(r.reason, 'GARMENT_LENGTH_MISSING');
});

test('length: missing customer shoulder height → INSUFFICIENT_DATA', () => {
  assert.equal(evaluateLength({ garmentLength: 100, userShoulderHeight: null, lengthType: 'MIDI' }).reason, 'USER_SHOULDER_HEIGHT_MISSING');
});

test('length: ABOVE_KNEE / FLOOR have no BRD ratio range → INSUFFICIENT_DATA, not a guess', () => {
  for (const lengthType of ['ABOVE_KNEE', 'FLOOR']) {
    const r = evaluateLength({ garmentLength: 100, userShoulderHeight: 130, lengthType });
    assert.equal(r.reason, 'NO_RATIO_RANGE_FOR_LENGTH_TYPE', lengthType);
  }
});

// ---------- units ----------

const VALID_IN = { unit: 'in', bust: 34, waist: 28, hip: 38, height: 65, shoulderHeight: 53, preferredFit: 'REGULAR' };
const asCm = (m) => ({
  ...m,
  unit: 'cm',
  bust: +(m.bust * 2.54).toFixed(4),
  waist: +(m.waist * 2.54).toFixed(4),
  hip: +(m.hip * 2.54).toFixed(4),
  height: +(m.height * 2.54).toFixed(4),
  shoulderHeight: +(m.shoulderHeight * 2.54).toFixed(4),
});

test('units: centimetres normalize to the same inches (cm / 2.54)', () => {
  const a = validateUserMeasurements(VALID_IN);
  const b = validateUserMeasurements(asCm(VALID_IN));
  assert.ok(a.ok && b.ok);
  assert.deepEqual(b.inches, a.inches);
  assert.equal(toInches(86.36, 'cm'), 34);
});

test('units: inches and cm give identical results at the exact 0.5" boundary', () => {
  const ranges = { bustMin: 32, bustMax: 33.5, waistMin: 26, waistMax: 30, hipMin: 36, hipMax: 40 };
  const a = validateUserMeasurements(VALID_IN);
  const b = validateUserMeasurements(asCm(VALID_IN));
  const ra = evaluateBodyFit(a.inches, ranges);
  const rb = evaluateBodyFit(b.inches, ranges);
  assert.equal(ra.overall, 'GOOD_FIT'); // bust 34 vs max 33.5 → exactly 0.5
  assert.deepEqual(rb, ra);
});

test('validation: zero, negative, missing, non-numeric and unrealistic values are rejected', () => {
  const bad = [
    [{ ...VALID_IN, bust: 0 }, 'bust'],
    [{ ...VALID_IN, waist: -28 }, 'waist'],
    [{ ...VALID_IN, hip: undefined }, 'hip'],
    [{ ...VALID_IN, height: '65in' }, 'height'],
    [{ ...VALID_IN, bust: 340 }, 'bust'],
    [{ ...VALID_IN, shoulderHeight: 65 }, 'shoulderHeight'], // equal to total height
    [{ ...VALID_IN, preferredFit: 'TIGHT' }, 'preferredFit'],
    [{ ...VALID_IN, unit: 'mm' }, 'unit'],
  ];
  for (const [input, field] of bad) {
    const r = validateUserMeasurements(input);
    assert.equal(r.ok, false, field);
    assert.ok(r.errors[field], `expected error on ${field}`);
  }
});

test('validation: a negative value says "greater than 0", not "not a number"', () => {
  assert.match(validateUserMeasurements({ ...VALID_IN, waist: '-3' }).errors.waist, /greater than 0/);
});

test('validation: numeric strings are accepted, preferred fit is optional', () => {
  const r = validateUserMeasurements({ ...VALID_IN, bust: '34.5', preferredFit: '' });
  assert.equal(r.ok, true);
  assert.equal(r.inches.bust, 34.5);
  assert.equal(r.preferredFit, null);
});

test('legacy profile (no unit, height in cm) reads into inches; shoulder height unknown', () => {
  const p = profileToInches({ bust: 34, waist: 28, hip: 38, height: 165.1, shoulderWidth: 15 });
  assert.deepEqual(p, { bust: 34, waist: 28, hip: 38, height: 65, shoulderHeight: null });
});

// ---------- preferred fit / adjustments ----------

test('preferred fit is carried through but does not change the BRD result (no rule defined)', () => {
  const ranges = { bustMin: 32, bustMax: 36, waistMin: 26, waistMax: 30, hipMin: 36, hipMax: 40 };
  const base = evaluateBodyFit({ bust: 36.6, waist: 28, hip: 38 }, ranges);
  for (const preferredFit of ['FITTED', 'REGULAR', 'RELAXED']) {
    const adj = applyFitAdjustments(base, { stretchLevel: 'HIGH', fitType: 'BODYCON', preferredFit });
    assert.equal(adj.overall, base.overall);
    assert.equal(adj.adjustments.inputs.preferredFit, preferredFit);
    assert.deepEqual(adj.adjustments.applied, []);
  }
});

// ---------- whole-product evaluation ----------

test('product evaluation: per-size results, recommended size, separate length, cm display', () => {
  const product = {
    _id: 'p1',
    fitProfile: { stretchLevel: 'LOW', fitType: 'FITTED', lengthType: 'MIDI' },
    sizes: [
      { size: 'S', quantity: 1, fit: { bustMin: 31, bustMax: 33, waistMin: 25, waistMax: 27, hipMin: 35, hipMax: 37, length: 38 } },
      { size: 'M', quantity: 2, fit: { bustMin: 33, bustMax: 35, waistMin: 27, waistMax: 29, hipMin: 37, hipMax: 39, length: 40 } },
      { size: 'L', quantity: 0, fit: { bustMin: 35, bustMax: 37, waistMin: 29, waistMax: 31, hipMin: 39, hipMax: 41, length: 42 } },
      { size: 'XL', quantity: 1 },
    ],
  };
  const profile = { unit: 'cm', bust: 86.36, waist: 71.12, hip: 96.52, height: 165.1, shoulderHeight: 134.62, preferredFit: 'RELAXED' };
  const r = evaluateProductForUser(product, profile);
  assert.deepEqual(r.sizes.map((s) => s.size), ['S', 'M', 'XL']); // L not offered
  assert.equal(r.recommendedSize, 'M');
  const m = r.sizes.find((s) => s.size === 'M');
  assert.equal(m.overall, 'PERFECT_FIT');
  assert.equal(m.length.status, 'SUITABLE'); // 40 / 53 = 0.755 → MIDI
  const s = r.sizes.find((x) => x.size === 'S');
  assert.equal(s.overall, 'SLIGHT_FIT_ISSUE'); // +1 on all three: max tight exactly 1, none > 1, so Rule A doesn't fire
  assert.match(s.metrics[0].message, /cm above/);
  assert.equal(r.sizes.find((x) => x.size === 'XL').overall, 'INSUFFICIENT_DATA');
  assert.equal(r.preferredFit, 'RELAXED');
});
