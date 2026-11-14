// Admin > Pricing & Delivery — server/routes/admin/pricing.js.

export type PricingTier = { fromDay: number; multiplier: number };
export type DeliveryGroup = { name: string; charge: number; pincodes: string[] };
export type PricingSettings = { tiers: PricingTier[]; deliveryGroups: DeliveryGroup[] };

async function parseJsonResponse(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function request<T>(init?: RequestInit): Promise<T> {
  const res = await fetch('/api/admin/pricing', {
    credentials: 'include',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...init,
  });
  const data = await parseJsonResponse(res);
  if (!res.ok) throw new Error(data?.error || 'Something went wrong. Please try again.');
  return data as T;
}

export function fetchPricingSettings(): Promise<PricingSettings> {
  return request<PricingSettings>();
}

export function savePricingSettings(settings: PricingSettings): Promise<PricingSettings> {
  return request<PricingSettings>({ method: 'PUT', body: JSON.stringify(settings) });
}
