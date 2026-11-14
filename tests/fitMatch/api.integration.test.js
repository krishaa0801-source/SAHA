// Integration tests for /api/fit-match against a real MongoDB.
//
// Opt-in (they need MONGODB_URI): npm run test:integration
// They use a SEPARATE throwaway database (saha_fitmatch_test) on the same
// cluster — never the live one — and drop it when done.
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');

const ENABLED = process.env.FITMATCH_INTEGRATION === '1' && Boolean(process.env.MONGODB_URI);
const TEST_DB = 'saha_fitmatch_test';

test('Fit Match API (integration)', { skip: !ENABLED && 'set FITMATCH_INTEGRATION=1 (npm run test:integration)' }, async (t) => {
  const mongoose = require('mongoose');
  const express = require('express');
  const session = require('express-session');
  const requireCsrfHeader = require('../../server/middleware/csrf');
  const authRoutes = require('../../server/routes/auth');
  const fitMatchRoutes = require('../../server/routes/fitMatch');
  const adminProductRoutes = require('../../server/routes/admin/products');
  const requireAuth = require('../../server/middleware/requireAuth');
  const requireAdmin = require('../../server/middleware/requireAdmin');
  const Category = require('../../server/models/Category');
  const Product = require('../../server/models/Product');
  const FitMatchProfile = require('../../server/models/FitMatchProfile');

  await mongoose.connect(process.env.MONGODB_URI, { dbName: TEST_DB });
  assert.equal(mongoose.connection.name, TEST_DB, 'must never run against the live database');

  // Same middleware order as server.js, minus static files / other routes.
  const app = express();
  app.use(express.json());
  app.use(session({ secret: 'fitmatch-test', resave: false, saveUninitialized: false }));
  app.use('/api', requireCsrfHeader);
  app.use('/api/auth', authRoutes);
  app.use('/api/fit-match', fitMatchRoutes);
  app.use('/api/admin/products', requireAuth, requireAdmin, adminProductRoutes);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  // Minimal cookie-jar client — one per simulated browser session.
  function client() {
    let cookie = '';
    return async (method, path, body) => {
      const isForm = body instanceof FormData;
      const res = await fetch(base + path, {
        method,
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
          ...(isForm ? {} : { 'Content-Type': 'application/json' }),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, body: await res.json().catch(() => null) };
    };
  }

  const stamp = Date.now();
  const A = { fullName: 'Fit Test A', email: `fit-a-${stamp}@example.com`, password: 'secret123' };
  const B = { fullName: 'Fit Test B', email: `fit-b-${stamp}@example.com`, password: 'secret123' };
  const MEAS_CM = { unit: 'cm', bust: 86.36, waist: 71.12, hip: 96.52, height: 165.1, shoulderHeight: 134.62, preferredFit: 'FITTED' };

  await Product.create({
    _id: 'fit-test-product',
    name: 'Fit Test Dress',
    category: 'test',
    price: 100,
    securityDeposit: 100,
    image: 'https://example.com/x.png',
    status: 'available',
    fitProfile: { stretchLevel: 'LOW', fitType: 'FITTED', lengthType: 'MIDI' },
    sizes: [
      { size: 'S', quantity: 1, fit: { bustMin: 31, bustMax: 33, waistMin: 25, waistMax: 27, hipMin: 35, hipMax: 37, length: 38 } },
      { size: 'M', quantity: 1, fit: { bustMin: 33, bustMax: 35, waistMin: 27, waistMax: 29, hipMin: 37, hipMax: 39, length: 40 } },
    ],
  });
  await Product.create({
    _id: 'fit-test-nodata',
    name: 'No Fit Data',
    category: 'test',
    price: 100,
    securityDeposit: 100,
    image: 'https://example.com/x.png',
    status: 'available',
    sizes: [{ size: 'M', quantity: 1 }],
  });
  await Category.create({ name: 'Test', slug: 'test' });
  await Product.create({
    _id: 'fit-test-hidden',
    name: 'Hidden',
    category: 'test',
    price: 100,
    securityDeposit: 100,
    image: 'https://example.com/x.png',
    status: 'hidden',
    sizes: [{ size: 'M', quantity: 1 }],
  });

  try {
    const anon = client();
    const a1 = client();
    const b = client();

    await t.test('requires login', async () => {
      assert.equal((await anon('GET', '/api/fit-match')).status, 401);
      assert.equal((await anon('PUT', '/api/fit-match', MEAS_CM)).status, 401);
      assert.equal((await anon('GET', '/api/fit-match/products/fit-test-product')).status, 401);
    });

    await t.test('new user has no profile', async () => {
      assert.equal((await a1('POST', '/api/auth/signup', A)).status, 201);
      const r = await a1('GET', '/api/fit-match');
      assert.equal(r.status, 200);
      assert.equal(r.body.profile, null);
    });

    await t.test('invalid measurements are rejected and nothing is saved', async () => {
      const r = await a1('PUT', '/api/fit-match', { ...MEAS_CM, waist: -5, bust: 'abc' });
      assert.equal(r.status, 400);
      assert.ok(r.body.fields.waist && r.body.fields.bust);
      assert.equal((await a1('GET', '/api/fit-match')).body.profile, null);
    });

    await t.test('saves measurements with unit and measurement date', async () => {
      const r = await a1('PUT', '/api/fit-match', MEAS_CM);
      assert.equal(r.status, 200);
      assert.equal(r.body.profile.unit, 'cm');
      assert.equal(r.body.profile.bust, 86.36);
      assert.equal(r.body.profile.preferredFit, 'FITTED');
      assert.ok(!Number.isNaN(Date.parse(r.body.profile.measuredAt)));
      assert.equal(r.body.profile.needsUpdate, false);
    });

    await t.test('persists across sessions (log out, log in on a new client)', async () => {
      await a1('POST', '/api/auth/logout');
      assert.equal((await a1('GET', '/api/fit-match')).status, 401);
      const a2 = client();
      assert.equal((await a2('POST', '/api/auth/login', { email: A.email, password: A.password })).status, 200);
      const r = await a2('GET', '/api/fit-match');
      assert.equal(r.body.profile.unit, 'cm');
      assert.equal(r.body.profile.hip, 96.52);
    });

    await t.test("another user can't read or overwrite them", async () => {
      assert.equal((await b('POST', '/api/auth/signup', B)).status, 201);
      assert.equal((await b('GET', '/api/fit-match')).body.profile, null);
      const userA = await mongoose.connection.collection('users').findOne({ email: A.email });
      // Even naming A's id in the body changes nothing — the session decides.
      const r = await b('PUT', '/api/fit-match', { ...MEAS_CM, unit: 'in', bust: 40, waist: 32, hip: 42, height: 66, shoulderHeight: 54, userId: String(userA._id) });
      assert.equal(r.status, 200);
      const profA = await FitMatchProfile.findOne({ userId: userA._id }).lean();
      assert.equal(profA.bust, 86.36);
      assert.equal(profA.unit, 'cm');
      assert.equal(await FitMatchProfile.countDocuments({ userId: userA._id }), 1);
    });

    await t.test('updating replaces the single profile (no duplicates)', async () => {
      const a3 = client();
      await a3('POST', '/api/auth/login', { email: A.email, password: A.password });
      await a3('PUT', '/api/fit-match', { ...MEAS_CM, preferredFit: 'RELAXED' });
      const userA = await mongoose.connection.collection('users').findOne({ email: A.email });
      assert.equal(await FitMatchProfile.countDocuments({ userId: userA._id }), 1);
      assert.equal((await a3('GET', '/api/fit-match')).body.profile.preferredFit, 'RELAXED');
    });

    await t.test('evaluates a product server-side from saved measurements', async () => {
      const a4 = client();
      await a4('POST', '/api/auth/login', { email: A.email, password: A.password });
      const r = await a4('GET', '/api/fit-match/products/fit-test-product');
      assert.equal(r.status, 200);
      assert.equal(r.body.result.recommendedSize, 'M');
      assert.deepEqual(r.body.result.ranking, ['M', 'S']);
      const m = r.body.result.sizes.find((s) => s.size === 'M');
      assert.equal(m.overall, 'PERFECT_FIT');
      assert.equal(m.length.status, 'SUITABLE');
      assert.equal(r.body.result.sizes.find((s) => s.size === 'S').overall, 'SLIGHT_FIT_ISSUE');
    });

    await t.test('product without fit data → INSUFFICIENT_DATA; hidden product → 404', async () => {
      const a5 = client();
      await a5('POST', '/api/auth/login', { email: A.email, password: A.password });
      const r = await a5('GET', '/api/fit-match/products/fit-test-nodata');
      assert.equal(r.body.result.sizes[0].overall, 'INSUFFICIENT_DATA');
      assert.equal(r.body.result.recommendedSize, null);
      assert.equal((await a5('GET', '/api/fit-match/products/fit-test-hidden')).status, 404);
    });

    await t.test('legacy (pre-BRD) profile is read safely and flagged for update', async () => {
      const userB = await mongoose.connection.collection('users').findOne({ email: B.email });
      await FitMatchProfile.collection.replaceOne(
        { userId: userB._id },
        { userId: userB._id, height: 165, bust: 34, waist: 28, hip: 38, shoulderWidth: 15, recommendedSize: 'M' }
      );
      const r = await b('GET', '/api/fit-match');
      assert.equal(r.body.profile.unit, 'in');
      assert.equal(r.body.profile.height, 65);
      assert.equal(r.body.profile.needsUpdate, true);
      const e = await b('GET', '/api/fit-match/products/fit-test-product');
      assert.equal(e.body.result.sizes.find((s) => s.size === 'M').overall, 'PERFECT_FIT');
      assert.equal(e.body.result.sizes[0].length.reason, 'USER_SHOULDER_HEIGHT_MISSING');
    });

    await t.test('admin saves fit data on an existing product; bad ranges rejected; other fields untouched', async () => {
      const admin = client();
      const ADMIN = { fullName: 'Fit Admin', email: `fit-admin-${stamp}@example.com`, password: 'secret123' };
      await admin('POST', '/api/auth/signup', ADMIN);
      await mongoose.connection.collection('users').updateOne({ email: ADMIN.email }, { $set: { role: 'admin' } });
      assert.equal((await b('GET', '/api/admin/products/fit-test-nodata')).status, 403, 'non-admin blocked');

      await Product.updateOne(
        { _id: 'fit-test-nodata' },
        { $set: { galleryImages: [{ url: 'https://example.com/g.png', thumbnailUrl: 'https://example.com/t.png', order: 0 }] } }
      );
      const before = (await admin('GET', '/api/admin/products/fit-test-nodata')).body.product;
      assert.equal(before.fitStatus.bodyComplete, false);
      assert.deepEqual(before.fitProfile, { stretchLevel: null, fitType: null, lengthType: null });

      const form = (sizes, fitProfile) => {
        const fd = new FormData();
        fd.append('name', before.name);
        fd.append('category', before.category);
        fd.append('price', String(before.price));
        fd.append('securityDeposit', String(before.securityDeposit));
        fd.append('status', before.status);
        fd.append('sizes', JSON.stringify(sizes));
        fd.append('fitProfile', JSON.stringify(fitProfile));
        fd.append('galleryImagesMeta', JSON.stringify(before.galleryImages.map((g) => ({ type: 'existing', ...g }))));
        return fd;
      };
      const goodFit = { bustMin: 33, bustMax: 35, waistMin: 27, waistMax: 29, hipMin: 37, hipMax: 39, length: 40 };

      const bad = await admin('PUT', '/api/admin/products/fit-test-nodata', form([{ size: 'M', quantity: 1, fit: { ...goodFit, waistMin: 30 } }], { stretchLevel: 'LOW', fitType: 'FITTED', lengthType: 'MIDI' }));
      assert.equal(bad.status, 400);
      assert.match(bad.body.fields.fitProfile, /waist minimum can't be greater/);
      assert.equal((await Product.findById('fit-test-nodata').lean()).fitProfile, undefined, 'nothing saved on rejection');

      const missingType = await admin('PUT', '/api/admin/products/fit-test-nodata', form([{ size: 'M', quantity: 1, fit: goodFit }], {}));
      assert.equal(missingType.status, 400);
      assert.match(missingType.body.fields.fitProfile, /stretch level/);

      const ok = await admin('PUT', '/api/admin/products/fit-test-nodata', form([{ size: 'M', quantity: 1, fit: goodFit }], { stretchLevel: 'LOW', fitType: 'FITTED', lengthType: 'MIDI' }));
      assert.equal(ok.status, 200);
      assert.equal(ok.body.product.fitStatus.bodyComplete, true);
      assert.equal(ok.body.product.fitStatus.lengthComplete, true);
      assert.deepEqual(ok.body.product.sizes[0].fit, goodFit);
      assert.equal(ok.body.product.price, before.price);
      assert.equal(ok.body.product.securityDeposit, before.securityDeposit);

      // And the customer-facing evaluation picks it up immediately.
      const a6 = client();
      await a6('POST', '/api/auth/login', { email: A.email, password: A.password });
      const e = await a6('GET', '/api/fit-match/products/fit-test-nodata');
      assert.equal(e.body.result.sizes[0].overall, 'PERFECT_FIT');

      // An admin client that predates Fit Match (sends no fit fields) still saves.
      const legacyForm = form([{ size: 'M', quantity: 2 }], {});
      legacyForm.delete('fitProfile');
      assert.equal((await admin('PUT', '/api/admin/products/fit-test-nodata', legacyForm)).status, 200);
    });
  } finally {
    server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
