const express = require('express');
const { body } = require('express-validator');
const InventoryUnit = require('../../models/InventoryUnit');
const { UNIT_STATUSES } = require('../../models/InventoryUnit');
const Product = require('../../models/Product');
const Booking = require('../../models/Booking');
const { SIZE_ENUM } = require('../../models/Product');
const handleValidationErrors = require('../../middleware/validate');
const { isValidUnitIdFormat, suggestAvailableUnitId } = require('../../services/unitInventory');
const logger = require('../../utils/logger');

const router = express.Router();

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

// Retiring a unit with any booking (past, present, or future) that still
// occupies dates from today onward must be refused — silently retiring it
// would leave a confirmed customer reservation pointing at a garment
// that's been pulled from service. Once Booking carries `unitId` (Phase 5
// wires this up when unit-aware bookings start being created), this
// query starts finding real conflicts; until then it always returns none,
// which is the correct, safe behaviour for a unit nothing has ever booked.
async function hasActiveOrFutureBooking(unitId) {
  const conflict = await Booking.findOne({
    unitId,
    status: 'confirmed',
    to: { $gte: todayStr() },
  }).lean();
  return Boolean(conflict);
}

// Batches product name/brand/image onto a page of units in ONE query,
// mirroring the rodsForProducts batching pattern in services/rodOrder.js
// — avoids an N+1 lookup per row in the admin Units table.
async function attachProductInfo(units) {
  const productIds = [...new Set(units.map((u) => u.productId))];
  const products = await Product.find({ _id: { $in: productIds } }).select('name brand image').lean();
  const map = new Map(products.map((p) => [p._id, p]));
  return units.map((u) => ({
    id: u._id,
    unitId: u.unitId,
    productId: u.productId,
    product: map.get(u.productId) ? { name: map.get(u.productId).name, brand: map.get(u.productId).brand } : null,
    size: u.size,
    status: u.status,
    condition: u.condition || '',
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  }));
}

// List — filterable by product/size/status, searchable by Unit ID.
router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (req.query.productId) filter.productId = String(req.query.productId);
    if (req.query.size && SIZE_ENUM.includes(req.query.size)) filter.size = req.query.size;
    if (req.query.status && UNIT_STATUSES.includes(req.query.status)) filter.status = req.query.status;
    if (req.query.q) {
      // Unit IDs are exactly 4 digits — a substring match is enough for a
      // search box (typing "047" finds 1047, 2047, ...) without needing a
      // text index for a field this short and this structured.
      filter.unitId = { $regex: String(req.query.q).trim().replace(/\D/g, ''), $options: 'i' };
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));

    const [units, total] = await Promise.all([
      InventoryUnit.find(filter).sort({ unitId: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryUnit.countDocuments(filter),
    ]);

    res.json({ units: await attachProductInfo(units), total, page, limit });
  } catch (err) {
    logger.error('List inventory units error:', err);
    res.status(500).json({ error: 'Could not load units. Please try again.' });
  }
});

// A convenience suggestion for the "Add Unit" form — the admin can
// override it freely; the database unique index (not this endpoint) is
// what actually prevents a duplicate.
router.get('/suggest-id', async (req, res) => {
  try {
    const unitId = await suggestAvailableUnitId();
    if (!unitId) {
      return res.status(409).json({ error: 'No unused 4-digit Unit ID remains in the 1000-9999 range.' });
    }
    res.json({ unitId });
  } catch (err) {
    logger.error('Suggest unit id error:', err);
    res.status(500).json({ error: 'Could not suggest a Unit ID. Please try again.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const unit = await InventoryUnit.findById(req.params.id).lean();
    if (!unit) return res.status(404).json({ error: 'Unit not found.' });

    const product = await Product.findById(unit.productId).select('name brand image').lean();

    // Derived, not stored — see docs/physical-unit-inventory-feasibility-audit.md
    // Section 6 for why booking history is never duplicated onto the unit
    // document itself. Returns nothing until Phase 5 starts writing
    // Booking.unitId, which is the correct behaviour for a unit that has
    // never been booked under the new system.
    const [current, upcoming, history] = await Promise.all([
      Booking.findOne({ unitId: unit.unitId, status: 'confirmed', from: { $lte: todayStr() }, to: { $gte: todayStr() } }).lean(),
      Booking.find({ unitId: unit.unitId, status: 'confirmed', from: { $gt: todayStr() } }).sort({ from: 1 }).lean(),
      Booking.find({ unitId: unit.unitId }).sort({ from: -1 }).limit(20).lean(),
    ]);

    res.json({
      unit: {
        id: unit._id,
        unitId: unit.unitId,
        productId: unit.productId,
        product: product ? { name: product.name, brand: product.brand } : null,
        size: unit.size,
        status: unit.status,
        condition: unit.condition || '',
        createdAt: unit.createdAt,
        updatedAt: unit.updatedAt,
      },
      currentBooking: current ? { from: current.from, to: current.to, orderId: current.orderId } : null,
      upcomingBookings: upcoming.map((b) => ({ from: b.from, to: b.to, orderId: b.orderId })),
      history: history.map((b) => ({ from: b.from, to: b.to, status: b.status, orderId: b.orderId })),
    });
  } catch (err) {
    logger.error('Load unit error:', err);
    res.status(500).json({ error: 'Could not load this unit. Please try again.' });
  }
});

const createValidators = [
  body('productId').isString().trim().notEmpty().withMessage('Product is required.'),
  body('unitId').isString().trim().notEmpty().withMessage('Unit ID is required.'),
  body('size').isString().trim().notEmpty().withMessage('Size is required.'),
  body('condition').optional().isString().trim().isLength({ max: 500 }),
];

router.post('/', createValidators, handleValidationErrors, async (req, res) => {
  try {
    const { productId, unitId, size, condition } = req.body;

    if (!isValidUnitIdFormat(unitId)) {
      return res.status(400).json({ error: 'Unit ID must be exactly 4 digits and cannot start with 0 (1000-9999).', fields: { unitId: 'Must be 4 digits, 1000-9999.' } });
    }
    if (!SIZE_ENUM.includes(size)) {
      return res.status(400).json({ error: 'Invalid size.', fields: { size: 'Invalid size.' } });
    }
    const product = await Product.findById(productId).select('_id').lean();
    if (!product) {
      return res.status(400).json({ error: 'That product no longer exists.', fields: { productId: 'Product not found.' } });
    }

    let unit;
    try {
      unit = await InventoryUnit.create({ unitId, productId, size, condition: condition || '' });
    } catch (err) {
      // The database's unique index is the actual duplicate guard — this
      // is where a race between two admins submitting the same ID at the
      // same moment surfaces, not a pre-check.
      if (err.code === 11000) {
        return res.status(409).json({ error: `Unit ID ${unitId} is already in use.`, fields: { unitId: 'Already in use.' } });
      }
      throw err;
    }

    const [withProduct] = await attachProductInfo([unit.toObject()]);
    res.status(201).json({ unit: withProduct });
  } catch (err) {
    logger.error('Create inventory unit error:', err);
    res.status(500).json({ error: 'Could not create the unit. Please try again.' });
  }
});

const updateValidators = [
  body('size').optional().isString().trim().notEmpty(),
  body('condition').optional().isString().trim().isLength({ max: 500 }),
];

// Size/condition only — unitId and productId are immutable after
// creation (see models/InventoryUnit.js). Re-assigning a physical garment
// to a different listing, or renumbering it, isn't a real-world action
// this form needs to support; retiring and re-adding is the honest path
// if a unit was genuinely mis-catalogued.
router.patch('/:id', updateValidators, handleValidationErrors, async (req, res) => {
  try {
    const unit = await InventoryUnit.findById(req.params.id);
    if (!unit) return res.status(404).json({ error: 'Unit not found.' });

    if (req.body.size !== undefined) {
      if (!SIZE_ENUM.includes(req.body.size)) {
        return res.status(400).json({ error: 'Invalid size.', fields: { size: 'Invalid size.' } });
      }
      unit.size = req.body.size;
    }
    if (req.body.condition !== undefined) {
      unit.condition = String(req.body.condition).trim();
    }
    await unit.save();

    const [withProduct] = await attachProductInfo([unit.toObject()]);
    res.json({ unit: withProduct });
  } catch (err) {
    logger.error('Update inventory unit error:', err);
    res.status(500).json({ error: 'Could not update the unit. Please try again.' });
  }
});

const statusValidators = [body('status').isIn(UNIT_STATUSES).withMessage('Invalid status.')];

router.patch('/:id/status', statusValidators, handleValidationErrors, async (req, res) => {
  try {
    const unit = await InventoryUnit.findById(req.params.id);
    if (!unit) return res.status(404).json({ error: 'Unit not found.' });

    const nextStatus = req.body.status;
    if (nextStatus === 'retired' && (await hasActiveOrFutureBooking(unit.unitId))) {
      return res.status(400).json({ error: 'This unit has an active or upcoming booking and cannot be retired yet.' });
    }

    unit.status = nextStatus;
    await unit.save();

    const [withProduct] = await attachProductInfo([unit.toObject()]);
    res.json({ unit: withProduct });
  } catch (err) {
    logger.error('Update unit status error:', err);
    res.status(500).json({ error: 'Could not update the unit status. Please try again.' });
  }
});

module.exports = router;
