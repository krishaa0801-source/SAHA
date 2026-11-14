// Saha Fit Match — evaluates one product (every size it's offered in) for
// one customer's saved measurements. The single server-side source of truth
// for fit recommendations; the browser only displays what this returns.

const { evaluateBodyFit, rankSizes } = require('./engine');
const { evaluateLength } = require('./length');
const { applyFitAdjustments } = require('./adjustments');
const { metricMessage, buildExplanation } = require('./messages');
const { profileToInches, UNITS } = require('./measurements');

function toCustomerSize(size, body, length, unit) {
  return {
    size,
    overall: body.overall,
    overallLabel: body.overallLabel,
    rule: body.rule,
    metrics: body.metrics.map((m) => ({
      metric: m.metric,
      label: m.label,
      status: m.status,
      deviation: m.deviation, // inches, full precision — round only for display
      message: metricMessage(m, unit),
    })),
    weightedDeviation: body.weightedDeviation,
    maxTightDeviation: body.maxTightDeviation,
    maxLooseDeviation: body.maxLooseDeviation,
    missing: body.missing,
    explanation: buildExplanation(body),
    length,
    adjustments: body.adjustments,
  };
}

// product — a Product document/lean object (sizes[].fit, fitProfile)
// profile — the customer's FitMatchProfile document/lean object
function evaluateProductForUser(product, profile) {
  const user = profileToInches(profile) || {};
  const unit = UNITS.includes(profile && profile.unit) ? profile.unit : 'in';
  const preferredFit = (profile && profile.preferredFit) || null;
  const garment = product.fitProfile || {};

  // Only sizes the product is actually offered in (same rule as
  // services/pricing.js — quantity 0 means "not offered").
  const offered = (product.sizes || []).filter((s) => s.quantity > 0);
  const evaluated = offered.map((s) => {
    const fit = s.fit || {};
    const body = applyFitAdjustments(evaluateBodyFit(user, fit), { ...garment, preferredFit });
    const length = evaluateLength({
      garmentLength: fit.length,
      userShoulderHeight: user.shoulderHeight,
      lengthType: garment.lengthType,
    });
    return { size: s.size, body, length };
  });

  const ranking = rankSizes(evaluated);
  return {
    productId: String(product._id),
    unit,
    preferredFit,
    garment: {
      stretchLevel: garment.stretchLevel || null,
      fitType: garment.fitType || null,
      lengthType: garment.lengthType || null,
    },
    recommendedSize: ranking[0] || null,
    // Best-first; lets the product page fall back to the next-best size
    // when the recommended one is booked for the shopper's dates.
    ranking,
    sizes: evaluated.map((e) => toCustomerSize(e.size, e.body, e.length, unit)),
  };
}

module.exports = { evaluateProductForUser };
