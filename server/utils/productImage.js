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
// `extra` appends further transformations to the same component (e.g.
// 'w_1200' for a width-capped variant). Callers that pass it are asking
// for a derivative that only makes sense on Cloudinary, so they need to
// know when the URL wasn't one — hence withDerivative below.
function withAutoFormat(url, extra) {
  if (!url || !url.includes('res.cloudinary.com')) return url;
  const marker = '/upload/';
  const i = url.indexOf(marker);
  if (i === -1) return url;
  const transform = extra ? `f_auto,q_auto,${extra}` : 'f_auto,q_auto';
  return `${url.slice(0, i + marker.length)}${transform}/${url.slice(i + marker.length)}`;
}

// Same as withAutoFormat(url, extra) but returns null instead of the
// untouched URL when no derivative could be produced — so a srcset never
// lists the identical full-size URL twice under two different widths,
// which would let the browser "pick the small one" and still download the
// full image.
function withDerivative(url, extra) {
  const out = withAutoFormat(url, extra);
  return out === url ? null : out;
}

module.exports = { getDetailImage, withAutoFormat, withDerivative };
