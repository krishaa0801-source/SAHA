import { useEffect, useRef, useState } from 'react';

/* The product detail sidebar shows the garment on its own — no hanger.
   Kept as its own tiny component (rather than a "hideHanger" flag bolted
   onto HangingGarment) so each place that renders a garment says exactly
   what it wants: the rack hangs it, the detail view just shows it.

   detailImage (public/images/detail/<id>.png) is an OPTIONAL sidebar-only
   photo, distinct from the rack's image — falls back to the rack photo
   if it 404s (or was never set). detailThumbnail is that same photo's
   pre-generated small twin, so a 1x viewport can take it instead of the
   full image. It's only ever present alongside detailImage, never
   alongside the hanger-photo fallback (the hanger photo has no smaller
   variant), so it's safe to key off the same `useFallback`/`detailImage`
   condition as the main src.

   When a product has more than one gallery photo, the sidebar shows them
   all as a swipeable strip (native horizontal scroll-snap, so touch
   swiping needs no JS) with prev/next arrows and dots — see
   GarmentGallery below. One photo renders exactly as before.

   The w descriptors below are NOMINAL, not measured: both files are
   resized with sharp's `fit: 'inside'`, which caps the longest side, so a
   portrait photo is really ~266w/~1023w rather than 400w/1800w. Fixing
   that properly means storing each upload's real pixel width — until then
   the ladder is only approximate, and adding more rungs on top of these
   guessed widths makes selection worse, not better.

   `sizes` describes the real photo box: the sidebar is min(480px,100vw)
   wide, minus .sidebar-inner's 28px side padding and .detail-stage's own
   14px — see the matching rules in vault.html.

   NOT lazy, unlike the rack's hanger photos (HangingGarment.jsx): this
   <img> is mounted at the moment the sidebar opens, while .sidebar is
   still translateX(106%) — i.e. off-screen — so `loading="lazy"` held
   the request back until the 0.42s slide-in transition had carried it
   into the viewport. It is the one image the shopper is waiting on, so
   it's fetched immediately and at high priority instead. (Later gallery
   photos are lazy — they're only needed once the shopper swipes.) */
const SIZES = 'min(396px, calc(100vw - 84px))';

export default function GarmentPhoto({ garment, className = '' }) {
  const gallery = (garment.galleryImages || []).filter((g) => g && g.url);
  if (gallery.length > 1) return <GarmentGallery garment={garment} photos={gallery} className={className} />;
  return <SinglePhoto garment={garment} className={className} />;
}

function SinglePhoto({ garment, className }) {
  const [useFallback, setUseFallback] = useState(false);
  const usingDetailPhoto = !useFallback && garment.detailImage;
  const src = usingDetailPhoto ? garment.detailImage : garment.image;
  const srcSet =
    usingDetailPhoto && garment.detailThumbnail
      ? `${garment.detailThumbnail} 400w, ${garment.detailImage} 1800w`
      : undefined;
  return (
    <img
      className={`garment-photo ${className}`}
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? SIZES : undefined}
      alt={garment.name || ''}
      decoding="async"
      // lowercase on purpose: react-dom 18.3 has no `fetchPriority` prop
      // yet, and the camelCase spelling trips its unknown-prop warning.
      fetchpriority="high"
      onError={() => setUseFallback(true)}
    />
  );
}

function GarmentGallery({ garment, photos, className }) {
  const trackRef = useRef(null);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(() => new Set());
  const visible = photos.filter((_, i) => !failed.has(i));

  // Keeps the dots/arrows in step with however the strip was moved —
  // finger swipe, trackpad, arrow buttons or keyboard.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    let frame = 0;
    function onScroll() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const w = track.clientWidth || 1;
        setIndex(Math.max(0, Math.min(visible.length - 1, Math.round(track.scrollLeft / w))));
      });
    }
    track.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      track.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [visible.length]);

  function goTo(i) {
    const track = trackRef.current;
    if (!track) return;
    const target = Math.max(0, Math.min(visible.length - 1, i));
    track.scrollTo({ left: target * track.clientWidth, behavior: 'smooth' });
  }

  if (!visible.length) return <SinglePhoto garment={{ ...garment, detailImage: null }} className={className} />;

  return (
    <div
      className="garment-gallery"
      role="group"
      aria-roledescription="carousel"
      aria-label={`${garment.name || 'Outfit'} photos`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); goTo(index + 1); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(index - 1); }
      }}
    >
      <div className="garment-gallery-track" ref={trackRef} tabIndex={0}>
        {photos.map((p, i) =>
          failed.has(i) ? null : (
            <div className="garment-gallery-slide" key={p.url} aria-label={`Photo ${visible.indexOf(p) + 1} of ${visible.length}`}>
              <img
                className={`garment-photo ${className}`}
                src={p.url}
                srcSet={p.thumbnailUrl ? `${p.thumbnailUrl} 400w, ${p.url} 1800w` : undefined}
                sizes={p.thumbnailUrl ? SIZES : undefined}
                alt={i === 0 ? garment.name || '' : `${garment.name || 'Outfit'} — photo ${i + 1}`}
                decoding="async"
                loading={i === 0 ? undefined : 'lazy'}
                fetchpriority={i === 0 ? 'high' : undefined}
                draggable={false}
                onError={() => setFailed((prev) => new Set(prev).add(i))}
              />
            </div>
          ),
        )}
      </div>
      {visible.length > 1 && (
        <>
          <button type="button" className="garment-gallery-nav prev" aria-label="Previous photo" disabled={index === 0} onClick={() => goTo(index - 1)}>
            <span className="material-symbols-outlined" aria-hidden="true">chevron_left</span>
          </button>
          <button
            type="button"
            className="garment-gallery-nav next"
            aria-label="Next photo"
            disabled={index >= visible.length - 1}
            onClick={() => goTo(index + 1)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">chevron_right</span>
          </button>
          <div className="garment-gallery-dots">
            {visible.map((p, i) => (
              <button
                type="button"
                key={p.url}
                className={`garment-gallery-dot${i === index ? ' active' : ''}`}
                aria-label={`Show photo ${i + 1} of ${visible.length}`}
                aria-current={i === index ? 'true' : undefined}
                onClick={() => goTo(i)}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
