// Gives every existing product a rod position (Product.rodPosition), so
// every rod starts life as a clean sequential 1..N instead of being
// numbered lazily the first time an admin opens it.
//
// Not strictly required — server/services/rodOrder.js normalizes a rod on
// read, and an un-numbered rod already displays in its original
// newest-first order (see models/Product.js) — but running this once after
// deploying makes the state of the database match what the admin panel
// shows, with no first-open surprise.
//
// The order it assigns is the order the Style Vault already displayed:
// newest first within each category. Nothing visibly moves.
//
// Safe to re-run: rods that are already sequential are left untouched.
//
// Usage: node scripts/backfillRodPositions.js   (or: npm run migrate:rod-positions)
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../server/db');
const Product = require('../server/models/Product');
const { normalizeRod } = require('../server/services/rodOrder');

async function backfill() {
  await connectDB();

  // Every category slug that actually has products, including any slug
  // whose Category row was removed at some point — those products still
  // hang on a rod of their own as far as ordering is concerned.
  const slugs = await Product.distinct('category');

  let rods = 0;
  let numbered = 0;
  for (const slug of slugs) {
    if (!slug) continue;
    const ids = await normalizeRod(slug);
    rods += 1;
    numbered += ids.length;
    console.log(`  ${slug}: ${ids.length} item${ids.length === 1 ? '' : 's'} numbered 1-${ids.length}`);
  }

  console.log(`Rod positions backfilled across ${rods} rod${rods === 1 ? '' : 's'} (${numbered} products).`);
  await mongoose.disconnect();
}

backfill().catch((err) => {
  console.error('Backfilling rod positions failed:', err);
  process.exit(1);
});
