// Talks to the real Express + MongoDB backend under /api/auth. The
// session itself lives in an httpOnly cookie set by the server; the
// localStorage copies below are just a UI cache (greeting name, "Login"
// vs "Account" nav state) — they are never the source of truth for access.
import { mergeGuestCartIfAny } from './cart';
import { clearFitMatchCache, refreshFitMatchCache } from './fitMatch';

const USER_KEY = 'sahas_user_data';
const REMEMBER_KEY = 'sahas_remember_email';

// Structured to match exactly what ShipPrime's real address fields need
// (see server/services/shipprime.js createForwardShipment) — landmark is
// the only field that's genuinely optional everywhere in the pipeline.
export type Address = {
  houseNumber: string;
  buildingName: string;
  street: string;
  locality: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
};

export const EMPTY_ADDRESS: Address = {
  houseNumber: '',
  buildingName: '',
  street: '',
  locality: '',
  landmark: '',
  city: '',
  state: '',
  pincode: '',
};

export type StoredUser = {
  fname: string;
  lname: string;
  email: string;
  phone: string;
  address: Address;
  // True only once this exact address passed both the Geoapify
  // consistency check and ShipPrime serviceability — see
  // server/services/addressVerification.js. Any edit to the address
  // clears this until it's re-verified.
  addressVerified: boolean;
  role: 'user' | 'admin';
};

export class AuthApiError extends Error {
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

function cacheUser(user: StoredUser, remember: boolean) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  localStorage.setItem('sahas_auth', JSON.stringify({ loggedIn: true, email: user.email }));
  if (remember) {
    localStorage.setItem(REMEMBER_KEY, user.email);
  } else {
    localStorage.removeItem(REMEMBER_KEY);
  }
}

export async function fetchCurrentUser(): Promise<StoredUser | null> {
  const res = await fetch('/api/auth/me', { credentials: 'include' });
  if (!res.ok) return null;
  const data = await parseJsonResponse(res);
  return data?.user ?? null;
}

export function getRememberedEmail(): string {
  return localStorage.getItem(REMEMBER_KEY) || '';
}

export async function loginRequest(email: string, password: string, remember: boolean): Promise<StoredUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  });
  const data = await parseJsonResponse(res);
  if (!res.ok) throw new Error(data?.error || 'Incorrect email or password.');
  cacheUser(data.user, remember);
  await mergeGuestCartIfAny();
  await refreshFitMatchCache();
  return data.user;
}

export type SignupInput = {
  fullName: string;
  email: string;
  phone: string;
  password: string;
};

export async function signupRequest(input: SignupInput): Promise<StoredUser> {
  const res = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse(res);
  if (!res.ok) throw new Error(data?.error || 'Could not create your account. Please try again.');
  cacheUser(data.user, true);
  await mergeGuestCartIfAny();
  await refreshFitMatchCache();
  return data.user;
}

export type ProfileInput = {
  fname: string;
  lname: string;
  phone: string;
  address: Address;
};

// Purely advisory for the UI (see server/routes/auth.js's own comment on
// POST /verify-address) — updateProfile below re-runs the identical check
// server-side before ever saving, so this never needs to be trusted as
// the actual gate, only as immediate feedback for the "VERIFY ADDRESS"
// button.
export type AddressVerifyResult = { verified: true; city: string; state: string } | { verified: false; fields?: Record<string, string>; error?: string };

export async function verifyAddressRequest(address: Address, phone: string): Promise<AddressVerifyResult> {
  const res = await fetch('/api/auth/verify-address', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    credentials: 'include',
    body: JSON.stringify({ address, phone }),
  });
  const data = await parseJsonResponse(res);
  if (!res.ok || !data?.verified) {
    return { verified: false, fields: data?.fields, error: data?.error };
  }
  return { verified: true, city: data.city, state: data.state };
}

export async function updateProfile(input: ProfileInput): Promise<StoredUser> {
  const res = await fetch('/api/auth/me', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse(res);
  if (!res.ok) {
    throw new AuthApiError(data?.error || 'Could not save your profile. Please try again.', data?.fields, res.status);
  }
  cacheUser(data.user, Boolean(getRememberedEmail()));
  return data.user;
}

export async function logoutRequest(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
  } catch {
    // best-effort — still clear local cache below
  }
  localStorage.removeItem('sahas_auth');
  localStorage.removeItem(USER_KEY);
  clearFitMatchCache();
}
