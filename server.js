require('dotenv').config();

const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const mongoSanitize = require('express-mongo-sanitize');
const session = require('express-session');
const MongoStore = require('connect-mongo');

const { validateEnv, INSECURE_SESSION_SECRET } = require('./server/config/env');
const logger = require('./server/utils/logger');
const connectDB = require('./server/db');
const requireCsrfHeader = require('./server/middleware/csrf');
const { apiLimiter } = require('./server/middleware/rateLimiters');
const authRoutes = require('./server/routes/auth');
const orderRoutes = require('./server/routes/orders');
const paymentRoutes = require('./server/routes/payments');
const cartRoutes = require('./server/routes/cart');
const productRoutes = require('./server/routes/products');
const reviewRoutes = require('./server/routes/reviews');
const locationRoutes = require('./server/routes/location');
const categoryRoutes = require('./server/routes/categories');
const fitMatchRoutes = require('./server/routes/fitMatch');
const pricingRoutes = require('./server/routes/pricing');
const contactRoutes = require('./server/routes/contact');
const { refreshPricingConfig } = require('./server/services/pricingConfig');
const adminRoutes = require('./server/routes/admin');
const requireAuth = require('./server/middleware/requireAuth');
const requireAdmin = require('./server/middleware/requireAdmin');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const AUTH_DIST_DIR = path.join(__dirname, 'auth-dist');
const isProduction = process.env.NODE_ENV === 'production';

// Hostinger (and most hosts) put the app behind a reverse proxy; this is
// required for secure cookies to be recognized correctly over HTTPS.
app.set('trust proxy', 1);

// Real CSP allowlist — the plain HTML pages load Google Fonts, and
// Razorpay's checkout needs its own script/frame/API hosts. (Tailwind is
// now a compiled, same-origin stylesheet — see tailwind.*.config.js — so
// cdn.tailwindcss.com is no longer needed here.) script-src/style-src keep
// 'unsafe-inline' because every static page's interactivity lives in
// inline <script> blocks (and each page still has its own inline <style>
// block for custom, non-Tailwind CSS) — dropping it would mean
// externalizing every one of those first, a much larger migration.
// script-src-attr needs
// its own 'unsafe-inline' too — it's a separate directive from script-src
// (governs onclick="..."/onerror="..." attributes specifically) that
// Helmet defaults to 'none' when not listed explicitly, which was silently
// blocking every onclick handler on the static pages (hamburger menus,
// "Rent Now" buttons, hover swaps, image onerror fallbacks — all of it)
// with no console-visible symptom beyond a CSP violation notice. Everything
// else (object-src, frame-ancestors, base-uri, and the default host list)
// is genuinely locked down, which is the meaningful improvement over having
// no CSP at all.
//
// COOP is relaxed to same-origin-allow-popups: Helmet's default
// "same-origin" severs window.opener for any popup we open, which breaks
// Razorpay's card 3D-Secure/OTP popup (it needs window.opener to hand
// control back to the parent) — the popup renders as about:blank#blocked.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // googletagmanager.com serves gtag.js itself; the measurement hits
        // then go out to *.google-analytics.com (region-sharded, e.g.
        // region1.google-analytics.com) via fetch/beacon, with an <img>
        // pixel as the fallback when beacons are unavailable — so Analytics
        // needs an entry in script-src, connect-src AND img-src. Without
        // all three the tag loads but silently reports nothing, visible
        // only as CSP violations in the console.
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://*.razorpay.com', 'https://www.googletagmanager.com'],
        scriptSrcAttr: ["'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://img.icons8.com', 'https://lh3.googleusercontent.com', 'https://res.cloudinary.com', 'https://*.razorpay.com', 'https://*.google-analytics.com', 'https://www.googletagmanager.com'],
        connectSrc: ["'self'", 'https://*.razorpay.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'],
        frameSrc: ["'self'", 'https://*.razorpay.com'],
        mediaSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  })
);

// No ALLOWED_ORIGINS configured = no cross-origin grant at all, which is
// the correct default for this app: the frontend and API are served from
// the same origin, so nothing legitimate needs CORS. Set ALLOWED_ORIGINS
// (comma-separated) only if a separate frontend origin is ever added.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : false,
    credentials: true,
  })
);

app.use(compression());
// The verify callback stashes the exact raw bytes on req.rawBody — needed
// by the Razorpay webhook route (server/routes/payments.js) to compute its
// HMAC signature. Razorpay signs the literal bytes it sent; re-serializing
// the already-parsed req.body with JSON.stringify() can produce different
// bytes (key order, whitespace) and silently fail verification.
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
// Strips any $/. keys from req.body/query/params — defense-in-depth
// against NoSQL-injection-style payloads on top of the explicit String()
// casts routes already apply before building Mongo queries.
app.use(mongoSanitize());

app.use(
  session({
    name: 'saha.sid',
    secret: process.env.SESSION_SECRET || INSECURE_SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ mongoUrl: process.env.MONGODB_URI }),
    cookie: {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    },
  })
);

// Real backend API
app.use('/api', apiLimiter, requireCsrfHeader);
app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/products', productRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/location', locationRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/fit-match', fitMatchRoutes);
app.use('/api/pricing', pricingRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/admin', requireAuth, requireAdmin, adminRoutes);

// Cache-Control for static files. HTML entry points always revalidate (an
// admin can edit copy or ship a new page at any time and visitors must see
// it immediately); everything else under public/ (images, video, JS, CSS)
// isn't filename-hashed, so it gets a conservative hour-long cache rather
// than none at all. auth-dist's Vite output IS filename-hashed
// (index-<hash>.js), so its assets are safe to cache for a full year —
// except its own index.html, which (like the static pages) must never be
// cached since it's the SPA shell every /login, /cart, /admin, etc. route
// re-serves via sendFile below.
function noCacheForHtml(res, filePath) {
  if (filePath.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-cache');
  }
}

// Static site: only files under public/ are servable (fixes the previous
// bug where the whole project root — including server.js and package.json
// source — was downloadable).
app.use(express.static(PUBLIC_DIR, { maxAge: '1h', setHeaders: noCacheForHtml }));

// Clean URL for the Style Vault — shared product links are
// /vault?product=<id> (vault-react/src/ShareButton.jsx). It's the same
// vault.html file, so every existing /vault.html link keeps working via
// express.static above. Non-strict routing also matches /vault/, where the
// page's relative asset paths (assets/..., vault-react.bundle.js) would
// resolve under /vault/ — so that is redirected to the canonical URL,
// query string intact.
app.get('/vault', (req, res) => {
  if (req.path !== '/vault') {
    return res.redirect(301, '/vault' + req.url.slice(req.path.length));
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'vault.html'));
});

// React (Vite) app: serves the built JS/CSS bundle for the
// /login, /signup, /account, and /cart pages under its own /auth prefix so
// it never collides with the existing /assets static folder.
app.use('/auth', express.static(AUTH_DIST_DIR, { maxAge: '365d', immutable: true, setHeaders: noCacheForHtml }));
app.get(['/login', '/signup', '/account', '/account.html', '/cart', '/cart.html', '/order-confirmed', '/admin', '/admin/*'], (req, res) => {
  res.sendFile(path.join(AUTH_DIST_DIR, 'index.html'));
});

// Anything else unmatched is a real 404, not a silent homepage fallback.
app.use((req, res) => {
  res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'));
});

async function start() {
  validateEnv();
  await connectDB();
  // Admin pricing tiers/delivery groups — loaded up front so the very
  // first priced request already uses them (they also refresh on demand).
  await refreshPricingConfig({ force: true });
  app.listen(PORT, () => {
    logger.info('=========================================');
    logger.info(`Server running at http://localhost:${PORT}`);
    logger.info('=========================================');
  });
}

start().catch((err) => {
  logger.error('Failed to start server:', err);
  process.exit(1);
});
