const express = require('express');
const Product = require('../models/Product');
const Review = require('../models/Review');
const { getMonthAvailability } = require('../services/booking');
const { buildProductFilter, buildProductSort } = require('../services/productQuery');
const { productIdsOnRod, rodsForProducts } = require('../services/rodOrder');
const { availableSizesForProducts } = require('../services/unitInventory');
const { getDetailImage, withAutoFormat } = require('../utils/productImage');
const { SIZE_ENUM } = require('../models/Product');

const router = express.Router();

// Shapes a Product doc for public consumption: `sizes` becomes
// [{size, available}]. `product.sizes` (Product.sizes[].quantity > 0) still
// decides which sizes this listing is OFFERED in — that's an admin/catalog
// decision — but `available` now comes from `availableSizeSet`, a live
// InventoryUnit lookup (see services/unitInventory.js
// availableSizesForProducts), not the static quantity number. A size can
// be offered but show unavailable if every physical unit of that size is
// currently rented/cleaning/damaged/etc. — see
// docs/physical-unit-inventory-feasibility-audit.md Section 8/18 for why
// quantity stopped being the authoritative signal. The first gallery image
// doubles as the detail/thumbnail photo, matching the "first image becomes
// thumbnail automatically" rule.
function toPublicProduct(product, rods, availableSizeSet) {
  const gallery = [...product.galleryImages].sort((a, b) => a.order - b.order);
  return {
    id: product._id,
    name: product.name,
    // The garment's PRIMARY rod — unchanged in meaning, still what the
    // sidebar shows as its collection. `rods` below is the full set.
    category: product.category,
    // Every rod this ONE garment hangs on, with its own position on each:
    // [{ slug, position }], primary first. public/vault.html builds each
    // rod section from this, so a single product record can appear on
    // several rods without ever being duplicated. A garment with no
    // assignments (created before multi-rod) reports its primary category
    // alone, which is exactly how it has always been displayed.
    rods: (rods && rods.length
      ? rods.map((a) => ({ slug: a.rod, position: a.position }))
      : [{ slug: product.category, position: product.rodPosition ?? null }]
    ).filter((r) => r.slug),
    brand: product.brand,
    description: product.description,
    // Search-only attributes for the Style Vault search box.
    color: product.color || '',
    material: product.material || '',
    lengthType: product.fitProfile?.lengthType || null,
    price: product.price,
    securityDeposit: product.securityDeposit || 0,
    sizes: product.sizes.map((s) => ({ size: s.size, available: s.quantity > 0 && Boolean(availableSizeSet?.has(s.size)) })),
    image: withAutoFormat(product.image),
    detailImage: withAutoFormat(getDetailImage(product)),
    // The 400px twin of detailImage, when detailImage came from an actual
    // gallery photo (gallery[0]) rather than the hanger-image fallback —
    // the hanger photo has no smaller variant. Lets the sidebar request
    // the small version on a small viewport instead of always paying for
    // the full 1800px image.
    detailThumbnail: gallery[0] ? withAutoFormat(gallery[0].thumbnailUrl) : null,
    galleryImages: gallery.map((g) => ({ url: withAutoFormat(g.url), thumbnailUrl: withAutoFormat(g.thumbnailUrl) })),
    status: product.status,
    rating: product.rating || { average: 0, count: 0 },
    createdAt: product.createdAt,
  };
}

// Public — this is what public/vault.html fetches instead of the old
// catalog-data.js generator. Never returns a hidden product.
router.get('/', async (req, res) => {
  try {
    const rodIds = req.query.category ? await productIdsOnRod(String(req.query.category)) : null;
    const filter = buildProductFilter(req.query, { includeHidden: false, rodProductIds: rodIds });
    const sort = buildProductSort(req.query.sort);
    // Defensive cap, not real pagination — the Style Vault groups every
    // result into rods client-side in one pass, so this is a safety net
    // against unbounded growth rather than a UX with "load more".
    const products = await Product.find(filter).sort(sort).limit(500).lean();
    // ONE extra query for the whole catalogue's rod assignments — the page
    // groups them into rods itself, so there is no per-product lookup.
    const [rodMap, availableSizesMap] = await Promise.all([
      rodsForProducts(products.map((p) => p._id)),
      availableSizesForProducts(products.map((p) => p._id)),
    ]);
    // Short, public cache: the catalog only changes when an admin
    // adds/edits a product, same trade-off as GET /api/reviews (server/
    // routes/reviews.js). Caches per full URL, so each distinct filter/
    // sort query string gets its own cached response.
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ products: products.map((p) => toPublicProduct(p, rodMap.get(String(p._id)), availableSizesMap.get(p._id))) });
  } catch (err) {
    res.status(500).json({ error: 'Could not load products. Please try again.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, status: { $ne: 'hidden' } }).lean();
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    const [rodMap, availableSizesMap] = await Promise.all([
      rodsForProducts([product._id]),
      availableSizesForProducts([product._id]),
    ]);
    res.json({ product: toPublicProduct(product, rodMap.get(String(product._id)), availableSizesMap.get(product._id)) });
  } catch (err) {
    res.status(500).json({ error: 'Could not load this product. Please try again.' });
  }
});

// Public — every published review for one product, featured first, then
// newest. Powers the star rating + review list on the product sidebar
// (public/vault.html openSidebar()).
router.get('/:id/reviews', async (req, res) => {
  try {
    const reviews = await Review.find({ product: req.params.id, published: true })
      .sort({ featured: -1, reviewDate: -1 })
      .lean();
    res.json({
      reviews: reviews.map((r) => ({
        id: r._id,
        customerName: r.customerName,
        customerImage: withAutoFormat(r.customerImage),
        rating: r.rating,
        title: r.title,
        text: r.text,
        reviewDate: r.reviewDate,
        verified: r.verified,
        featured: r.featured,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not load reviews. Please try again.' });
  }
});

// Public — browsing availability doesn't require being signed in.
// Returns every day of the requested month with its real booking status,
// backed by MongoDB (see services/booking.js). Availability is now
// per-SIZE, not just per-product — a product's sizes can have completely
// different physical-unit availability (see
// docs/physical-unit-inventory-feasibility-audit.md Section 8) — so a
// `size` query param is required, not optional.
router.get('/:id/availability', async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, status: { $ne: 'hidden' } });
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const size = String(req.query.size || '');
    if (!SIZE_ENUM.includes(size)) {
      return res.status(400).json({ error: 'A valid size query param is required.' });
    }

    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10); // 1-12 in the URL, human-friendly
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ error: 'Valid year and month (1-12) query params are required.' });
    }

    const days = await getMonthAvailability(req.params.id, size, year, month - 1);
    res.json({ days });
  } catch (err) {
    res.status(500).json({ error: 'Could not load availability. Please try again.' });
  }
});

module.exports = router;
