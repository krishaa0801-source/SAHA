const express = require('express');
const nodemailer = require('nodemailer');
const { body } = require('express-validator');
const handleValidationErrors = require('../middleware/validate');
const { contactLimiter } = require('../middleware/rateLimiters');
const logger = require('../utils/logger');

const router = express.Router();

// Contact Us (public/contact.html) — each enquiry is emailed to the
// business inbox through the Hostinger mailbox's SMTP server. Every
// credential comes from the environment (hPanel > Node.js > Environment
// variables), never from code or the browser:
//   SMTP_HOST   default smtp.hostinger.com
//   SMTP_PORT   default 465 (SSL)
//   SMTP_USER   the Hostinger mailbox, e.g. hello@sahawardrobe.com
//   SMTP_PASS   that mailbox's password
//   CONTACT_TO  where enquiries go (default: SMTP_USER)
function mailConfig() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return null;
  const port = Number(process.env.SMTP_PORT) || 465;
  return {
    transport: { host: process.env.SMTP_HOST || 'smtp.hostinger.com', port, secure: port === 465, auth: { user, pass } },
    from: user,
    to: process.env.CONTACT_TO || user,
  };
}

let transporter = null;
function getTransporter(config) {
  if (!transporter) transporter = nodemailer.createTransport(config.transport);
  return transporter;
}

const contactValidators = [
  body('name').isString().trim().notEmpty().withMessage('Please tell us your name.').isLength({ max: 100 }).withMessage('Name is too long.'),
  body('email').isString().trim().isEmail().withMessage('Please enter a valid email address.').isLength({ max: 254 }),
  body('message').optional().isString().isLength({ max: 5000 }).withMessage('Message is too long (5000 characters max).'),
];

router.post('/', contactLimiter, contactValidators, handleValidationErrors, async (req, res) => {
  const config = mailConfig();
  if (!config) {
    logger.error('Contact form: SMTP_USER/SMTP_PASS are not set — enquiry could not be sent.');
    return res.status(503).json({ error: 'Our contact form is temporarily unavailable. Please email us directly.' });
  }

  // Header-safe single lines; the message body is plain text only.
  const name = String(req.body.name).trim().replace(/[\r\n]+/g, ' ');
  const email = String(req.body.email).trim();
  const message = String(req.body.message || '').trim() || '(no message)';

  try {
    await getTransporter(config).sendMail({
      from: { name: "Saha's Wardrobe Contact Form", address: config.from },
      to: config.to,
      replyTo: { name, address: email },
      subject: `New enquiry from ${name}`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}\n`,
    });
    res.json({ ok: true });
  } catch (err) {
    logger.error('Contact form: sending failed:', err.message);
    res.status(502).json({ error: 'We couldn’t send your message just now. Please try again in a moment.' });
  }
});

module.exports = router;
