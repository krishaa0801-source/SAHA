import { useEffect, useState } from 'react';
import { AdminApiError, AdminUnit, UnitStatus, fetchAdminUnits, updateUnitStatus } from '../../lib/admin/units';
import { fetchAdminProducts } from '../../lib/admin/products';
import UnitTable from '../../components/admin/UnitTable';
import AddUnitModal from '../../components/admin/AddUnitModal';
import UnitDetailModal from '../../components/admin/UnitDetailModal';
import { useToast } from '../../components/admin/ToastProvider';

const ALL_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

export default function UnitsPage() {
  const { showSuccess, showError } = useToast();
  const [units, setUnits] = useState<AdminUnit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);

  const [productId, setProductId] = useState('');
  const [size, setSize] = useState('');
  const [status, setStatus] = useState<UnitStatus | ''>('');
  const [q, setQ] = useState('');

  const [showAdd, setShowAdd] = useState(false);
  const [detailUnit, setDetailUnit] = useState<AdminUnit | null>(null);

  function load() {
    fetchAdminUnits({ productId: productId || undefined, size: size || undefined, status: status || undefined, q: q || undefined, limit: 100 })
      .then((data) => {
        setUnits(data.units);
        setTotal(data.total);
      })
      .catch((err) => showError(err instanceof Error ? err.message : 'Could not load units.'));
  }

  useEffect(() => {
    // A wide-enough page to cover a boutique catalog's full product list
    // for the filter/add-unit dropdown — see fetchAdminProducts' own
    // 100-item cap in server/routes/admin/products.js.
    fetchAdminProducts({ sort: 'name', limit: 100 })
      .then((data) => setProducts(data.products.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, size, status, q]);

  async function handleStatusChange(unit: AdminUnit, next: UnitStatus) {
    setBusyId(unit.id);
    try {
      await updateUnitStatus(unit.id, next);
      showSuccess(`Unit ${unit.unitId} is now ${next.replace(/_/g, ' ')}.`);
      load();
    } catch (err) {
      showError(err instanceof AdminApiError ? err.message : 'Could not update the unit.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="admin-page-header">
        <h1 className="admin-page-title">Inventory Units</h1>
        <button className="admin-btn-primary" onClick={() => setShowAdd(true)} disabled={!products.length}>
          <span className="material-symbols-outlined text-base">add</span>
          Add Unit
        </button>
      </div>

      <div className="admin-filter-bar card">
        <select className="field-input" value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">All products</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="field-input" value={size} onChange={(e) => setSize(e.target.value)}>
          <option value="">All sizes</option>
          {ALL_SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select className="field-input" value={status} onChange={(e) => setStatus(e.target.value as UnitStatus | '')}>
          <option value="">All statuses</option>
          <option value="available">Available</option>
          <option value="reserved">Reserved</option>
          <option value="in_transit_to_customer">In Transit</option>
          <option value="rented">Rented</option>
          <option value="returning">Returning</option>
          <option value="inspection">Inspection</option>
          <option value="cleaning">Cleaning</option>
          <option value="damaged">Damaged</option>
          <option value="maintenance">Maintenance</option>
          <option value="retired">Retired</option>
        </select>
        <input className="field-input" placeholder="Search Unit ID…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 180 }} />
      </div>

      {units === null ? (
        <div className="admin-loading">
          <span className="spinner" /> Loading units…
        </div>
      ) : (
        <>
          <p className="admin-result-count">
            {total} unit{total === 1 ? '' : 's'}
          </p>
          <UnitTable units={units} busyId={busyId} onStatusChange={handleStatusChange} onView={setDetailUnit} />
        </>
      )}

      {showAdd && <AddUnitModal products={products} defaultProductId={productId || undefined} onClose={() => setShowAdd(false)} onSaved={load} />}
      {detailUnit && <UnitDetailModal unit={detailUnit} onClose={() => setDetailUnit(null)} />}
    </div>
  );
}
