import { FormEvent, useEffect, useState } from 'react';
import { fetchPricingSettings, PricingSettings, savePricingSettings } from '../../lib/admin/pricing';
import { useToast } from '../../components/admin/ToastProvider';

// Global rental pricing tiers + delivery-charge PIN groups
// (server/models/PricingSettings.js). Base rental price and security
// deposit stay per product, on the product form. Inputs are kept as
// strings while editing; the server validates and normalises on save.

type TierRow = { fromDay: string; multiplier: string };
type GroupRow = { name: string; charge: string; pincodes: string };

function toRows(s: PricingSettings): { tiers: TierRow[]; groups: GroupRow[] } {
  return {
    tiers: s.tiers.map((t) => ({ fromDay: String(t.fromDay), multiplier: String(t.multiplier) })),
    groups: s.deliveryGroups.map((g) => ({ name: g.name, charge: String(g.charge), pincodes: g.pincodes.join(', ') })),
  };
}

// The day range each tier covers, as customers will see it.
function rangeLabel(tiers: TierRow[], i: number): string {
  const from = Number(tiers[i].fromDay);
  const next = tiers[i + 1] ? Number(tiers[i + 1].fromDay) : null;
  if (!Number.isFinite(from) || from < 1) return '—';
  if (next === null) return `${from}+ days`;
  if (!Number.isFinite(next) || next - 1 < from) return '—';
  return next - 1 === from ? `${from} day${from === 1 ? '' : 's'}` : `${from}–${next - 1} days`;
}

const EXAMPLE_PRICE = 1000;

export default function PricingPage() {
  const { showSuccess, showError } = useToast();
  const [tiers, setTiers] = useState<TierRow[] | null>(null);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchPricingSettings()
      .then((s) => {
        const rows = toRows(s);
        setTiers(rows.tiers);
        setGroups(rows.groups);
      })
      .catch((err) => showError(err instanceof Error ? err.message : 'Could not load pricing settings.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateTier(i: number, patch: Partial<TierRow>) {
    setTiers((list) => list && list.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  }

  function updateGroup(i: number, patch: Partial<GroupRow>) {
    setGroups((list) => list.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!tiers) return;
    setSaving(true);
    try {
      const saved = await savePricingSettings({
        tiers: tiers.map((t) => ({ fromDay: Number(t.fromDay), multiplier: Number(t.multiplier) })),
        deliveryGroups: groups.map((g) => ({
          name: g.name,
          charge: Number(g.charge),
          pincodes: g.pincodes.split(/[\s,]+/).filter(Boolean),
        })),
      });
      const rows = toRows(saved);
      setTiers(rows.tiers);
      setGroups(rows.groups);
      showSuccess('Pricing & delivery settings saved.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not save the settings.');
    } finally {
      setSaving(false);
    }
  }

  if (tiers === null) {
    return (
      <div>
        <h1 className="admin-page-title">Pricing &amp; Delivery</h1>
        <div className="admin-loading">
          <span className="spinner" /> Loading settings…
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave}>
      <h1 className="admin-page-title">Pricing &amp; Delivery</h1>

      <div className="card admin-pricing-card">
        <h2 className="admin-section-title">Rental pricing tiers</h2>
        <p className="admin-pricing-help">
          A rental is a one-time fee: the product's Base Rental Price × the multiplier for the number of days rented. Each tier runs until the
          next one starts. Base price and security deposit are set on each product.
        </p>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Starts on day</th>
                <th>Covers</th>
                <th>Multiplier</th>
                <th>Example (₹{EXAMPLE_PRICE.toLocaleString('en-IN')} base)</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {tiers.map((t, i) => (
                <tr key={i}>
                  <td>
                    <input
                      className="field-input admin-pricing-num"
                      type="number"
                      min={1}
                      step={1}
                      value={t.fromDay}
                      disabled={i === 0}
                      onChange={(e) => updateTier(i, { fromDay: e.target.value })}
                      aria-label={`Tier ${i + 1} starting day`}
                    />
                  </td>
                  <td>{rangeLabel(tiers, i)}</td>
                  <td>
                    <input
                      className="field-input admin-pricing-num"
                      type="number"
                      min={0.01}
                      step={0.01}
                      value={t.multiplier}
                      onChange={(e) => updateTier(i, { multiplier: e.target.value })}
                      aria-label={`Tier ${i + 1} multiplier`}
                    />
                  </td>
                  <td>{Number.isFinite(Number(t.multiplier)) ? `₹${Math.round(EXAMPLE_PRICE * Number(t.multiplier)).toLocaleString('en-IN')}` : '—'}</td>
                  <td>
                    {i > 0 && (
                      <div className="admin-row-actions">
                        <button type="button" className="danger" title="Remove tier" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>
                          <span className="material-symbols-outlined text-base">delete</span>
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          className="admin-btn-ghost"
          onClick={() => {
            const last = Number(tiers[tiers.length - 1].fromDay) || 1;
            setTiers([...tiers, { fromDay: String(last + 1), multiplier: tiers[tiers.length - 1].multiplier }]);
          }}
        >
          <span className="material-symbols-outlined text-base">add</span>
          Add tier
        </button>
      </div>

      <div className="card admin-pricing-card">
        <h2 className="admin-section-title">Delivery charges by PIN code</h2>
        <p className="admin-pricing-help">
          Delivery is <strong>free</strong> for any PIN code not listed here. List exact 6-digit PIN codes, or a prefix ending in * (e.g.{' '}
          <code>4006*</code> covers every PIN starting 4006), separated by commas or new lines. If a PIN is in more than one group, the first
          group wins. The charge shown at checkout is the charge paid.
        </p>
        {groups.length === 0 && <p className="admin-pricing-help">No delivery groups — every order is delivered free.</p>}
        {groups.map((g, i) => (
          <div className="admin-pricing-group" key={i}>
            <div className="admin-pricing-group-head">
              <label className="field-label">
                Group name
                <input className="field-input" value={g.name} onChange={(e) => updateGroup(i, { name: e.target.value })} placeholder="e.g. Thane & Navi Mumbai" />
              </label>
              <label className="field-label">
                Delivery charge (₹)
                <input
                  className="field-input admin-pricing-num"
                  type="number"
                  min={0}
                  step={1}
                  value={g.charge}
                  onChange={(e) => updateGroup(i, { charge: e.target.value })}
                />
              </label>
              <div className="admin-row-actions">
                <button type="button" className="danger" title="Remove group" onClick={() => setGroups(groups.filter((_, j) => j !== i))}>
                  <span className="material-symbols-outlined text-base">delete</span>
                </button>
              </div>
            </div>
            <label className="field-label">
              PIN codes
              <textarea
                className="field-input"
                rows={2}
                value={g.pincodes}
                onChange={(e) => updateGroup(i, { pincodes: e.target.value })}
                placeholder="400601, 400602, 4007*"
              />
            </label>
          </div>
        ))}
        <button type="button" className="admin-btn-ghost" onClick={() => setGroups([...groups, { name: '', charge: '', pincodes: '' }])}>
          <span className="material-symbols-outlined text-base">add</span>
          Add delivery group
        </button>
      </div>

      <div className="admin-pricing-actions">
        <button className="admin-btn-primary" type="submit" disabled={saving}>
          {saving && <span className="spinner" />}
          Save settings
        </button>
      </div>
    </form>
  );
}
