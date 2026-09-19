// Shared filter/sort builder used by both the public product list
// (server/routes/products.js) and the admin product list
// (server/routes/admin/products.js) so the two never drift apart.

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// `includeHidden: true` is admin-only — public callers must never see
// hidden products, and may not override that with a `status` query param.
// `rodProductIds` (when given) is the id list of everything hanging on the
// rod named by query.category, resolved by services/rodOrder.js. Filtering
// by rod has to mean "hangs on this rod", not "has it as its primary
// category" — a garment assigned to a second rod must show up when you
// filter by that rod. Passing null keeps the old primary-category-only
// behaviour, which is what callers that don't care about rods still get.
function buildProductFilter(query = {}, { includeHidden = false, rodProductIds = null } = {}) {
  const filter = {};

  if (includeHidden) {
    if (query.status && ['available', 'rented', 'hidden'].includes(query.status)) {
      filter.status = query.status;
    }
  } else {
    filter.status = { $ne: 'hidden' };
  }

  if (query.category) {
    if (rodProductIds) {
      filter._id = { $in: rodProductIds };
    } else {
      filter.category = query.category;
    }
  }

  if (query.q) {
    const re = new RegExp(escapeRegex(String(query.q).trim()), 'i');
    filter.$or = [{ name: re }, { brand: re }];
  }

  const min = query.minPrice !== undefined ? Number(query.minPrice) : NaN;
  const max = query.maxPrice !== undefined ? Number(query.maxPrice) : NaN;
  if (!Number.isNaN(min) || !Number.isNaN(max)) {
    filter.price = {};
    if (!Number.isNaN(min)) filter.price.$gte = min;
    if (!Number.isNaN(max)) filter.price.$lte = max;
  }

  return filter;
}

function buildProductSort(sort) {
  switch (sort) {
    // The rod order an admin arranged by hand (see services/rodOrder.js).
    // createdAt is the tiebreak rather than a fallback: products that
    // predate rodPosition have none, and a null sorts before every number
    // in Mongo, so an un-numbered rod comes out newest-first — identical to
    // 'newest', which is what this catalog was sorted by before rods could
    // be ordered at all.
    case 'rod':
      return { rodPosition: 1, createdAt: -1 };
    case 'oldest':
      return { createdAt: 1 };
    case 'price_asc':
      return { price: 1 };
    case 'price_desc':
      return { price: -1 };
    case 'name':
      return { name: 1 };
    case 'newest':
    default:
      return { createdAt: -1 };
  }
}

module.exports = { buildProductFilter, buildProductSort };
