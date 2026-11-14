import { FitProfile, FitType, LengthType, SizeFit, SizeRow, StretchLevel } from '../../lib/admin/products';

const STRETCH_LEVELS: StretchLevel[] = ['NONE', 'LOW', 'MEDIUM', 'HIGH'];
const FIT_TYPES: FitType[] = ['BODYCON', 'FITTED', 'REGULAR', 'RELAXED', 'OVERSIZED'];
const LENGTH_TYPES: LengthType[] = ['MINI', 'ABOVE_KNEE', 'KNEE', 'MIDI', 'MAXI', 'FLOOR'];

const EMPTY_SIZE_FIT: SizeFit = {
  bustMin: null,
  bustMax: null,
  waistMin: null,
  waistMax: null,
  hipMin: null,
  hipMax: null,
  length: null,
};

const RANGE_COLUMNS: { key: keyof SizeFit; label: string }[] = [
  { key: 'bustMin', label: 'Bust min' },
  { key: 'bustMax', label: 'Bust max' },
  { key: 'waistMin', label: 'Waist min' },
  { key: 'waistMax', label: 'Waist max' },
  { key: 'hipMin', label: 'Hips min' },
  { key: 'hipMax', label: 'Hips max' },
  { key: 'length', label: 'Shoulder→hem' },
];

function label(value: string): string {
  return value
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}

function isBlank(v: unknown): boolean {
  return v === null || v === undefined || String(v).trim() === '';
}

// Mirrors the server's checks (server/services/fitMatch/garmentInput.js)
// for instant feedback; the server re-validates everything regardless.
export function validateFitProfile(fitProfile: FitProfile, sizes: SizeRow[]): string | null {
  const problems: string[] = [];
  let anyRange = false;
  for (const row of sizes) {
    const fit = row.fit || EMPTY_SIZE_FIT;
    for (const [key, name] of [
      ['bust', 'bust'],
      ['waist', 'waist'],
      ['hip', 'hips'],
    ] as const) {
      const min = fit[`${key}Min`];
      const max = fit[`${key}Max`];
      if (isBlank(min) && isBlank(max)) continue;
      anyRange = true;
      if (isBlank(min) || isBlank(max)) problems.push(`Size ${row.size}: enter both a ${name} minimum and maximum, or leave both blank.`);
      else if (Number(min) > Number(max)) problems.push(`Size ${row.size}: ${name} minimum can't be greater than its maximum.`);
    }
  }
  if (anyRange && !fitProfile.stretchLevel) problems.push('Choose a stretch level — required once body ranges are entered.');
  if (anyRange && !fitProfile.fitType) problems.push('Choose a fit type — required once body ranges are entered.');
  return problems.length ? problems.join(' ') : null;
}

type Props = {
  fitProfile: FitProfile;
  sizes: SizeRow[];
  onFitProfileChange: (fitProfile: FitProfile) => void;
  onSizesChange: (sizes: SizeRow[]) => void;
  error?: string;
};

// Saha Fit Match data for this garment (BRD v1.0 §4.2): garment-level
// stretch / fit / length type, plus — per size offered — the BODY ranges
// that size accommodates and its shoulder-to-hem length, all in inches.
// Blank values are never estimated: the product is flagged incomplete in
// the product list and customers see "insufficient data" until filled in.
export default function FitProfileEditor({ fitProfile, sizes, onFitProfileChange, onSizesChange, error }: Props) {
  function setSizeFit(size: string, key: keyof SizeFit, value: string) {
    onSizesChange(
      sizes.map((row) => (row.size === size ? { ...row, fit: { ...EMPTY_SIZE_FIT, ...row.fit, [key]: value === '' ? null : value } } : row))
    );
  }

  const select = <T extends string>(field: keyof FitProfile, options: T[], title: string, hint: string) => (
    <div>
      <label className="field-label">{title}</label>
      <select
        className="field-input"
        value={fitProfile[field] ?? ''}
        onChange={(e) => onFitProfileChange({ ...fitProfile, [field]: e.target.value || null })}
      >
        <option value="">Not set</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ))}
      </select>
      <p className="admin-hint">{hint}</p>
    </div>
  );

  return (
    <div>
      <div className="admin-form-grid">
        {select('stretchLevel', STRETCH_LEVELS, 'Stretch Level', 'Required once body ranges are entered.')}
        {select('fitType', FIT_TYPES, 'Fit Type', 'Required once body ranges are entered.')}
        {select('lengthType', LENGTH_TYPES, 'Length Type', 'For dresses. Above Knee and Floor have no length ratio defined yet.')}
      </div>

      <p className="admin-hint admin-fit-hint">
        For each size, enter the <strong>body</strong> measurements it fits, in inches. For stretch garments enter the stretched
        range (e.g. bust 32–36). Shoulder→hem is the garment length from the top of the shoulder to the hem.
      </p>

      {sizes.length === 0 ? (
        <p className="admin-empty-inline">Choose the sizes above first.</p>
      ) : (
        <div className="admin-fit-table-wrap">
          <table className="admin-fit-table">
            <thead>
              <tr>
                <th>Size</th>
                {RANGE_COLUMNS.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sizes.map((row) => (
                <tr key={row.size}>
                  <td className="admin-fit-size">{row.size}</td>
                  {RANGE_COLUMNS.map((c) => (
                    <td key={c.key}>
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        inputMode="decimal"
                        className="admin-size-qty"
                        value={row.fit?.[c.key] ?? ''}
                        onChange={(e) => setSizeFit(row.size, c.key, e.target.value)}
                        aria-label={`${c.label} (inches) for size ${row.size}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}
