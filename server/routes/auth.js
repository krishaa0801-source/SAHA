const express = require('express');
const bcrypt = require('bcryptjs');
const { body } = require('express-validator');
const User = require('../models/User');
const requireAuth = require('../middleware/requireAuth');
const handleValidationErrors = require('../middleware/validate');
const { loginLimiter, signupLimiter } = require('../middleware/rateLimiters');
// Only the pure, no-network-call helpers — format/completeness checks.
// The full Geoapify+ShipPrime verifyAddress() pipeline now runs at
// CHECKOUT only (server/routes/payments.js, client/src/components/
// CheckoutAddressStep.tsx), never from the profile — see that service
// file's header for the reasoning.
const { validateAddressFields, validatePhone, normalizeAddressInput } = require('../services/addressVerification');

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

const updateProfileValidators = [
  body('fname').trim().notEmpty().withMessage('First name is required.').isLength({ max: 100 }),
  body('lname').optional({ checkFalsy: true }).trim().isLength({ max: 100 }),
  body('phone').optional({ checkFalsy: true }).trim().isLength({ max: 20 }),
  body('address').optional().isObject().withMessage('Invalid address format.'),
];

// The Profile page's "Save Changes". This only checks that a submitted
// address is well-formed and complete (required fields present, 6-digit
// pincode, 10-digit phone) — it does NOT call Geoapify or ShipPrime. That
// full validation now happens once, at checkout, against the address that
// will actually be used for a specific order — see
// server/routes/payments.js checkCheckoutAddress and
// client/src/components/ConfirmOrderModal.tsx. Saving an address here
// is therefore not a guarantee it's deliverable, only that it's complete
// and plausibly formatted; checkout is what actually confirms it.
router.put('/me', requireAuth, updateProfileValidators, handleValidationErrors, async (req, res) => {
  try {
    const { fname, lname, phone, address } = req.body || {};
    const addressProvided = address && Object.values(address).some((v) => String(v || '').trim());

    const update = { fname, lname };
    if (!addressProvided) {
      const user = await User.findByIdAndUpdate(req.session.userId, update, { new: true, runValidators: true });
      if (!user) return res.status(401).json({ error: 'Not authenticated' });
      return res.json({ user: toPublicUser(user) });
    }

    const normalized = normalizeAddressInput(address);
    const fieldErrors = validateAddressFields(normalized);
    const { error: phoneError, normalized: normalizedPhone } = validatePhone(phone);
    if (phoneError) fieldErrors.phone = phoneError;
    if (Object.keys(fieldErrors).length) {
      return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: fieldErrors });
    }

    update.phone = normalizedPhone;
    update.address = normalized;

    const user = await User.findByIdAndUpdate(req.session.userId, update, { new: true, runValidators: true });
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    res.json({ user: toPublicUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Could not save your profile. Please try again.' });
  }
});

module.exports = router;
