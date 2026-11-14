import { FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AdminApiError,
  EMPTY_FIT_PROFILE,
  GalleryEntry,
  ProductFormFields,
  createProduct,
  fetchAdminProduct,
  updateProduct,
} from '../../lib/admin/products';
import { Category, fetchCategories } from '../../lib/admin/categories';
import HangerImageUploader from '../../components/admin/HangerImageUploader';
import GalleryUploader from '../../components/admin/GalleryUploader';
import SizeQuantityEditor from '../../components/admin/SizeQuantityEditor';
import FitProfileEditor, { validateFitProfile } from '../../components/admin/FitProfileEditor';
import { useToast } from '../../components/admin/ToastProvider';

const EMPTY_FIELDS: ProductFormFields = {
  name: '',
  category: '',
  rods: [],
  brand: '',
  description: '',
  color: '',
  material: '',
  price: 0,
  securityDeposit: 0,
  status: 'available',
  sizes: [],
  fitProfile: EMPTY_FIT_PROFILE,
};

export default function ProductFormPage() {
  const { id } = useParams();
  const isEdit = id !== 'new' && Boolean(id);
  const navigate = useNavigate();
  const { showSuccess, showError } = useToast();

  const [categories, setCategories] = useState<Category[]>([]);
  const [fields, setFields] = useState<ProductFormFields>(EMPTY_FIELDS);
  const [hangerExistingUrl, setHangerExistingUrl] = useState<string | undefined>(undefined);
  const [hangerFile, setHangerFile] = useState<File | null>(null);
  const [galleryEntries, setGalleryEntries] = useState<GalleryEntry[]>([]);
  const [priceInput, setPriceInput] = useState('');
  const [depositInput, setDepositInput] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(isEdit);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCategories()
      .catch(() => [])
      .then((cats) => {
        if (!cancelled) setCategories(cats || []);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isEdit) return;
    let cancelled = false;
    fetchAdminProduct(id!)
      .then((product) => {
        if (cancelled) return;
        setFields({
          name: product.name,
          category: product.category,
          // Falls back to the primary rod for garments that predate
          // multi-rod, so the form opens showing exactly where it hangs.
          rods: product.rods?.length ? product.rods : [product.category],
          brand: product.brand,
          description: product.description,
          color: product.color || '',
          material: product.material || '',
          price: product.price,
          securityDeposit: product.securityDeposit,
          status: product.status,
          sizes: product.sizes,
          fitProfile: product.fitProfile ?? EMPTY_FIT_PROFILE,
        });
        setPriceInput(String(product.price));
        setDepositInput(String(product.securityDeposit));
        setHangerExistingUrl(product.image);
        setGalleryEntries(product.galleryImages.map((g) => ({ type: 'existing' as const, url: g.url, thumbnailUrl: g.thumbnailUrl })));
        setLoading(false);
      })
      .catch((err) => {
        showError(err instanceof Error ? err.message : 'Could not load this product.');
        navigate('/admin/products');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isEdit]);

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (!fields.name.trim()) next.name = 'Product name is required.';
    if (!fields.category) next.category = 'Choose a category.';
    if (!fields.rods.length) next.rods = 'Assign this garment to at least one rod.';
    if (!(fields.price > 0)) next.price = 'Base Rental Price must be greater than 0.';
    if (!(fields.securityDeposit > 0)) next.securityDeposit = 'Security Deposit must be greater than 0.';
    if (!fields.sizes.some((s) => s.quantity > 0)) next.sizes = 'Add at least one size with a stock quantity greater than 0.';
    if (!hangerFile && !hangerExistingUrl) next.image = 'A hanger image is required.';
    if (!galleryEntries.length) next.galleryImages = 'At least one product gallery image is required.';
    const fitError = validateFitProfile(fields.fitProfile, fields.sizes);
    if (fitError) next.fitProfile = fitError;
    return next;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length) {
      showError('Please fix the highlighted fields.');
      return;
    }

    setSubmitting(true);
    try {
      if (isEdit) {
        await updateProduct(id!, fields, hangerFile, galleryEntries);
        showSuccess('Product updated.');
      } else {
        await createProduct(fields, hangerFile!, galleryEntries.map((g) => (g as { type: 'new'; file: File }).file));
        showSuccess('Product created.');
      }
      navigate('/admin/products');
    } catch (err) {
      if (err instanceof AdminApiError && err.fields) {
        setErrors(err.fields);
      }
      showError(err instanceof Error ? err.message : 'Could not save the product.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="admin-loading">
        <span className="spinner" /> Loading product…
      </div>
    );
  }

  return (
    <div>
      <h1 className="admin-page-title">{isEdit ? 'Edit Product' : 'Add Product'}</h1>

      <form className="admin-product-form" onSubmit={handleSubmit}>
        <section className="card">
          <h2 className="admin-section-title">Basic Information</h2>
          <div className="admin-form-grid">
            <div>
              <label className="field-label">Product Name</label>
              <input
                className={`field-input ${errors.name ? 'field-invalid' : ''}`}
                value={fields.name}
                onChange={(e) => setFields({ ...fields, name: e.target.value })}
              />
              {errors.name && <p className="field-error">{errors.name}</p>}
            </div>
            <div>
              <label className="field-label">Category</label>
              <select
                className={`field-input ${errors.category ? 'field-invalid' : ''}`}
                value={fields.category}
                onChange={(e) => {
                  // The primary rod is always part of the rod set: swap it
                  // in place of the old primary rather than leaving a
                  // stale tick behind. The server enforces this too.
                  const next = e.target.value;
                  setFields((f) => ({
                    ...f,
                    category: next,
                    rods: [...new Set([next, ...f.rods.filter((r) => r !== f.category)])].filter(Boolean),
                  }));
                }}
              >
                <option value="">Select a category</option>
                {categories.map((c) => (
                  <option key={c._id} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
              {errors.category && <p className="field-error">{errors.category}</p>}
              {!categories.length && (
                <p className="admin-hint">No categories yet — create one on the Categories page first.</p>
              )}
              {Boolean(categories.length) && (
                <p className="admin-hint">Its main rod. Assign it to more rods below.</p>
              )}
            </div>
            <div>
              <label className="field-label">Brand</label>
              <input className="field-input" value={fields.brand} onChange={(e) => setFields({ ...fields, brand: e.target.value })} />
            </div>
            <div>
              <label className="field-label">Base Rental Price (₹)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                className={`field-input ${errors.price ? 'field-invalid' : ''}`}
                value={priceInput}
                onChange={(e) => {
                  setPriceInput(e.target.value);
                  setFields({ ...fields, price: parseFloat(e.target.value) || 0 });
                }}
              />
              {errors.price && <p className="field-error">{errors.price}</p>}
              <p className="admin-hint">
                One-time flat fee, multiplied by the rental-length tiers set in Pricing &amp; Delivery.
              </p>
            </div>
            <div>
              <label className="field-label">Security Deposit (₹)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                className={`field-input ${errors.securityDeposit ? 'field-invalid' : ''}`}
                value={depositInput}
                onChange={(e) => {
                  setDepositInput(e.target.value);
                  setFields({ ...fields, securityDeposit: parseFloat(e.target.value) || 0 });
                }}
              />
              {errors.securityDeposit && <p className="field-error">{errors.securityDeposit}</p>}
              <p className="admin-hint">Fully refundable, separate from the rental price. Never discounted or taxed.</p>
            </div>
            <div>
              <label className="field-label">Status</label>
              <select
                className="field-input"
                value={fields.status}
                onChange={(e) => setFields({ ...fields, status: e.target.value as ProductFormFields['status'] })}
              >
                <option value="available">Available</option>
                <option value="rented">Rented</option>
                <option value="hidden">Hidden</option>
              </select>
            </div>
          </div>
          <div className="mt-4">
            <label className="field-label">Description</label>
            <textarea
              className="field-input"
              rows={4}
              value={fields.description}
              onChange={(e) => setFields({ ...fields, description: e.target.value })}
            />
          </div>
          <div className="admin-form-grid mt-4">
            <div>
              <label className="field-label">Color</label>
              <input
                className="field-input"
                maxLength={60}
                placeholder="e.g. Black, Emerald green"
                value={fields.color}
                onChange={(e) => setFields({ ...fields, color: e.target.value })}
              />
            </div>
            <div>
              <label className="field-label">Material</label>
              <input
                className="field-input"
                maxLength={60}
                placeholder="e.g. Satin, Georgette"
                value={fields.material}
                onChange={(e) => setFields({ ...fields, material: e.target.value })}
              />
            </div>
          </div>
          <p className="admin-hint">Optional — customers can find this outfit by searching its color or material in the Style Vault.</p>
        </section>

        <section className="card">
          <h2 className="admin-section-title">Assign to Rods</h2>
          <p className="admin-hint admin-rods-hint">
            Tick every rod this garment should hang on. It stays one product — editing it here changes it everywhere,
            and it keeps a separate position on each rod, so reordering one rod never moves it on another.
          </p>
          {categories.length === 0 ? (
            <p className="admin-empty-inline">No rods yet — create a category first.</p>
          ) : (
            <div className={`admin-rods-grid ${errors.rods ? 'field-invalid' : ''}`}>
              {categories.map((c) => {
                const isPrimary = c.slug === fields.category;
                const checked = fields.rods.includes(c.slug);
                return (
                  <label key={c._id} className={`admin-rod-check ${checked ? 'on' : ''} ${isPrimary ? 'primary' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      // The primary rod can't be unticked here — changing it
                      // is what the Category select above is for. This keeps
                      // the "primary is always one of the rods" invariant
                      // visible rather than something the server silently
                      // corrects after the fact.
                      disabled={isPrimary}
                      onChange={(e) =>
                        setFields((f) => ({
                          ...f,
                          rods: e.target.checked ? [...f.rods, c.slug] : f.rods.filter((r) => r !== c.slug),
                        }))
                      }
                    />
                    <span className="admin-rod-check-name">{c.name}</span>
                    {isPrimary && <span className="admin-rod-check-tag">Main</span>}
                  </label>
                );
              })}
            </div>
          )}
          {errors.rods && <p className="field-error">{errors.rods}</p>}
          {fields.rods.length > 1 && (
            <p className="admin-hint">
              Hanging on {fields.rods.length} rods — one garment, {fields.rods.length} places on the site.
            </p>
          )}
        </section>

        <section className="card">
          <h2 className="admin-section-title">Sizes</h2>
          <SizeQuantityEditor value={fields.sizes} onChange={(sizes) => setFields({ ...fields, sizes })} error={errors.sizes} />
        </section>

        <section className="card">
          <h2 className="admin-section-title">Saha Fit Match</h2>
          <FitProfileEditor
            fitProfile={fields.fitProfile}
            sizes={fields.sizes}
            onFitProfileChange={(fitProfile) => setFields((f) => ({ ...f, fitProfile }))}
            onSizesChange={(sizes) => setFields((f) => ({ ...f, sizes }))}
            error={errors.fitProfile}
          />
        </section>

        <section className="card">
          <h2 className="admin-section-title">Hanger Image</h2>
          <HangerImageUploader
            existingUrl={hangerExistingUrl}
            categorySlug={fields.category}
            onFileSelected={setHangerFile}
            error={errors.image}
          />
        </section>

        <section className="card">
          <h2 className="admin-section-title">Product Gallery Images</h2>
          <GalleryUploader value={galleryEntries} onChange={setGalleryEntries} error={errors.galleryImages} />
        </section>

        <div className="admin-form-actions">
          <button type="button" className="admin-btn-ghost" onClick={() => navigate('/admin/products')}>
            Cancel
          </button>
          <button type="submit" className="admin-btn-primary" disabled={submitting}>
            {submitting && <span className="spinner" />}
            {isEdit ? 'Save Changes' : 'Create Product'}
          </button>
        </div>
      </form>
    </div>
  );
}
