// Single source of truth for "which image represents this product outside
// the browsing rack" — the first gallery image (by `order`), falling back
// to the hanger photo only when a product has no gallery images at all.
// Used by both the public product API (routes/products.js) and cart
// pricing (services/pricing.js) so the detail sidebar and the cart never
// disagree about which photo is the product's image.
function getDetailImage(product) {
  const gallery = [...(product.galleryImages || [])].sort((a, b) => a.order - b.order);
  return gallery[0]?.url || product.image;
}

// Inserts Cloudinary's automatic format + quality transformation
// (f_auto,q_auto) into a delivery URL — the browser gets WebP/AVIF when it
// supports it and Cloudinary's perceptual-quality compression, with zero
// re-upload: this only changes the URL every response already sends, not
// what's stored. No-ops for anything that isn't a Cloudinary URL (e.g. a
// stale pre-migration /uploads/... URL still sitting on an old product —
// see services/imageProcessor.js's removePublicFile for the same check).
//
// Deliberately takes no width parameter. Gallery images are resized with
// sharp's `fit: 'inside'`, which caps the LONGEST side — so a portrait
// photo is stored ~1023x1537, not 1800 wide. A `w_` above that real width
// makes Cloudinary UPSCALE (its default crop mode is c_scale), returning a
// bigger, softer file than the original. Any width-capped variant added
// here must pair `w_` with `c_limit` AND publish the resulting real pixel
// width, or a srcset built on it will lie to the browser.
function withAutoFormat(url) {
  if (!url || !url.includes('res.cloudinary.com')) return url;
  const marker = '/upload/';
  const i = url.indexOf(marker);
  if (i === -1) return url;
  return `${url.slice(0, i + marker.length)}f_auto,q_auto/${url.slice(i + marker.length)}`;
}

// The inverse of withAutoFormat: strips the f_auto,q_auto delivery
// transformation back off a URL, giving the STORED form of it.
//
// This exists because withAutoFormat is not round-trip safe. Every admin
// response rewrites gallery URLs for delivery, so when the product form
// hands one of those URLs back on save, it no longer string-matches the
// URL in the database — and an existing gallery image that can't be
// matched is dropped, which is what made saving an unchanged product fail
// with "At least one product gallery image is required."
//
// Matching an f_auto,q_auto-prefixed component rather than that exact
// literal keeps older/derivative forms (f_auto,q_auto,w_1200) matching
// too, so a form loaded before a deploy still saves correctly.
const AUTO_FORMAT_COMPONENT = /\/upload\/([^/]*\b(?:f_auto|q_auto)\b[^/]*)\//;

function stripAutoFormat(url) {
  if (!url || !url.includes('res.cloudinary.com')) return url;
  return url.replace(AUTO_FORMAT_COMPONENT, '/upload/');
}

// The identity of a gallery image, independent of how it happens to be
// delivered. Use this — never the raw string — whenever a URL that came
// back from a client has to be matched against a stored one.
function galleryImageKey(url) {
  return stripAutoFormat(String(url || ''));
}

module.exports = { getDetailImage, withAutoFormat, stripAutoFormat, galleryImageKey };
