// Unit tests for the BRD v1.0 §6 body-fit engine. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateMetric, evaluateBodyFit, pickRecommendedSize, OUTCOME, STATUS } = require('../../server/services/fitMatch/engine');

// Bust 32–36, waist 26–30, hips 36–40 (inches).
const RANGES = { bustMin: 32, bustMax: 36, waistMin: 26, waistMax: 30, hipMin: 36, hipMax: 40 };
const fit = (bust, waist, hip, ranges = RANGES) => evaluateBodyFit({ bust, waist, hip }, ranges);
const metric = (result, key) => result.metrics.find((m) => m.metric === key);

test('metric: exactly at minimum is PERFECT with 0 deviation', () => {
  assert.deepEqual(evaluateMetric(32, 32, 36), { status: STATUS.PERFECT, deviation: 0 });
});

test('metric: exactly at maximum is PERFECT with 0 deviation', () => {
  assert.deepEqual(evaluateMetric(36, 32, 36), { status: STATUS.PERFECT, deviation: 0 });
});

test('metric: inside range is PERFECT', () => {
  assert.deepEqual(evaluateMetric(34, 32, 36), { status: STATUS.PERFECT, deviation: 0 });
});

test('metric: below range is LOOSE with deviation = min − user', () => {
  assert.deepEqual(evaluateMetric(30.8, 32, 36), { status: STATUS.LOOSE, deviation: 1.2 });
});

test('metric: above range is TIGHT with deviation = user − max', () => {
  assert.deepEqual(evaluateMetric(36.4, 32, 36), { status: STATUS.TIGHT, deviation: 0.4 });
});

test('metric: fractional deviations are exact (no float noise)', () => {
  for (const d of [0.4, 0.5, 0.6, 1, 1.5, 2]) {
    assert.equal(evaluateMetric(36 + d, 32, 36).deviation, d, `tight ${d}`);
    assert.equal(evaluateMetric(32 - d, 32, 36).deviation, d, `loose ${d}`);
  }
});

test('all three at their minimum boundaries → PERFECT_FIT', () => {
  const r = fit(32, 26, 36);
  assert.equal(r.overall, OUTCOME.PERFECT_FIT);
  assert.equal(r.rule, 'B');
  assert.equal(r.weightedDeviation, 0);
});

test('all three at their maximum boundaries → PERFECT_FIT', () => {
  assert.equal(fit(36, 30, 40).overall, OUTCOME.PERFECT_FIT);
});

test('all inside ranges → PERFECT_FIT', () => {
  assert.equal(fit(34, 28, 38).overall, OUTCOME.PERFECT_FIT);
});

test('Rule C: max tight exactly 0.5 → GOOD_FIT', () => {
  const r = fit(36.5, 28, 38);
  assert.equal(r.overall, OUTCOME.GOOD_FIT);
  assert.equal(r.maxTightDeviation, 0.5);
});

test('Rule C: max tight 0.4 → GOOD_FIT', () => {
  assert.equal(fit(34, 30.4, 38).overall, OUTCOME.GOOD_FIT);
});

test('Rule C: max tight 0.6 (> 0.5) → SLIGHT_FIT_ISSUE', () => {
  assert.equal(fit(36.6, 28, 38).overall, OUTCOME.SLIGHT_FIT_ISSUE);
});

test('Rule C: max tight exactly 1 → SLIGHT_FIT_ISSUE', () => {
  assert.equal(fit(37, 28, 38).overall, OUTCOME.SLIGHT_FIT_ISSUE);
});

test('Rule C: max tight 1.5 (> 1, < 2) → FIT_RISK', () => {
  assert.equal(fit(37.5, 28, 38).overall, OUTCOME.FIT_RISK);
});

test('Rule C: max tight exactly 2 → NOT_RECOMMENDED', () => {
  const r = fit(38, 28, 38);
  assert.equal(r.overall, OUTCOME.NOT_RECOMMENDED);
  assert.equal(r.rule, 'C');
});

test('Rule A: two metrics tight by more than 1 → NOT_RECOMMENDED even though max tight < 2', () => {
  const r = fit(37.5, 31.5, 38); // bust +1.5, waist +1.5
  assert.equal(r.overall, OUTCOME.NOT_RECOMMENDED);
  assert.equal(r.rule, 'A');
  assert.equal(r.maxTightDeviation, 1.5);
});

test('Rule A does not fire when the second tight metric is exactly 1 (not > 1)', () => {
  const r = fit(37.5, 31, 38); // bust +1.5, waist +1.0
  assert.equal(r.overall, OUTCOME.FIT_RISK);
  assert.equal(r.rule, 'C');
});

test('Rule D: loose only, max loose exactly 2 → GOOD_FIT_MAY_BE_ALTERABLE', () => {
  const r = fit(30, 28, 38);
  assert.equal(r.overall, OUTCOME.GOOD_FIT_MAY_BE_ALTERABLE);
  assert.equal(r.maxLooseDeviation, 2);
  assert.equal(r.maxTightDeviation, 0);
});

test('Rule D: loose only, max loose > 2 → LOOSE_ALTERATION_MAY_BE_REQUIRED', () => {
  assert.equal(fit(29.9, 28, 38).overall, OUTCOME.LOOSE_ALTERATION_MAY_BE_REQUIRED);
});

test('mixed tight and loose: tight rule wins, loose rule never applied', () => {
  const r = fit(36.4, 23, 38); // bust tight 0.4, waist loose 3
  assert.equal(r.overall, OUTCOME.GOOD_FIT);
  assert.equal(r.rule, 'C');
  assert.equal(r.maxTightDeviation, 0.4);
  assert.equal(r.maxLooseDeviation, 3);
  assert.equal(metric(r, 'waist').status, STATUS.LOOSE);
});

test('weighted deviation uses 35 / 30 / 35', () => {
  const r = fit(37, 31, 34); // bust +1, waist +1, hip −2
  assert.equal(r.weightedDeviation, 1.35); // 1×0.35 + 1×0.30 + 2×0.35
});

test('missing range → INSUFFICIENT_DATA, never a guess', () => {
  const r = fit(34, 28, 38, { ...RANGES, hipMax: null });
  assert.equal(r.overall, OUTCOME.INSUFFICIENT_DATA);
  assert.ok(r.missing.includes('Hips range missing'));
  assert.deepEqual(r.metrics, []);
});

test('no ranges at all (product predating Fit Match) → INSUFFICIENT_DATA', () => {
  assert.equal(evaluateBodyFit({ bust: 34, waist: 28, hip: 38 }, undefined).overall, OUTCOME.INSUFFICIENT_DATA);
});

test('min greater than max → INSUFFICIENT_DATA', () => {
  const r = fit(34, 28, 38, { ...RANGES, bustMin: 37 });
  assert.equal(r.overall, OUTCOME.INSUFFICIENT_DATA);
});

test('missing user measurement → INSUFFICIENT_DATA', () => {
  assert.equal(evaluateBodyFit({ bust: 34, waist: 28 }, RANGES).overall, OUTCOME.INSUFFICIENT_DATA);
});

test('recommended size: best outcome wins, ties broken by weighted deviation', () => {
  const sizes = [
    { size: 'S', body: fit(37.5, 28, 38) }, // FIT_RISK
    { size: 'M', body: fit(36.4, 28, 38) }, // GOOD_FIT, wd 0.14
    { size: 'L', body: fit(34, 30.2, 38) }, // GOOD_FIT, wd 0.06
  ];
  assert.equal(pickRecommendedSize(sizes), 'L');
});

test('recommended size: never recommends NOT_RECOMMENDED or INSUFFICIENT_DATA sizes', () => {
  const sizes = [
    { size: 'S', body: fit(38, 28, 38) },
    { size: 'M', body: fit(34, 28, 38, {}) },
  ];
  assert.equal(pickRecommendedSize(sizes), null);
});
