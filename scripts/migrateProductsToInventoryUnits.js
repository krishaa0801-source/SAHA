// Backfills InventoryUnit documents from each existing Product's
// sizes[].quantity, so a catalog that predates individual-unit tracking
// gets one physical InventoryUnit per unit of stock it already claimed to
// have — see docs/physical-unit-inventory-feasibility-audit.md Section 13
// for the design rationale.
//
// WHAT IT DOES, PRECISELY:
//   For every Product, for every {size, quantity} entry with quantity > 0,
//   ensure there are at least `quantity` InventoryUnit documents for that
//   (productId, size) pair. Only the SHORTFALL is created — if a product
//   already has some units (e.g. this script already ran once, or an
//   admin has started adding units by hand through the new panel), only
//   the difference is topped up. New units are created with
//   status: 'available' and no condition note.
//
// WHAT IT DOES NOT DO:
//   - Never deletes or edits an existing InventoryUnit.
//   - Never creates MORE units than a size's quantity calls for (re-running
//     after a quantity decrease does not remove the surplus — surplus
//     removal is an admin decision, not something this script should guess).
//   - Never touches Product, Booking, BookedDate, Cart, or Order.
//   - Never fabricates which physical unit fulfilled a HISTORICAL booking —
//     existing Booking/BookedDate rows stay exactly as they are, product-
//     level. Only bookings made after the unit-aware booking path ships
//     will ever reference a real unitId.
//
// Safe to re-run: running it twice never creates a duplicate (Unit ID
// generation checks the full set of already-used IDs, including ones this
// same run just assigned, and InventoryUnit's unique index on `unitId` is
// the hard backstop either way).
//
// Usage: node scripts/migrateProductsToInventoryUnits.js
//        (or: npm run migrate:inventory-units)
//        Add --dry-run to print the plan without writing anything.
require('dotenv').config();
const connectDB = require('../server/db');
const Product = require('../server/models/Product');
const InventoryUnit = require('../server/models/InventoryUnit');
const { MIN_UNIT_ID, MAX_UNIT_ID } = require('../server/services/unitInventory');

const DRY_RUN = process.argv.includes('--dry-run');

async function migrate() {
  await connectDB();

  const products = await Product.find().select('_id name sizes').lean();
  const existingUnits = await InventoryUnit.find().select('unitId productId size').lean();

  const usedIds = new Set(existingUnits.map((u) => u.unitId));
  const existingCountByProductSize = new Map(); // "productId::size" -> count
  for (const u of existingUnits) {
    const key = `${u.productId}::${u.size}`;
    existingCountByProductSize.set(key, (existingCountByProductSize.get(key) || 0) + 1);
  }

  function nextAvailableId() {
    for (let id = MIN_UNIT_ID; id <= MAX_UNIT_ID; id++) {
      const candidate = String(id);
      if (!usedIds.has(candidate)) {
        usedIds.add(candidate); // reserve it immediately so the next call in this same run skips it
        return candidate;
      }
    }
    return null; // pool exhausted
  }

  const toCreate = [];
  let poolExhausted = false;

  for (const product of products) {
    for (const s of product.sizes || []) {
      const quantity = Math.max(0, Number(s.quantity) || 0);
      if (quantity <= 0) continue;
      const key = `${product._id}::${s.size}`;
      const already = existingCountByProductSize.get(key) || 0;
      const shortfall = quantity - already;
      for (let i = 0; i < shortfall; i++) {
        const unitId = nextAvailableId();
        if (!unitId) {
          poolExhausted = true;
          break;
        }
        toCreate.push({ unitId, productId: product._id, size: s.size, status: 'available', condition: '' });
      }
      if (poolExhausted) break;
    }
    if (poolExhausted) break;
  }

  console.log(`Products scanned: ${products.length}.`);
  console.log(`Existing InventoryUnit documents: ${existingUnits.length}.`);
  console.log(`New units to create: ${toCreate.length}.`);
  if (poolExhausted) {
    console.log('WARNING: the 1000-9999 Unit ID pool was exhausted before every shortfall could be filled. Some units were NOT created.');
  }

  if (DRY_RUN) {
    console.log('\n--dry-run: no documents were written. Sample of the plan:');
    toCreate.slice(0, 20).forEach((u) => console.log(`  ${u.unitId} -> product ${u.productId} (${u.size})`));
    if (toCreate.length > 20) console.log(`  ... and ${toCreate.length - 20} more.`);
    return;
  }

  if (toCreate.length) {
    // ordered: false — a duplicate-key hit on one document (which should
    // never happen given the in-memory reservation above, but the unique
    // index is the real backstop) doesn't abort the rest of the batch.
    await InventoryUnit.insertMany(toCreate, { ordered: false });
  }

  const after = await InventoryUnit.countDocuments();
  console.log(`InventoryUnit documents after migration: ${after} (+${toCreate.length} created, 0 deleted, 0 edited).`);
  console.log('Existing Booking/BookedDate/Order records were not touched.');
}

migrate()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
