// Rod ordering — which rods a garment hangs on, and where it sits on each.
//
// A "rod" IS a Category: public/vault.html renders one rod section per
// category (see its renderVault()). Membership and positions live in
// models/RodAssignment.js — one row per (product, rod) — so ONE product
// record can hang on many rods with a fully independent position on each.
// This module is the only place those rows are ever written, so a rod can
// never end up with a duplicate or a gap.
//
// Two compatibility rules keep everything that predates multi-rod working
// untouched:
//
//   1. Product.category is still the product's PRIMARY rod and always has
//      an assignment row. It keeps every existing meaning (Order line
//      snapshots via services/pricing.js, coupon restrictedCategories via
//      services/couponService.js), so a garment on exactly one rod behaves
//      byte-identically to before.
//   2. Products created before assignments existed have no rows at all.
//      ensureRodAssignments() below back-fills a rod's rows from
//      Product.category the first time anything touches it, so no manual
//      migration is required for the app to work — scripts/
//      migrateRodAssignments.js just does it everywhere at once.
//
// Hidden/archived products keep their slots and stay in the numbering; the
// public list filters them out, which leaves the visible order untouched.
const Product = require('../models/Product');
const RodAssignment = require('../models/RodAssignment');

class RodOrderConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RodOrderConflictError';
  }
}

function positionOf(value) {
  const p = Number(value);
  return Number.isFinite(p) && p > 0 ? p : null;
}

// Back-fills assignment rows for any product whose PRIMARY category is this
// rod but which has no row here yet — i.e. products created before
// multi-rod existed. Ordered by the rod position they already had (falling
// back to newest-first, the order the vault showed before positions
// existed) so nothing visibly moves.
async function ensureRodAssignments(rod) {
  const [products, existing] = await Promise.all([
    Product.find({ category: rod }).select('_id rodPosition createdAt').lean(),
    RodAssignment.find({ rod }).select('product').lean(),
  ]);

  const covered = new Set(existing.map((a) => String(a.product)));
  const missing = products.filter((p) => !covered.has(String(p._id)));
  if (!missing.length) return;

  missing.sort((a, b) => {
    const ap = positionOf(a.rodPosition);
    const bp = positionOf(b.rodPosition);
    if (ap !== null && bp !== null && ap !== bp) return ap - bp;
    if (ap !== null && bp === null) return -1;
    if (ap === null && bp !== null) return 1;
    const at = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bt = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (at !== bt) return bt - at;
    return String(a._id).localeCompare(String(b._id));
  });

  // Appended after whatever is already on the rod; normalizeRod() then
  // interleaves them into their proper places by position.
  let next = existing.length;
  await RodAssignment.insertMany(
    missing.map((p) => ({ product: String(p._id), rod, position: ++next })),
    { ordered: false }
  );
}

// Renumbers one rod to a clean 1..N with no gaps and no duplicates, keeping
// the order it is already in. Idempotent and cheap: only rows whose number
// actually changes are written, so running it on a clean rod costs reads
// and no writes. Returns the rod's product ids in order.
async function normalizeRod(rod) {
  if (!rod) return [];
  await ensureRodAssignments(rod);

  const rows = await RodAssignment.find({ rod }).select('_id product position').lean();
  rows.sort((a, b) => {
    const ap = positionOf(a.position);
    const bp = positionOf(b.position);
    if (ap !== null && bp !== null && ap !== bp) return ap - bp;
    if (ap !== null && bp === null) return -1;
    if (ap === null && bp !== null) return 1;
    return String(a.product).localeCompare(String(b.product));
  });

  const ops = [];
  rows.forEach((row, index) => {
    const position = index + 1;
    if (positionOf(row.position) !== position) {
      ops.push({ updateOne: { filter: { _id: row._id }, update: { $set: { position } } } });
    }
  });
  if (ops.length) await RodAssignment.bulkWrite(ops, { ordered: false });

  await syncPrimaryRodPositions(rod, rows.map((r, i) => ({ product: String(r.product), position: i + 1 })));

  return rows.map((r) => String(r.product));
}

// Keeps the legacy Product.rodPosition field in step with the product's
// position on its PRIMARY rod. Nothing depends on it for correctness any
// more (assignments are authoritative), but /api/products?sort=rod still
// reads it, so letting it go stale would quietly corrupt that sort.
async function syncPrimaryRodPositions(rod, ordered) {
  if (!ordered.length) return;
  const ops = ordered.map(({ product, position }) => ({
    updateOne: { filter: { _id: product, category: rod, rodPosition: { $ne: position } }, update: { $set: { rodPosition: position } } },
  }));
  await Product.bulkWrite(ops, { ordered: false });
}

// The slot a garment newly hung on this rod should take: the end of it.
async function nextRodPosition(rod) {
  const ids = await normalizeRod(rod);
  return ids.length + 1;
}

// One rod's full products, normalized and in rod order.
async function getRodProducts(rod) {
  const orderedIds = await normalizeRod(rod);
  if (!orderedIds.length) return [];
  const products = await Product.find({ _id: { $in: orderedIds } }).lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  // Ordered by the rod, not by the $in — Mongo does not preserve $in order.
  return orderedIds.map((id) => byId.get(id)).filter(Boolean);
}

// Product ids hanging on a rod, in rod order. Used for filtering a product
// list by rod without duplicating the ordering rules.
async function productIdsOnRod(rod) {
  return normalizeRod(rod);
}

// Batch "which rods is each of these garments on", as
// Map(productId -> [{ rod, position }]). ONE query for the whole page —
// this is what keeps attaching rods to a product list off the N+1 path.
//
// Sorted by ROD, not by position: a garment's slots on different rods are
// independent numbers with no meaningful ordering between them (4 on one
// rod and 2 on another says nothing about which comes "first"), so sorting
// by position would just make the list look arbitrary. Rod slug is stable
// and reads sensibly wherever the set is shown.
async function rodsForProducts(productIds) {
  const map = new Map();
  if (!productIds.length) return map;
  const rows = await RodAssignment.find({ product: { $in: productIds.map(String) } })
    .select('product rod position')
    .lean();
  for (const row of rows) {
    const key = String(row.product);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ rod: row.rod, position: row.position });
  }
  for (const list of map.values()) list.sort((a, b) => a.rod.localeCompare(b.rod));
  return map;
}

// Applies a complete new order for ONE rod in a single bulk write.
//
// `orderedProductIds` must be a permutation of exactly the garments on that
// rod — no duplicates, nothing missing, nothing foreign. Anything else
// throws RodOrderConflictError rather than being partially applied, so a
// second admin saving a stale list fails loudly instead of corrupting the
// numbering. Only rows for THIS rod are touched, which is what makes a
// garment's position on other rods provably unaffected.
async function saveRodOrder(rod, orderedProductIds) {
  await ensureRodAssignments(rod);
  const rows = await RodAssignment.find({ rod }).select('product').lean();
  const currentIds = new Set(rows.map((r) => String(r.product)));

  const seen = new Set();
  const cleaned = [];
  for (const raw of orderedProductIds) {
    const id = String(raw);
    if (seen.has(id)) {
      throw new RodOrderConflictError('The same garment appeared twice in the new order.');
    }
    if (!currentIds.has(id)) {
      throw new RodOrderConflictError('This rod changed while you were reordering it — reload the page and try again.');
    }
    seen.add(id);
    cleaned.push(id);
  }
  if (cleaned.length !== currentIds.size) {
    throw new RodOrderConflictError('This rod changed while you were reordering it — reload the page and try again.');
  }

  if (cleaned.length) {
    await RodAssignment.bulkWrite(
      cleaned.map((id, index) => ({
        updateOne: { filter: { product: id, rod }, update: { $set: { position: index + 1 } } },
      })),
      { ordered: false }
    );
    await normalizeRod(rod);
  }

  return cleaned;
}

// Syncs the complete set of rods ONE garment hangs on, in a single bulk
// write. Rods newly ticked get the garment at their end; rods unticked drop
// only that assignment (never the product) and are renumbered so they stay
// sequential. Rods that stay ticked are left completely alone, so a garment
// keeps its hard-won position on every rod the admin didn't touch.
//
// `primaryRod` (Product.category) is always forced into the set — that is
// the invariant the rest of the app's category behaviour rests on.
async function setProductRods(productId, rods, primaryRod) {
  const id = String(productId);
  const wanted = new Set();
  if (primaryRod) wanted.add(primaryRod);
  for (const rod of rods || []) {
    const slug = String(rod || '').trim();
    if (slug) wanted.add(slug);
  }

  const existing = await RodAssignment.find({ product: id }).select('rod').lean();
  const have = new Set(existing.map((r) => r.rod));

  const toAdd = [...wanted].filter((rod) => !have.has(rod));
  const toRemove = [...have].filter((rod) => !wanted.has(rod));
  if (!toAdd.length && !toRemove.length) return { added: [], removed: [] };

  if (toRemove.length) {
    await RodAssignment.deleteMany({ product: id, rod: { $in: toRemove } });
  }
  for (const rod of toAdd) {
    // Sequential rather than parallel: each needs the rod's current length,
    // and a rod being added to is normalized on the way in.
    const position = await nextRodPosition(rod);
    await RodAssignment.updateOne({ product: id, rod }, { $set: { position } }, { upsert: true });
  }
  // Every rod that changed shape gets renumbered: the ones just left, so
  // their gap closes, and the ones just joined, so the new row is folded
  // into a clean 1..N (and Product.rodPosition is re-synced with it).
  for (const rod of [...toRemove, ...toAdd]) await normalizeRod(rod);

  return { added: toAdd, removed: toRemove };
}

// Takes a garment off every rod it hangs on (product deletion), then closes
// the gap on each of those rods so their numbering stays sequential.
async function removeProductFromAllRods(productId) {
  const id = String(productId);
  const rows = await RodAssignment.find({ product: id }).select('rod').lean();
  const rods = [...new Set(rows.map((r) => r.rod))];
  if (!rods.length) return [];
  await RodAssignment.deleteMany({ product: id });
  for (const rod of rods) await normalizeRod(rod);
  return rods;
}

// Every rod that currently holds at least one garment — used to guard
// category deletion and by the migration script.
async function rodsInUse() {
  return RodAssignment.distinct('rod');
}

module.exports = {
  RodOrderConflictError,
  ensureRodAssignments,
  normalizeRod,
  nextRodPosition,
  getRodProducts,
  productIdsOnRod,
  rodsForProducts,
  saveRodOrder,
  setProductRods,
  removeProductFromAllRods,
  rodsInUse,
};
