// Talks to /api/admin/units. See server/routes/admin/units.js and
// server/models/InventoryUnit.js — every physical garment behind a
// Product listing gets its own row here, with its own 4-digit Unit ID.
export type UnitStatus =
  | 'available'
  | 'reserved'
  | 'in_transit_to_customer'
  | 'rented'
  | 'returning'
  | 'inspection'
  | 'cleaning'
  | 'damaged'
  | 'maintenance'
  | 'retired';

export const UNIT_STATUSES: UnitStatus[] = [
  'available',
  'reserved',
  'in_transit_to_customer',
  'rented',
  'returning',
  'inspection',
  'cleaning',
  'damaged',
  'maintenance',
  'retired',
];

export type AdminUnit = {
  id: string;
  unitId: string;
  productId: string;
  product: { name: string; brand: string } | null;
  size: string;
  status: UnitStatus;
  condition: string;
  createdAt: string;
  updatedAt: string;
};

export type UnitDetail = {
  unit: AdminUnit;
  currentBooking: { from: string; to: string; orderId: string } | null;
  upcomingBookings: { from: string; to: string; orderId: string }[];
  history: { from: string; to: string; status: string; orderId: string }[];
};

export type UnitListParams = {
  productId?: string;
  size?: string;
  status?: UnitStatus | '';
  q?: string;
  page?: number;
  limit?: number;
};

export class AdminApiError extends Error {
  fields?: Record<string, string>;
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/admin/units${path}`, {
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

export async function fetchAdminUnits(params: UnitListParams = {}): Promise<{ units: AdminUnit[]; total: number; page: number; limit: number }> {
  const qs = new URLSearchParams();
  if (params.productId) qs.set('productId', params.productId);
  if (params.size) qs.set('size', params.size);
  if (params.status) qs.set('status', params.status);
  if (params.q) qs.set('q', params.q);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return request(`${query ? `?${query}` : ''}`);
}

export async function fetchUnitDetail(id: string): Promise<UnitDetail> {
  return request(`/${id}`);
}

export async function suggestUnitId(): Promise<string> {
  const data = await request<{ unitId: string }>('/suggest-id');
  return data.unitId;
}

export async function createUnit(fields: { productId: string; unitId: string; size: string; condition?: string }): Promise<AdminUnit> {
  const data = await request<{ unit: AdminUnit }>('', { method: 'POST', body: JSON.stringify(fields) });
  return data.unit;
}

export async function updateUnit(id: string, fields: { size?: string; condition?: string }): Promise<AdminUnit> {
  const data = await request<{ unit: AdminUnit }>(`/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
  return data.unit;
}

export async function updateUnitStatus(id: string, status: UnitStatus): Promise<AdminUnit> {
  const data = await request<{ unit: AdminUnit }>(`/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
  return data.unit;
}
