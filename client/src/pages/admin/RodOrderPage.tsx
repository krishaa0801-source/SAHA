import { PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AdminApiError, RodProduct, fetchRod, saveRodOrder } from '../../lib/admin/products';
import { Category, fetchCategories } from '../../lib/admin/categories';
import { useToast } from '../../components/admin/ToastProvider';

// One rod = one category, exactly as public/vault.html renders it (one rod
// section per category). Positions are 1-based and sequential within the
// rod; the server owns the numbering (server/services/rodOrder.js), so this
// screen only ever sends the complete ordered id list and re-renders
// whatever comes back.

const STATUS_LABEL: Record<RodProduct['status'], string> = {
  available: 'Available',
  rented: 'Rented',
  hidden: 'Hidden',
};

// Fallback row pitch for the drag maths, used only if the list somehow
// can't be measured (it always can once a row is on screen).
const FALLBACK_ROW_STEP = 68;

function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to) return list;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export default function RodOrderPage() {
  const { showSuccess, showError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [slug, setSlug] = useState(searchParams.get('rod') || '');
  const [items, setItems] = useState<RodProduct[] | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Drag state. The ref holds everything the pointer handlers need to run
  // without re-rendering; only the two bits that actually affect painting
  // (which row is lifted, and by how much) live in React state.
  const listRef = useRef<HTMLUListElement>(null);
  const drag = useRef<{
    id: string;
    pointerId: number;
    startY: number;
    startIndex: number;
    currentIndex: number;
    step: number;
    count: number;
    active: boolean;
  } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState(0);

  const currentIds = items ? items.map((i) => i.id) : [];
  const dirty = items !== null && !sameOrder(currentIds, savedIds);

  useEffect(() => {
    let cancelled = false;
    fetchCategories()
      .then((cats) => {
        if (cancelled) return;
        setCategories(cats);
        // Land on a real rod on first open, without needing a category to
        // be picked before anything is visible.
        setSlug((current) => current || cats[0]?.slug || '');
      })
      .catch((err) => showError(err instanceof Error ? err.message : 'Could not load categories.'));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(
    (rodSlug: string) => {
      if (!rodSlug) return;
      setLoading(true);
      fetchRod(rodSlug)
        .then((rod) => {
          setItems(rod.products);
          setSavedIds(rod.products.map((p) => p.id));
        })
        .catch((err) => showError(err instanceof Error ? err.message : 'Could not load this rod.'))
        .finally(() => setLoading(false));
    },
    [showError]
  );

  useEffect(() => {
    if (!slug) return;
    // Keep the chosen rod in the URL so a refresh (or a shared link) comes
    // back to the same rod instead of the first one.
    setSearchParams(slug ? { rod: slug } : {}, { replace: true });
    load(slug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Last line of defence against losing an unsaved arrangement — a browser
  // refresh or tab close. In-app navigation is guarded by the confirm() in
  // the rod picker below.
  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  function moveTo(from: number, to: number) {
    setItems((prev) => {
      if (!prev || to < 0 || to >= prev.length) return prev;
      return moveItem(prev, from, to);
    });
  }

  // The drag is tracked on `window`, not on the row, and deliberately NOT
  // with setPointerCapture: reordering the list moves the dragged <li> in
  // the DOM, and Chromium treats that move as a removal — it silently
  // releases the capture, which froze a drag dead after its first slot.
  // Listening on the window is immune to the row being re-parented.
  const handleDragMove = useCallback((e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;

    // pageY, not clientY: a rod can be taller than the viewport, and
    // document-relative coordinates keep the slot maths right even if the
    // admin scrolls the wheel part-way through a drag.
    const delta = e.pageY - d.startY;
    // A few pixels of slack so a click on a row isn't read as a drag.
    if (!d.active) {
      if (Math.abs(delta) < 4) return;
      d.active = true;
      setDragId(d.id);
    }

    // Where the pointer has carried the row to, in whole slots. Measured
    // from where the drag STARTED, so it stays correct no matter how many
    // times the list has already reshuffled underneath.
    const target = Math.max(0, Math.min(d.count - 1, d.startIndex + Math.round(delta / d.step)));
    if (target !== d.currentIndex) {
      // The list reorders live rather than at drop time — that IS the drop
      // indicator: the gap opens where the garment will land and every
      // position number renumbers immediately.
      const from = d.currentIndex;
      d.currentIndex = target;
      setItems((prev) => (prev ? moveItem(prev, from, target) : prev));
    }
    // Keep the lifted row under the pointer after its slot has changed.
    setDragOffset(delta - (d.currentIndex - d.startIndex) * d.step);
  }, []);

  const handleDragEnd = useCallback((e: PointerEvent) => {
    const d = drag.current;
    if (d && d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragId(null);
    setDragOffset(0);
  }, []);

  // One set of listeners for the lifetime of the screen — cheaper than
  // adding/removing them per drag, and guarantees a drag can't outlive the
  // page with listeners still attached.
  useEffect(() => {
    window.addEventListener('pointermove', handleDragMove);
    window.addEventListener('pointerup', handleDragEnd);
    window.addEventListener('pointercancel', handleDragEnd);
    return () => {
      window.removeEventListener('pointermove', handleDragMove);
      window.removeEventListener('pointerup', handleDragEnd);
      window.removeEventListener('pointercancel', handleDragEnd);
    };
  }, [handleDragMove, handleDragEnd]);

  function handlePointerDown(e: ReactPointerEvent<HTMLLIElement>, index: number, id: string) {
    if (!items || items.length < 2 || saving) return;
    const target = e.target as HTMLElement;
    // The move up/down buttons are a keyboard/click path to the same
    // reorder — they must not start a drag.
    if (target.closest('button')) return;
    // A mouse can grab the row anywhere; touch and pen must use the handle,
    // so a finger dragged across the list still scrolls the page (the
    // handle alone opts out of that with touch-action: none).
    if (e.pointerType !== 'mouse' && !target.closest('.admin-rod-handle')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const rows = listRef.current?.querySelectorAll<HTMLLIElement>('.admin-rod-row');
    let step = FALLBACK_ROW_STEP;
    if (rows && rows.length > 1) {
      step = rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top;
    } else if (rows && rows.length === 1) {
      step = rows[0].getBoundingClientRect().height;
    }
    if (!step) step = FALLBACK_ROW_STEP;

    // Note the row is NOT marked as dragging yet — that waits for the
    // movement threshold below, so a plain click doesn't flash the lifted
    // style.
    drag.current = { id, pointerId: e.pointerId, startY: e.pageY, startIndex: index, currentIndex: index, step, count: items.length, active: false };
    // Stops the browser starting a text selection across the list as soon
    // as the mouse moves. Touch/pen never reach here without the handle,
    // whose touch-action: none already suppresses scrolling.
    if (e.pointerType === 'mouse') e.preventDefault();
  }

  function handleSelectRod(nextSlug: string) {
    if (nextSlug === slug) return;
    if (dirty && !window.confirm('This rod has unsaved order changes. Discard them and switch rods?')) return;
    setItems(null);
    setSavedIds([]);
    drag.current = null;
    setDragId(null);
    setDragOffset(0);
    setSlug(nextSlug);
  }

  function handleReset() {
    if (!items) return;
    const byId = new Map(items.map((i) => [i.id, i]));
    setItems(savedIds.map((id) => byId.get(id)).filter((i): i is RodProduct => Boolean(i)));
  }

  async function handleSave() {
    if (!items || !dirty || saving) return;
    // Snapshot of what's on the rod right now, so a failed save can put the
    // list back exactly as it was rather than leaving the admin looking at
    // an order the database doesn't have.
    const previous = items;
    setSaving(true);
    try {
      const rod = await saveRodOrder(slug, items.map((i) => i.id));
      setItems(rod.products);
      setSavedIds(rod.products.map((p) => p.id));
      showSuccess('Rod order saved.');
    } catch (err) {
      const byId = new Map(previous.map((i) => [i.id, i]));
      setItems(savedIds.map((id) => byId.get(id)).filter((i): i is RodProduct => Boolean(i)));
      showError(err instanceof Error ? err.message : 'Could not save the rod order.');
      // 409 = the rod itself changed (another admin added or removed a
      // product), so the restored order is stale too — pull the real one.
      if (err instanceof AdminApiError && err.status === 409) load(slug);
    } finally {
      setSaving(false);
    }
  }

  const rodName = categories?.find((c) => c.slug === slug)?.name || '';

  return (
    <div>
      <div className="admin-page-header">
        <h1 className="admin-page-title">Rod Order</h1>
        <div className="admin-rod-header-actions">
          {dirty && (
            <button className="admin-btn-ghost" type="button" onClick={handleReset} disabled={saving}>
              <span className="material-symbols-outlined text-base">undo</span>
              Reset
            </button>
          )}
          <button className="admin-btn-primary" type="button" onClick={handleSave} disabled={!dirty || saving}>
            {saving && <span className="spinner" />}
            <span className="material-symbols-outlined text-base">save</span>
            Save Order
          </button>
        </div>
      </div>

      <div className="admin-inline-form card">
        <select
          className="field-input"
          value={slug}
          onChange={(e) => handleSelectRod(e.target.value)}
          aria-label="Choose a rod"
          disabled={categories === null}
        >
          {categories === null && <option value="">Loading rods…</option>}
          {categories?.length === 0 && <option value="">No categories yet</option>}
          {categories?.map((c) => (
            <option key={c._id} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
        <span className={`admin-rod-dirty ${dirty ? 'on' : ''}`}>
          {dirty ? (
            <>
              <span className="material-symbols-outlined text-base">edit_note</span>
              Unsaved changes
            </>
          ) : (
            <>
              <span className="material-symbols-outlined text-base">check_circle</span>
              All changes saved
            </>
          )}
        </span>
      </div>

      <p className="admin-hint admin-rod-hint">
        Drag a garment to a new spot on the rod — everything else shifts to make room, and the numbers are its live
        left-to-right order in the Style Vault. On a touchscreen, drag by the <span className="material-symbols-outlined text-base align-middle">drag_indicator</span> handle. Nothing is
        live until you press Save Order.
      </p>

      {categories !== null && categories.length === 0 ? (
        <div className="card admin-empty-state">
          <span className="material-symbols-outlined text-4xl">category</span>
          <p>There are no categories yet — add one on the Categories page, and its rod will show up here.</p>
        </div>
      ) : loading || items === null ? (
        <div className="admin-loading">
          <span className="spinner" /> Loading rod…
        </div>
      ) : items.length === 0 ? (
        <div className="card admin-empty-state">
          <span className="material-symbols-outlined text-4xl">checkroom</span>
          <p>
            {rodName ? `Nothing hanging on the ${rodName} rod yet` : 'This rod is empty'} — add a product in this
            category and it will appear here.
          </p>
        </div>
      ) : (
        <div className="card admin-rod-card">
          <div className="admin-rod-bar" aria-hidden="true" />
          <ul className={`admin-rod-list ${dragId ? 'dragging' : ''}`} ref={listRef}>
            {items.map((item, index) => (
              <li
                key={item.id}
                className={`admin-rod-row ${dragId === item.id ? 'dragging' : ''}`}
                style={dragId === item.id ? { transform: `translateY(${dragOffset}px)` } : undefined}
                onPointerDown={(e) => handlePointerDown(e, index, item.id)}
              >
                <span className="admin-rod-handle material-symbols-outlined" aria-hidden="true">
                  drag_indicator
                </span>
                <span className="admin-rod-pos">{index + 1}</span>
                <img className="admin-rod-thumb" src={item.image} alt="" loading="lazy" />
                <span className="admin-rod-meta">
                  <span className="admin-list-title">{item.name}</span>
                  <span className="admin-list-sub">{item.brand || '—'}</span>
                </span>
                {/* Always rendered, even when empty: the row is a fixed
                    column grid, so a missing child would shift the status
                    badge and actions out of alignment with the other rows. */}
                <span
                  className="admin-rod-elsewhere"
                  title={
                    item.rods && item.rods.length > 1
                      ? `Also hangs on ${item.rods.length - 1} other rod${item.rods.length === 2 ? '' : 's'} — reordering this rod won't move it there`
                      : undefined
                  }
                >
                  {item.rods && item.rods.length > 1 && (
                    <>
                      <span className="material-symbols-outlined text-base">link</span>
                      +{item.rods.length - 1}
                    </>
                  )}
                </span>
                <span className={`status-badge status-${item.status}`}>{STATUS_LABEL[item.status]}</span>
                <span className="admin-row-actions">
                  <button
                    type="button"
                    title="Move up"
                    aria-label={`Move ${item.name} up`}
                    disabled={index === 0 || saving}
                    onClick={() => moveTo(index, index - 1)}
                  >
                    <span className="material-symbols-outlined text-base">keyboard_arrow_up</span>
                  </button>
                  <button
                    type="button"
                    title="Move down"
                    aria-label={`Move ${item.name} down`}
                    disabled={index === items.length - 1 || saving}
                    onClick={() => moveTo(index, index + 1)}
                  >
                    <span className="material-symbols-outlined text-base">keyboard_arrow_down</span>
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <p className="admin-result-count admin-rod-count">
            {items.length} garment{items.length === 1 ? '' : 's'} on this rod
          </p>
        </div>
      )}
    </div>
  );
}
