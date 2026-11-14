const express = require('express');
const mongoose = require('mongoose');
const Product = require('../../models/Product');
const Category = require('../../models/Category');
const { SIZE_ENUM } = require('../../models/Product');
const { productImageUpload } = require('../../middleware/upload');
const {
  processHangerImage,
  processGalleryImage,
  removeGalleryDir,
  removePublicFile,
  duplicateHangerImage,
  duplicateGalleryImages,
} = require('../../services/imageProcessor');
const { buildProductFilter, buildProductSort } = require('../../services/productQuery');
const {
  RodOrderConflictError,
  getRodProducts,
  productIdsOnRod,
  removeProductFromAllRods,
  rodsForProducts,
  saveRodOrder,
  setProductRods,
} = require('../../services/rodOrder');
const { withAutoFormat, galleryImageKey } = require('../../utils/productImage');
const { uploadLimiter } = require('../../middleware/rateLimiters');
const logger = require('../../utils/logger');
const { parseSizeFit, parseFitProfile, crossCheck, fitProfileStatus } = require('../../services/fitMatch/garmentInput');

const router = express.Router();

function newProductId() {
  return new mongoose.Types.ObjectId().toHexString();
}

// Parses + validates the plain-text fields shared by create and update.
// Returns { errors: {field: message}, data } — `data` only contains keys
// that passed validation, so a caller merging into an existing doc never
// clobbers a valid field with a bad one.
function parseProductFields(body, categorySlugs) {
  const errors = {};
  const data = {};

  const name = String(body.name || '').trim();
  if (!name) errors.name = 'Product name is required.';
  else data.name = name;

  const category = String(body.category || '').trim();
  if (!category) errors.category = 'Category is required.';
  else if (!categorySlugs.has(category)) errors.category = 'Choose a valid category.';
  else data.category = category;

  const price = Number(body.price);
  if (!Number.isFinite(price) || price <= 0) errors.price = 'Base Rental Price must be a number greater than 0.';
  else data.price = price;

  // Completely separate from rental price (see server/services/pricing.js)
  // — required on every create/edit, same as price, not just defaulted.
  const securityDeposit = Number(body.securityDeposit);
  if (!Number.isFinite(securityDeposit) || securityDeposit <= 0) errors.securityDeposit = 'Security Deposit must be a number greater than 0.';
  else data.securityDeposit = securityDeposit;

  data.brand = String(body.brand || '').trim();
  data.description = String(body.description || '').trim();
  data.color = String(body.color || '').trim().slice(0, 60);
  data.material = String(body.material || '').trim().slice(0, 60);

  const status = String(body.status || 'available').trim();
  if (!['available', 'rented', 'hidden'].includes(status)) errors.status = 'Invalid status.';
  else data.status = status;

  let sizes = [];
  try {
    sizes = JSON.parse(body.sizes || '[]');
  } catch {
    errors.sizes = 'Sizes were sent in an invalid format.';
  }
  if (Array.isArray(sizes)) {
    const cleaned = [];
    const seen = new Set();
    const fitErrors = [];
    for (const s of sizes) {
      if (!s || !SIZE_ENUM.includes(s.size) || seen.has(s.size)) continue;
      seen.add(s.size);
      const quantity = Math.max(0, Math.round(Number(s.quantity) || 0));
      // Saha Fit Match ranges/length for this size (inches) — see
      // services/fitMatch/garmentInput.js. Blank stays null, never guessed.
      const { fit, errors: sizeFitErrors } = parseSizeFit(s.fit, s.size);
      fitErrors.push(...sizeFitErrors);
      cleaned.push({ size: s.size, quantity, fit });
    }
    // The garment-level block arrives as its own JSON field, same shape
    // convention as `sizes`. A client that sends none (older admin build)
    // gets nulls — the product is then simply flagged incomplete.
    let fitProfileRaw = {};
    try {
      fitProfileRaw = JSON.parse(body.fitProfile || '{}');
    } catch {
      fitErrors.push('Fit profile was sent in an invalid format.');
    }
    const { fitProfile, errors: profileErrors } = parseFitProfile(fitProfileRaw);
    fitErrors.push(...profileErrors, ...crossCheck(fitProfile, cleaned));
    if (fitErrors.length) errors.fitProfile = fitErrors.join(' ');
    else data.fitProfile = fitProfile;
    if (!cleaned.some((s) => s.quantity > 0)) {
      errors.sizes = 'Add at least one size with a stock quantity greater than 0.';
    } else {
      data.sizes = cleaned;
    }
  } else if (!errors.sizes) {
    errors.sizes = 'Add at least one size with a stock quantity greater than 0.';
  }

  // The full set of rods this garment hangs on, sent as a JSON array of
  // category slugs (same shape as `sizes` above). The primary `category` is
  // forced into the set whether or not the client sent it — see
  // services/rodOrder.js setProductRods for why that invariant matters. A
  // client that sends no `rods` key at all falls back to exactly the
  // pre-multi-rod behaviour: the single primary rod.
  if (body.rods === undefined) {
    data.rods = data.category ? [data.category] : [];
  } else {
    let rods = [];
    let parsed = true;
    try {
      rods = JSON.parse(body.rods || '[]');
    } catch {
      parsed = false;
      errors.rods = 'Rods were sent in an invalid format.';
    }
    if (parsed && Array.isArray(rods)) {
      const cleaned = [];
      const seen = new Set();
      for (const raw of rods) {
        const slug = String(raw || '').trim();
        if (!slug || seen.has(slug)) continue;
        if (!categorySlugs.has(slug)) {
          errors.rods = 'One of the selected rods no longer exists.';
          break;
        }
        seen.add(slug);
        cleaned.push(slug);
      }
      if (!errors.rods) {
        if (data.category && !seen.has(data.category)) cleaned.unshift(data.category);
        data.rods = cleaned;
      }
    } else if (parsed) {
      errors.rods = 'Rods were sent in an invalid format.';
    }
  }

  return { errors, data };
}

// Resolves the final, ordered gallery image list from `galleryImagesMeta`
// (JSON array of {type:'existing', url, thumbnailUrl} | {type:'new'}) and
// the uploaded files (matched to 'new' entries in order). Also returns
// which previously-existing URLs were dropped, so the caller can clean
// their files off disk.
async function resolveGalleryImages({ metaRaw, files, existingImages, productId }) {
  let meta;
  try {
    meta = JSON.parse(metaRaw || '[]');
  } catch {
    return { error: 'Gallery image order was sent in an invalid format.' };
  }
  if (!Array.isArray(meta)) {
    return { error: 'Gallery image order was sent in an invalid format.' };
  }

  // Keyed on the image's IDENTITY, not its raw URL string. toAdminProduct
  // sends gallery URLs through withAutoFormat, so what the form hands back
  // for an untouched image is the f_auto,q_auto delivery URL, which never
  // string-matched the stored one — every existing image silently failed
  // to match, leaving finalGallery empty and rejecting the save with
  // "At least one product gallery image is required." even though the
  // admin could see the image right there in the form.
  const existingByUrl = new Map((existingImages || []).map((g) => [galleryImageKey(g.url), g]));
  const finalGallery = [];
  let fileIdx = 0;

  for (const entry of meta) {
    // Note the pushed record uses the STORED g.url, never entry.url, so a
    // delivery-transformed URL can never be written back to the database.
    const existing = entry && entry.type === 'existing' ? existingByUrl.get(galleryImageKey(entry.url)) : null;
    if (existing) {
      const g = existing;
      finalGallery.push({ url: g.url, thumbnailUrl: g.thumbnailUrl, order: finalGallery.length });
    } else if (entry && entry.type === 'new') {
      const file = files[fileIdx];
      fileIdx += 1;
      if (!file) continue;
      const processed = await processGalleryImage(file.buffer, file.mimetype, productId);
      finalGallery.push({ ...processed, order: finalGallery.length });
    }
  }

  if (!finalGallery.length) {
    return { error: 'At least one product gallery image is required.' };
  }

  const keptUrls = new Set(finalGallery.map((g) => g.url));
  const removed = (existingImages || []).filter((g) => !keptUrls.has(g.url));

  return { gallery: finalGallery, removed };
}

// `rods` is the full list of rod slugs this garment hangs on, primary
// first. Passed in rather than looked up here so a list endpoint can batch
// every product's rods into ONE query (see rodsForProducts) instead of an
// N+1. Falls back to the primary category alone, which is exactly right for
// a product that predates rod assignments.
function toAdminProduct(product, rods) {
  return {
    id: product._id,
    name: product.name,
    category: product.category,
    brand: product.brand,
    description: product.description,
    color: product.color || '',
    material: product.material || '',
    price: product.price,
    // `?? 0` covers products that predate this field on .lean() reads,
    // which skip the schema default (see models/Product.js).
    securityDeposit: product.securityDeposit ?? 0,
    sizes: product.sizes,
    image: withAutoFormat(product.image),
    galleryImages: [...product.galleryImages]
      .sort((a, b) => a.order - b.order)
      .map((g) => ({ url: withAutoFormat(g.url), thumbnailUrl: withAutoFormat(g.thumbnailUrl), order: g.order })),
    status: product.status,
    // `?? null` for products that predate rod ordering — see
    // models/Product.js for why an un-numbered rod is a valid state.
    rodPosition: product.rodPosition ?? null,
    rods: rodSlugs(product, rods),
    fitProfile: {
      stretchLevel: product.fitProfile?.stretchLevel ?? null,
      fitType: product.fitProfile?.fitType ?? null,
      lengthType: product.fitProfile?.lengthType ?? null,
    },
    // Flags products whose Fit Match data is incomplete so the admin can
    // fill it in — nothing is ever estimated for them.
    fitStatus: fitProfileStatus(product),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

// Primary rod first, then the rest in rod order. `assignments` comes from
// rodsForProducts(); when a product has none (created before multi-rod) its
// primary category IS its one rod.
function rodSlugs(product, assignments) {
  const slugs = (assignments || []).map((a) => a.rod);
  if (!slugs.length) return product.category ? [product.category] : [];
  return [product.category, ...slugs.filter((slug) => slug !== product.category)].filter(Boolean);
}

// The trimmed shape the Rod Order screen needs — just enough to draw a
// recognisable garment in a draggable row. Deliberately not toAdminProduct:
// a rod can hold every product in a category, and none of the gallery/size/
// pricing detail is shown there.
function toRodProduct(product, rods) {
  return {
    id: product._id,
    name: product.name,
    brand: product.brand,
    image: withAutoFormat(product.image),
    status: product.status,
    rodPosition: product.rodPosition ?? null,
    // So the Rod Order screen can show that a garment also hangs elsewhere
    // — reordering here provably won't disturb those other rods.
    rods: rodSlugs(product, rods),
  };
}

async function resolveRodCategory(slug) {
  const category = String(slug || '').trim();
  if (!category) return { error: 'Choose a rod to reorder.' };
  const exists = await Category.findOne({ slug: category }).select('_id name slug').lean();
  if (!exists) return { error: 'That rod no longer exists — reload the page and try again.' };
  return { category: exists };
}

router.get('/', async (req, res) => {
  try {
    // Filtering by rod means "hangs on this rod", not just "has it as its
    // primary category" — otherwise a garment assigned to a second rod
    // would be invisible when filtering by that rod.
    const rodIds = req.query.category ? await productIdsOnRod(String(req.query.category)) : null;
    const filter = buildProductFilter(req.query, { includeHidden: true, rodProductIds: rodIds });
    const sort = buildProductSort(req.query.sort);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const [products, total] = await Promise.all([
      Product.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);

    // ONE query for the whole page's rod assignments, not one per product.
    const rodMap = await rodsForProducts(products.map((p) => p._id));

    res.json({ products: products.map((p) => toAdminProduct(p, rodMap.get(String(p._id)))), total, page, limit });
  } catch (err) {
    res.status(500).json({ error: 'Could not load products. Please try again.' });
  }
});

// Rod ordering lives above the '/:id' routes on purpose: Express matches
// in registration order, so '/rod-order' would otherwise be read as a
// product id.

// One rod, in order. Normalizes on read (services/rodOrder.js), so the
// admin always opens a rod that is already a clean 1..N — including the
// very first time a rod that predates this feature is opened.
router.get('/rod-order', async (req, res) => {
  try {
    const { error, category } = await resolveRodCategory(req.query.category);
    if (error) return res.status(400).json({ error });

    const products = await getRodProducts(category.slug);
    const rodMap = await rodsForProducts(products.map((p) => p._id));
    res.json({
      category: { name: category.name, slug: category.slug },
      products: products.map((p) => toRodProduct(p, rodMap.get(String(p._id)))),
    });
  } catch (err) {
    logger.error('Load rod order error:', err);
    res.status(500).json({ error: 'Could not load this rod. Please try again.' });
  }
});

// Saves a whole rod's new order in one request (and one bulk write) rather
// than one request per moved product. The body is the complete ordered id
// list; rodOrder.saveRodOrder rejects anything that isn't an exact
// permutation of the rod, which is what stops two admins saving at once
// from producing duplicate or missing positions.
router.put('/rod-order', async (req, res) => {
  try {
    const body = req.body || {};
    const { error, category } = await resolveRodCategory(body.category);
    if (error) return res.status(400).json({ error });

    const order = body.order;
    if (!Array.isArray(order)) {
      return res.status(400).json({ error: 'The new rod order was sent in an invalid format.' });
    }

    await saveRodOrder(category.slug, order);

    const products = await getRodProducts(category.slug);
    const rodMap = await rodsForProducts(products.map((p) => p._id));
    res.json({
      category: { name: category.name, slug: category.slug },
      products: products.map((p) => toRodProduct(p, rodMap.get(String(p._id)))),
    });
  } catch (err) {
    if (err instanceof RodOrderConflictError) {
      return res.status(409).json({ error: err.message });
    }
    logger.error('Save rod order error:', err);
    res.status(500).json({ error: 'Could not save the rod order. Please try again.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const product = await Product.findById(req.params.id).lean();
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    const rodMap = await rodsForProducts([product._id]);
    res.json({ product: toAdminProduct(product, rodMap.get(String(product._id))) });
  } catch (err) {
    res.status(500).json({ error: 'Could not load this product. Please try again.' });
  }
});

router.post('/', uploadLimiter, productImageUpload, async (req, res) => {
  const productId = newProductId();
  try {
    const categories = await Category.find().select('slug').lean();
    const categorySlugs = new Set(categories.map((c) => c.slug));
    const { errors, data } = parseProductFields(req.body, categorySlugs);

    const hangerFile = req.files?.hangerImage?.[0];
    if (!hangerFile) errors.image = 'A hanger image is required.';

    if (Object.keys(errors).length) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
    }

    const galleryResult = await resolveGalleryImages({
      metaRaw: req.body.galleryImagesMeta,
      files: req.files?.galleryImages || [],
      existingImages: [],
      productId,
    });
    if (galleryResult.error) {
      return res.status(400).json({ error: galleryResult.error, fields: { galleryImages: galleryResult.error } });
    }

    const image = await processHangerImage(hangerFile.buffer, productId);

    const { rods, ...productFields } = data;
    const product = await Product.create({
      _id: productId,
      ...productFields,
      image,
      galleryImages: galleryResult.gallery,
    });

    // Hung at the END of every rod it was assigned to, where it can't
    // disturb an order the admin arranged by hand — they can drag it
    // wherever they want from the Rod Order screen. One product record,
    // one assignment row per rod.
    await setProductRods(product._id, rods, product.category);

    const rodMap = await rodsForProducts([product._id]);
    const saved = await Product.findById(product._id).lean();
    res.status(201).json({ product: toAdminProduct(saved, rodMap.get(String(product._id))) });
  } catch (err) {
    logger.error('Create product error:', err);
    res.status(500).json({ error: 'Could not create the product. Please try again.' });
  }
});

router.put('/:id', uploadLimiter, productImageUpload, async (req, res) => {
  try {
    const existing = await Product.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Product not found.' });

    const categories = await Category.find().select('slug').lean();
    const categorySlugs = new Set(categories.map((c) => c.slug));
    const { errors, data } = parseProductFields(req.body, categorySlugs);
    if (Object.keys(errors).length) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
    }

    const galleryResult = await resolveGalleryImages({
      metaRaw: req.body.galleryImagesMeta,
      files: req.files?.galleryImages || [],
      existingImages: existing.galleryImages,
      productId: existing._id,
    });
    if (galleryResult.error) {
      return res.status(400).json({ error: galleryResult.error, fields: { galleryImages: galleryResult.error } });
    }

    const hangerFile = req.files?.hangerImage?.[0];
    if (hangerFile) {
      data.image = await processHangerImage(hangerFile.buffer, existing._id);
    }

    const { rods, ...productFields } = data;
    Object.assign(existing, productFields, { galleryImages: galleryResult.gallery });
    await existing.save();

    // Editing the garment edits the ONE product record; this only syncs
    // which rods it hangs on. Rods that stayed ticked are left completely
    // alone, so the garment keeps its position on every rod the admin
    // didn't touch. Unticking a rod removes that assignment only — never
    // the product itself.
    await setProductRods(existing._id, rods, existing.category);

    await Promise.all(galleryResult.removed.map((g) => removePublicFile(g.url).then(() => removePublicFile(g.thumbnailUrl))));

    const rodMap = await rodsForProducts([existing._id]);
    const saved = await Product.findById(existing._id).lean();
    res.json({ product: toAdminProduct(saved, rodMap.get(String(existing._id))) });
  } catch (err) {
    logger.error('Update product error:', err);
    res.status(500).json({ error: 'Could not update the product. Please try again.' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found.' });

    await product.deleteOne();
    // Deleting the garment itself takes it off EVERY rod it hung on and
    // closes each of those gaps, so every affected rod stays sequential
    // (1,2,3,4,5 minus #3 becomes 1,2,3,4 — not 1,2,4,5).
    await removeProductFromAllRods(product._id);
    await removePublicFile(product.image);
    await removeGalleryDir(product._id);

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Could not delete the product. Please try again.' });
  }
});

router.post('/:id/archive', async (req, res) => {
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, { status: 'hidden' }, { new: true });
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    // Archiving never touches rod assignments — the garment keeps its slot
    // on every rod, so unarchiving puts it back exactly where it was.
    const rodMap = await rodsForProducts([product._id]);
    res.json({ product: toAdminProduct(product, rodMap.get(String(product._id))) });
  } catch (err) {
    res.status(500).json({ error: 'Could not archive the product. Please try again.' });
  }
});

router.post('/:id/unarchive', async (req, res) => {
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, { status: 'available' }, { new: true });
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    const rodMap = await rodsForProducts([product._id]);
    res.json({ product: toAdminProduct(product, rodMap.get(String(product._id))) });
  } catch (err) {
    res.status(500).json({ error: 'Could not unarchive the product. Please try again.' });
  }
});

// Clones a product's fields + its own copies of its image files under a
// new id (see services/imageProcessor.js duplicateHangerImage/
// duplicateGalleryImages — this is a real file copy, not a shared URL, so
// deleting the original later never breaks the duplicate). Always starts
// 'hidden' so a duplicate never silently goes live untouched.
router.post('/:id/duplicate', async (req, res) => {
  try {
    const source = await Product.findById(req.params.id).lean();
    if (!source) return res.status(404).json({ error: 'Product not found.' });

    const newId = newProductId();
    const [image, galleryImages] = await Promise.all([
      duplicateHangerImage(source.image, newId),
      duplicateGalleryImages(source.galleryImages, newId),
    ]);

    const product = await Product.create({
      _id: newId,
      name: `${source.name} (Copy)`,
      category: source.category,
      brand: source.brand,
      description: source.description,
      color: source.color || '',
      material: source.material || '',
      price: source.price,
      securityDeposit: source.securityDeposit || 0,
      sizes: source.sizes,
      fitProfile: source.fitProfile,
      image,
      galleryImages,
      status: 'hidden',
    });

    // The copy inherits the original's rod set, hung at the end of each
    // rather than next to its original.
    const sourceRods = await rodsForProducts([source._id]);
    const inheritedRods = (sourceRods.get(String(source._id)) || []).map((a) => a.rod);
    await setProductRods(product._id, inheritedRods, product.category);

    const rodMap = await rodsForProducts([product._id]);
    const saved = await Product.findById(product._id).lean();
    res.status(201).json({ product: toAdminProduct(saved, rodMap.get(String(product._id))) });
  } catch (err) {
    logger.error('Duplicate product error:', err);
    res.status(500).json({ error: 'Could not duplicate the product. Please try again.' });
  }
});

module.exports = router;
