// Creates the RodAssignment rows for every product that predates multi-rod
// support, so each existing garment ends up hanging on exactly the one rod
// it already hung on, in exactly the position it already had.
//
// WHAT IT DOES, PRECISELY:
//   For every product, ensure a row {product, rod: <its Product.category>,
//   position: <its Product.rodPosition, or its existing display order>}.
//   Then renumber each rod to a clean sequential 1..N.
//
// WHAT IT DOES NOT DO:
//   It never deletes a product, never deletes an assignment, never changes
//   Product.category, and never reorders anything a rod already had. It is
//   purely additive, and safe to re-run — rods that already have their rows
//   are left untouched.
//
// It is also OPTIONAL. server/services/rodOrder.js back-fills a rod the
// first time anything reads it, and the public catalogue falls back to
// Product.category for a garment with no rows at all, so the site works
// correctly whether or not this has been run. Running it just makes the
// stored data match what the admin panel shows, with no first-open
// back-fill later.
//
// Usage: node scripts/migrateRodAssignments.js   (or: npm run migrate:rod-assignments)
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../server/db');
const Product = require('../server/models/Product');
const RodAssignment = require('../server/models/RodAssignment');
const { normalizeRod } = require('../server/services/rodOrder');

async function migrate() {
  await connectDB();

  const before = await RodAssignment.countDocuments();
  const totalProducts = await Product.countDocuments();

  // Every rod referenced either as a primary category or by an existing
  // assignment row, so a re-run also tidies rods created since.
  const [primaryRods, assignedRods] = await Promise.all([
    Product.distinct('category'),
    RodAssignment.distinct('rod'),
  ]);
  const rods = [...new Set([...primaryRods, ...assignedRods])].filter(Boolean);

  console.log(`Products: ${totalProducts}. Assignment rows before: ${before}. Rods: ${rods.length}.`);

  for (const rod of rods) {
    // normalizeRod() back-fills this rod's missing rows from
    // Product.category and then renumbers it 1..N.
    const ids = await normalizeRod(rod);
    console.log(`  ${rod}: ${ids.length} garment${ids.length === 1 ? '' : 's'} numbered 1-${ids.length}`);
  }

  const after = await RodAssignment.countDocuments();
  const orphans = await Product.countDocuments({ _id: { $nin: await RodAssignment.distinct('product') } });

  console.log(`Assignment rows after: ${after} (+${after - before} created, 0 deleted).`);
  console.log(orphans === 0
    ? 'Every product hangs on at least one rod.'
    : `WARNING: ${orphans} product(s) still have no rod — check their category field.`);

  await mongoose.disconnect();
}

migrate().catch((err) => {
  console.error('Migrating rod assignments failed:', err);
  process.exit(1);
});
