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
const { verifyAddress } = require('../services/addressVerification');
const { createForwardShipment, getOriginAddress, DEFAULT_ITEM_WEIGHT_GRAMS } = require('../services/shipprime');
const { paymentLimiter, locationLimiter } = require('../middleware/rateLimiters');
const logger = require('../utils/logger');

// The one place a checkout-submitted address is turned into a
// {ok, checkoutAddress} result — shared by POST /confirm-address
// (advisory, doesn't save anything) and POST /create-order (authoritative
// — the actual gate before Razorpay). Both re-run the full Geoapify +
// ShipPrime pipeline (services/addressVerification.js) fresh every time;
// create-order NEVER trusts that confirm-address already ran, since a
// customer could call it directly. This checks the address the customer
// is using for THIS checkout, not whatever (if anything) is saved on
// their profile — see client/src/components/ConfirmOrderModal.tsx.
async function checkCheckoutAddress({ name, address, phone }) {
  if (!String(name || '').trim()) {
    return { ok: false, status: 400, error: 'Please enter the recipient’s full name.', fields: { name: 'Full name is required.' } };
  }

  const result = await verifyAddress(address, phone);
  if (!result.ok) {
    if (result.stage === 'fields') {
      return { ok: false, status: 400, error: 'Please fix the highlighted fields.', fields: result.fields };
    }
    const status = result.reason === 'unavailable' ? 503 : result.reason === 'not-serviceable' ? 409 : 400;
    return { ok: false, status, error: result.message };
  }

  return {
    ok: true,
    checkoutAddress: {
      name: String(name).trim(),
      phone: result.phone,
      houseNumber: address.houseNumber, buildingName: address.buildingName, street: address.street,
      locality: address.locality, landmark: address.landmark || '', city: address.city, state: address.state, pincode: address.pincode,
    },
    city: result.city,
    state: result.state,
  };
}

const router = express.Router();

// Advisory — the checkout page's "Confirm Address" button. Runs the same
// Geoapify+ShipPrime pipeline create-order will re-run for real; this
// exists purely so the customer gets a fast "Address confirmed ✓ /
// delivery available" (or a clear rejection) before moving on to Order
// Summary and Pay Now, without yet touching Razorpay or the cart.
router.post('/confirm-address', locationLimiter, requireAuth, async (req, res) => {
  try {
    const { name, address, phone } = req.body || {};
    const result = await checkCheckoutAddress({ name, address, phone });
    if (!result.ok) {
      return res.status(result.status).json({ confirmed: false, error: result.error, fields: result.fields });
    }
    // The order summary for THIS address — delivery is priced by the
    // address PIN (Admin > Pricing & Delivery), the same way create-order
    // prices the actual charge below, so the total shown before "Pay Now"
    // is the total charged.
    const cart = await Cart.findOne({ user: req.session.userId });
    const summary = cart && cart.items.length ? (await resolveCart(cart, { pincode: result.checkoutAddress.pincode })).totals : null;
    res.json({ confirmed: true, city: result.city, state: result.state, summary });
  } catch (err) {
    res.status(500).json({ confirmed: false, error: 'Could not confirm this address right now. Please try again.' });
  }
});

// Remembers a checkout address on the signed-in user's own account so the
// next checkout can pre-fill it. Only ever called with an address that
// has already passed checkCheckoutAddress (Geoapify + ShipPrime), and only
// ever writes to req.session.userId's record. The recipient name is not
// saved: it may legitimately differ from the account holder, and saving
// it would silently rename the account. Never allowed to block payment —
// a failed save just means the customer retypes next time.
async function rememberCheckoutAddress(userId, checkoutAddress) {
  const { name, phone, ...address } = checkoutAddress;
  try {
    const result = await User.updateOne({ _id: userId }, { $set: { address, phone } });
    return result.matchedCount === 1;
  } catch (err) {
    logger.error('Failed to save checkout address to user profile:', err.message);
    return false;
  }
}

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
    const { name, address, phone } = req.body || {};
    const addressCheck = await checkCheckoutAddress({ name, address, phone });
    if (!addressCheck.ok) {
      return res.status(addressCheck.status).json({ error: addressCheck.error, fields: addressCheck.fields, incompleteAddress: addressCheck.status === 400 });
    }

    // Saved as soon as the submitted address is fully validated, before
    // the cart/availability checks — an item going out of stock shouldn't
    // make the customer retype a perfectly good address. The order itself
    // still snapshots its own copy (Payment.checkoutAddress ->
    // Order.shippingAddress), so later profile edits never touch it.
    const addressSaved = await rememberCheckoutAddress(req.session.userId, addressCheck.checkoutAddress);

    const cart = await Cart.findOne({ user: req.session.userId });
    if (!cart || !cart.items.length) {
      return res.status(400).json({ error: 'Your cart is empty.' });
    }

    const { lines, totals } = await resolveCart(cart, { pincode: addressCheck.checkoutAddress.pincode });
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
      // The confirmed checkout address for THIS attempt — read back by
      // fulfillPayment() below, including from the webhook path, which
      // has no request body of its own to read an address from (see
      // models/Payment.js checkoutAddressSchema).
      checkoutAddress: addressCheck.checkoutAddress,
    });

    res.json({ order_id: order.id, amount: order.amount, currency: order.currency, summary: totals, addressSaved });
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
async function fulfillPayment({ userId, razorpayOrderId, razorpayPaymentId, shippingAddress }) {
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

  // ShipPrime shipment creation — ONE real shipment for the whole
  // checkout (every line ships together in one package), not one per
  // Order line. Deliberately the LAST step and never allowed to fail the
  // checkout itself: payment is already captured and every Order/Booking
  // is already committed by this point, so a shipment-creation problem
  // here can only ever be logged and left for manual follow-up, never
  // roll back an already-paid order. See services/shipprime.js for why
  // this was blocked before (no product weight data) and how that's
  // resolved (an explicitly authorized flat DEFAULT_ITEM_WEIGHT_GRAMS
  // per garment) — the pickup address is a SEPARATE, still-real
  // requirement: getOriginAddress() returns null (skipping shipment
  // creation entirely, Order.shipment stays 'not_created') until
  // SHIPPRIME_ORIGIN_NAME/PHONE/ADDRESS1/CITY/STATE are configured
  // alongside the existing SHIPPRIME_ORIGIN_PIN.
  const originAddress = getOriginAddress();
  if (!originAddress) {
    logger.info(`Skipping ShipPrime shipment creation for order ${razorpayOrderId}: warehouse pickup address not fully configured (SHIPPRIME_ORIGIN_* env vars).`);
  } else {
    const totalQty = lines.reduce((sum, l) => sum + l.qty, 0);
    // Declared value uses the security deposit total, not the rental fee
    // — a rental's replacement-cost exposure is closer to what the
    // deposit already represents than to what was charged for the rental
    // itself. Documented here as a deliberate approximation, not treated
    // as an exact garment valuation.
    const declaredValue = Math.max(1, lines.reduce((sum, l) => sum + l.lineSecurityDeposit, 0));
    const shipmentResult = await createForwardShipment({
      clientReferenceId: `SAHA-${razorpayOrderId}`,
      paymentMethod: 'PREPAID',
      weightGrams: DEFAULT_ITEM_WEIGHT_GRAMS * Math.max(totalQty, 1),
      declaredValue,
      items: lines.map((l) => ({ name: l.name, sku: l.productId, quantity: l.qty, price: l.unitPrice })),
      pickupAddress: originAddress,
      deliveryAddress: {
        name: shippingAddress.name,
        phone: shippingAddress.phone,
        address1: `${shippingAddress.houseNumber}, ${shippingAddress.buildingName}`.slice(0, 250),
        address2: `${shippingAddress.street}, ${shippingAddress.locality}`.slice(0, 250),
        city: shippingAddress.city,
        state: shippingAddress.state,
        pincode: shippingAddress.pincode,
        country: 'India',
      },
    });

    const shipmentUpdate = shipmentResult.ok
      ? {
          'shipment.status': 'created',
          'shipment.awb': shipmentResult.awb || '',
          'shipment.courier': shipmentResult.courier || '',
          'shipment.shipprimeOrderId': shipmentResult.orderId || '',
          'shipment.labelUrl': shipmentResult.labelUrl || '',
          'shipment.blockedReason': '',
        }
      : {
          'shipment.status': 'failed',
          'shipment.blockedReason': shipmentResult.notServiceable
            ? 'ShipPrime: destination not serviceable'
            : shipmentResult.duplicateReference
              ? 'ShipPrime: a shipment with this reference already exists — check the ShipPrime dashboard'
              : `ShipPrime: ${shipmentResult.code || shipmentResult.error || 'unknown error'}`,
        };

    try {
      await Order.updateMany({ _id: { $in: reservedOrders.map((o) => o._id) } }, { $set: shipmentUpdate });
    } catch (err) {
      logger.error(`Failed to record ShipPrime shipment result on order(s) for ${razorpayOrderId}:`, err.message);
    }

    if (!shipmentResult.ok) {
      logger.error(`ShipPrime shipment creation failed for order ${razorpayOrderId}: ${shipmentUpdate['shipment.blockedReason']}`);
    }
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
        shippingAddress: payment.checkoutAddress,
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
      await fulfillPayment({ userId: payment.user, razorpayOrderId, razorpayPaymentId, shippingAddress: payment.checkoutAddress });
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
