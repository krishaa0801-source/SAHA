// Saha Fit Match — adjustment layer (BRD v1.0 §1, §3).
//
// The BRD says the engine must "account for garment stretch and
// construction", "different importance of body measurements" and "user fit
// preference", and §3 mentions a "weakest-metric penalty" — but it gives no
// formula, coefficient or threshold for any of them. Until those business
// rules exist this layer deliberately changes NOTHING about the base §6
// result; it only records which inputs were present, so the API and the
// admin can see what an eventual rule would have to work with.
//
// How the BRD factors are covered today:
//   - Stretch: carried by the ranges themselves. BRD §2 — "For stretchable
//     outfits, each metric can be stored as a range, e.g. Bust 32–36" — so
//     the admin enters the stretched accommodation range; the engine does
//     NOT widen it again.
//   - Metric importance: the BRD's fixed 35/30/35 weights (engine.js). No
//     per-garment importance values are defined.
//   - Weakest-metric penalty: Rules A and C already key on the single worst
//     (max tight) metric. No separate numeric penalty is defined.
//   - Garment construction, fit type, preferred fit: stored and returned,
//     no effect on the result.
//
// To add a real rule later: implement it here, keep evaluateBodyFit()
// untouched, and add tests that pin the base result separately.

function applyFitAdjustments(baseResult, context) {
  const ctx = context || {};
  return {
    ...baseResult,
    adjustments: {
      applied: [],
      inputs: {
        stretchLevel: ctx.stretchLevel || null,
        fitType: ctx.fitType || null,
        preferredFit: ctx.preferredFit || null,
      },
    },
  };
}

module.exports = { applyFitAdjustments };
