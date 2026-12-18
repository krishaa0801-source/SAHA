# Saha's Wardrobe — Presentation Source Pack

> **Instructions for the AI building the deck.** Build a ~31-slide academic project presentation for the website below, following the same structure and style as the attached reference deck (NourishLoop): a title slide, an outline, problem → solution → aims → architecture → methodology, then "Existing JavaScript Implementation", "Classes and Objects", "JavaScript Web APIs", "Web Forms Using JavaScript", "Integration", "Source Verification", "Testing", "Conclusion & Future Scope", "References".
>
> Rules the reference deck follows, which you must keep:
> - Every code slide shows a **short real excerpt** with its **source file and line numbers** (all given below; do not invent any).
> - Tag every slide/claim as **IMPLEMENTED IN SAHA'S WARDROBE**, **DEMONSTRATION EXAMPLE** (concept shown with a teaching snippet because the site doesn't use it), or **NOT IN WEBSITE SOURCE**. The tags for each topic are given below — use them exactly.
> - Use numbered callouts (1, 2, 3) under each code box explaining what it does.
> - Where a screenshot is listed, leave a clearly labelled placeholder ("Screenshot: …") — the presenter will insert real screenshots.
> - Brand colours of the site (for accents): deep aubergine `#3D1A3A`, plum `#5A2A56`, gold `#C9A36B`, light gold `#FDD397`, cream `#EFE0CD`.
> - Line numbers refer to the repository state on 19 Oct 2026.

---

## 0. Title slide

- **Project title:** Saha's Wardrobe — Designer Clothing Rental Platform
- **Subtitle:** Rent-instead-of-buy fashion through JavaScript web technologies
- **Tagline (from the site):** "More iconic the outfit, less you wear it" · "Borrow, glow, return, repeat"
- **Live website:** https://sahawardrobe.com
- **Placeholders for the presenter to fill in:** College / Department, Project Guide, Team members and roll numbers.
- **Screenshot:** Landing page (`public/index.html`) hero section.

## 1. Outline (8 sections, same as the reference deck)

01 Introduction and Problem Statement · 02 Aim and Objectives · 03 Architecture and Methodology · 04 Existing JavaScript Implementation · 05 Classes and Objects · 06 JavaScript Web APIs · 07 Web Forms Using JavaScript · 08 Testing, Conclusion and References

---

## 2. Introduction and Problem Statement

Four problem cards (wording based on the site's own homepage copy in `public/index.html`, "The Wardrobe Math" section):

1. **Outfits are worn once** — event outfits are bought, worn once, and then "die in your closet".
2. **Buying is expensive up front** — designer pieces cost a lot for a single occasion.
3. **Wardrobes get cluttered** — one-time purchases fill space and add to fashion waste.
4. **Renting needs trust and logistics** — a renter must know the right size, whether the piece is free on their dates, what it costs, the deposit, and whether it can be delivered to their PIN code.

Caption: the homepage answers this with "Why buy new outfits for every event, when you can rent & slay?" and the 3-step cycle **01 Browse the Vault → 02 Rent & Slay → 03 Return & Repeat** (`public/index.html`, "The Cycle" section).

**Screenshot:** the "Borrow, glow, return, repeat" 3-step section of the homepage.

## 3. Proposed Solution (IMPLEMENTED IN SAHA'S WARDROBE)

Four numbered steps:

1. **Browse the Style Vault** — garments hang on virtual clothing rods grouped by collection; filter by size, collection, availability and search (`public/vault.html`).
2. **Open a product** — the side panel shows sizes, the rental price tiers, the refundable deposit, the Fit Match size advice, a delivery-PIN check and a per-size availability calendar.
3. **Pick dates and add to cart** — the calendar only allows dates on which a physical unit of that size is free; the cart applies tier pricing and coupons (React cart page).
4. **Checkout and pay** — the customer confirms a delivery address (verified server-side), pays with Razorpay, the booking is reserved on a specific physical unit, and a ShipPrime shipment is created.

Callout annotations for a vault screenshot: ① search bar ② one hanging garment per product on a rod ③ size dots + Fit Match result ④ availability calendar + "Rent Now".

**Screenshot:** product side panel in the Style Vault.

## 4. Application Walkthrough — Website Pages (grid of 6 screenshots)

| Page | File |
|---|---|
| Landing page | `public/index.html` |
| Style Vault (catalogue on rods) | `public/vault.html` |
| Product side panel + calendar | `public/vault.html` (`openSidebar()`) |
| Saha Fit Match (measurement form) | `public/fit-match.html` |
| Login / Sign-up (React) | `client/src/pages/LoginPage.tsx`, `SignupPage.tsx` |
| Cart + checkout address confirmation | `client/src/pages/CartPage.tsx`, `client/src/components/ConfirmOrderModal.tsx` |
| (optional) Admin panel — products, units, orders, coupons, reviews | `client/src/pages/admin/*` |

Also: Contact (`public/contact.html`), Policy (`public/policy.html`), My Account (`client/src/pages/AccountPage.tsx`).

## 5. Aim, Objectives and Key Features

**Aim:** To develop a user-friendly web platform that lets customers rent designer outfits instead of buying them, showing real per-size availability, transparent tiered pricing, size guidance and delivery checks, with secure online payment.

| Objective | Detail | Status |
|---|---|---|
| Live catalogue | Products and collections loaded from MongoDB via the API | IMPLEMENTED |
| Per-size availability calendar | Dates blocked per physical unit; booked ranges cannot be selected | IMPLEMENTED |
| Transparent pricing | Flat fee × tier (1–2 days ×1, 3–7 days ×1.3, 8+ days ×1.5) + refundable deposit, coupons | IMPLEMENTED |
| Secure checkout | Server-priced Razorpay order, HMAC signature verification, webhook fallback | IMPLEMENTED |
| Delivery check | PIN geocoding (Geoapify) + courier estimate (ShipPrime) + buffer days on the calendar | IMPLEMENTED |
| Size guidance (Saha Fit Match) | BRD-based fit engine: bust/waist/hips ranges per size, weighted deviation, length ratio | IMPLEMENTED (code + tests); product fit data still to be entered by admin |
| Admin panel | Products, physical units, rod order, orders, deposits, coupons, reviews | IMPLEMENTED |
| Responsive interface | Tailwind CSS + media queries; mobile bottom navigation | IMPLEMENTED |

---

## 6. Technology Stack and Architecture (IMPLEMENTED)

Five stack cards:

- **Frontend (static pages):** HTML · Tailwind CSS (compiled) · vanilla JavaScript — `public/*.html`
- **Frontend (app pages):** React 18 + TypeScript + Vite + React Router 6 — `client/` (login, sign-up, account, cart, checkout, admin). Plus a small React bundle built with esbuild for the vault's image viewer/share button — `vault-react/`
- **Backend:** Node.js · Express 4 — `server.js`, REST routes under `/api`
- **Database:** MongoDB Atlas · Mongoose 8 — 16 models (User, Product, InventoryUnit, Booking, BookedDate, Cart, Order, Payment, Coupon, Review, Category, RodAssignment, FitMatchProfile, ShippingSettings, PinLocationCache, ShipPrimeEddCache) in `server/models/`
- **Supporting services:** Razorpay (payments) · Cloudinary + sharp + multer (images) · Geoapify (PIN geocoding) · ShipPrime (courier estimate + shipment) · express-session + connect-mongo + bcryptjs (login) · helmet, express-rate-limit, express-mongo-sanitize (security)
- **Hosting:** Hostinger Node.js hosting; deployed as an uploaded archive that runs `npm run build` then `node server.js`.

Request-flow diagram (draw as boxes and arrows):

```
User (browser)
  → Frontend pages (public/*.html, React SPA at /cart, /account, /admin…)
  → fetch() → Express API (/api/…)  ── CSRF header check, rate limits, session
        → MongoDB Atlas (Mongoose models)
        → Razorpay (create order / verify signature)
        → Cloudinary (product images)
        → Geoapify / ShipPrime (delivery checks, shipments)
```
Note: authentication is **server sessions** (cookie `saha.sid`, stored in MongoDB), not Firebase.

Source: `package.json`, `client/package.json`, `server.js` lines 64 (helmet CSP), 117 (mongoSanitize), 120 (session), 136–146 (API route mounting).

## 7. Development Methodology (6 stages with repo locations)

| # | Stage | What was done | Where in the repository |
|---|---|---|---|
| 1 | Requirement analysis | What a renter must see: sizes, dates, price tiers, deposit, delivery, fit | `docs/*.md` feasibility audits |
| 2 | Data modelling | Products, sizes, physical units, bookings as JS objects + Mongoose schemas | `server/models/` |
| 3 | UI development | Static pages + React SPA styled with Tailwind | `public/`, `client/src/pages/` |
| 4 | JavaScript implementation | Vault rendering, calendar, cart, Fit Match, checkout | `public/vault.html`, `client/src/`, `server/services/` |
| 5 | Integration | fetch() to Express; Razorpay, Cloudinary, Geoapify, ShipPrime | `server/routes/`, `server/services/` |
| 6 | Testing & deployment | Node test runner tests, headless-browser checks, Hostinger deploy | `tests/fitMatch/`, `package.json` scripts |

---

## 8. JavaScript Data Model: Arrays and Objects (IMPLEMENTED)

Excerpt 1 — an **array of objects** for pricing tiers (`server/services/pricing.js` lines 25–29), mirrored for display in `public/vault.html` line 1196 (`PRICING_TIERS`):
```js
const RENTAL_PRICING_TIERS = [
  { min: 1, max: 2, multiplier: 1, label: '1–2 Days' },
  { min: 3, max: 7, multiplier: 1.3, label: '3–7 Days' },
  { min: 8, max: Infinity, multiplier: 1.5, label: '8+ Days' },
];
```
Excerpt 2 — the product **object** the vault builds for each garment (`public/vault.html`, `toVaultItem()`, lines ~838–852):
```js
price: p.price,
securityDeposit: p.securityDeposit || 0,
sizes: p.sizes.filter((s) => s.available).map((s) => s.size),
avail: p.status === 'available' ? 'now' : 'unavailable',
```
Excerpt 3 — the Mongoose blueprint (`server/models/Product.js`): `name`, `price`, `securityDeposit`, `sizes: [{ size, quantity, fit }]`, `image`, `galleryImages`, `status`.

Callouts: ① an array (`ITEMS`, `RENTAL_PRICING_TIERS`) stores many records ② an object groups the facts about one garment ③ the fields map onto the product card: name, price, deposit, sizes, availability.
Map each property to the product panel screenshot (title, ₹ price, deposit, size dots).

## 9. Dynamic Rendering: map(), filter(), forEach() (IMPLEMENTED)

`public/vault.html`:
- `itemsOnRod()` lines 878–887 — chain of `.map()` → `.filter(Boolean)` → `.sort()` → `.map()` to put each garment on its rod in order.
- `renderVault()` lines 889–890 — `CATEGORIES.forEach((cat) => { … document.createElement('section') … })` builds one rod section per collection.
- `loadCatalog()` lines 856–871 — `Promise.all([fetch('/api/categories'), fetch('/api/products?sort=rod')])` then `.map((p) => toVaultItem(p, …))`.

```js
function renderVault() {
  CATEGORIES.forEach((cat) => {
    const colItems = itemsOnRod(cat.slug);
    if (!colItems.length) return;
    const sec = document.createElement('section');
    sec.className = 'rod-section';
    sec.innerHTML = `<header class="rod-head"><h2>${escapeHtml(cat.name)}</h2></header>…`;
```
Flow diagram: `ITEMS [ ]` → `map()/filter()/forEach()` → garments on rods (`#vault`).
Callouts: ① select/create containers ② loop runs once per collection/garment ③ append so any number of products appear without hand-written markup.

## 10. Conditional Statements (IMPLEMENTED)

Use the **Saha Fit Match** decision chain (`server/services/fitMatch/engine.js`, `evaluateBodyFit()` lines 94–141; rule chain at lines 127–139):
```js
if (tight.filter((m) => m.deviation > 1).length >= 2) {
  overall = 'NOT_RECOMMENDED';            // Rule A
} else if (metrics.every((m) => m.status === 'PERFECT')) {
  overall = 'PERFECT_FIT';                // Rule B
} else if (maxTightDeviation > 0) {       // Rule C
  if (maxTightDeviation <= 0.5) overall = 'GOOD_FIT';
  else if (maxTightDeviation <= 1) overall = 'SLIGHT_FIT_ISSUE';
  else if (maxTightDeviation < 2) overall = 'FIT_RISK';
  else overall = 'NOT_RECOMMENDED';
} else {                                  // Rule D – loose only
  overall = maxLooseDeviation <= 2 ? 'GOOD_FIT_MAY_BE_ALTERABLE'
                                   : 'LOOSE_ALTERATION_MAY_BE_REQUIRED';
}
```
And the metric rule (`engine.js` lines 47–50): inside range → PERFECT; below → LOOSE (min − user); above → TIGHT (user − max).

Second example — calendar date picking (`public/vault.html`, `RentalCalendar.pickDate()` lines 1517–1526): `if (this.start && !this.end && t > this.start) { …check range is free… } else { this.start = t; … 'Now pick a return date.' }`.

Callouts: ① the order of the else-if chain matters (Rule A first so two big tight areas can't be called "Fit Risk") ② boundaries 0.5″, 1″, 2″ are exact ③ the server, not the browser, makes this decision.

## 11. (replaces the reference's "Original Prototype" slide) Weighted Deviation & Size Recommendation (IMPLEMENTED)

- Weighted deviation: `bust × 0.35 + waist × 0.30 + hips × 0.35` — `engine.js` line 119 uses `reduce()`:
  `metrics.reduce((sum, m) => sum + m.deviation * m.weight, 0)`
- Size ranking: `rankSizes()` `engine.js` line 181 — `.filter()` out unusable sizes, `.sort()` by result then weighted deviation, `.map()` to size names.
- Dress length: `Length_Ratio = shoulder-to-hem ÷ customer's shoulder-to-floor height`, classified into Super Mini / Mini / Knee / Midi / Maxi bands (`server/services/fitMatch/length.js`).
- Customer-facing result example (from the real engine): "Size L — Good Fit · Bust: Perfect · Waist: Slightly snug — 0.4 in above this size's maximum · Hips: Perfect · Length: Suitable for your height."

**Screenshot:** the "Size & Fit" box in the vault product panel.

---

## 12. Classes and Objects — concept (IMPLEMENTED IN SAHA'S WARDROBE)

Unlike the reference project, this site **does** use ES6 classes. Three cards: CLASS (blueprint) → OBJECT (instance) → what the user sees.
- Class: `class RentalCalendar { constructor(host, item) {…} … }` — `public/vault.html` line 1419.
- Object: `const cal = new RentalCalendar(document.getElementById('cal'), it);` — `public/vault.html` line 1328 (one calendar object per opened product).
- Displayed: the month grid, blocked dates, selected range and live price.
Blueprint role on the server: Mongoose models, e.g. `Product.create({...})` in `server/routes/admin/products.js`.

## 13. Object Definition and Object Properties (IMPLEMENTED)

Object literal **with methods** — the guest cart (`public/vault.html` lines 1097–1110):
```js
const CartStore = {
  KEY: 'sahas_cart',
  getAll() { try { return JSON.parse(localStorage.getItem(this.KEY)) || [] } catch (e) { return [] } },
  save(list) { localStorage.setItem(this.KEY, JSON.stringify(list)) },
  hasItem(itemId) { return this.getAll().some(e => e.itemId === itemId) },
  removeByItemId(itemId) { this.save(this.getAll().filter(e => e.itemId !== itemId)) }
};
```
Also `VaultAPI` object (line 1567) groups the availability/booking API calls as methods.
Callouts: key / value / access (`CartStore.KEY`, `this.KEY`), `this` inside an object method, dot vs bracket notation (show a 2-line demo: `item.price` and `item['price']`).

## 14. Class Syntax and Object Methods (IMPLEMENTED)

`public/vault.html` `class RentalCalendar` (line 1419):
```js
class RentalCalendar {
  constructor(host, item) {
    this.host = host; this.item = item;
    const now = new Date();
    this.year = now.getFullYear(); this.month = now.getMonth();
    this.start = null; this.end = null;
    …
  }
  setSize(size) {…}            // line 1444
  setDeliveryBuffer(days) {…}  // line 1454
  async render() {…}           // line 1459
  async pickDate(t) {…}        // line 1517
  updatePrice() {…}            // line 1528
}
const cal = new RentalCalendar(document.getElementById('cal'), it); // line 1328
```
Diagram: `class RentalCalendar` --new--> `cal` object {host, item, year, month, start, end} --call method--> `cal.setSize('M')` re-renders availability for size M.
Callouts: ① constructor sets each object's own state ② `this` = the calendar being created ③ methods use that object's data (e.g. `updatePrice()` computes days × tier).

## 15. Class Inheritance (IMPLEMENTED) and Static Methods (DEMONSTRATION EXAMPLE)

Inheritance — custom error classes **extend the built-in `Error`** and call `super()`:
`client/src/lib/auth.ts` lines 50–58:
```js
export class AuthApiError extends Error {
  constructor(message, fields, status) {
    super(message);          // runs Error's constructor
    this.fields = fields;    // per-field validation messages
    this.status = status;    // HTTP status code
  }
}
```
Same pattern: `CheckoutApiError` (`client/src/lib/payments.ts` line 11), `AdminApiError` (`client/src/lib/admin/products.ts` line 113 and 4 other admin files), and on the server `RodOrderConflictError extends Error` (`server/services/rodOrder.js` line 29), which the route checks with `instanceof` to return HTTP 409.
Diagram: `Error` ← extends ← `AuthApiError`, `CheckoutApiError`, `AdminApiError`, `RodOrderConflictError`.

Static methods — **NOT IN WEBSITE SOURCE** (no `static` keyword found). Show a demonstration:
```js
class Pricing {
  static tierFor(days) { return days <= 2 ? 1 : days <= 7 ? 1.3 : 1.5; }
}
Pricing.tierFor(5); // 1.3
```
Note for the slide: the real code uses a plain function `getPricingTier(days)` (`server/services/pricing.js` line 31) for this.

## 16. Object Display in the UI (IMPLEMENTED)

`public/vault.html` `openSidebar()` lines 1205–1254 builds the product panel with a **template literal**:
```js
inner.innerHTML = `
  <div class="detail-brand">${escapeHtml(it.brand)}</div>
  <h2 class="detail-name">${escapeHtml(it.name)}</h2>
  <div class="sizes">${['XS','S','M','L','XL','XXL'].map(s => it.sizes.includes(s)
      ? `<button class="size-dot" data-size="${s}">${s}</button>`
      : `<span class="size-dot" aria-disabled="true">${s}</span>`).join('')}</div>
  …₹${it.price.toLocaleString('en-IN')}…`;
```
Safety note (real, not future work): user/admin text is passed through `escapeHtml()` (`public/vault.html` line 803) before being inserted, and the calendar writes prices with `textContent` (`updatePrice()`, lines 1533–1539).
Callouts: ① `${…}` inserts object properties ② `.map().join('')` turns an array into HTML ③ `escapeHtml` / `textContent` prevent HTML injection.

---

## 17. Understanding How APIs Work (CONCEPT)

Left: **Browser APIs** used — Web Storage (`localStorage` / `sessionStorage`) ✓ · Web Share + Clipboard ✓ · IntersectionObserver ✓ · URLSearchParams ✓ · History API (indirect, via React Router) · Geolocation ✗.
Right: **HTTP APIs** — `fetch()` → Express route → MongoDB → status code + JSON.

Endpoint table (all under `/api`, from `server/routes/`):

| Method | Endpoint | Purpose | File:line |
|---|---|---|---|
| POST | /api/auth/signup | Create account (session login) | auth.js:44 |
| POST | /api/auth/login | Log in | auth.js:73 |
| GET / PUT | /api/auth/me | Read / update own profile | auth.js:100, 122 |
| GET | /api/products | Catalogue list | products.js:65 |
| GET | /api/products/:id/availability | Free dates for one size | products.js:140 |
| GET / POST | /api/cart, /api/cart/items | Read cart / add item | cart.js:77, 89 |
| GET | /api/location/delivery-buffer | PIN → delivery estimate | location.js:41 |
| POST | /api/payments/create-order | Server-priced Razorpay order | payments.js:119 |
| POST | /api/payments/verify-payment | Verify Razorpay signature, book units | payments.js:401 |
| GET / PUT | /api/fit-match | Read / save measurements | fitMatch.js:36, 49 |
| GET | /api/fit-match/products/:productId | Fit evaluation for one product | fitMatch.js:85 |
| (admin) | /api/admin/products, /units, /orders, /coupons, /reviews, /categories | Admin CRUD | server/routes/admin/* |

"Do not confuse them" box: the History API manages browser history entries and never contacts the server; `fetch()` is the HTTP API.

## 18. JavaScript Validation (IMPLEMENTED for attributes + custom JS; Constraint Validation API methods = DEMONSTRATION)

Real code in the site:
- HTML validation attributes: `public/fit-match.html` lines 200–220 — `<input type="number" required step="0.1" min="0">`; admin price/deposit `type="number" min={0}` (`ProductFormPage.tsx` lines 205, 223).
- Custom JavaScript validation (React sign-up), `client/src/pages/SignupPage.tsx` lines 35–48:
```js
if (!email.trim()) next.email = 'Email is required.';
else if (!isValidEmail(email)) next.email = 'Enter a valid email address.';
if (!password) next.password = 'Password is required.';
else if (password.length < 6) next.password = 'Use at least 6 characters.';
if (confirmPassword !== password) next.confirmPassword = 'Passwords do not match.';
```
  using regex helpers in `client/src/lib/validators.ts` lines 1–7 (`isValidEmail`, `isValidPhone`).
- Server-side validation (never trusts the browser): `express-validator` in `server/routes/auth.js` lines 37–42; Fit Match measurement validation in `server/services/fitMatch/measurements.js` (rejects zero, negative, non-numeric and unrealistic values).

Demonstration box (NOT IN WEBSITE SOURCE — `checkValidity()` / `reportValidity()` are not used; the site shows its own inline error messages instead):
```js
if (!form.checkValidity()) { e.preventDefault(); form.reportValidity(); }
```
**Screenshot:** sign-up form showing a red inline error (e.g. "Passwords do not match.").

## 19. Web History API (DEMONSTRATION EXAMPLE, with an indirect real use)

Facts:
- No direct `history.pushState` / `replaceState` / `popstate` calls exist in the source.
- The React app uses **React Router's `BrowserRouter`** (`client/src/main.tsx` lines 3–11) and `useNavigate()` (e.g. `ProductFormPage.tsx` line 35), which use the History API internally to change pages (`/cart` → `/account`) without reloading.
- Deep links use the URL: `new URLSearchParams(location.search).get('product')` opens a product panel directly from a shared link (`public/vault.html` line 1620).
Show the standard demonstration code (`pushState`, `replaceState`, `popstate`, `back()`) with a "Possible use: keep vault filters in the URL" note.

## 20. Web Storage and Web Share APIs (IMPLEMENTED — replaces the reference's Geolocation slide)

**Geolocation API: NOT IN WEBSITE SOURCE** — delivery location is checked by **PIN code** instead (customer types a 6-digit PIN; the server geocodes it with Geoapify and asks ShipPrime for a delivery estimate: `server/routes/location.js` line 41, `server/services/geocoding.js`, `server/services/shipprime.js`).

Implemented browser APIs to show instead:
- **localStorage** — guest cart and login flag: `CartStore` (`public/vault.html` lines 1097–1110), `client/src/lib/auth.ts` line 70 `localStorage.setItem('sahas_auth', …)`.
- **sessionStorage** — Fit Match cache that clears when the tab closes: `public/assets/fitmatch-client.js` lines 27–45.
- **Web Share + Clipboard** — share button: `public/fit-match.html` lines 315–318:
```js
if (navigator.share) {
  navigator.share({ title: "Saha's Shared Wardrobe", url }).catch(() => {});
} else if (navigator.clipboard) {
  navigator.clipboard.writeText(url).then(confirmCopied);
}
```
- **IntersectionObserver** — garments fade in as you scroll: `public/vault.html` line 1058.

---

## 21. Web Forms Using JavaScript (IMPLEMENTED)

Use the **Saha Fit Match form** (`public/fit-match.html` line 187, `<form id="fit-match-form" onsubmit="saveMeasurements(event)" novalidate>`):
```js
async function saveMeasurements(e) {
  e.preventDefault();
  const payload = { unit: currentUnit, preferredFit: document.getElementById('preferredFit').value };
  FIELDS.forEach((id) => { payload[id] = document.getElementById(id).value.trim(); });
  const profile = await FitMatchClient.saveProfile(payload);   // PUT /api/fit-match
  …
}
```
Callouts on a screenshot of the form: ① unit switch (inches / cm) ② height + shoulder height ③ bust / waist / hips number inputs ④ preferred-fit `<select>` ⑤ "Save My Measurements" submit button.
Numbered explanation rows: HTML form → DOM access (`getElementById`) → controls → event handling (`onsubmit` + `preventDefault()`) → collecting input (`.value`).

## 22. Form Elements (mostly IMPLEMENTED)

| # | Element | Purpose | In Saha's Wardrobe? (evidence) |
|---|---|---|---|
| 1 | Text `type="text"` | name, address lines | Yes — sign-up, checkout address (`ConfirmOrderModal.tsx`) |
| 2 | Password | hides characters | Yes — `PasswordInput.tsx` used in `LoginPage.tsx:98`, `SignupPage.tsx:126,137` |
| 3 | Email | email with format check | Yes — `SignupPage.tsx:108`, `LoginPage.tsx:91`, `contact.html:247` |
| 4 | Number | measurements, price, quantity | Yes — `fit-match.html:200–220`, `SizeQuantityEditor.tsx:43` |
| 5 | Checkbox | on/off choices | Yes — terms agreement `Checkbox.tsx:16`, sizes offered `SizeQuantityEditor.tsx:39`, rods `ProductFormPage.tsx:276` |
| 6 | Radio `type="radio"` | one of many | **No** — the inches/cm switch uses two buttons with `role="radio"` instead |
| 7 | Select | dropdown | Yes — preferred fit `fit-match.html:225`, category `ProductFormPage.tsx:168` |
| 8 | Textarea | multi-line text | Yes — product description `ProductFormPage.tsx:251`, contact message `contact.html:453` |
| 9 | File | image upload | Yes — `HangerImageUploader.tsx:85`, `GalleryUploader.tsx:113` |
| 10 | Date picker | rental / coupon dates | Yes — flatpickr in `DateRangePicker.tsx`; `type="date"` in `CouponFormModal.tsx:196` |

## 23. Form Objects — FormData (IMPLEMENTED for building; FormData.get() = DEMONSTRATION)

Real use — the admin product form sends images + fields as **multipart FormData** (`client/src/lib/admin/products.ts` lines ~160–185, `buildProductFormData()`):
```js
const fd = new FormData();
fd.append('name', fields.name);
fd.append('price', String(fields.price));
fd.append('sizes', JSON.stringify(fields.sizes));
if (hangerFile) fd.append('hangerImage', hangerFile);   // a File object
```
Server side: `multer` reads it (`server/middleware/upload.js`), `sharp` resizes, Cloudinary stores.
Also `new FormData()` in `client/src/lib/admin/reviews.ts` line 90.
Demonstration box: `formData.get('name')` reads one field — not used in the source (values are read from React state / `.value`).
"≠" box: `FormData.get()` reads a value in the browser; HTTP GET asks a server for data.

## 24. HTTP GET and POST (IMPLEMENTED)

GET — `public/vault.html` lines 856–864:
```js
const [categoriesRes, productsRes] = await Promise.all([
  fetch('/api/categories'),
  fetch('/api/products?sort=rod'),
]);
const productsData = productsRes.ok ? await productsRes.json() : { products: [] };
```
POST — `client/src/lib/auth.ts` lines 111–117:
```js
const res = await fetch('/api/auth/signup', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
  credentials: 'include',
  body: JSON.stringify(input),
});
```
Also PUT (`/api/fit-match`, `/api/auth/me`), PATCH (`/api/cart/items/:cartId`), DELETE (`/api/cart/items/:cartId`).
Callouts: ① GET has no body ② POST sends JSON in the body ③ the `X-Requested-With` header is the site's CSRF protection — the server rejects state-changing requests without it (`server/middleware/csrf.js`) ④ server answers with status + JSON (201 Created on sign-up, 409 if the email exists).

## 25. Case Study: Registration Form (IMPLEMENTED)

Pipeline boxes: **Validate** (React, `SignupPage.tsx` 35–48) → **Collect** (React state) → **POST /api/auth/signup** (`auth.ts` 111–124) → **Server validates & hashes** (`server/routes/auth.js` 37–42 express-validator, line 53 `bcrypt.hash(password, 10)`) → **Session + feedback** (`req.session.userId = …`, 201 response; success tick, then redirect to home, `SignupPage.tsx` 60–68).

Server excerpt (`server/routes/auth.js` lines 44–62):
```js
router.post('/signup', signupLimiter, signupValidators, handleValidationErrors, async (req, res) => {
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) return res.status(409).json({ error: 'An account with this email already exists.' });
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({ fname, lname, email: normalizedEmail, phone, passwordHash });
  req.session.userId = user._id.toString();
  res.status(201).json({ user: toPublicUser(user) });
});
```
**Screenshot:** sign-up page.

---

## 26. Integration of JavaScript Concepts (one rental, end to end)

1 Browse — `renderVault()` map/forEach → rods — IMPLEMENTED
2 Object display — `openSidebar()` template literals — IMPLEMENTED
3 Class — `new RentalCalendar()` → pick dates — IMPLEMENTED
4 Conditionals — Fit Match rules / date checks — IMPLEMENTED
5 Storage — `CartStore` in localStorage → synced to `/api/cart` — IMPLEMENTED
6 Form + validation — checkout address form, server verification — IMPLEMENTED
7 HTTP — `fetch()` → Express → Razorpay → MongoDB booking — IMPLEMENTED
"Reading the chart" note: FormData.get(), static methods, checkValidity(), direct History API calls, radio inputs and Geolocation are shown as demonstrations only.

## 27. Source Verification: What the Website Code Contains

Present in source (evidence file:line):

| Concept | Evidence |
|---|---|
| Arrays and objects | pricing.js:25 · vault.html:1196, 1097 |
| map / filter / forEach / reduce | vault.html:849, 878–887, 889 · engine.js:119 |
| if / else-if chains | engine.js:127–139 · vault.html:1517–1526 · SignupPage.tsx:35–48 |
| Template literals → DOM | vault.html:1205–1254 |
| ES6 class + methods | vault.html:1419 (RentalCalendar), 1328 (`new`) |
| Inheritance (`extends`, `super`) | auth.ts:50 · payments.ts:11 · rodOrder.js:29 |
| Web Storage | vault.html:1097–1110 · fitmatch-client.js:27–45 |
| Web Share / Clipboard | fit-match.html:315–318 |
| IntersectionObserver | vault.html:1058 |
| HTML validation attributes | fit-match.html:200–220 |
| Custom JS validation | SignupPage.tsx:35–48 · validators.ts:1–7 · measurements.js |
| Server validation | auth.js:37–42 (express-validator) |
| fetch GET / POST / PUT / PATCH / DELETE | vault.html:856–864 · auth.ts:111 · fitmatch-client.js:75 · cart.js routes |
| FormData (building) | admin/products.ts:161 · admin/reviews.ts:90 |
| Form submit events + .value | fit-match.html:187 · SignupPage.tsx:50 |
| Mongoose models | server/models/* (16 models) |
| Payment signature (HMAC SHA-256) | payments.js:410, 521 |
| Database transactions | booking.js:137 (`session.withTransaction`) |

NOT in the source (demonstrations only): `static` class methods · direct History API calls (`pushState` etc.) · `checkValidity()` / `reportValidity()` · `FormData.get()` · `<input type="radio">` · Geolocation API.

Method note: text search over `server/`, `server.js`, `client/src/`, `public/*.html`, `public/assets/*.js`, `vault-react/src`.

---

## 28. Results, Testing and Limitations

Test table — **only results that were actually run** (dates: 13 Oct 2026):

| Test | Expected | Actual | Status |
|---|---|---|---|
| Fit Match unit tests (`npm test`, Node built-in test runner) | All BRD rules and boundaries 0.5″/1″/2″ correct; inches = cm results | 51 / 51 passed | Pass |
| Fit Match API + database tests (`npm run test:integration`, isolated test DB) | Login required; saved per user; persists across sessions; other users can't read/overwrite; admin saves fit data | 12 / 12 passed | Pass |
| Sign-up / login / wrong password | 201 / 200 / 401 | 201 / 200 / 401 | Pass |
| Add to cart → address check → create Razorpay order | Order created at server price; address saved to account | order created, `addressSaved: true` | Pass |
| Security: request without CSRF header | 403 | 403 | Pass |
| Security: checkout endpoint while logged out | 401 | 401 | Pass |
| Malformed JSON body | 400 (no crash) | 400 | Pass |
| Product images (Cloudinary) visible in vault | Images load | Fixed CSP `img-src`; verified with headless-Chrome screenshot | Pass |
| Dependency security upgrades | Site output unchanged | Built CSS/JS byte-identical before/after | Pass |
| Vault product panel with Fit Match (headless Chrome) | Best available size pre-selected, explanation shown | Size L pre-selected, per-measurement lines shown, 0 JS errors | Pass |
| Full live payment with a real card + ShipPrime shipment | Paid order, booked unit, shipment | Not exercised in these checks | Not verified |

Limitations (all true today):
- Saha Fit Match code is complete and tested, but the 63 existing products don't have bust/waist/hip ranges entered yet, so customers see "insufficient data" until the admin fills them in.
- The BRD gives no formula for stretch, preferred-fit or garment-construction adjustments, or for ABOVE_KNEE / FLOOR lengths — these are stored but don't change the result.
- Automated tests cover Fit Match only; cart, booking and payments were checked with manual/scripted runs.
- Two frontends (static HTML pages + React SPA) mean some logic is mirrored (price tiers in `vault.html` and `pricing.js`; `AdminApiError` duplicated in 5 files).
- One build-time dependency (`braces`, used by Tailwind) has a published advisory with no fixed version yet.

## 29. Conclusion and Future Scope

What the site delivers:
- Lets customers rent designer outfits by date, with real per-size, per-unit availability.
- Transparent tier pricing, refundable deposit, coupons, secure Razorpay checkout, delivery check by PIN and automatic courier shipment.
- JavaScript provides the data model, dynamic rendering, classes, conditional fit logic, storage, forms and HTTP integration.
- Size guidance (Saha Fit Match) evaluates every size of every outfit on the server.

Future scope:
- Enter fit ranges for all products; define stretch / preferred-fit rules with the business.
- Add automated tests for cart, booking and payment flows.
- Share code between the static pages and the React app (one pricing module, one error class).
- Keep vault filters in the URL with the History API; optional Geolocation to pre-fill the delivery PIN.
- Order tracking page from ShipPrime status.

**Screenshot:** admin dashboard or the vault with a product open.

## 30. References

- MDN — JavaScript Classes: developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes
- MDN — Working with objects: developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Working_with_objects
- MDN — Constraint validation: developer.mozilla.org/en-US/docs/Web/API/Constraint_validation
- MDN — History API: developer.mozilla.org/en-US/docs/Web/API/History_API
- MDN — Web Storage API: developer.mozilla.org/en-US/docs/Web/API/Web_Storage_API
- MDN — Web Share API: developer.mozilla.org/en-US/docs/Web/API/Web_Share_API
- MDN — FormData: developer.mozilla.org/en-US/docs/Web/API/FormData
- MDN — Fetch API: developer.mozilla.org/en-US/docs/Web/API/Fetch_API
- Express: expressjs.com · Mongoose: mongoosejs.com/docs · MongoDB Atlas: mongodb.com/docs
- React: react.dev · React Router: reactrouter.com · Vite: vitejs.dev · Tailwind CSS: tailwindcss.com
- Razorpay docs: razorpay.com/docs · Cloudinary: cloudinary.com/documentation · Geoapify: apidocs.geoapify.com
- Node.js test runner: nodejs.org/api/test.html
- Live site: sahawardrobe.com

Thank-you slide: "Saha's Wardrobe — Borrow, glow, return, repeat." + team names and guide (placeholders).

---

## Appendix — screenshots the presenter should capture

1. Homepage hero (index.html)
2. "The Cycle" 3-step section (index.html)
3. Style Vault with rods (vault.html)
4. Product side panel: sizes, price tiers, deposit, Fit Match box
5. Availability calendar with a date range selected
6. Fit Match measurement form (fit-match.html)
7. Sign-up page with an inline validation error
8. Cart page + "Confirm address" modal
9. Admin product form — Sizes and Saha Fit Match sections
10. Admin products list showing "Fit profile incomplete"
11. Terminal output of `npm test` (51 passed) and `npm run test:integration` (63 passed)
