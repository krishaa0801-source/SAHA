const express = require('express');
const bcrypt = require('bcryptjs');
const { body } = require('express-validator');
const User = require('../models/User');
const requireAuth = require('../middleware/requireAuth');
const handleValidationErrors = require('../middleware/validate');
const { loginLimiter, signupLimiter, locationLimiter } = require('../middleware/rateLimiters');
const { verifyAddress, normalizeAddressInput } = require('../services/addressVerification');

const router = express.Router();

function toPublicUser(user) {
  return {
    fname: user.fname,
    lname: user.lname,
    email: user.email,
    phone: user.phone,
    address: {
      houseNumber: user.address?.houseNumber || '',
      buildingName: user.address?.buildingName || '',
      street: user.address?.street || '',
      locality: user.address?.locality || '',
      landmark: user.address?.landmark || '',
      city: user.address?.city || '',
      state: user.address?.state || '',
      pincode: user.address?.pincode || '',
    },
    addressVerified: Boolean(user.addressVerified),
    role: user.role,
  };
}

const signupValidators = [
  body('fullName').trim().notEmpty().withMessage('Full name is required.').isLength({ max: 100 }),
  body('email').trim().isEmail().withMessage('Enter a valid email address.'),
  body('phone').optional({ checkFalsy: true }).trim().isLength({ max: 20 }).withMessage('Phone number is too long.'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters.'),
];

router.post('/signup', signupLimiter, signupValidators, handleValidationErrors, async (req, res) => {
  try {
    const { fullName, email, phone, password } = req.body || {};
    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    const [fname, ...rest] = String(fullName).trim().split(/\s+/);
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      fname,
      lname: rest.join(' '),
      email: normalizedEmail,
      phone: phone ? String(phone).trim() : '',
      passwordHash,
    });
    req.session.userId = user._id.toString();
    res.status(201).json({ user: toPublicUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Could not create your account. Please try again.' });
  }
});

const loginValidators = [
  body('email').trim().isEmail().withMessage('Enter a valid email address.'),
  body('password').notEmpty().withMessage('Password is required.'),
];

router.post('/login', loginLimiter, loginValidators, handleValidationErrors, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }
    req.session.userId = user._id.toString();
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

router.post('/logout', (req, res) => {
  if (!req.session) return res.json({ ok: true });
  req.session.destroy(() => {
    res.clearCookie('saha.sid');
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  res.json({ user: toPublicUser(user) });
});

// Standalone check for the Profile page's "VERIFY ADDRESS" button — runs
// the full Geoapify + ShipPrime pipeline (services/addressVerification.js)
// WITHOUT saving anything. This is purely advisory for the UI; PUT /me
// below re-runs the exact same check server-side before it ever actually
// saves — a client that skipped this endpoint (or lied about its result)
// gains nothing.
router.post('/verify-address', requireAuth, locationLimiter, async (req, res) => {
  try {
    const result = await verifyAddress(req.body?.address, req.body?.phone);
    if (!result.ok) {
      if (result.stage === 'fields') {
        return res.status(400).json({ verified: false, fields: result.fields });
      }
      const status = result.reason === 'unavailable' ? 503 : result.reason === 'not-serviceable' ? 409 : 400;
      return res.status(status).json({ verified: false, stage: result.stage, reason: result.reason, error: result.message });
    }
    res.json({ verified: true, city: result.city, state: result.state });
  } catch (err) {
    res.status(500).json({ verified: false, error: 'Could not verify this address right now. Please try again.' });
  }
});

const updateProfileValidators = [
  body('fname').trim().notEmpty().withMessage('First name is required.').isLength({ max: 100 }),
  body('lname').optional({ checkFalsy: true }).trim().isLength({ max: 100 }),
  // phone/address themselves are validated inside verifyAddress() below
  // (format rules there mirror ShipPrime's real address requirements) —
  // this layer only guards against wildly malformed request shapes.
  body('phone').optional({ checkFalsy: true }).trim().isLength({ max: 20 }),
  body('address').optional().isObject().withMessage('Invalid address format.'),
];

// The Profile page's single "Save Changes" button. Address is mandatory
// and re-verified here regardless of whatever the client claims it
// already checked — see services/addressVerification.js's file header
// for why a client-sent "verified" flag is never trusted. A profile
// update WITHOUT any address fields (e.g. editing just fname) is not
// possible from the current single-form UI, but is intentionally still
// supported by this endpoint for any other future caller — address
// verification only runs when address data is actually present in the
// request.
router.put('/me', requireAuth, updateProfileValidators, handleValidationErrors, async (req, res) => {
  try {
    const { fname, lname, phone, address } = req.body || {};
    const addressProvided = address && Object.values(address).some((v) => String(v || '').trim());

    const update = { fname, lname };
    if (!addressProvided) {
      // Explicit no-op on address/phone/verification state — never wipe
      // an already-verified address just because this particular save
      // didn't include one.
      const user = await User.findByIdAndUpdate(req.session.userId, update, { new: true, runValidators: true });
      if (!user) return res.status(401).json({ error: 'Not authenticated' });
      return res.json({ user: toPublicUser(user) });
    }

    const result = await verifyAddress(address, phone);
    if (!result.ok) {
      if (result.stage === 'fields') {
        return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: result.fields });
      }
      const status = result.reason === 'unavailable' ? 503 : result.reason === 'not-serviceable' ? 409 : 400;
      return res.status(status).json({ error: result.message });
    }

    update.phone = result.phone;
    update.address = normalizeAddressInput(address);
    update.addressVerified = true;
    update.addressVerifiedAt = new Date();

    const user = await User.findByIdAndUpdate(req.session.userId, update, { new: true, runValidators: true });
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Could not save your profile. Please try again.' });
  }
});

module.exports = router;
