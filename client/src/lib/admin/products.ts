// Talks to /api/admin/products. Create/update use multipart form-data
// (a hanger image file + gallery image files + a JSON `sizes` field +
// a JSON `galleryImagesMeta` field describing the final gallery order —
// see server/routes/admin/products.js resolveGalleryImages for how the
// server reads that shape).
export type ProductStatus = 'available' | 'rented' | 'hidden';

// Saha Fit Match data for one size, in INCHES — body ranges the size
// accommodates plus its shoulder-to-hem length. Values are kept as typed
// (number or string) and validated on the server; blank = null = not set.
export type SizeFit = {
  bustMin: number | string | null;
  bustMax: number | string | null;
  waistMin: number | string | null;
  waistMax: number | string | null;
  hipMin: number | string | null;
  hipMax: number | string | null;
  length: number | string | null;
};

export type SizeRow = { size: string; quantity: number; fit?: SizeFit | null };

export type StretchLevel = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
export type FitType = 'BODYCON' | 'FITTED' | 'REGULAR' | 'RELAXED' | 'OVERSIZED';
export type LengthType = 'MINI' | 'ABOVE_KNEE' | 'KNEE' | 'MIDI' | 'MAXI' | 'FLOOR';

// Garment-level Fit Match characteristics (BRD v1.0 §4.2).
export type FitProfile = {
  stretchLevel: StretchLevel | null;
  fitType: FitType | null;
  lengthType: LengthType | null;
};

export const EMPTY_FIT_PROFILE: FitProfile = { stretchLevel: null, fitType: null, lengthType: null };

// What's still missing before Fit Match can fully assess the product —
// see server/services/fitMatch/garmentInput.js fitProfileStatus.
export type FitStatus = { bodyComplete: boolean; lengthComplete: boolean; missing: string[] };

export type GalleryImage = { url: string; thumbnailUrl: string };

export type AdminProduct = {
  id: string;
  name: string;
  category: string;
  brand: string;
  description: string;
  color: string;
  material: string;
  price: number;
  // Refundable, entirely separate from `price` — see server/services/pricing.js.
  securityDeposit: number;
  sizes: SizeRow[];
  image: string;
  galleryImages: GalleryImage[];
  status: ProductStatus;
  // 1-based slot on this product's PRIMARY rod (its category) — null only
  // for products that predate rod ordering. See server/services/rodOrder.js.
  rodPosition: number | null;
  // Every rod this one garment hangs on, primary first. One product record,
  // many rods — see server/models/RodAssignment.js.
  rods: string[];
  fitProfile: FitProfile;
  fitStatus: FitStatus;
  createdAt: string;
  updatedAt: string;
};

// The trimmed product shape the Rod Order screen works with.
export type RodProduct = {
  id: string;
  name: string;
  brand: string;
  image: string;
  status: ProductStatus;
  rodPosition: number | null;
  // The other rods this garment also hangs on — reordering this rod leaves
  // its position on all of them untouched.
  rods: string[];
};

export type Rod = {
  category: { name: string; slug: string };
  products: RodProduct[];
};

export type ProductListParams = {
  q?: string;
  category?: string;
  status?: ProductStatus | '';
  sort?: 'newest' | 'oldest' | 'price_asc' | 'price_desc' | 'name';
  page?: number;
  limit?: number;
};

export type ProductFormFields = {
  name: string;
  // The product's primary rod. Keeps every existing meaning (it is
  // snapshotted onto orders and is what coupon category restrictions match)
  // and is always part of `rods`.
  category: string;
  // The complete set of rods this garment hangs on.
  rods: string[];
  brand: string;
  description: string;
  color: string;
  material: string;
  price: number;
  securityDeposit: number;
  status: ProductStatus;
  sizes: SizeRow[];
  fitProfile: FitProfile;
};

export type GalleryEntry = { type: 'existing'; url: string; thumbnailUrl: string } | { type: 'new'; file: File };

export class AdminApiError extends Error {
  fields?: Record<string, string>;
  // HTTP status, so a caller can tell a validation failure from a
  // conflict (409 — e.g. another admin changed a rod mid-reorder) without
  // string-matching the message.
  status?: number;
  constructor(message: string, fields?: Record<string, string>, status?: number) {
    super(message);
    this.fields = fields;
    this.status = status;
  }
}

async function parseJsonResponse(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function jsonRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/admin/products${path}`, {
    credentials: 'include',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...init,
  });
  const data = await parseJsonResponse(res);
  if (!res.ok) throw new AdminApiError(data?.error || 'Something went wrong. Please try again.', data?.fields, res.status);
  return data as T;
}

async function multipartRequest<T>(path: string, method: 'POST' | 'PUT', formData: FormData): Promise<T> {
  const res = await fetch(`/api/admin/products${path}`, {
    method,
    credentials: 'include',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
    body: formData,
  });
  const data = await parseJsonResponse(res);
  if (!res.ok) throw new AdminApiError(data?.error || 'Something went wrong. Please try again.', data?.fields, res.status);
  return data as T;
}

function buildProductFormData(fields: ProductFormFields, hangerFile: File | null, galleryEntries: GalleryEntry[]): FormData {
  const fd = new FormData();
  fd.append('name', fields.name);
  fd.append('category', fields.category);
  // JSON array of rod slugs, same shape as `sizes` — the whole rod set is
  // saved in ONE request, not one request per rod.
  fd.append('rods', JSON.stringify(fields.rods));
  fd.append('brand', fields.brand);
  fd.append('description', fields.description);
  fd.append('color', fields.color);
  fd.append('material', fields.material);
  fd.append('price', String(fields.price));
  fd.append('securityDeposit', String(fields.securityDeposit));
  fd.append('status', fields.status);
  fd.append('sizes', JSON.stringify(fields.sizes));
  fd.append('fitProfile', JSON.stringify(fields.fitProfile));

  if (hangerFile) fd.append('hangerImage', hangerFile);

  const meta = galleryEntries.map((g) =>
    g.type === 'existing' ? { type: 'existing', url: g.url, thumbnailUrl: g.thumbnailUrl } : { type: 'new' }
  );
  fd.append('galleryImagesMeta', JSON.stringify(meta));
  galleryEntries.forEach((g) => {
    if (g.type === 'new') fd.append('galleryImages', g.file);
  });

  return fd;
}

export async function fetchAdminProducts(
  params: ProductListParams = {}
): Promise<{ products: AdminProduct[]; total: number; page: number; limit: number }> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.category) qs.set('category', params.category);
  if (params.status) qs.set('status', params.status);
  if (params.sort) qs.set('sort', params.sort);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return jsonRequest(`${query ? `?${query}` : ''}`);
}

export async function fetchAdminProduct(id: string): Promise<AdminProduct> {
  const data = await jsonRequest<{ product: AdminProduct }>(`/${id}`);
  return data.product;
}

export async function createProduct(fields: ProductFormFields, hangerFile: File, galleryFiles: File[]): Promise<AdminProduct> {
  const entries: GalleryEntry[] = galleryFiles.map((file) => ({ type: 'new', file }));
  const fd = buildProductFormData(fields, hangerFile, entries);
  const data = await multipartRequest<{ product: AdminProduct }>('', 'POST', fd);
  return data.product;
}

export async function updateProduct(
  id: string,
  fields: ProductFormFields,
  hangerFile: File | null,
  galleryEntries: GalleryEntry[]
): Promise<AdminProduct> {
  const fd = buildProductFormData(fields, hangerFile, galleryEntries);
  const data = await multipartRequest<{ product: AdminProduct }>(`/${id}`, 'PUT', fd);
  return data.product;
}

export async function deleteProduct(id: string): Promise<void> {
  await jsonRequest<{ ok: true }>(`/${id}`, { method: 'DELETE' });
}

export async function archiveProduct(id: string): Promise<AdminProduct> {
  const data = await jsonRequest<{ product: AdminProduct }>(`/${id}/archive`, { method: 'POST' });
  return data.product;
}

export async function unarchiveProduct(id: string): Promise<AdminProduct> {
  const data = await jsonRequest<{ product: AdminProduct }>(`/${id}/unarchive`, { method: 'POST' });
  return data.product;
}

export async function duplicateProduct(id: string): Promise<AdminProduct> {
  const data = await jsonRequest<{ product: AdminProduct }>(`/${id}/duplicate`, { method: 'POST' });
  return data.product;
}

// One rod (= one category), already normalized to a sequential 1..N by the
// server. See server/routes/admin/products.js GET /rod-order.
export async function fetchRod(categorySlug: string): Promise<Rod> {
  return jsonRequest<Rod>(`/rod-order?category=${encodeURIComponent(categorySlug)}`);
}

// Saves the whole rod in ONE request — `order` is the complete list of the
// rod's product ids in their new order, not a per-item position update. The
// server rejects anything that isn't an exact permutation of the rod
// (409), which is how a stale list from a second admin is caught.
export async function saveRodOrder(categorySlug: string, order: string[]): Promise<Rod> {
  return jsonRequest<Rod>('/rod-order', {
    method: 'PUT',
    body: JSON.stringify({ category: categorySlug, order }),
  });
}
