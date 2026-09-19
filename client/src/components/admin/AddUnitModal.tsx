import { FormEvent, useState } from 'react';
import AdminModal from './AdminModal';
import { AdminApiError, createUnit, suggestUnitId } from '../../lib/admin/units';
import { useToast } from './ToastProvider';

const ALL_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

type ProductOption = { id: string; name: string };

type Props = {
  products: ProductOption[];
  defaultProductId?: string;
  onClose: () => void;
  onSaved: () => void;
};

// Admin can type any 4-digit ID (validated server-side against the
// database's unique index — see server/routes/admin/units.js and the
// InventoryUnit model) or fetch a suggestion as a convenience. The
// suggestion is never the source of truth for uniqueness.
export default function AddUnitModal({ products, defaultProductId, onClose, onSaved }: Props) {
  const { showSuccess, showError } = useToast();
  const [productId, setProductId] = useState(defaultProductId || products[0]?.id || '');
  const [unitId, setUnitId] = useState('');
  const [size, setSize] = useState('M');
  const [condition, setCondition] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  async function handleSuggest() {
    setSuggesting(true);
    try {
      setUnitId(await suggestUnitId());
    } catch (err) {
      showError(err instanceof AdminApiError ? err.message : 'Could not suggest a Unit ID.');
    } finally {
      setSuggesting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!productId) next.productId = 'Choose a product.';
    if (!/^[1-9]\d{3}$/.test(unitId.trim())) next.unitId = 'Must be exactly 4 digits and cannot start with 0 (1000-9999).';
    if (!ALL_SIZES.includes(size)) next.size = 'Choose a size.';
    setErrors(next);
    if (Object.keys(next).length) return;

    setSubmitting(true);
    try {
      await createUnit({ productId, unitId: unitId.trim(), size, condition: condition.trim() || undefined });
      showSuccess(`Unit ${unitId.trim()} added.`);
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof AdminApiError) {
        setErrors(err.fields || {});
        showError(err.message);
      } else {
        showError('Could not add the unit.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AdminModal title="Add Physical Unit" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <div className="admin-form-grid">
          <div>
            <label className="field-label">Product</label>
            <select className={`field-input ${errors.productId ? 'field-invalid' : ''}`} value={productId} onChange={(e) => setProductId(e.target.value)}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {errors.productId && <p className="field-error">{errors.productId}</p>}
          </div>

          <div>
            <label className="field-label">Size</label>
            <select className={`field-input ${errors.size ? 'field-invalid' : ''}`} value={size} onChange={(e) => setSize(e.target.value)}>
              {ALL_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {errors.size && <p className="field-error">{errors.size}</p>}
          </div>

          <div>
            <label className="field-label">Unit ID</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                className={`field-input ${errors.unitId ? 'field-invalid' : ''}`}
                value={unitId}
                onChange={(e) => setUnitId(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="1047"
                inputMode="numeric"
                maxLength={4}
              />
              <button type="button" className="admin-btn-ghost" onClick={handleSuggest} disabled={suggesting} style={{ whiteSpace: 'nowrap' }}>
                {suggesting ? 'Finding…' : 'Suggest'}
              </button>
            </div>
            {errors.unitId && <p className="field-error">{errors.unitId}</p>}
          </div>

          <div>
            <label className="field-label">Condition (optional)</label>
            <input className="field-input" value={condition} onChange={(e) => setCondition(e.target.value)} placeholder="e.g. New" />
          </div>
        </div>

        <div className="admin-form-actions">
          <button type="button" className="admin-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="admin-btn-primary" disabled={submitting}>
            {submitting ? 'Adding…' : 'Add Unit'}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}
