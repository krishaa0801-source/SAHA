# Individual Physical Clothing Unit System — Technical Feasibility Audit

**Status:** Analysis only. No code, dependencies, schemas, or configuration were changed to produce this document. Continuation of `docs/delivery-logistics-feasibility-audit.md`.

---

## Updated Codebase Findings (relevant to this analysis)

Re-verified the current state of `Product`, `Booking`, `BookedDate`, `Cart`, `Order`, `RodAssignment`, the admin product routes, and the admin order routes. Two things matter enough to flag up front:

1. **`RodAssignment`** (`server/models/RodAssignment.js`) is a near-perfect architectural precedent for what a Unit model should look like: a separate collection referencing `Product._id` (a plain string) with its own unique index, maintained by one dedicated service (`server/services/rodOrder.js`), with a documented backfill/migration script (`scripts/migrateRodAssignments.js`) that's optional and safe to re-run. This pattern generalizes directly to Section 4 below.

2. **Confirmed gap, not previously verified**: every reference to `BookedDate` and `Booking` outside their own model files was searched. **Nothing in this codebase ever deletes a `BookedDate` row or updates `Booking.status`.** Admin's `PATCH /api/admin/orders/:id/status` (`server/routes/admin/orders.js:100`) only flips `Order.status` — it never touches `Booking` or frees the corresponding `BookedDate` rows. This means **cancelling an order today does not free the product's blocked dates.** This is a real, pre-existing limitation, not something introduced by the unit system — but any "unit becomes available again after cleaning" design will inherit it unless this is fixed as part of the same effort.

---

## 1. Current Inventory Architecture

`Product` (`server/models/Product.js`) is the only inventory-bearing model. `sizes: [{size, quantity}]` is explicitly commented as **display-only** — it decides which sizes are *offered* in the UI (`quantity > 0` filter, e.g. `server/services/pricing.js:78`) but "does NOT feed the booking engine." There is no concept of a physical unit, no serial/inventory ID, no per-unit condition/location/status anywhere in the schema. One `Product` document represents the *entire* rentable stock of that garment, regardless of size or real physical copy count.

## 2. Current Booking Architecture

Bookings key on `productId` alone:
- `Booking` (`server/models/Booking.js`): `{productId, user, from, to, orderId, paymentStatus, status}` — no size, no unit.
- `BookedDate` (`server/models/BookedDate.js`): one row per `(productId, date)`, **unique index** — this is the actual concurrency guard (two simultaneous inserts for the same key, MongoDB atomically permits only one).
- `reserveBooking()`/`hasOverlap()`/`getMonthAvailability()` in `server/services/booking.js` are the only code that reads/writes these two collections. `reserveBooking()` runs exclusively inside `fulfillPayment()`'s transaction in `server/routes/payments.js` — after Razorpay verification, never before.
- **Confirmed** (see above): no release path exists. A cancelled order leaves its `BookedDate` rows in place forever.

## 3. Product vs Unit Model

The proposed conceptual split (Product = listing, Unit = physical garment) is the right fix for the limitation identified in the previous audit: today, booking *any* size of a product blocks the *entire* product for those dates, because the booking key has no size or unit dimension. Splitting Product (catalog/display data: name, category, price, images, description, offered sizes) from Unit (one row per physical garment: which size it actually is, its condition, its current status, its booking history) is structurally necessary to ever support "3 real copies of the same dress, independently rentable."

## 4. Recommended Unit Model

**Option A — a separate `InventoryUnit` collection — is the correct choice**, for the same reasons `RodAssignment` was chosen over embedding rod data into `Product`:

- **Query shape**: availability/booking logic needs to query "all units of product X with size M that are free for date range Y" — a top-level collection with its own indexes serves this far better than reaching into an embedded array inside every candidate `Product` document.
- **Growth pattern**: units get their own lifecycle events (status changes, booking history, damage reports) at a much higher write frequency than the Product listing itself changes — mixing that into the `Product` document (Option B) would mean every unit-status update touches the same document other admin actions (price edits, gallery changes) are also writing to, increasing contention and document growth without bound.
- **Precedent already in the codebase**: `RodAssignment` proves this team already solved an identical modeling problem (one Product, many independent per-context rows) with a separate collection keyed on `product: String` — a new `InventoryUnit` collection is the same shape, not a new pattern to invent.
- **Option B (embedded)** would require `Product` to hold an unbounded, frequently-mutated array — awkward for MongoDB document-size growth and for the concurrency properties `BookedDate`'s standalone-collection design already relies on.
- **Option C (something else)**: no better alternative surfaced — a separate collection is standard practice for this exact "one-to-many, independently-queried, independently-written" relationship.

**Recommended shape** (conceptual, not implementation):
```
InventoryUnit {
  _id: <4-digit unit ID, see Section 5>
  productId: String (ref Product._id)
  size: String (one of Product.SIZE_ENUM)
  status: String (see Section 7)
  condition: String
  createdAt / updatedAt
}
```
Booking/BookedDate then key on `(unitId, date)` instead of `(productId, date)` — see Section 11.

## 5. 4-Digit Unit ID Design

**Range**: 1000–9999 (not 0000–9999) — starting at 1000 avoids ambiguity around leading zeros and matches how humans naturally read "a 4-digit code" (a leading zero reads oddly in a printed tag/label). This gives **9,000 possible units**, which is almost certainly enough headroom for a boutique rental catalog, but worth sizing against actual expected inventory count — if you ever anticipate exceeding ~9,000 physical garments, a 4-digit ID is a hard ceiling with no expansion path, and that should be a conscious decision, not a rediscovered limitation.

**Storage type: string, not number.** Reasons: (a) a string can enforce exactly-4-digits at the validation layer without float/rounding concerns; (b) numeric storage risks a client or script sending `1005` vs `"1005"` inconsistently, whereas Product/Cart/Booking/BookedDate already store every id-like field as a string throughout this codebase (`Product._id`, `Booking.productId`, `Cart.items.productId` are all `String`) — matching that convention avoids a type-mismatch class of bug across joins.

**Uniqueness**: a MongoDB **unique index** on `InventoryUnit._id` (or a dedicated `unitId` field with its own unique index) — same mechanism `BookedDate` already relies on for its concurrency guarantee, and the same mechanism `RodAssignment` uses for its `(product, rod)` uniqueness.

**Generation — recommend "both," with a specific safe pattern**: let the admin manually type a 4-digit ID, but validate format server-side (`/^[1-9]\d{3}$/` — first digit non-zero) and rely on the database's unique index to reject a duplicate atomically — do not pre-check "is this ID already used?" with a separate read-then-write, since that has a race window (two admins submitting the same ID within the same second). Optionally *offer* an auto-suggested next-available ID in the admin form as a convenience (scan for the lowest unused ID in range), but the admin can override it — the unique index is what actually prevents duplicates, not the suggestion.

**Stability**: once assigned, a Unit ID should never change — it's the row's `_id` (or an immutable field), same as `Product._id` never changes today.

**Reuse after deactivation**: **do not reuse a retired unit's ID.** Reasons: (a) historical `Booking`/`Order` records reference the unit ID, and reusing it would make a past booking's history ambiguous ("which physical garment was rented that day — the one that's now retired, or its numeric successor?"); (b) this mirrors how `Product._id` is never reused after a product is deleted in this codebase today. Recommend a `retired` status (Section 7) that keeps the ID permanently reserved rather than deleting the `InventoryUnit` document outright — deleting it would also orphan any `Booking`/history record still pointing at it.

## 6. Unit Data Fields

| Field | Classification | Why |
|---|---|---|
| Unit ID | **REQUIRED** | The core identifier this whole feature is about |
| Product ID | **REQUIRED** | Every unit must belong to exactly one listing |
| Size | **REQUIRED** | Directly needed to fix the size-blocking bug described in Section 8 |
| Status | **REQUIRED** | Needed to distinguish "physically usable" from "booked" (Section 7) |
| Current booking (derived, not stored) | **REQUIRED conceptually, but derived from Booking/BookedDate, not a stored field** | Storing a duplicate pointer risks going stale relative to the Booking collection, which is already the source of truth |
| Condition | **OPTIONAL** | Useful for admin visibility, but not load-bearing for booking correctness on day one |
| Booking history | **OPTIONAL (derived)** | Already derivable via `Booking.find({unitId})` — no need to duplicate it onto the unit document itself |
| Acquisition/purchase date | **OPTIONAL** | Nice admin metadata, no functional dependency |
| Current location | **NOT CURRENTLY NEEDED** | Nothing in the existing architecture tracks physical warehouse location for anything; this would be new scope with no consumer yet |
| Cleaning status / damage status / maintenance status | **NOT CURRENTLY NEEDED as separate fields — fold into `status` enum instead** | Modeling these as one `status` field (Section 7) rather than parallel boolean flags avoids the combinatorial-state bugs of "is it available, cleaning, AND damaged at once?" — a single enum forces one authoritative state at a time |

## 7. Unit Status System

**Unit status and date availability are two different axes and must be modeled separately — this distinction is the crux of the whole design.**

- **Unit status** answers: "is this physical garment currently usable at all, independent of any specific date?" (`available`, `reserved`, `in_transit_to_customer`, `rented`, `returning`, `inspection`, `cleaning`, `damaged`, `maintenance`, `retired`).
- **Date availability** answers: "for a specific date range, does a `BookedDate`/logistics-window record exist for this unit?"

A unit can be `status: available` and still be booked for specific upcoming dates (a perfectly normal, healthy state — like today's product-level booking). A unit can also be `status: cleaning` with **no booking at all** for today's date, and it must still be non-rentable — this is exactly the "Unit 1001" example, and it's the reason a single merged "is it available" boolean (which is effectively what `Product.status: available/rented/hidden` gives you today) is insufficient once units exist.

**Rule**: the availability engine must check **both** — a unit is offerable for a given date range only if (a) its `status` is in a "sellable" set (practically: `available` only — every other status should exclude it from being offered at all, even if no `BookedDate` row exists for those specific days) **and** (b) no `BookedDate`/logistics-window conflict exists for the requested range.

## 8. Size + Unit Relationship

Yes — **each physical unit should carry its own `size` field**, and `Product.sizes` should be reinterpreted as "the set of sizes this listing currently has at least one available unit in" (derivable by aggregating `InventoryUnit`, or kept as a cached/denormalized display field refreshed when units change — a decision to make at implementation time).

This directly fixes the bug flagged in the previous audit: today, `priceLine()` (`server/services/pricing.js:78`) filters offered sizes from `Product.sizes[].quantity > 0`, but booking never checks size at all — so booking a Size M instance also (incorrectly) blocks the Size L instance of the same product, because both share the same `productId` key. With unit-level tracking, "customer requests Black Suit, Size M" becomes a genuine query — `InventoryUnit.find({productId, size: 'M', status: 'available'})` — filtered further by date availability, rather than a size-blind product-level lock.

## 9. Unit Selection Algorithm

Conceptually:
```
candidates = InventoryUnit.find({ productId, size: requestedSize, status: 'available' })
for each candidate unit (in some deterministic order, e.g. lowest unit ID first):
    if NOT hasLogisticsConflict(unit._id, logisticsStart, logisticsEnd):
        assign this unit
        stop
if no candidate found:
    → treat as "not available for these dates" (same customer-facing message
      as today's "no longer available for the selected dates")
```

Two important properties:
- **Order of preference is a policy choice, not a technical requirement** — lowest ID first is simplest and deterministic (helps debugging/support), but you could equally prefer the unit with the fewest total rentals (even wear) or oldest-acquired-first. This doesn't need to be decided now, but should be a named, deliberate rule once built — not "whichever the query happens to return first."
- **The actual assignment must happen inside the same transaction as the reservation** (mirroring today's `reserveBooking()` inside `fulfillPayment()`'s transaction) — selecting a candidate and then reserving it as two separate steps reintroduces exactly the race condition `BookedDate`'s unique index was built to prevent. The "find a free unit" step should be a read *inside* the same transaction that then attempts to insert its `BookedDate` rows, so a losing race naturally falls through to the next candidate unit or fails cleanly — this is a refinement of the existing pattern, not a new mechanism.

## 10. Logistics Buffer + Unit Availability

This is a direct extension of the design in `docs/delivery-logistics-feasibility-audit.md`, with `unitId` substituted for `productId` in the blocking key:

```
BookedDate today:      { productId, date }              — unique index
BookedDate (proposed):  { unitId, date }                 — unique index
                         (logistics window, not just rental window — per the
                          earlier audit's Section 9/10)
```

The example (Unit 1047, rental 10–12 Oct, buffer 7–14 Oct) maps directly: `reserveBooking()` would insert one `BookedDate` row per day from 7–14 Oct keyed on `unitId: '1047'`, using the exact same `insertMany` + unique-index-catches-duplicates mechanism that already exists — the only change is which field the key is built from. `getMonthAvailability()` would need to aggregate across all units of a product to answer "is *some* unit of this product available on this day," rather than the single boolean it returns today.

## 11. Double-Booking Prevention

**Recommend keying `BookedDate` on `unitId` alone (not `productId + unitId` compound), with `productId` retained as a plain (non-unique-index) field for querying** — since a Unit ID is already globally unique across the entire inventory (Section 5), a compound key would be redundant; `unitId + date` uniquely identifies a blocked day just as well as `productId + unitId + date` would, with one less field to keep in sync. This is the same atomic guarantee MongoDB already gives today, applied to a different (but equally unique) key.

The two-customer race example is handled identically to how `payments.js`'s existing `fulfillPayment()` handles today's product-level race: whichever transaction's `insertMany` completes first wins; the second hits `err.code === 11000` (duplicate key), the whole transaction rolls back, and (per Section 9) the losing attempt can retry against the *next* candidate unit rather than failing outright — an improvement over today's product-level system, where there's no "next candidate" to fall back to at all.

## 12. Admin Panel Design

**V1 (necessary to be usable at all)**:
- Add a physical unit to a product (Unit ID + size, minimally).
- View all units belonging to a product, with current status.
- Change a unit's status (a fixed enum dropdown + PATCH endpoint, mirroring the existing `PATCH /api/admin/orders/:id/status` pattern in `server/routes/admin/orders.js`, which already validates against a fixed status list with `express-validator`).
- Search by Unit ID (a simple filtered list query, same shape as the existing admin product list's `q` search in `server/services/productQuery.js`).
- See a unit's current booking (a lookup into `Booking`/`Order` by `unitId`, no new storage needed — derived, per Section 6).

**Future (V2+)**:
- Rental/maintenance/damage *history* views (would need either a dedicated history/audit collection or derivation from `Booking` + a new `UnitEvent`-style log — not needed for a functional V1).
- A dashboard summary ("Total units: 5, 3 available, 1 rented, 1 cleaning") — a nice aggregate view, but purely additive once individual unit status/list exists.

**Structural fit**: a new "Units" tab/screen per product, reachable from the existing `ProductFormPage.tsx` or `ProductTable.tsx` (`client/src/pages/admin/ProductFormPage.tsx`, `client/src/components/admin/ProductTable.tsx`), is structurally identical to how the existing **Rod Order screen** (`client/src/pages/admin/RodOrderPage.tsx`) is a separate, focused sub-screen reached from the product list rather than crammed into the product edit form — the same UI pattern applies directly here.

## 13. Existing Product Migration

**Staged migration is safer, and there is a clean precedent for exactly this in the codebase**: `scripts/migrateRodAssignments.js` is a real, working example of "backfill a new join collection from existing Product data, purely additively, safe to re-run, and the app works correctly even before it's run" (its own comments state this explicitly). The same approach applies here:

- For each existing `Product`, generate one `InventoryUnit` per unit of `sizes[].quantity` (e.g., a product with `{size: 'M', quantity: 2}` becomes 2 `InventoryUnit` documents, size M, status `available`) — auto-assigning 4-digit IDs from an available pool.
- **Existing bookings are the hard part**: today's `Booking`/`BookedDate` rows have no unit reference at all. They cannot be retroactively and *correctly* attributed to a specific physical unit (there's no historical data recording which literal garment fulfilled which past order) — the honest options are (a) leave historical bookings exactly as they are, unit-less, and only apply unit-awareness to *bookings created after the migration*, or (b) arbitrarily assign each historical booking to some unit of that product purely for record-keeping consistency, which would be a fabricated fact, not a recovered one. **Recommend (a)** — don't invent history that doesn't exist.
- Existing customers/orders are unaffected either way, since `Order`/`Booking` documents are never rewritten by this migration (matching the "purely additive, never deletes, never rewrites" principle the Rod Assignment migration already follows).
- This should run as an **optional, idempotent script** (again mirroring `migrateRodAssignments.js`'s own design goal: the app works correctly whether or not it's been run, and re-running it is harmless) — not a mandatory, one-time, point-of-no-return migration.

## 14. Google Maps + ShipPrime Integration

No conflict introduced by adding units. The unit system slots in at exactly one point in the previously-designed flow: "find available physical unit" happens *after* the logistics buffer is computed (PIN → Google → ShipPrime → buffer, as in the prior audit) and *before* the calendar renders — the buffer computation itself is entirely unit-agnostic (it only needs the resolved PIN, not which specific product/unit is being considered). The full end-to-end flow is technically coherent as a sequence; the only per-step change from the previous audit is that "find suitable physical Unit ID" is now an explicit new step between "logistics buffer" and "calendar," and "Unit ID assigned" is now explicit at checkout rather than implicit at the product level.

## 15. Checkout/Payment Integration

Minimal disruption to the existing flow: `Cart.items[]` (`server/models/Cart.js`) currently carries `productId + size` — this would need to carry through to checkout unchanged (a specific unit is *not* chosen at cart time, only at the final reservation step, per Section 9's transactional selection). `fulfillPayment()` (`server/routes/payments.js:97`) is the one place that would gain the "select a unit, then reserve it" logic — it already creates `Order` and calls `reserveBooking()` per line inside one transaction, so this is an internal change to what `reserveBooking()` does, not a change to the transaction's shape or to anything the frontend sends. `Order` would gain a `unitId` field (analogous to how it already snapshots `basePrice`/`tierMultiplier` at purchase time) so a historical order permanently records which physical garment fulfilled it.

## 16. Edge Cases

- **Unit deactivated/retired while it has a future booking** — must be blocked by the admin action (can't retire a unit with outstanding reservations) or must trigger an explicit reassignment/cancellation flow; silently retiring it would leave a confirmed customer booking pointing at a garment that's been pulled from service.
- **All units of a size are simultaneously in `cleaning`/`maintenance`** — the product should correctly show that size as unavailable even though `Product.sizes` might still list it as "offered" until the derived/cached count is refreshed.
- **Unit ID pool exhaustion** — approaching 9,000 units (Section 5) needs a monitoring/alerting point well before it's actually hit.
- **Admin manually types a duplicate ID** — must be rejected by the unique index (Section 5), not merely a client-side check.
- **A unit is mid-transit (status `in_transit_to_customer`) when an admin tries to change it to `maintenance`** — status transitions likely need their own validity rules eventually (not every status can jump to every other), though a simple free-form enum is a reasonable V1 starting point per Section 12.
- **The pre-existing cancellation gap** (Updated Findings, above) — a cancelled order today never frees its `BookedDate` rows; extending unit-awareness on top of this unfixed gap means a cancelled *unit-level* booking would permanently and incorrectly keep that unit blocked forever, which is materially worse at the unit level (fewer total units per product than before) than it already is at the product level. **This should be fixed as a prerequisite, not an afterthought.**

## 17. Security Requirements

No new security surface beyond what the previous audit already covered for the delivery feature — unit management is an **admin-only** concern (`requireAuth` + `requireAdmin`, same as every existing `/api/admin/*` route in `server.js:144`), and a Unit ID is not customer-sensitive data (it's an internal inventory label, never exposed to a customer per Section 11's principle). The one addition: admin actions that change unit status should be logged/attributable (who changed Unit 1047 to `damaged`, and when) — the existing codebase doesn't currently have an audit-log pattern for admin actions (order status changes and deposit actions aren't logged with an actor either), so this would be a new capability, not an existing gap being extended.

## 18. Production Risks

- **The pre-existing "cancellations don't free bookings" gap becomes more damaging at the unit level** (Section 16) — a real risk if shipped without a fix.
- **Unit ID exhaustion** is a hard ceiling with no in-place expansion path (Section 5) — a capacity-planning risk, not a bug, but one that needs sizing against actual/projected inventory now.
- **Migration correctness for historical bookings** (Section 13) — the honest answer is that historical unit attribution can't be reconstructed; this needs to be communicated as an accepted limitation, not silently glossed over.
- **Selection-algorithm race safety** (Section 9) — must be built as a transactional read-then-reserve, not two separate calls, or the exact class of race condition `BookedDate`'s unique index was designed to prevent gets reintroduced one layer up.
- **Status/availability conflation** (Section 7) — the single biggest design-error risk if the two axes (unit status vs. date availability) get collapsed into one field during implementation; this needs to stay a deliberate two-part check throughout the codebase, not just in the initial design doc.

## 19. Required Future Code Changes

- New `InventoryUnit` model (Section 4), with a unique index on the 4-digit ID.
- `BookedDate`/`Booking` re-keyed from `productId` to `unitId` (Section 10/11) — a schema and `server/services/booking.js` change, not a rewrite of its mechanism.
- `Product.sizes[].quantity` reinterpreted as derived/cached from `InventoryUnit` counts, or removed in favor of a live aggregation — a decision for implementation time.
- `Order` gains a `unitId` field, snapshotted at purchase (mirroring existing pricing-snapshot fields).
- New admin routes under `server/routes/admin/products.js` (or a new `server/routes/admin/units.js`) for unit CRUD + status transitions, following the `PATCH /:id/status` pattern already used for orders.
- A new admin UI screen (Section 12), structurally similar to the existing Rod Order screen.
- A new, optional, idempotent migration script (Section 13), modeled directly on `scripts/migrateRodAssignments.js`.
- **A fix for the cancellation-doesn't-free-bookings gap** (Updated Findings, Section 16) — arguably a prerequisite, not a "nice to also do."

## 20. Phased Implementation Plan

**Phase 1** — Fix the confirmed cancellation/release gap in the *current* product-level system first (a prerequisite, since unit-level tracking makes this gap more costly, not less).

**Phase 2** — `InventoryUnit` model + unique 4-digit ID validation/generation, no behavior change yet (units exist but nothing reads them).

**Phase 3** — Admin CRUD for units (add/view/edit/status) — Section 12's V1 scope.

**Phase 4** — Re-key `BookedDate`/`Booking` to `unitId`; implement the transactional unit-selection algorithm (Section 9) inside `reserveBooking()`.

**Phase 5** — Size-aware unit filtering wired into `priceLine()`/cart/checkout (Section 8).

**Phase 6** — Calendar/availability aggregation across a product's units (Section 10).

**Phase 7** — Staged, optional migration script for existing products (Section 13) — run only after Phases 2–6 are verified correct against newly-created units.

**Phase 8** — Integrate with the previously-designed Google Maps + ShipPrime logistics buffer (Section 14) — independent of and can proceed in parallel with Phases 2–7, converging only at the "find suitable unit" step.

**Phase 9** — Return-process states (`in_transit`, `inspection`, `cleaning` → back to `available`) and the admin controls to drive them — depends on Phase 1's fix being in place.

**Phase 10** — Testing: concurrency stress test on the new `unitId`-keyed `BookedDate` index; migration dry-run against a copy of production data; verification that no historical `Order`/`Booking` record is altered.

**Phase 11** — Production deployment, with explicit monitoring for Unit ID pool usage against the 9,000-unit ceiling (Section 5/18).

---

## Bottom Line

This is feasible and fits the existing architecture well — `RodAssignment` already proves the team can build exactly this kind of "separate collection, unique index, dedicated service, optional migration script" pattern correctly. The one genuine prerequisite worth insisting on before starting is fixing the confirmed cancellation/booking-release gap (Updated Findings, above), since building unit-level scarcity on top of it would make an existing, currently-low-impact bug meaningfully worse.
