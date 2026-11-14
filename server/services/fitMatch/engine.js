// Saha Fit Match — body-measurement engine (Saha Fit Match BRD v1.0, §6).
//
// Pure functions only: inches in, plain objects out, no database or HTTP.
// Every rule below is the BRD's own; nothing here adds a coefficient,
// tolerance or threshold the BRD doesn't state. See adjustments.js for the
// BRD factors (stretch, construction, preferred fit, metric importance)
// that have no defined formula yet and therefore don't change the result.

const { round6 } = require('./measurements');

// BRD §6: weighted_deviation = bust×0.35 + waist×0.30 + hip×0.35
const METRICS = [
  { key: 'bust', label: 'Bust', weight: 0.35 },
  { key: 'waist', label: 'Waist', weight: 0.3 },
  { key: 'hip', label: 'Hips', weight: 0.35 },
];

const STATUS = { PERFECT: 'PERFECT', LOOSE: 'LOOSE', TIGHT: 'TIGHT' };

const OUTCOME = {
  PERFECT_FIT: 'PERFECT_FIT',
  GOOD_FIT: 'GOOD_FIT',
  SLIGHT_FIT_ISSUE: 'SLIGHT_FIT_ISSUE',
  FIT_RISK: 'FIT_RISK',
  NOT_RECOMMENDED: 'NOT_RECOMMENDED',
  GOOD_FIT_MAY_BE_ALTERABLE: 'GOOD_FIT_MAY_BE_ALTERABLE',
  LOOSE_ALTERATION_MAY_BE_REQUIRED: 'LOOSE_ALTERATION_MAY_BE_REQUIRED',
  INSUFFICIENT_DATA: 'INSUFFICIENT_DATA',
};

// Customer-facing names, worded exactly as the BRD's result table.
const OUTCOME_LABELS = {
  PERFECT_FIT: 'Perfect Fit',
  GOOD_FIT: 'Good Fit',
  SLIGHT_FIT_ISSUE: 'Slight Fit Issue',
  FIT_RISK: 'Fit Risk',
  NOT_RECOMMENDED: 'Not Recommended',
  GOOD_FIT_MAY_BE_ALTERABLE: 'Good Fit – May Be Alterable',
  LOOSE_ALTERATION_MAY_BE_REQUIRED: 'Loose – Alteration May Be Required',
  INSUFFICIENT_DATA: 'Insufficient Data',
};

// BRD §6 metric rule:
//   IF user >= min AND user <= max → PERFECT, deviation 0
//   ELSE IF user < min             → LOOSE,   deviation = min − user
//   ELSE (user > max)              → TIGHT,   deviation = user − max
function evaluateMetric(user, min, max) {
  if (user >= min && user <= max) return { status: STATUS.PERFECT, deviation: 0 };
  if (user < min) return { status: STATUS.LOOSE, deviation: round6(min - user) };
  return { status: STATUS.TIGHT, deviation: round6(user - max) };
}

function isPositiveNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

// Which of a size's six range values are missing or unusable. A range whose
// min exceeds its max is reported too — that's a data-entry error the admin
// form blocks, but a recommendation must never be built on one regardless.
function findRangeProblems(ranges) {
  const r = ranges || {};
  const problems = [];
  for (const { key, label } of METRICS) {
    const min = r[`${key}Min`];
    const max = r[`${key}Max`];
    if (!isPositiveNumber(min) || !isPositiveNumber(max)) problems.push(`${label} range missing`);
    else if (min > max) problems.push(`${label} minimum is greater than its maximum`);
  }
  return problems;
}

// Evaluates one garment size against one customer.
//
//   user   — { bust, waist, hip } in inches
//   ranges — { bustMin, bustMax, waistMin, waistMax, hipMin, hipMax } in inches
//
// Rule order (first match wins) — the order matters, see each comment:
//   0. INSUFFICIENT_DATA — any range or user measurement missing. Never guess.
//   A. NOT_RECOMMENDED   — two or more metrics TIGHT by more than 1".
//                          Checked before C so that, e.g., bust +1.5" and
//                          waist +1.5" (max tight 1.5" → C would say FIT_RISK)
//                          is correctly NOT_RECOMMENDED.
//   B. PERFECT_FIT       — all three PERFECT.
//   C. tightness present — by max TIGHT deviation:
//                            (0, 0.5]  GOOD_FIT
//                            (0.5, 1]  SLIGHT_FIT_ISSUE
//                            (1, 2)    FIT_RISK
//                            [2, ∞)    NOT_RECOMMENDED
//                          Applies even if other metrics are LOOSE — a loose
//                          rule is never used while anything is tight.
//   D. loose only        — by max LOOSE deviation:
//                            (0, 2]    GOOD_FIT_MAY_BE_ALTERABLE
//                            (2, ∞)    LOOSE_ALTERATION_MAY_BE_REQUIRED
function evaluateBodyFit(user, ranges) {
  const rangeProblems = findRangeProblems(ranges);
  const u = user || {};
  const userProblems = METRICS.filter(({ key }) => !isPositiveNumber(u[key])).map(({ label }) => `${label} measurement missing`);

  if (rangeProblems.length || userProblems.length) {
    return {
      overall: OUTCOME.INSUFFICIENT_DATA,
      overallLabel: OUTCOME_LABELS.INSUFFICIENT_DATA,
      rule: 'INSUFFICIENT_DATA',
      missing: [...userProblems, ...rangeProblems],
      metrics: [],
      weightedDeviation: null,
      maxTightDeviation: null,
      maxLooseDeviation: null,
    };
  }

  const metrics = METRICS.map(({ key, label, weight }) => {
    const min = ranges[`${key}Min`];
    const max = ranges[`${key}Max`];
    const { status, deviation } = evaluateMetric(u[key], min, max);
    return { metric: key, label, weight, status, deviation, min, max, user: u[key] };
  });

  const weightedDeviation = round6(metrics.reduce((sum, m) => sum + m.deviation * m.weight, 0));
  const tight = metrics.filter((m) => m.status === STATUS.TIGHT);
  const loose = metrics.filter((m) => m.status === STATUS.LOOSE);
  const maxTightDeviation = tight.length ? Math.max(...tight.map((m) => m.deviation)) : 0;
  const maxLooseDeviation = loose.length ? Math.max(...loose.map((m) => m.deviation)) : 0;

  let overall;
  let rule;
  if (tight.filter((m) => m.deviation > 1).length >= 2) {
    overall = OUTCOME.NOT_RECOMMENDED;
    rule = 'A';
  } else if (metrics.every((m) => m.status === STATUS.PERFECT)) {
    overall = OUTCOME.PERFECT_FIT;
    rule = 'B';
  } else if (maxTightDeviation > 0) {
    rule = 'C';
    if (maxTightDeviation <= 0.5) overall = OUTCOME.GOOD_FIT;
    else if (maxTightDeviation <= 1) overall = OUTCOME.SLIGHT_FIT_ISSUE;
    else if (maxTightDeviation < 2) overall = OUTCOME.FIT_RISK;
    else overall = OUTCOME.NOT_RECOMMENDED;
  } else {
    rule = 'D';
    overall = maxLooseDeviation <= 2 ? OUTCOME.GOOD_FIT_MAY_BE_ALTERABLE : OUTCOME.LOOSE_ALTERATION_MAY_BE_REQUIRED;
  }

  return {
    overall,
    overallLabel: OUTCOME_LABELS[overall],
    rule,
    missing: [],
    metrics,
    weightedDeviation,
    maxTightDeviation,
    maxLooseDeviation,
  };
}

// ---------- choosing between a product's sizes ----------
//
// The BRD evaluates ONE outfit; Saha's products come in several sizes, each
// with its own ranges, so the product page needs to say which size fits
// best. This ordering is a Saha implementation decision (not a BRD rule):
// outcomes ranked as the BRD table lists them, except that a loose fit
// that may need alteration ranks ahead of FIT_RISK / NOT_RECOMMENDED,
// because looseness can be taken in and tightness can't. Ties break on the
// BRD's weighted deviation (lower is closer), then on size order.
const OUTCOME_RANK = [
  OUTCOME.PERFECT_FIT,
  OUTCOME.GOOD_FIT,
  OUTCOME.GOOD_FIT_MAY_BE_ALTERABLE,
  OUTCOME.SLIGHT_FIT_ISSUE,
  OUTCOME.LOOSE_ALTERATION_MAY_BE_REQUIRED,
  OUTCOME.FIT_RISK,
  OUTCOME.NOT_RECOMMENDED,
];

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

// `sizeResults` — [{ size, body: evaluateBodyFit(...) }]. Returns size
// names best-first. Sizes with INSUFFICIENT_DATA or NOT_RECOMMENDED are
// left out entirely — we don't "recommend" a size we can't assess or just
// said not to rent.
function rankSizes(sizeResults) {
  return (sizeResults || [])
    .filter((r) => r.body && OUTCOME_RANK.includes(r.body.overall) && r.body.overall !== OUTCOME.NOT_RECOMMENDED)
    .sort(
      (a, b) =>
        OUTCOME_RANK.indexOf(a.body.overall) - OUTCOME_RANK.indexOf(b.body.overall) ||
        a.body.weightedDeviation - b.body.weightedDeviation ||
        SIZE_ORDER.indexOf(a.size) - SIZE_ORDER.indexOf(b.size)
    )
    .map((r) => r.size);
}

function pickRecommendedSize(sizeResults) {
  return rankSizes(sizeResults)[0] || null;
}

module.exports = {
  METRICS,
  STATUS,
  OUTCOME,
  OUTCOME_LABELS,
  OUTCOME_RANK,
  evaluateMetric,
  findRangeProblems,
  evaluateBodyFit,
  rankSizes,
  pickRecommendedSize,
};
