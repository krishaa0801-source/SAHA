import { AdminUnit, UNIT_STATUSES, UnitStatus } from '../../lib/admin/units';

type Props = {
  units: AdminUnit[];
  busyId: string | null;
  onStatusChange: (unit: AdminUnit, status: UnitStatus) => void;
  onView: (unit: AdminUnit) => void;
};

const STATUS_LABEL: Record<UnitStatus, string> = {
  available: 'Available',
  reserved: 'Reserved',
  in_transit_to_customer: 'In Transit',
  rented: 'Rented',
  returning: 'Returning',
  inspection: 'Inspection',
  cleaning: 'Cleaning',
  damaged: 'Damaged',
  maintenance: 'Maintenance',
  retired: 'Retired',
};

// Inline colors rather than new CSS classes per status — the base
// .status-badge class (client/src/index.css) already handles shape/type,
// this just varies the two colors per state.
const STATUS_COLOR: Record<UnitStatus, { bg: string; fg: string; border: string }> = {
  available: { bg: 'rgba(34,197,94,0.15)', fg: '#4ade80', border: 'rgba(74,222,128,0.3)' },
  reserved: { bg: 'rgba(201,163,107,0.15)', fg: '#c9a36b', border: 'rgba(201,163,107,0.3)' },
  in_transit_to_customer: { bg: 'rgba(96,165,250,0.15)', fg: '#60a5fa', border: 'rgba(96,165,250,0.3)' },
  rented: { bg: 'rgba(168,85,247,0.15)', fg: '#c084fc', border: 'rgba(192,132,252,0.3)' },
  returning: { bg: 'rgba(96,165,250,0.15)', fg: '#60a5fa', border: 'rgba(96,165,250,0.3)' },
  inspection: { bg: 'rgba(250,204,21,0.15)', fg: '#facc15', border: 'rgba(250,204,21,0.3)' },
  cleaning: { bg: 'rgba(250,204,21,0.15)', fg: '#facc15', border: 'rgba(250,204,21,0.3)' },
  damaged: { bg: 'rgba(239,68,68,0.15)', fg: '#f87171', border: 'rgba(248,113,113,0.3)' },
  maintenance: { bg: 'rgba(239,68,68,0.15)', fg: '#f87171', border: 'rgba(248,113,113,0.3)' },
  retired: { bg: 'rgba(148,163,184,0.15)', fg: '#94a3b8', border: 'rgba(148,163,184,0.3)' },
};

export default function UnitTable({ units, busyId, onStatusChange, onView }: Props) {
  if (!units.length) {
    return (
      <div className="card admin-empty-state">
        <span className="material-symbols-outlined text-4xl">inventory_2</span>
        <p>No physical units match these filters yet.</p>
      </div>
    );
  }

  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>Unit ID</th>
            <th>Product</th>
            <th>Size</th>
            <th>Status</th>
            <th>Condition</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {units.map((u) => {
            const color = STATUS_COLOR[u.status];
            return (
              <tr key={u.id} className={busyId === u.id ? 'busy' : ''}>
                <td>
                  <div className="admin-table-name" style={{ fontVariantNumeric: 'tabular-nums' }}>{u.unitId}</div>
                </td>
                <td>
                  <div className="admin-table-name">{u.product?.name || '(deleted product)'}</div>
                  <div className="admin-table-brand">{u.product?.brand}</div>
                </td>
                <td>{u.size}</td>
                <td>
                  <select
                    className="field-input"
                    style={{ padding: '4px 8px', fontSize: '0.75rem', background: color.bg, color: color.fg, border: `1px solid ${color.border}` }}
                    value={u.status}
                    disabled={busyId === u.id}
                    onChange={(e) => onStatusChange(u, e.target.value as UnitStatus)}
                  >
                    {UNIT_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <span className="admin-table-brand">{u.condition || '—'}</span>
                </td>
                <td>
                  <div className="admin-row-actions">
                    <button title="View unit details" onClick={() => onView(u)}>
                      <span className="material-symbols-outlined text-base">visibility</span>
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
