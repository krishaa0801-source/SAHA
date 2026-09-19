const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Razorpay = require('razorpay');
const Cart = require('../models/Cart');
const Order = require('../models/Order');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const Coupon = require('../models/Coupon');
const User = require('../models/User');
const requireAuth = require('../middleware/requireAuth');
const { resolveCart } = require('../services/cartResolver');
const { findValidCoupon } = require('../services/couponService');
const { reserveBooking, rollbackReservation, hasAvailableUnit } = require('../services/booking');
const { REQUIRED_FIELDS: REQUIRED_ADDRESS_FIELDS } = require('../services/addressVerification');
const { getDeliveryEstimate } = require('../services/shipprime');
const { paymentLimiter } = require('../middleware/rateLimiters');
const logger = require('../utils/logger');

// Checkout must never trust that a profile address saved (possibly weeks
// ago) is still complete or still serviceable — see docs/delivery-
// logistics-feasibility-audit.md and the address-verification service's
// own file header. `addressVerified` only proves the address passed
// Geoapify+ShipPrime AT SAVE TIME; ShipPrime's own serviceability data is
// recomputed daily (see services/shipprime.js), so a PIN that was
// serviceable when the address was saved could genuinely no longer be.
// This re-checks serviceability fresh (cache-backed, so normally cheap)
// every time, rather than trusting the stored flag alone.
async function requireVerifiedAddress(userId) {
  const user = await User.findById(userId).lean();
  if (!user) return { ok: false, status: 401, error: 'Not authenticated' };

  const addr = user.address || {};
  const missing = REQUIRED_ADDRESS_FIELDS.some((key) => !String(addr[key] || '').trim());
  if (missing || !user.phone || !user.addressVerified) {
    return { ok: false, status: 400, error: 'Please complete your delivery address before continuing.', incompleteAddress: true };
  }

  const estimate = await getDeliveryEstimate({ pickupPincode: process.env.SHIPPRIME_ORIGIN_PIN, deliveryPincode: addr.pincode });
  if (estimate.available === null) {
    return { ok: false, status: 503, error: 'Could not confirm delivery availability right now. Please try again shortly.' };
  }
  if (!estimate.available) {
    return { ok: false, status: 409, error: 'Sorry, delivery is currently unavailable to this pincode.' };
  }

  return { ok: true, user };
}

const router = express.Router();

// unitId (see models/InventoryUnit.js) is internal inventory bookkeeping —
// the confirmation response should tell the customer what they booked and
// when, never which literal physical garment fulfilled it (see
// docs/physical-unit-inventory-feasibility-audit.md — the admin
// order/unit views are the only place a Unit ID is ever shown).
function toCustomerOrder(order) {
  const obj = order.toObject ? order.toObject() : order;
  const { unitId, ...rest } = obj;
  return rest;
}

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// Public key id only — safe to expose, needed by the frontend to open the checkout modal.
router.get('/key', (req, res) => {
  res.json({ key_id: process.env.RAZORPAY_KEY_ID });
});

// Takes NO amount/currency/receipt from the client. The amount charged is
// always derived from the signed-in user's own cart, re-priced from
// MongoDB right here — there is no request field that can move this
// number.
router.post('/create-order', paymentLimiter, requireAuth, async (req, res) => {
  try {
    const addressCheck = await requireVerifiedAddress(req.session.userId);
    if (!addressCheck.ok) {
      return res.status(addressCheck.status).json({ error: addressCheck.error, incompleteAddress: Boolean(addressCheck.incompleteAddress) });
    }

    const cart = await Cart.findOne({ user: req.session.userId });
    if (!cart || !cart.items.length) {
      return res.status(400).json({ error: 'Your cart is empty.' });
    }

    const { lines, totals } = await resolveCart(cart);
    if (!lines.length) {
      return res.status(400).json({ error: 'None of the items in your cart are available anymore.' });
    }

    // Second early checkpoint: catch a since-booked conflict before any
    // money moves. Still not the race-condition guard — that's
    // reserveBooking() inside fulfillPayment below.
    for (const l of lines) {
      if (!(await hasAvailableUnit({ productId: l.productId, size: l.size, from: l.from, to: l.to }))) {
        return res.status(409).json({ error: `${l.name} (size ${l.size}) is no longer available for the selected dates.` });
      }
    }

    const amount = Math.round(totals.total * 100); // paise
    const order = await razorpay.orders.create({
      amount,
      currency: 'INR',
      receipt: `saha_${Date.now()}`, // Razorpay caps receipt at 40 chars
      payment_capture: 1, // explicit auto-capture (also the API default) — self-documents the production setup
      // expire_by omitted: Razorpay's Order Expiry is an opt-in account
      // feature; passing it on an account where it isn't enabled rejects
      // every order with a 400 (BAD_REQUEST_ERROR, "expire_by ..."). Add
      // it back once Order Expiry is confirmed enabled in the dashboard.
    });

    // Recorded before the client ever sees the order id — this is the
    // one thing verify-payment is allowed to flip from 'created' to
    // 'paid', and only once. If checkout is abandoned this just sits as
    // 'created' forever, which is fine.
    await Payment.create({
      user: req.session.userId,
      razorpayOrderId: order.id,
      amount: order.amount,
      currency: order.currency,
      status: 'created',
    });

    res.json({ order_id: order.id, amount: order.amount, currency: order.currency, summary: totals });
  } catch (err) {
    if (err.statusCode === 401) {
      return res.status(401).json({ error: 'Razorpay authentication failed.' });
    }
    logger.error('Razorpay create-order error:', err);
    res.status(500).json({ error: 'Failed to create payment order.' });
  }
});

// Shared by /verify-payment and /webhook: once a Payment document has been
// atomically claimed (created -> paid), this does the actual fulfillment —
// re-resolve the cart, reserve a physical unit + create an Order for each
// line, redeem the coupon, and clear the cart. The caller has already
// verified authenticity (checkout signature or webhook HMAC) and claimed
// the Payment before this runs.
//
// Throws with `err.isBookingConflict` set if a date got booked out from
// under the paid order — callers must treat that as "payment succeeded,
// fulfillment needs a human," never as a failed payment.
//
// NOT one big transaction for the whole cart any more (that was the
// pre-unit design). Each line's unit reservation now needs its own
// transaction PER CANDIDATE UNIT it tries (see services/booking.js
// reserveBooking for why — verified empirically against this project's
// actual MongoDB cluster: a transaction cannot recover from a caught
// conflict and keep trying more operations, so "try unit A, on conflict
// try unit B" has to mean separate transactions, not one). "All lines
// succeed or none do" is instead enforced as a compensating rollback
// below: if any line fails after earlier lines already reserved
// successfully, every earlier line's Order/Booking/BookedDate is deleted,
// so the observable outcome is identical to the old design — either every
// line's Order exists, or none of them do.
async function fulfillPayment({ userId, razorpayOrderId, razorpayPaymentId }) {
  const cart = await Cart.findOne({ user: userId });
  if (!cart || !cart.items.length) {
    // Payment is genuinely verified and claimed, but there's nothing left
    // to fulfill (e.g. the webhook arrives after /verify-payment already
    // fulfilled and cleared the cart) — not an error.
    return [];
  }

  const { lines } = await resolveCart(cart);
  // Captured after resolveCart, which already self-heals an invalid
  // stored coupon (see services/cartResolver.js) — so this is only ever a
  // code that was valid as of this exact moment.
  const appliedCouponCode = cart.coupon;

  // Snapshotted ONCE, right before fulfillment, and baked into every line's
  // Order — never re-read from the live profile again after this point.
  // If the customer edits their address next week, this historical order
  // must keep showing what it actually shipped to (see models/Order.js
  // shippingAddressSchema, and docs/delivery-logistics-feasibility-audit.md
  // on why ShipPrime's eventual shipment call must read from here, not the
  // live profile).
  const user = await User.findById(userId).select('fname lname phone address').lean();
  const shippingAddress = {
    name: `${user?.fname || ''} ${user?.lname || ''}`.trim(),
    phone: user?.phone || '',
    houseNumber: user?.address?.houseNumber || '',
    buildingName: user?.address?.buildingName || '',
    street: user?.address?.street || '',
    locality: user?.address?.locality || '',
    landmark: user?.address?.landmark || '',
    city: user?.address?.city || '',
    state: user?.address?.state || '',
    pincode: user?.address?.pincode || '',
  };

  const reservedOrders = [];
  try {
    for (const l of lines) {
      // The actual race-safe unit selection + reservation — see
      // services/booking.js. Throws with isBookingConflict if every
      // candidate unit for this line's product+size is taken.
      const { order } = await reserveBooking({
        productId: l.productId,
        size: l.size,
        userId,
        from: l.from,
        to: l.to,
        orderFields: {
          user: userId,
          name: l.name,
          category: l.category,
          from: l.from,
          to: l.to,
          days: l.days,
          basePrice: l.basePrice,
          tierMultiplier: l.tierMultiplier,
          tierLabel: l.tierLabel,
          rentalTotal: l.lineTotal,
          securityDeposit: l.lineSecurityDeposit,
          total: l.lineTotal + l.lineSecurityDeposit,
          status: 'confirmed',
          razorpayOrderId,
          razorpayPaymentId,
          shippingAddress,
        },
      });
      reservedOrders.push(order);
    }
  } catch (err) {
    if (err.isBookingConflict) {
      // Undo every line that DID succeed before this one failed — see the
      // function comment above for why this, not a shared transaction, is
      // what "all or nothing" means now.
      for (const order of reservedOrders) {
        const booking = await Booking.findOne({ orderId: order._id }).select('_id').lean();
        if (booking) {
          await rollbackReservation({ orderId: order._id, bookingId: booking._id });
        } else {
          // Should not happen (reserveBooking always creates Order+Booking
          // together) — but never leave an orphaned Order lying around if
          // it somehow does.
          await Order.deleteOne({ _id: order._id });
        }
      }
    }
    throw err;
  }

  // Coupon redemption + cart clear — only needs to be atomic with itself
  // now, not with the reservations above (each of which is already its
  // own committed transaction by this point).
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Redemption is counted here so a usage-limited code can never be
      // over-redeemed by a race. Best-effort, not a guard that can abort
      // anything — by this point Razorpay has genuinely been charged and
      // every line is reserved, so an extremely narrow race (someone else
      // exhausting the limit between create-order and here) just means
      // this one redemption silently isn't counted — never worth
      // unwinding an already-paid, already-reserved order over.
      if (appliedCouponCode) {
        const base = lines.reduce((sum, l) => sum + l.lineSubtotal + l.lineRentalCharge, 0);
        const { coupon } = await findValidCoupon(appliedCouponCode, {
          userId,
          base,
          cartProductIds: lines.map((l) => l.productId),
          cartCategorySlugs: lines.map((l) => l.category),
        });
        if (coupon) {
          await Coupon.updateOne(
            { _id: coupon._id },
            { $inc: { usedCount: 1 }, $addToSet: { usedByUsers: userId } },
            { session }
          );
        }
      }

      cart.items = [];
      cart.coupon = '';
      await cart.save({ session });
    });
  } finally {
    await session.endSession();
  }

  return reservedOrders;
}

// Verifies the Razorpay signature, then — and only then — creates the
// Order documents itself from the user's current cart, re-priced fresh
// from MongoDB. The client never gets to say what an order is worth; it
// only ever gets told what verification/creation succeeded.
router.post('/verify-payment', paymentLimiter, requireAuth, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification fields.' });
    }

    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const isValid =
      expectedSignature.length === razorpay_signature.length &&
      crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(razorpay_signature));

    if (!isValid) {
      return res.status(400).json({ success: false, error: 'Payment signature verification failed.' });
    }

    // Atomically claim this payment: the update only matches a Payment
    // that (a) exists, (b) belongs to THIS signed-in user, and (c) is
    // still 'created'. That third condition is what makes replay
    // impossible — resubmitting an already-used (even genuinely valid)
    // order_id/payment_id/signature triple finds no matching document
    // and is rejected, whether it's replayed by the same user against a
    // refilled cart or by a different account entirely. It's also what
    // makes this safe to race against the /webhook fallback below —
    // whichever of the two gets here first wins the claim, the other
    // finds nothing to claim and no-ops.
    const payment = await Payment.findOneAndUpdate(
      { razorpayOrderId: razorpay_order_id, user: req.session.userId, status: 'created' },
      { status: 'paid', razorpayPaymentId: razorpay_payment_id, razorpaySignature: razorpay_signature, paidAt: new Date() },
      { new: true }
    );

    if (!payment) {
      // Didn't win the claim — either the /webhook fallback above already
      // beat this request to it (routine: Razorpay's payment.captured
      // webhook typically arrives before the browser's round trip
      // finishes), or this is a genuine replay. The signature check above
      // already cryptographically proves razorpay_payment_id belongs to
      // razorpay_order_id, so if a 'paid' Payment already exists for this
      // exact order+payment+user, the webhook fulfilled it for real —
      // that's a success to report, not a failure, and the client should
      // land on the confirmation page instead of an alarming error.
      const existing = await Payment.findOne({
        razorpayOrderId: razorpay_order_id,
        user: req.session.userId,
        razorpayPaymentId: razorpay_payment_id,
        status: 'paid',
      });
      if (existing) {
        const orders = await Order.find({ razorpayOrderId: razorpay_order_id, razorpayPaymentId: razorpay_payment_id });
        return res.json({ success: true, orders: orders.map(toCustomerOrder) });
      }
      return res.status(400).json({ success: false, error: 'This payment has already been processed or is invalid.' });
    }

    let orders;
    try {
      orders = await fulfillPayment({
        userId: req.session.userId,
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
      });
    } catch (err) {
      if (err.isBookingConflict) {
        // Payment was real and stays 'paid' (see Payment.findOneAndUpdate
        // above) — it's fulfillment that failed, not the charge. There is
        // no automated refund flow yet, so this needs a human: the error
        // message says so explicitly rather than pretending it's fine.
        return res.status(409).json({
          success: false,
          error: `Payment received, but ${err.message} Please contact support for a refund — reference payment ${razorpay_payment_id}.`,
        });
      }
      throw err;
    }

    res.json({ success: true, orders: orders.map(toCustomerOrder) });
  } catch (err) {
    logger.error('verify-payment error:', err);
    res.status(500).json({ error: 'Payment succeeded but we could not save your rental. Please contact support.' });
  }
});

// Fallback confirmation path for the gap /verify-payment can't cover: if
// the browser tab closes/crashes/loses network after Razorpay captures the
// charge but before the client's /verify-payment call completes, nothing
// would otherwise ever create the Order — the Payment just sits 'created'
// forever despite money having moved. Razorpay calls this URL server-to-
// server on payment.captured regardless of what the browser does, so it
// closes that gap.
//
// Authenticated by HMAC over the raw request body (req.rawBody, captured
// by server.js's express.json() verify callback) using a webhook-specific
// secret from the Razorpay Dashboard — deliberately NOT the checkout
// key_secret, so a leak of one doesn't compromise the other. Exempted from
// the app's usual CSRF header check (server/middleware/csrf.js) since this
// is a server-to-server call with no browser/cookie involved to forge.
router.post('/webhook', async (req, res) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      // Not configured yet — fail loudly server-side (visible in logs and
      // as a non-2xx in the Razorpay Dashboard's webhook delivery log) so
      // it gets noticed and fixed, rather than silently accepting
      // unverifiable requests.
      logger.error('Razorpay webhook called but RAZORPAY_WEBHOOK_SECRET is not set.');
      return res.status(500).json({ error: 'Webhook not configured.' });
    }

    const signature = req.get('x-razorpay-signature');
    if (!signature || !req.rawBody) {
      return res.status(400).json({ error: 'Missing webhook signature.' });
    }

    const expectedSignature = crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
    const isValid =
      expectedSignature.length === signature.length &&
      crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(signature));

    if (!isValid) {
      return res.status(400).json({ error: 'Invalid webhook signature.' });
    }

    const { event, payload } = req.body || {};

    // payment.failed: same atomic claim pattern as the captured case below,
    // just landing on the schema's existing (previously unused) 'failed'
    // status instead of 'paid'. Gives failed live attempts (e.g. an OTP
    // timeout) a real record instead of sitting at 'created' forever
    // indistinguishable from "customer never finished checkout." No
    // fulfillment to run — there's nothing to book for a failed payment.
    if (event === 'payment.failed') {
      const failedEntity = payload && payload.payment && payload.payment.entity;
      const failedOrderId = failedEntity && failedEntity.order_id;
      const failedPaymentId = failedEntity && failedEntity.id;
      if (!failedOrderId) {
        return res.status(400).json({ error: 'Malformed payment.failed payload.' });
      }

      const failedPayment = await Payment.findOneAndUpdate(
        { razorpayOrderId: failedOrderId, status: 'created' },
        { status: 'failed', razorpayPaymentId: failedPaymentId || '' },
        { new: true }
      );
      if (failedPayment) {
        logger.info(`Payment failed: order ${failedOrderId}${failedPaymentId ? ` (payment ${failedPaymentId})` : ''} — ${(failedEntity && failedEntity.error_description) || 'no reason given'}.`);
      }
      return res.json({ received: true });
    }

    if (event !== 'payment.captured') {
      // Every other subscribed/unsubscribed event Razorpay might send
      // (refunds, disputes, etc.) — nothing in this app acts on these yet,
      // but they're logged rather than silently dropped so nothing Razorpay
      // sends is invisible in the logs. Always acknowledged so Razorpay
      // doesn't keep retrying a delivery we're intentionally not acting on.
      logger.info(`Razorpay webhook received (no handler): ${event}`);
      return res.json({ received: true });
    }

    const paymentEntity = payload && payload.payment && payload.payment.entity;
    const razorpayOrderId = paymentEntity && paymentEntity.order_id;
    const razorpayPaymentId = paymentEntity && paymentEntity.id;
    if (!razorpayOrderId || !razorpayPaymentId) {
      return res.status(400).json({ error: 'Malformed payment.captured payload.' });
    }

    // Same atomic claim as /verify-payment, keyed on razorpayOrderId alone
    // (it's unique) since a webhook has no session to scope by user. If
    // /verify-payment already won this race, status is no longer
    // 'created' and this just no-ops — the common case, since the browser
    // round-trip usually finishes before Razorpay's webhook arrives.
    const payment = await Payment.findOneAndUpdate(
      { razorpayOrderId, status: 'created' },
      { status: 'paid', razorpayPaymentId, paidAt: new Date() },
      { new: true }
    );

    if (!payment) {
      return res.json({ received: true });
    }

    try {
      await fulfillPayment({ userId: payment.user, razorpayOrderId, razorpayPaymentId });
    } catch (err) {
      if (err.isBookingConflict) {
        // No browser waiting on a webhook — this needs a human to notice
        // and refund, so it has to be loud in the logs.
        logger.error(
          `Webhook fulfillment conflict: payment ${razorpayPaymentId} (order ${razorpayOrderId}) captured but booking failed — ${err.message} Needs manual refund.`
        );
        return res.json({ received: true });
      }
      throw err;
    }

    res.json({ received: true });
  } catch (err) {
    logger.error('Razorpay webhook error:', err);
    // 200 here would make Razorpay stop retrying a delivery we failed to
    // process for a reason that might be transient (e.g. a DB hiccup) —
    // let it retry.
    res.status(500).json({ error: 'Webhook processing failed.' });
  }
});

module.exports = router;
