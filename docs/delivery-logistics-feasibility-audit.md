# Delivery/Logistics Feature — Technical Feasibility Audit

**Status:** Analysis only. No code, dependencies, schemas, or configuration were changed to produce this document.

---

## Critical Finding — Read Before the Rest of This Report

A full search of the codebase (source files, `package.json`/`package-lock.json`, `.env`/`.env.example`, git history on `main`, and the remote `SAHA/main` branch) turned up **no trace of ShipPrime or Google Maps Platform anywhere**:

```
grep -ril "shipprime" .          → no matches
grep -ril "google.*maps|geocod"  → no matches
package.json dependencies         → no shipping/maps SDK
.env / .env.example               → only MONGODB_URI, SESSION_SECRET, RAZORPAY_*, CLOUDINARY_URL
server/config/env.js REQUIRED_VARS → only Mongo, Session, Razorpay
git log --all --grep="ship|maps|geocod|logistic|deliver" → no commits
remote SAHA/main                  → identical, no divergent code
```

**There is no ShipPrime integration and no Google Maps integration anywhere in this project, in any branch, local or remote.** No package dependency, no environment variable, no route, no service file, no commit ever referenced either one.

This is flagged up front because it changes the nature of the audit: this is not "assess whether an existing ShipPrime integration can support a new feature" — it's "assess feasibility of integrating ShipPrime and Google Maps for the first time." The rest of this report is written on that corrected basis. If ShipPrime is actually wired up somewhere outside this repo (a separate service, a different deployment, credentials held elsewhere), that would change several sections below and should be re-confirmed against the real integration.

---

## 1. Current Website Architecture

**Frontend** — two coexisting layers:
- Static/vanilla pages under `public/` (`vault.html`, `index.html`, `contact.html`, `fit-match.html`, `policy.html`) — plain HTML/CSS/inline JS, no framework.
- A React 18 SPA under `client/src/` (Vite-built into `auth-dist/`, served at `/login`, `/signup`, `/account`, `/cart`, `/order-confirmed`, `/admin/*` — see `server.js:170`), using `react-router-dom`. No calendar/date-picker library dependency exists in `package.json` — the one calendar in the project (`public/vault.html`, class `RentalCalendar`) is hand-rolled vanilla JS, not a library.
- Cart: `client/src/pages/CartPage.tsx` + `client/src/lib/cart.ts`, talking to `/api/cart`.
- Checkout: same `CartPage.tsx`, using `client/src/lib/payments.ts` to drive the Razorpay Checkout.js modal.
- Customer account / address-PIN entry: `client/src/pages/AccountPage.tsx` already collects `address`, `city`, `pin` as free-text profile fields — no validation against a real postal database, no geocoding, purely stored as strings.
- Product page/selection: `public/vault.html`'s sidebar (`openSidebar()`), which also hosts the `RentalCalendar`.

**Backend** — Express 4 (`server.js`), MongoDB via Mongoose 8 (models under `server/models/`).
- Auth: `express-session` + `connect-mongo`, cookie-based, `server/middleware/requireAuth.js` / `requireAdmin.js`. No JWT, no OAuth, no third-party identity provider.
- API structure: one router file per resource under `server/routes/`, mounted under `/api/*` in `server.js`, with a shared `apiLimiter` + `requireCsrfHeader` gate applied to the whole `/api` prefix.
- Payment integration: Razorpay only (`server/routes/payments.js`) — order creation, signature verification, and a webhook fallback.
- Order/Booking creation: both happen together, inside one MongoDB transaction, only from `fulfillPayment()` in `payments.js` — there is deliberately no route that creates an Order from arbitrary client input.

**Database** (MongoDB/Mongoose) — models present: `User`, `Product`, `Cart`, `Order`, `Booking`, `BookedDate`, `RodAssignment`, `Category`, `Coupon`, `Review`, `FitMatchProfile`, `Payment`. No `Address` model, no `Shipping` model, no `InventoryUnit`/physical-item model.

---

## 2. Current ShipPrime Integration

**Confirmed absence, not an unknown.** ShipPrime does not exist in this codebase in any form:

- Where used → nowhere.
- Endpoints used → none.
- Data sent/received → none.
- Serviceability exposure → not applicable, no integration exists.
- EDD (estimated delivery date) exposure → not applicable.
- PIN-based serviceability → not applicable.
- Courier/service info → not applicable.
- Tracking info → not applicable.
- Can the existing integration support the proposed feature → there is no existing integration to extend; this is a from-scratch backend integration.
- Limitations → the limitation is total absence, not a capability gap in a partial integration.

**UNKNOWN — REQUIRES VERIFICATION**: whatever ShipPrime's actual API supports (serviceability lookup, EDD, tracking, COD, multi-courier selection, etc.) — there is no ShipPrime documentation, credentials, or code sample in this repo to inspect. This must come from ShipPrime's own docs/dashboard/support before Section 6 can be answered with confidence rather than general category reasoning.

---

## 3. Current Calendar/Rental System

- **Calendar library**: none — hand-written vanilla JS class `RentalCalendar` in `public/vault.html` (~line 1371).
- **Selectable dates calculated**: backend-side. The frontend never invents availability; it calls `GET /api/products/:id/availability?year&month` (`server/routes/products.js`), backed by `getMonthAvailability()` in `server/services/booking.js`, which queries the real `BookedDate` collection.
- **Unavailable dates**: any date with a `BookedDate` row for that `productId`; past dates are a pure frontend concern, not a backend inventory state.
- **Existing bookings' effect**: enforced two ways — a fast advisory `hasOverlap()` check (used when adding to cart / creating a Razorpay order, for early friendly rejection) and the authoritative `reserveBooking()` (used only inside the paid-order transaction), which relies on `BookedDate`'s **unique index on `(productId, date)`** — this is the actual concurrency guard, not the transaction by itself.
- **Rental start/end/day-count**: `from`/`to` strings (`YYYY-MM-DD`), inclusive range; day count via `diffDays()` in `server/services/pricing.js`.
- **Pricing**: flat tiered fee (not per-day), computed in `calculateRentalPrice()`/`priceLine()`, same file — single source of truth used by cart, checkout, and Order snapshotting.
- **Can the current architecture support dynamic delivery buffers?** Structurally, yes, with moderate effort — the calendar is already backend-driven, and `BookedDate`'s per-day-row/unique-index model generalizes cleanly to "block N extra days around the rental." But today it has zero concept of location, buffer days, or anything beyond a boolean booked/available per calendar day.

---

## 4. Current Inventory System

**This project tracks (A) product-level availability only — not individual physical clothing items.** This is the single most consequential finding for this feature.

Evidence: `Booking` (`server/models/Booking.js`) and `BookedDate` (`server/models/BookedDate.js`) key exclusively on `productId` — never on size, and never on any per-unit identifier. `Product.sizes` (`server/models/Product.js`) is explicitly documented in its own code comment as **display-only**: `quantity` decides which sizes are *offered* in the UI, but "does NOT feed the booking engine." Once any date range is booked for a `productId`, that product is unavailable for those days regardless of size, and regardless of how many physical copies might exist.

This means a scenario like "3 physical units of one dress rented to 3 different customers simultaneously" **cannot happen today**. There is no schema field anywhere that represents "which physical copy" a booking consumed. This is a foundational modeling decision that a logistics-buffer feature must either respect (treat every product as one unit, matching current behavior) or replace (introduce real unit-level inventory) — a choice that needs to be made deliberately, not discovered mid-build.

---

## 5. Google Maps Feasibility

| Use case | Right Google API | Notes |
|---|---|---|
| PIN/postal-code lookup | **Geocoding API** | PIN as a text address component → lat/lng + normalized address components |
| Address lookup | **Geocoding API**, optionally **Places API (Autocomplete)** for type-ahead | Autocomplete is separately billed |
| Geocoding | **Geocoding API** | — |
| PIN/address → lat/lng | **Geocoding API** | Direct fit |
| Location validation | **Geocoding API**'s `partial_match`/component results | Confirms the PIN resolves to a real, recognized location — not courier serviceability |
| Distance/route warehouse→customer | **Distance Matrix API** or **Routes API** | Driving distance/duration — **not the same as courier transit time** |
| Delivery-area determination | Not really a Google product's job | A business-logic/serviceability question — ShipPrime's job, not Maps' |

Road distance/drive-time from Distance Matrix or Routes is a geometric estimate; real courier networks route through regional hubs, so actual transit time routinely has little correlation to straight-line or driving distance. Google Maps' correct role here is **strictly location resolution and validation** — turning a PIN into a confirmed, normalized location. **ShipPrime should be the sole source of truth for serviceability and delivery-time estimates.**

**Which Google APIs are actually necessary**: just the **Geocoding API**, and only if you want to (a) validate a PIN resolves to a real place before calling ShipPrime, and/or (b) show city/state back to the customer for confirmation. Places Autocomplete and Distance Matrix/Routes are optional, skippable in v1. Whether ShipPrime's serviceability call already implicitly validates the PIN is **UNKNOWN — REQUIRES VERIFICATION**.

---

## 6. ShipPrime Feasibility

Since no integration exists, feasibility here means "is ShipPrime, as a category of product, capable of what's needed" — most of it is plausible for a generic Indian shipping-aggregator API, but every specific claim needs verification against ShipPrime's actual docs.

Generic shipping-aggregator APIs typically expose: a serviceability/PIN-check endpoint (origin + destination PIN → serviceable yes/no, sometimes with courier options), an EDD figure per courier option, and order/shipment creation, labeling, tracking.

**UNKNOWN — REQUIRES VERIFICATION** — the single most important fact to confirm before committing to this architecture:
- Whether ShipPrime exposes a standalone serviceability+EDD check callable *before* an order/shipment is created (needed at calendar-render time, not fulfillment time).
- If it only returns EDD *after* a shipment is booked, it cannot power a pre-checkout calendar — a fallback (static zone table for calendar purposes, ShipPrime confirming only after checkout) would be needed instead.
- Request-rate limits or per-call costs, which shape the caching strategy (Section 15).
- Whether its serviceability response ties correctly to the configured warehouse pickup PIN (origin).

**What would need to be added conceptually**: a new `server/services/shipping.js`-equivalent module calling ShipPrime's serviceability endpoint for `(originPin, destinationPin)`, with a caching layer in front, returning a normalized `{serviceable, estimatedDays, courierOptions}` shape decoupled from ShipPrime's actual response format.

---

## 7. Google Maps + ShipPrime Architecture

```
Google Maps (Geocoding)  → validates/normalizes the PIN, optionally resolves lat/lng
                              (a location-identity concern)
ShipPrime                → given validated PIN(s), returns serviceability + EDD
                              (a logistics-fact concern — the actual source of truth)
Your backend             → combines EDD + prep time + return time into a buffer,
                              checks it against existing bookings
Rental calendar          → renders the resulting available/blocked days
Inventory (BookedDate)   → the same atomic per-day reservation mechanism already
                              in place, extended to the logistics window
Checkout                 → re-validates before charging (unchanged mechanism, extended range)
```

No inherent conflict between the two providers — they answer different questions and neither needs to know about the other; the backend is the only thing consuming both. The one integration risk worth naming: if Google's Geocoding disagrees with what ShipPrime considers serviceable, the backend needs a clear precedence rule — **ShipPrime's serviceability answer wins for "can we ship"; Google's answer is only ever used for "is this a real, well-formed location" and cosmetic display.** Don't let a "not serviceable" from ShipPrime get silently overridden because Google successfully geocoded the PIN.

---

## 8. Location/PIN Code System

| | Accuracy | UX | Privacy | API cost | Delivery reliability | Complexity |
|---|---|---|---|---|---|---|
| **A. PIN only** | Sufficient for a buffer estimate | Fastest, lowest friction | Best | Lowest — cacheable across all customers sharing a PIN | Good — matches what ShipPrime evaluates | Lowest |
| **B. Full address** | No better than PIN for the buffer calculation | Slower, more friction pre-checkout | Worse — collects street address before any commitment | Same or higher | No improvement over A | Higher |
| **C. PIN + address** | Same as A for the buffer; address matters only for the label | Reasonable — PIN drives the calendar, address collected later | Reasonable — address deferred | Same as A | Good | Moderate |
| **D. Google location picker + address** | Highest UX polish, marginal accuracy gain | Best UX, needs Places Autocomplete (billed) | Same as C | Highest | Good | Highest |

**Recommendation: Option C.** PIN-only drives the calendar/buffer (matches the actual need — transit-day estimates, not a shipping label, at date-selection time); full address collected at checkout. Note: no shipping-address collection step exists anywhere in the current checkout flow today — only the profile-page `address`/`city`/`pin`, which `payments.js` never reads. That gap is independent of this feature and worth fixing regardless.

---

## 9. Delivery Buffer Algorithm

```
INPUTS:
  customerPin
  warehousePin (fixed, dispatch origin)
  product.prepDays          (admin default, optional per-product override)
  shipPrimeResult = ShipPrime.checkServiceability(warehousePin, customerPin)
     → { serviceable: bool, outboundDays, returnDays, courierOptions }
  workingDayRules            (weekends/holidays)

IF NOT shipPrimeResult.serviceable:
  → reject before any date math; tell the customer this PIN isn't serviceable
    (do NOT silently fall back to a guessed buffer)

dispatchBufferDays = product.prepDays + shipPrimeResult.outboundDays
returnBufferDays   = shipPrimeResult.returnDays

EARLIEST AVAILABLE RENTAL START DATE
  = nextWorkingDay( today + dispatchBufferDays, workingDayRules )

LATEST POSSIBLE RENTAL START DATE
  = a business policy choice (e.g. "no bookings more than N months out"),
    not something ShipPrime or Google inform — a product decision, not a
    technical unknown.

INTERNAL INVENTORY BLOCKING PERIOD
  logisticsStart = customerChosenRentalStart − dispatchBufferDays
  logisticsEnd   = customerChosenRentalEnd   + returnBufferDays
  (adjusted for weekends/holidays if couriers don't move on those days)

CUSTOMER SEES: rentalStart, rentalEnd only.
SYSTEM BLOCKS: [logisticsStart, logisticsEnd] against other bookings for the
  same inventory unit (see Section 12 for what "same unit" means today).
```

**Weekends/holidays**: either (a) trust ShipPrime's `outboundDays`/`returnDays` to already account for non-working days (likely, since it's a real logistics figure — UNKNOWN — REQUIRES VERIFICATION), or (b) maintain an internal working-day calendar and skip non-working days specifically for the *earliest start* computation. Default to (a); add (b) only if testing shows ShipPrime's numbers are calendar-day estimates.

**Courier limitations** (no COD to a PIN, weight/size restrictions, no reverse-pickup): should be treated the same as "not serviceable" if they'd prevent a *return* pickup specifically — a PIN with forward-only service is not fully serviceable for a rental business.

---

## 10. Calendar Logic

`getMonthAvailability()` in `server/services/booking.js` would need to check each candidate day's *logistics window* (not the bare day) against `BookedDate`, and the frontend `RentalCalendar` class would need the current buffer (dispatch/return days for the resolved PIN) to correctly disable dates too close to "today" or to another booking's blocked range. Since the calendar is already backend-driven, this is an extension of an existing pattern — the frontend needs a new query parameter, not new date-math capability.

---

## 11. Multi-Product Logic

Each `Cart.items[]`/`Order` line is per-product and independent (`server/models/Cart.js`, `server/models/Order.js`) — there is no order-level date field today, only per-line `from`/`to`.

- **Option 1 (slowest product's time for the whole order)**: easy to bolt on, but at odds with the current per-line independence; needlessly over-blocks a fast item's inventory for the sake of a slow item sharing a cart.
- **Option 2 (independent per-line logistics)**: **matches the existing schema with zero structural change** — additive, not a redesign.
- **Option 3 (only allow combinations that arrive together)**: most customer-friendly for single-parcel expectations, but requires new cross-line validation logic that doesn't exist anywhere today (cart lines are currently validated one at a time via `priceLine()`).

**Recommendation**: Option 2 for the availability engine, with an optional Option-3-style consolidation purely at the display/shipping layer later if single-parcel arrival turns out to matter to customers.

---

## 12. Inventory/Double-Booking Logic

**Can the current system handle multiple physical units of one product?** No (confirmed in Section 4). `BookedDate`'s unique index is `(productId, date)` — one reservation per product per day, regardless of real copies in stock. Supporting multiple physical units requires a schema change: either (a) add a `unitId`/`inventoryUnit` field to `BookedDate`'s unique index (`productId + unitId + date`) with a new `InventoryUnit` collection, or (b) treat each unit as a separate `Product` document (a workaround, messy for a shared listing page).

**Buffers × physical inventory**: whichever approach is taken, the logistics window needs to be blocked per physical unit, not per product — otherwise the current bug (booking any one unit blocks the entire product) simply gets extended by the buffer window too.

**Double-booking prevention today** (`server/services/booking.js`): `hasOverlap()` is an advisory, non-atomic pre-check; the actual guarantee is `reserveBooking()`'s use of `BookedDate`'s **unique index**, atomically enforced by MongoDB. This runs only inside `fulfillPayment()`'s transaction in `server/routes/payments.js` — after Razorpay has verified payment, not at "Add to Cart" time.

**The "2 PM vs 2:05 PM" scenario** is already handled correctly: whichever checkout completes fulfillment first wins; the other's `reserveBooking()` call hits the duplicate-key error, its whole transaction rolls back, and it surfaces an explicit `isBookingConflict` error even though payment already succeeded (handled today as a manual-refund case, explicitly logged). **This mechanism generalizes directly to the logistics window** by simply widening the date range `reserveBooking()` inserts rows for — the same unique-index guarantee holds. This is the strongest existing piece of architecture to build on.

"Calendar availability ≠ final booking guarantee" is already true and already correctly handled (the calendar's GET reads `BookedDate` at query time; the actual reservation is a separate, later, transactional write) — the new feature only needs to extend this principle to a wider window, not invent it.

---

## 13. API Failure/Fallback Strategy

| Failure | Recommended fallback | Why |
|---|---|---|
| Google Geocoding fails/quota exceeded | Skip validation, proceed straight to ShipPrime with the raw PIN | Google's role is optional/cosmetic, not load-bearing |
| ShipPrime fails/times out | Block the calendar from showing dates; ask the customer to retry | ShipPrime is the source of truth — guessing risks promising undeliverable dates |
| PIN invalid (format) | Reject client-side before any API call | Cheapest possible check |
| PIN not serviceable | Explicit "we don't currently deliver here" message, no calendar shown | Matches the reject-before-date-math rule |
| Delivery estimate unavailable | Fall back to a conservative admin-configured default buffer, flagged for admin review | Better to over-block than under-block |
| Network failure generally | Retry-with-backoff server-side; user-facing "try again" on total failure | Standard practice |
| Inconsistent API data | Always use the most recent successful response; never merge two responses | Avoids computing a buffer from mismatched data |
| Customer changes PIN after selecting dates | Re-run the buffer calculation and re-validate; force re-selection if invalid | Matches the calendar already being backend-driven |
| Customer changes rental dates | Buffer recalculates automatically (a function of PIN + prep, not the dates) | No special handling needed |
| Customer changes address (not PIN) | No recalculation needed for the buffer | Confirms the value of keeping address out of the buffer calculation |

---

## 14. Security Requirements

- **API key exposure**: both Google and ShipPrime keys must be **backend-only** environment variables — matches the existing `RAZORPAY_KEY_SECRET` pattern exactly (only the public-safe key ID is ever sent to the client). A geocode/serviceability lookup should be a `/api/*` route that calls Google/ShipPrime server-side, never a direct client call.
- **Google Maps key restriction**: if client-side Maps JS is ever used (not needed for the Geocoding-only v1 recommended here), that key must be a separate, HTTP-referrer-restricted key — a Google Cloud Console configuration step.
- **CSP**: the current Helmet CSP (`server.js`) is a strict allowlist. Client-side Maps JS would need new `script-src`/`connect-src` entries for `maps.googleapis.com`. A server-side-only Geocoding call needs zero CSP changes.
- **ShipPrime credentials**: same treatment as `RAZORPAY_KEY_SECRET` — backend env var, added to `REQUIRED_VARS` in `server/config/env.js` if production-required, following the existing fail-fast pattern.
- **Environment variables**: document in `.env.example` the same way every existing secret is documented.
- **Customer address/PIN privacy**: keep the same access-control discipline already used elsewhere (e.g., `Order.depositNote` is explicitly excluded from customer-facing responses in `server/routes/orders.js`).
- **Rate limiting**: the existing `apiLimiter` (300 req/15min per IP) applies broadly; a geocode/serviceability endpoint should get its own tighter limiter (mirroring `loginLimiter`/`signupLimiter`), since each call may cost real money.
- **Validation**: PIN format validated server-side before reaching Google/ShipPrime, matching the existing `express-validator` pattern.
- **Authentication/authorization**: a PIN-lookup endpoint is reasonably public (similar to today's unauthenticated `GET /api/products/:id/availability`) but must still pass through CSRF header + rate-limit gates like every other `/api` route.

Nothing here is a blocker to production deployment — every needed pattern already exists elsewhere in this codebase.

---

## 15. Performance/Caching Requirements

The architecture must not call Google/ShipPrime per calendar day or per month-view. Recommended layering:

1. **PIN → buffer-days resolved once per PIN**, not once per calendar day — resolve it when the customer enters/changes their PIN, store the result, reuse it for every subsequent calendar render/month-navigation.
2. **Database-backed cache of PIN→ShipPrime results** with a TTL (e.g., a `ShipPrimeCache` collection: `{pin, outboundDays, returnDays, serviceable, fetchedAt}`) — since Indian PINs cluster heavily, this alone eliminates most repeat external calls.
3. **Calendar month-navigation stays a pure backend `BookedDate` query** (as today) — it never calls ShipPrime per month; it just combines the already-cached buffer with existing-booking data.
4. **Debouncing** on the PIN input (wait for 6 digits or an explicit "check" action, not per keystroke).
5. **Google Geocoding cache** can be indefinite (a PIN's location never changes), unlike ShipPrime's serviceability cache (which needs a TTL since courier networks can change).

This is a database-caching + backend-calculation answer, consistent with how the rest of this codebase keeps authoritative logic server-side.

---

## 16. Cost Considerations

**FREE / EXISTING** — MongoDB, Razorpay, Cloudinary: already integrated and billed as-is; this feature doesn't meaningfully change their usage.

**POTENTIALLY PAID**:
- Google Geocoding API — historically billed per-request beyond a monthly included credit; exact current pricing not verified here.
- Google Places/Autocomplete — billed differently (often per session), only relevant if Option D (Section 8) is adopted (not currently recommended).
- Google Routes/Distance Matrix — only relevant if warehouse-to-customer distance is computed directly (not currently recommended).
- ShipPrime API usage — whether serviceability/EDD checks are billed separately from shipment creation is unverified.

**NEEDS CONFIRMATION FROM PROVIDER**:
- Current Google Maps Platform pricing tiers and any free-tier credit — verify at implementation time, not from memory.
- ShipPrime's pricing for serviceability/EDD lookups specifically, and any rate limits affecting the caching strategy above.

No specific dollar/rupee figures are asserted here, per the instruction not to assume unverifiable pricing.

---

## 17. Edge Cases

General logistics edge cases (invalid PIN, remote/unserviceable location, courier delays, Sunday/holiday handling, multi-item carts, mid-flow PIN/date changes, cart add/remove, order cancellation, delayed returns, rental extension, admin changing estimates after a booking exists) all apply. Additional ones specific to this integration:

- **ShipPrime and Google Geocoding disagreeing about a location** — needs the explicit precedence rule from Section 7 (ShipPrime wins on serviceability).
- **ShipPrime API contract changes over time** (courier network, EDD methodology) — buffers should be snapshotted onto `Booking` at purchase time (mirroring the existing pricing-snapshot pattern) so a later ShipPrime change never retroactively alters an already-confirmed booking.
- **Adding a logistics buffer without also adding unit-level inventory** — worsens the existing single-unit limitation (Section 4/12) by extending the mis-blocking window; this dependency should be a conscious decision, not a discovery mid-build.
- **No existing shipping-address collection step anywhere in checkout** — a gap independent of this feature, but this feature will surface it.

---

## 18. Production Risks

- **Foundational inventory-model risk**: building a precise logistics buffer on a system that can't represent more than one physical unit per product needs a deliberate go/no-go decision, not a silent workaround.
- **External-dependency risk**: the calendar becomes dependent on ShipPrime's uptime/latency for anything not already cached — the Section 15 caching layer is what prevents this from being a single point of failure.
- **Unverified capability risk**: if ShipPrime doesn't expose a pre-checkout serviceability/EDD call, the "known buffer before date selection" architecture doesn't hold, and a static zone-table fallback (with ShipPrime confirming only at shipment time) becomes necessary instead.
- **Cost-control risk**: without the Section 15 caching layer, a popular product with an open calendar could generate unbounded external API cost.
- **Snapshot-consistency risk**: buffers must be snapshotted at purchase time so later admin/ShipPrime changes don't retroactively corrupt historical bookings.

---

## 19. Required Future Changes

**A. Already supported**
- Backend-driven calendar (no frontend rearchitecture needed for date logic).
- Atomic, race-safe per-day inventory reservation mechanism (`BookedDate` unique index) — directly extensible to a wider window.
- A snapshot-at-purchase-time pattern already established for pricing, ready to mirror for logistics data.
- `User.pin`/`address`/`city` fields already exist as a starting point.
- Full security scaffolding (Helmet CSP, session auth, CSRF header check, rate limiting, mongo-sanitize, env-var fail-fast validation).
- Admin-panel structural precedent (the Coupon CRUD page) for a future delivery-zone/settings admin UI.

**B. Requires additional development**
- A PIN-entry UI point (cart or product-sidebar level) — none exists today outside the account-profile page.
- A backend shipping/logistics service module, a caching collection, and new routes.
- Extension of `reserveBooking()`/`hasOverlap()`/`getMonthAvailability()` to operate on the logistics window instead of the bare rental window.
- New fields: `Booking.logisticsFrom/To`, `Product.prepDays` (optional override), a ShipPrime-results cache collection.
- An actual shipping-address collection step at checkout (currently missing entirely).

**C. Requires external API capability**
- Google Geocoding API account/key + billing setup.
- ShipPrime credentials scoped for whatever serviceability/EDD endpoint it offers — contingent on Section 6's open verification.

**D. Architectural risks** — see Section 18.

**E. Unknowns**
- Does ShipPrime expose a serviceability/EDD check callable before shipment creation? (UNKNOWN — REQUIRES VERIFICATION)
- ShipPrime's exact request/response schema, rate limits, and per-call cost. (UNKNOWN — REQUIRES VERIFICATION)
- Whether ShipPrime's transit-day figures already account for weekends/holidays. (UNKNOWN — REQUIRES VERIFICATION)
- Current Google Maps Platform pricing tiers at implementation time. (UNKNOWN — REQUIRES VERIFICATION)
- How far out customers should be allowed to book, and whether physical-unit-level inventory is in scope for this feature or a prerequisite project of its own. (Business decision, not a technical unknown.)

---

## 20. Future Implementation Phases

**Phase 1 — Audit existing location/address system** (this document, plus confirming the checkout shipping-address gap).

**Phase 2 — ShipPrime capability confirmation** (before Google Maps work, since ShipPrime is the actual source of truth): obtain ShipPrime API docs/credentials, confirm pre-checkout serviceability+EDD availability, response shape, rate limits, cost.

**Phase 3 — Google Maps Geocoding integration** (backend-only, minimal scope): PIN validation/normalization service, cache layer for geocode results.

**Phase 4 — Logistics calculation engine**: `resolveDeliveryBuffer(pin)` combining ShipPrime's EDD + `Product.prepDays`, with the Section 15 caching collection.

**Phase 5 — Calendar integration**: extend `getMonthAvailability()`/`RentalCalendar` to reflect the resolved buffer; add "earliest available start date" gating.

**Phase 6 — Inventory blocking**: extend `reserveBooking()`/`hasOverlap()`/`BookedDate` to operate on the logistics window; decide and address the unit-level inventory question (Section 12).

**Phase 7 — Cart/multi-product logic**: implement Option 2 (independent per-line buffers).

**Phase 8 — Checkout integration**: add the missing shipping-address collection step; snapshot buffer data onto `Order`/`Booking` at purchase time.

**Phase 9 — Admin controls**: prep-time overrides, ShipPrime cache inspection/override, delivery-zone fallback settings — modeled on the existing Coupon admin page pattern.

**Phase 10 — Error handling/security**: implement the Section 13 fallback matrix and Section 14 key-restriction/rate-limiting additions.

**Phase 11 — Testing**: concurrency stress-test on the widened `BookedDate` unique-index key; PIN-change/date-change edge cases (Section 17).

**Phase 12 — Production deployment**: add ShipPrime/Google keys to `REQUIRED_VARS` in `server/config/env.js` if load-bearing in production, following the existing fail-fast pattern; confirm cost monitoring is in place before going live.

---

## 21. Final Feasibility Assessment

**Yes, this feature is technically feasible to build into the existing architecture** — the underlying booking/concurrency mechanism (`BookedDate`'s unique-index guarantee), the backend-driven calendar, the snapshot-at-purchase pricing pattern, and the security scaffolding are all genuinely good foundations that generalize to this feature without requiring a rewrite.

**It cannot honestly be called "production-ready" or "publishing-ready" today, because none of it exists yet** — not "the ShipPrime integration needs extending," but "ShipPrime and Google Maps need to be integrated from zero." The most important open question — whether ShipPrime even exposes a pre-checkout serviceability/EDD call (Section 6) — cannot be resolved from this codebase and requires ShipPrime's own documentation or a conversation with their support/account team before the Section 7 architecture can be considered confirmed rather than plausible.

One decision worth making explicitly before Phase 1 starts: whether physical-unit-level inventory (Section 4/12) is in scope alongside this feature or deliberately deferred. Building a precise delivery-buffer system on top of a model that can't distinguish one physical garment from another is coherent only if that limitation is a conscious, documented choice.
