const test = require('node:test');
const assert = require('node:assert/strict');

const pricing = require('../../server/services/pricing');
const { validateSettings } = require('../../server/services/pricingConfig');
const { pickupDayOffset, isMumbai } = require('../../server/services/logisticsBuffer');

const { calculateRentalPrice, calculateTotals, deliveryChargeForPin, setRentalTiers, getRentalTiers, DEFAULT_TIER_STARTS } = pricing;

test('default tiers charge exactly what the old fixed tiers did', () => {
  setRentalTiers(DEFAULT_TIER_STARTS);
  const expected = { 1: 1, 2: 1, 3: 1.3, 7: 1.3, 8: 1.5, 30: 1.5 };
  for (const [days, mult] of Object.entries(expected)) {
    const r = calculateRentalPrice(250, Number(days));
    assert.equal(r.total, 250 * mult, `day ${days}`);
  }
  assert.deepEqual(getRentalTiers().map((t) => t.label), ['1–2 Days', '3–7 Days', '8+ Days']);
});

test('admin tiers replace the defaults and derive contiguous ranges', () => {
  setRentalTiers([{ fromDay: 1, multiplier: 1 }, { fromDay: 4, multiplier: 1.2 }, { fromDay: 10, multiplier: 2 }]);
  assert.equal(calculateRentalPrice(100, 3).total, 100);
  assert.equal(calculateRentalPrice(100, 4).total, 120);
  assert.equal(calculateRentalPrice(100, 9).total, 120);
  assert.equal(calculateRentalPrice(100, 10).total, 200);
  assert.deepEqual(getRentalTiers().map((t) => t.label), ['1–3 Days', '4–9 Days', '10+ Days']);
  setRentalTiers(DEFAULT_TIER_STARTS);
});

test('delivery is free unless a group matches; first matching group wins', () => {
  const groups = [
    { name: 'Andheri', charge: 49, pincodes: ['400053'] },
    { name: 'Thane', charge: 79, pincodes: ['4006*'] },
    { name: 'Rest of 400', charge: 120, pincodes: ['400*'] },
  ];
  assert.equal(deliveryChargeForPin('400053', groups), 49);
  assert.equal(deliveryChargeForPin('400601', groups), 79);
  assert.equal(deliveryChargeForPin('400001', groups), 120);
  assert.equal(deliveryChargeForPin('110001', groups), 0);
  assert.equal(deliveryChargeForPin('', groups), 0);
  assert.equal(deliveryChargeForPin('abc', groups), 0);
  assert.equal(deliveryChargeForPin('400053', []), 0);
});

test('totals: delivery defaults to free; deposit is never discounted', () => {
  const line = { lineSubtotal: 250, lineRentalCharge: 75, lineSecurityDeposit: 1000 };
  const free = calculateTotals([line], null);
  assert.equal(free.deliveryCharge, 0);
  assert.equal(free.total, 250 + 75 + 1000);
  const charged = calculateTotals([line], null, 99);
  assert.equal(charged.deliveryCharge, 99);
  assert.equal(charged.total, 250 + 75 + 99 + 1000);
  assert.equal(calculateTotals([], null, 99).deliveryCharge, 0, 'empty cart pays no delivery');
});

test('settings validation', () => {
  assert.deepEqual(validateSettings({ tiers: DEFAULT_TIER_STARTS, deliveryGroups: [] }).errors, []);
  assert.match(validateSettings({ tiers: [{ fromDay: 2, multiplier: 1 }] }).errors.join(), /start at day 1/);
  assert.match(validateSettings({ tiers: [{ fromDay: 1, multiplier: 1 }, { fromDay: 1, multiplier: 2 }] }).errors.join(), /Two tiers/);
  assert.match(validateSettings({ tiers: [{ fromDay: 1, multiplier: 0 }] }).errors.join(), /multiplier/);
  const bad = validateSettings({ tiers: DEFAULT_TIER_STARTS, deliveryGroups: [{ name: 'X', charge: 50, pincodes: '4000, 400001' }] });
  assert.match(bad.errors.join(), /"4000"/);
  const ok = validateSettings({ tiers: DEFAULT_TIER_STARTS, deliveryGroups: [{ name: 'Thane', charge: 79.4, pincodes: '4006*, 400601\n400601' }] });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.value.deliveryGroups[0], { name: 'Thane', charge: 79, pincodes: ['4006*', '400601'] });
});

test('pickup: same day before 4 PM IST, next day from 4 PM', () => {
  // IST = UTC+5:30, so 15:59 IST = 10:29 UTC and 16:00 IST = 10:30 UTC.
  assert.equal(pickupDayOffset(new Date('2026-11-14T10:29:00Z')), 0);
  assert.equal(pickupDayOffset(new Date('2026-11-14T10:30:00Z')), 1);
  assert.equal(pickupDayOffset(new Date('2026-11-14T03:00:00Z')), 0); // 8:30 AM IST
  assert.equal(pickupDayOffset(new Date('2026-11-14T20:00:00Z')), 0); // 1:30 AM IST next day
});

test('Mumbai detection', () => {
  assert.equal(isMumbai('400001', ''), true);
  assert.equal(isMumbai('400104', ''), true);
  assert.equal(isMumbai('400601', 'Thane'), false);
  assert.equal(isMumbai('400705', 'Navi Mumbai'), false);
  assert.equal(isMumbai('400097', 'Mumbai Suburban'), true);
  assert.equal(isMumbai('110001', 'New Delhi'), false);
});
