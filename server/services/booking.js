const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const BookedDate = require('../models/BookedDate');
const Order = require('../models/Order');
const InventoryUnit = require('../models/InventoryUnit');
const { RENTABLE_STATUSES } = require('../models/InventoryUnit');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Every calendar day from `from` to `to`, inclusive of both ends — this
// matches how the rest of the app counts rental days (see
// services/pricing.js diffDays): a 10-15 Aug booking occupies
// 10,11,12,13,14,15, so a booking starting 16 Aug does not overlap it.
function datesBetween(from, to) {
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return [];
  const out = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (end < cursor) return [];
  while (cursor <= end) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

// Bookings made before unit-aware reservation shipped have no unitId at
// all (see models/Booking.js) — a real physical garment fulfilled each of
// them, we just don't know which one. Since we can't know which specific
// unit a legacy booking consumed, the only SAFE thing to do is treat every
// overlapping legacy booking as removing one unknown unit's worth of
// capacity from the pool — this can only ever over-reserve (conservative),
// never under-reserve (which would risk a real double-booking). See
// docs/physical-unit-inventory-feasibility-audit.md Section 13. In this
// app's actual data this count is 0 for every currently active/future
// date range, but the logic stays correct for any deployment where it
// isn't.
async function countOverlappingLegacyBookings({ productId, from, to, session }) {
  let query = Booking.countDocuments({
    productId,
    unitId: null,
    status: 'confirmed',
    from: { $lte: to },
    to: { $gte: from },
  });
  if (session) query = query.session(session);
  return query;
}

// Ordered list of this product+size's currently rentable physical units
// (status alone — see models/InventoryUnit.js RENTABLE_STATUSES; date
// conflicts are checked separately, by whoever is asking). Unit STATUS
// and DATE availability are deliberately two different checks — see the
// audit doc Section 7.
async function rentableUnitsForSize(productId, size) {
  return InventoryUnit.find({ productId, size, status: { $in: RENTABLE_STATUSES } })
    .sort({ unitId: 1 })
    .select('unitId')
    .lean();
}

// Best-effort, non-transactional check for immediate UX feedback (adding
// to cart, starting checkout): is there at least one unit of this
// product+size that isn't already booked for this date range? This is
// NOT what prevents the double-booking race — see reserveBooking below
// for that — it's only a fast, friendly answer so most conflicts are
// caught long before anyone pays.
async function hasAvailableUnit({ productId, size, from, to }) {
  const candidates = await rentableUnitsForSize(productId, size);
  if (!candidates.length) return false;

  const legacyOverlap = await countOverlappingLegacyBookings({ productId, from, to });
  const pool = candidates.slice(legacyOverlap);
  if (!pool.length) return false;

  const poolIds = pool.map((u) => u.unitId);
  const blockedUnitIds = await Booking.distinct('unitId', {
    unitId: { $in: poolIds },
    status: 'confirmed',
    from: { $lte: to },
    to: { $gte: from },
  });
  return blockedUnitIds.length < poolIds.length;
}

// The authoritative, race-safe reservation — the core of the unit-aware
// booking system. Creates the Order, the Booking, and every BookedDate
// row for ONE candidate physical unit, all inside a single transaction;
// if that unit turns out to already be taken (BookedDate's unique index
// throws a duplicate-key error — see models/BookedDate.js), the whole
// attempt is rolled back and the NEXT candidate unit is tried, in a FRESH
// transaction.
//
// Why a fresh transaction per candidate, not one transaction trying every
// candidate in turn: empirically verified against this project's actual
// MongoDB cluster (Atlas replica set) before this shipped — once a
// transaction's operation fails with any write error, including a caught
// duplicate-key error, the ENTIRE transaction is unusable for further
// operations ("Transaction has been aborted"). There is no way to catch
// a conflict and keep issuing more operations on the same transaction, so
// "try candidate A, on conflict try candidate B" MUST mean "try candidate
// A in transaction 1, on conflict try candidate B in transaction 2."
//
// Order+Booking+BookedDate are created together (not Order first, then
// Booking, then BookedDate, across separate steps) because Booking.orderId
// and BookedDate.booking are both `required: true` — there's no valid
// partial state to leave lying around between them, so a losing
// candidate's Order and Booking are part of the same transaction that
// gets aborted, not separately deleted afterward.
//
// Throws with `err.isBookingConflict = true` if every candidate is
// exhausted — callers (see routes/payments.js) must treat that as
// "payment succeeded, fulfillment needs a human," never as a failed
// payment, exactly as the pre-unit system already did.
async function reserveBooking({ productId, size, userId, from, to, orderFields }) {
  const dates = datesBetween(from, to);
  if (!dates.length) {
    const err = new Error('Invalid rental date range.');
    throw err;
  }

  const candidates = await rentableUnitsForSize(productId, size);
  const legacyOverlap = await countOverlappingLegacyBookings({ productId, from, to });
  const pool = candidates.slice(legacyOverlap);

  if (!pool.length) {
    const err = new Error(`${orderFields?.name || 'This item'} (size ${size}) is no longer available for the selected dates.`);
    err.isBookingConflict = true;
    throw err;
  }

  for (const candidate of pool) {
    const unitId = candidate.unitId;
    const session = await mongoose.startSession();
    try {
      let result = null;
      await session.withTransaction(async () => {
        const [order] = await Order.create([{ ...orderFields, productId, size, unitId }], { session });
        const [booking] = await Booking.create(
          [{ productId, unitId, user: userId, from, to, orderId: order._id, paymentStatus: 'paid', status: 'confirmed' }],
          { session }
        );
        await BookedDate.insertMany(
          dates.map((date) => ({ unitId, productId, date, booking: booking._id })),
          { session, ordered: true }
        );
        result = { order, booking, unitId };
      });
      return result;
    } catch (err) {
      if (err.code === 11000) {
        // This candidate lost the race (or a genuine overlap this read
        // didn't see) — the transaction already rolled itself back
        // (session.withTransaction aborts on a thrown error), so there is
        // nothing to clean up here. Just try the next candidate.
        continue;
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  const conflictErr = new Error(`${orderFields?.name || 'This item'} (size ${size}) is no longer available for the selected dates.`);
  conflictErr.isBookingConflict = true;
  throw conflictErr;
}

// Compensating rollback for a cart line that reserved successfully but a
// LATER line in the same checkout could not — see routes/payments.js
// fulfillPayment(). Because each line's reservation is now its own
// transaction (not one transaction for the whole cart — see reserveBooking
// above for why), "all or nothing" across multiple lines has to be
// implemented as "reserve each line, and if any line fails, delete what
// the earlier lines just committed" rather than a single atomic abort.
// Hard-deletes (not a status flip to 'cancelled') to match the original
// single-transaction design's observable behaviour exactly: on a full
// checkout failure, no Order/Booking/BookedDate trace is left behind at
// all — the customer's payment stays 'paid' (see Payment model) and the
// conflict is surfaced as "payment received, fulfillment needs a human,"
// never as a dangling partial order.
async function rollbackReservation({ orderId, bookingId }) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await BookedDate.deleteMany({ booking: bookingId }, { session });
      await Booking.deleteOne({ _id: bookingId }, { session });
      await Order.deleteOne({ _id: orderId }, { session });
    });
  } finally {
    await session.endSession();
  }
}

// Every day in the given month with its status — powers the frontend
// calendar (GET /api/products/:id/availability?size=...). `month` is
// 0-indexed (JS Date convention), matching the caller in
// routes/products.js. A day is "available" iff at least one rentable
// unit of this product+size has no BookedDate row (and isn't consumed by
// an overlapping legacy booking) for that specific day — see
// hasAvailableUnit above for the same logic applied to one date range
// instead of a whole month.
async function getMonthAvailability(productId, size, year, month) {
  const first = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(year, month + 1, 0));
  const from = first.toISOString().slice(0, 10);
  const to = last.toISOString().slice(0, 10);
  const nDays = last.getUTCDate();

  function emptyMonth(status) {
    const days = [];
    for (let d = 1; d <= nDays; d++) {
      days.push({ date: `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, status });
    }
    return days;
  }

  const candidates = await rentableUnitsForSize(productId, size);
  if (!candidates.length) {
    // No rentable unit of this size exists at all — every day is
    // genuinely unavailable, not an empty "nothing booked yet" state.
    return emptyMonth('booked');
  }
  const candidateIds = candidates.map((u) => u.unitId);

  const [booked, legacyBookings] = await Promise.all([
    BookedDate.find({ unitId: { $in: candidateIds }, date: { $gte: from, $lte: to } })
      .select('unitId date -_id')
      .lean(),
    Booking.find({ productId, unitId: null, status: 'confirmed', from: { $lte: to }, to: { $gte: from } })
      .select('from to -_id')
      .lean(),
  ]);

  const bookedByDate = new Map(); // date -> Set(unitId)
  booked.forEach((b) => {
    if (!bookedByDate.has(b.date)) bookedByDate.set(b.date, new Set());
    bookedByDate.get(b.date).add(b.unitId);
  });

  function legacyBlockedCount(date) {
    let n = 0;
    for (const b of legacyBookings) {
      if (b.from <= date && date <= b.to) n++;
    }
    return n;
  }

  const days = [];
  for (let d = 1; d <= nDays; d++) {
    const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const bookedCount = bookedByDate.get(date)?.size || 0;
    const availableCount = candidateIds.length - bookedCount - legacyBlockedCount(date);
    days.push({ date, status: availableCount > 0 ? 'available' : 'booked' });
  }
  return days;
}

// Releases the inventory an order's booking was holding. Must run inside
// the same transaction as the Order's status change (see
// routes/admin/orders.js) so the two can never disagree — an order shown
// as 'cancelled' whose dates are still blocked, or vice versa.
//
// Only actually frees dates when the booking is still 'confirmed':
//   - already 'cancelled' → no-op (idempotent; a second cancel attempt,
//     or a webhook/admin race, must never double-delete or error)
//   - 'completed'         → refused (throws), so a historical rental that
//     already happened can never have its (already-past) dates silently
//     touched by a mis-clicked status change
async function cancelBookingForOrder({ session, orderId }) {
  const booking = await Booking.findOne({ orderId }).session(session);
  if (!booking) return { released: false, reason: 'no-booking' };
  if (booking.status === 'cancelled') return { released: false, reason: 'already-cancelled' };
  if (booking.status === 'completed') {
    const err = new Error('This booking is already completed and its dates cannot be released.');
    err.isInvalidBookingTransition = true;
    throw err;
  }

  booking.status = 'cancelled';
  await booking.save({ session });
  // The actual release: every BookedDate row this booking created is
  // deleted, freeing those days for anyone else's availability query
  // (getMonthAvailability/hasAvailableUnit/reserveBooking all read
  // BookedDate fresh, so nothing else needs to change for this to take
  // effect).
  await BookedDate.deleteMany({ booking: booking._id }, { session });
  return { released: true };
}

// Marks the booking completed alongside its order — a pure status sync,
// never touches BookedDate. By the time an order is marked completed its
// rental dates are already in the past, so there's nothing left to
// release; the BookedDate rows simply stay as the historical record of
// which days this booking actually occupied.
async function completeBookingForOrder({ session, orderId }) {
  const booking = await Booking.findOne({ orderId }).session(session);
  if (!booking || booking.status !== 'confirmed') return { updated: false };
  booking.status = 'completed';
  await booking.save({ session });
  return { updated: true };
}

module.exports = {
  datesBetween,
  hasAvailableUnit,
  reserveBooking,
  rollbackReservation,
  getMonthAvailability,
  cancelBookingForOrder,
  completeBookingForOrder,
};
