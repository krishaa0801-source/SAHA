const mongoose = require('mongoose');

// One document per checkout attempt (per Razorpay order we create). This
// is what makes verify-payment safe against replay: a payment can only
// move created -> paid ONCE (see the atomic findOneAndUpdate in
// server/routes/payments.js), so a previously-used
// order_id/payment_id/signature triple can never be resubmitted to mint
// a second, unpaid order — even a genuinely-valid old signature fails
// the claim once its Payment is no longer in the 'created' state.
// Snapshot of the address the customer confirmed AT CHECKOUT for this
// specific attempt — not necessarily their saved profile address, since
// checkout lets them edit it without touching the profile (see
// server/routes/payments.js confirm-address/create-order). Captured here,
// not just held in the request that created the Razorpay order, because
// fulfillPayment() also runs from the Razorpay webhook — a server-to-
// server call with no frontend request body to read it from. Both paths
// look this Payment document up by razorpayOrderId, so both can reach it.
const checkoutAddressSchema = new mongoose.Schema(
  {
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    houseNumber: { type: String, default: '' },
    buildingName: { type: String, default: '' },
    street: { type: String, default: '' },
    locality: { type: String, default: '' },
    landmark: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    pincode: { type: String, default: '' },
  },
  { _id: false }
);

const paymentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    razorpayOrderId: { type: String, required: true, unique: true, index: true },
    razorpayPaymentId: { type: String, default: '' },
    razorpaySignature: { type: String, default: '' },
    amount: { type: Number, required: true }, // paise
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ['created', 'paid', 'failed'], default: 'created', index: true },
    paidAt: { type: Date },
    checkoutAddress: { type: checkoutAddressSchema, default: () => ({}) },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
