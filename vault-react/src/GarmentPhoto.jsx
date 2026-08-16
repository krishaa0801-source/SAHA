import { useState } from 'react';

/* The product detail sidebar shows the garment on its own — no hanger.
   Kept as its own tiny component (rather than a "hideHanger" flag bolted
   onto HangingGarment) so each place that renders a garment says exactly
   what it wants: the rack hangs it, the detail view just shows it.

   detailImage (public/images/detail/<id>.png) is an OPTIONAL sidebar-only
   photo, distinct from the rack's image — falls back to the rack photo
   if it 404s (or was never set). detailThumbnail/detailMedium are that
   same photo's pre-generated 400px twin and its 1200px Cloudinary
   derivative (server/routes/products.js) — the srcset below lets the
   sidebar request one of those instead of always paying for the full
   ~1800px image. They're only ever present alongside detailImage, never
   alongside the hanger-photo fallback (the hanger photo has no smaller
   variant), so it's safe to key them off the same `useFallback`/
   `detailImage` condition as the main src.

   `sizes` describes the real photo box: the sidebar is min(480px,100vw)
   wide, minus .sidebar-inner's 28px side padding and .detail-stage's own
   14px — see the matching rules in vault.html.

   NOT lazy, unlike the rack's hanger photos (HangingGarment.jsx): this
   <img> is mounted at the moment the sidebar opens, while .sidebar is
   still translateX(106%) — i.e. off-screen — so `loading="lazy"` held
   the request back until the 0.42s slide-in transition had carried it
   into the viewport. It is the one image the shopper is waiting on, so
   it's fetched immediately and at high priority instead. */
export default function GarmentPhoto({ garment, className = '' }) {
  const [useFallback, setUseFallback] = useState(false);
  const usingDetailPhoto = !useFallback && garment.detailImage;
  const src = usingDetailPhoto ? garment.detailImage : garment.image;
  const candidates = usingDetailPhoto
    ? [
        garment.detailThumbnail && `${garment.detailThumbnail} 400w`,
        garment.detailMedium && `${garment.detailMedium} 1200w`,
        `${garment.detailImage} 1800w`,
      ].filter(Boolean)
    : [];
  // One entry would just be the src again — no choice for the browser to make.
  const srcSet = candidates.length > 1 ? candidates.join(', ') : undefined;
  return (
    <img
      className={`garment-photo ${className}`}
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? 'min(396px, calc(100vw - 84px))' : undefined}
      alt={garment.name || ''}
      decoding="async"
      // lowercase on purpose: react-dom 18.3 has no `fetchPriority` prop
      // yet, and the camelCase spelling trips its unknown-prop warning.
      fetchpriority="high"
      onError={() => setUseFallback(true)}
    />
  );
}
