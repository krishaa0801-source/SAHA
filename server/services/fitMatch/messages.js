// Customer-facing wording for Fit Match results. Formatting only — every
// status and number comes from engine.js; nothing here re-decides a fit.
//
// The wording tiers for a single tight/loose metric reuse the BRD's own
// overall thresholds (0.5" / 1" / 2"), so a metric line never sounds more
// or less severe than the overall result built from the same numbers.

const { STATUS, OUTCOME } = require('./engine');
const { fromInches } = require('./measurements');

function formatDeviation(inches, unit) {
  const v = fromInches(inches, unit);
  const rounded = Math.round(v * 10) / 10;
  const suffix = unit === 'cm' ? 'cm' : 'in';
  return rounded < 0.1 ? `less than 0.1 ${suffix}` : `${rounded.toFixed(1)} ${suffix}`;
}

function tightWord(d) {
  if (d <= 0.5) return 'Slightly snug';
  if (d <= 1) return 'Snug';
  if (d < 2) return 'Tight';
  return 'Very tight';
}

function looseWord(d) {
  return d <= 2 ? 'Slightly loose' : 'Loose';
}

function metricMessage(m, unit) {
  if (m.status === STATUS.PERFECT) return `${m.label}: Perfect — within this size's range.`;
  if (m.status === STATUS.TIGHT) return `${m.label}: ${tightWord(m.deviation)} — ${formatDeviation(m.deviation, unit)} above this size's maximum.`;
  return `${m.label}: ${looseWord(m.deviation)} — ${formatDeviation(m.deviation, unit)} below this size's minimum.`;
}

function lower(label) {
  return label.toLowerCase();
}

// ['Bust', 'Hips'] → "bust and hips"; ['Bust','Waist','Hips'] → "bust, waist and hips"
function joinLabels(metrics) {
  const names = metrics.map((m) => lower(m.label));
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function verb(metrics) {
  return metrics.length > 1 || metrics[0].metric === 'hip' ? 'are' : 'is';
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function sentence(metrics, rest) {
  return `${capitalize(`the ${joinLabels(metrics)}`)} ${verb(metrics)} ${rest}`;
}

// One or two short sentences naming the measurement(s) behind the result.
function buildExplanation(body) {
  if (body.overall === OUTCOME.INSUFFICIENT_DATA) {
    return "We don't have complete measurements for this size yet, so we can't give a fit recommendation for it.";
  }
  const perfect = body.metrics.filter((m) => m.status === STATUS.PERFECT);
  const tight = body.metrics.filter((m) => m.status === STATUS.TIGHT);
  const loose = body.metrics.filter((m) => m.status === STATUS.LOOSE);
  const parts = [];

  if (body.overall === OUTCOME.PERFECT_FIT) {
    return "Your bust, waist and hips are all within this size's accommodation ranges.";
  }

  if (tight.length) {
    // Rule A: every metric more than 1" tight is a primary concern.
    // Otherwise: the metric(s) with the largest tight deviation.
    const primary =
      body.rule === 'A' ? tight.filter((m) => m.deviation > 1) : tight.filter((m) => m.deviation === body.maxTightDeviation);
    const secondary = tight.filter((m) => !primary.includes(m));
    if (body.rule === 'A') parts.push(`${sentence(primary, "each more than 1 inch above this size's maximum")}.`);
    else parts.push(`${sentence(primary, primary.length > 1 ? 'the main fit concerns' : 'the main fit concern')}.`);
    if (secondary.length) parts.push(`${sentence(secondary, 'also a little snug')}.`);
  } else {
    const primary = loose.filter((m) => m.deviation === body.maxLooseDeviation);
    const note =
      body.overall === OUTCOME.GOOD_FIT_MAY_BE_ALTERABLE ? 'loose areas may be adjustable' : 'alteration may be required';
    parts.push(`${sentence(primary, `the loosest ${primary.length > 1 ? 'areas' : 'area'}`)} — ${note}.`);
  }

  if (body.rule !== 'D' && loose.length) parts.push(`${sentence(loose, 'loose')}.`);
  if (perfect.length) parts.push(`${sentence(perfect, "within this size's range")}.`);
  return parts.join(' ');
}

module.exports = { formatDeviation, metricMessage, buildExplanation };
