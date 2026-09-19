// Unit-ID generation/validation helpers — kept separate from the admin
// route file so the format rule and the "suggest one" convenience live in
// one place or the other never drifts.
const InventoryUnit = require('../models/InventoryUnit');
const { RENTABLE_STATUSES } = require('../models/InventoryUnit');

const UNIT_ID_RE = /^[1-9]\d{3}$/;
const MIN_UNIT_ID = 1000;
const MAX_UNIT_ID = 9999;

function isValidUnitIdFormat(value) {
  return typeof value === 'string' && UNIT_ID_RE.test(value);
}

// A convenience suggestion for the admin "Add Unit" form — NOT the
// uniqueness guarantee (that's InventoryUnit's unique index on `unitId`;
// see models/InventoryUnit.js). Scans for the lowest unused ID in
// 1000-9999. With at most 9,000 possible units this is a single small
// query, not a performance concern.
async function suggestAvailableUnitId() {
  const used = await InventoryUnit.find({}).select('unitId -_id').lean();
  const usedSet = new Set(used.map((u) => u.unitId));
  for (let id = MIN_UNIT_ID; id <= MAX_UNIT_ID; id++) {
    const candidate = String(id);
    if (!usedSet.has(candidate)) return candidate;
  }
  return null; // pool exhausted — see the feasibility audit's Section 5/18
}

// Batched "which sizes actually have a rentable physical unit right now"
// lookup for a page of products — ONE aggregation query, not one per
// product, mirroring the rodsForProducts batching pattern in
// services/rodOrder.js. This is what makes Product.sizes[].quantity stop
// being the authoritative stock signal for shoppers (see
// docs/physical-unit-inventory-feasibility-audit.md Section 8/18):
// `quantity` still decides which sizes a product is OFFERED in (the admin's
// nominal size list), but whether a size shows as currently rentable now
// comes from real InventoryUnit rows, not the static number an admin typed
// in once. Returns Map<productId, Set<size>>.
async function availableSizesForProducts(productIds) {
  if (!productIds.length) return new Map();
  const rows = await InventoryUnit.aggregate([
    { $match: { productId: { $in: productIds }, status: { $in: RENTABLE_STATUSES } } },
    { $group: { _id: { productId: '$productId', size: '$size' } } },
  ]);
  const map = new Map();
  for (const row of rows) {
    const { productId, size } = row._id;
    if (!map.has(productId)) map.set(productId, new Set());
    map.get(productId).add(size);
  }
  return map;
}

module.exports = { isValidUnitIdFormat, suggestAvailableUnitId, availableSizesForProducts, MIN_UNIT_ID, MAX_UNIT_ID };
