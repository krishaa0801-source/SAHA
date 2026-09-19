import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthApiError, EMPTY_ADDRESS, fetchCurrentUser, logoutRequest, ProfileInput, StoredUser, updateProfile, verifyAddressRequest } from '../lib/auth';
import { fetchOrders, Order } from '../lib/orders';
import OrderRow from '../components/OrderRow';
import SiteHeader from '../components/SiteHeader';

type Tab = 'profile' | 'rentals';

export default function AccountPage() {
  const navigate = useNavigate();
  const [user, setUser] = useState<StoredUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>('profile');

  const [profile, setProfile] = useState<ProfileInput>({ fname: '', lname: '', phone: '', address: EMPTY_ADDRESS });
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Verification is a separate, explicit step from saving — see
  // server/services/addressVerification.js. Editing ANY address field
  // after a successful verification invalidates it (handled in the field
  // change handlers below), since the backend re-checks on save
  // regardless and a stale ✓ would be actively misleading.
  const [addressVerified, setAddressVerified] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [orders, setOrders] = useState<Order[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchCurrentUser().then((u) => {
      if (cancelled) return;
      if (!u) {
        navigate('/login', { replace: true });
        return;
      }
      setUser(u);
      setProfile({ fname: u.fname, lname: u.lname, phone: u.phone, address: u.address });
      setAddressVerified(u.addressVerified);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  function updateAddressField(key: keyof typeof profile.address, value: string) {
    setProfile((p) => ({ ...p, address: { ...p.address, [key]: value } }));
    setAddressVerified(false);
    setVerifyResult(null);
    setFieldErrors((f) => ({ ...f, [key]: '' }));
  }

  function updatePhone(value: string) {
    setProfile((p) => ({ ...p, phone: value }));
    setAddressVerified(false);
    setVerifyResult(null);
    setFieldErrors((f) => ({ ...f, phone: '' }));
  }

  async function handleVerifyAddress() {
    setVerifying(true);
    setVerifyResult(null);
    setFieldErrors({});
    try {
      const result = await verifyAddressRequest(profile.address, profile.phone);
      if (result.verified) {
        setAddressVerified(true);
        setVerifyResult({ ok: true, text: `Address verified — delivery available to ${result.city}, ${result.state}.` });
      } else {
        setAddressVerified(false);
        setFieldErrors(result.fields || {});
        setVerifyResult({ ok: false, text: result.error || 'Please check your address details.' });
      }
    } catch {
      setAddressVerified(false);
      setVerifyResult({ ok: false, text: 'Could not verify this address right now. Please try again.' });
    } finally {
      setVerifying(false);
    }
  }

  useEffect(() => {
    if (tab === 'rentals' && orders === null) {
      fetchOrders()
        .then(setOrders)
        .catch((err) => {
          if (err?.message === 'Not authenticated') navigate('/login', { replace: true });
        });
    }
  }, [tab, orders, navigate]);

  async function handleSaveProfile() {
    setSaving(true);
    setSaveError('');
    try {
      const updated = await updateProfile(profile);
      setUser(updated);
      setAddressVerified(updated.addressVerified);
      setSaveMsg(true);
      setTimeout(() => setSaveMsg(false), 2600);
    } catch (err: any) {
      if (err?.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      // The backend independently re-verifies on save (never trusts the
      // client's ✓) — if it disagrees (e.g. the pincode stopped being
      // serviceable in the moments since Verify was clicked), surface
      // that here rather than a generic failure.
      if (err instanceof AuthApiError && err.fields) setFieldErrors(err.fields);
      setSaveError(err?.message || 'Could not save your profile. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    await logoutRequest();
    navigate('/login', { replace: true });
  }

  if (!loaded || !user) return null;

  return (
    <div className="font-aptos" style={{ background: '#3D1A38', color: '#efe0cd', minHeight: '100vh' }}>
      <SiteHeader active="account" />

      <main className="pt-[72px] pb-24 px-4 md:px-8">
        <div className="max-w-2xl mx-auto py-10">
          <div className="flex items-center justify-between mb-8 flex-wrap gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] mb-1" style={{ color: 'rgba(201,163,107,0.6)' }}>
                Welcome back
              </p>
              <h1 className="font-['Playfair_Display'] text-3xl md:text-4xl" style={{ color: '#fdd397' }}>
                {user.fname}
                {user.lname ? ` ${user.lname}` : ''}
              </h1>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              {user.role === 'admin' && (
                <a
                  href="/admin"
                  className="flex items-center gap-2 px-4 py-2 rounded-sm font-bold text-xs uppercase tracking-widest transition-all"
                  style={{ background: '#C9A36B', color: '#453c2e' }}
                >
                  <span className="material-symbols-outlined text-base">admin_panel_settings</span>Admin Panel
                </a>
              )}
              <button
                onClick={handleLogout}
                className="flex items-center gap-2 px-4 py-2 rounded-sm font-bold text-xs uppercase tracking-widest border transition-all"
                style={{ borderColor: 'rgba(201,163,107,0.3)', color: 'rgba(239,224,205,0.6)' }}
              >
                <span className="material-symbols-outlined text-base">logout</span>Sign Out
              </button>
            </div>
          </div>

          <div className="flex gap-2 flex-wrap mb-6">
            <button className={`dash-tab ${tab === 'profile' ? 'active' : ''}`} onClick={() => setTab('profile')}>
              <span className="material-symbols-outlined text-sm align-middle mr-1">person</span>Profile
            </button>
            <button className={`dash-tab ${tab === 'rentals' ? 'active' : ''}`} onClick={() => setTab('rentals')}>
              <span className="material-symbols-outlined text-sm align-middle mr-1">local_laundry_service</span>My Rentals
            </button>
          </div>

          {tab === 'profile' && (
            <div className="card">
              <h2 className="font-['Playfair_Display'] text-xl mb-5" style={{ color: '#efe0cd' }}>
                Profile Details
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mb-5">
                <div>
                  <label className="field-label">First Name</label>
                  <input
                    type="text"
                    className="field-input"
                    placeholder="Your name"
                    value={profile.fname}
                    onChange={(e) => setProfile({ ...profile, fname: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label">Last Name</label>
                  <input
                    type="text"
                    className="field-input"
                    placeholder="Last name"
                    value={profile.lname}
                    onChange={(e) => setProfile({ ...profile, lname: e.target.value })}
                  />
                </div>
              </div>
              <div className="mb-5">
                <label className="field-label">Email</label>
                <input type="email" className="field-input" value={user.email} readOnly style={{ opacity: 0.6, cursor: 'not-allowed' }} />
              </div>
              <div className="mb-5">
                <label className="field-label">Phone *</label>
                <input
                  type="tel"
                  className={`field-input ${fieldErrors.phone ? 'field-invalid' : ''}`}
                  placeholder="98765 43210"
                  value={profile.phone}
                  onChange={(e) => updatePhone(e.target.value)}
                />
                {fieldErrors.phone && <p className="field-error">{fieldErrors.phone}</p>}
                {!fieldErrors.phone && <p className="text-[0.68rem] mt-1" style={{ color: 'rgba(239,224,205,0.4)' }}>Required for delivery — a 10-digit Indian mobile number.</p>}
              </div>
              <hr className="divider" />
              <h3 className="font-bold text-xs uppercase tracking-widest mb-1 mt-1" style={{ color: 'rgba(201,163,107,0.7)' }}>
                Delivery Address
              </h3>
              <p className="text-[0.68rem] mb-4" style={{ color: 'rgba(239,224,205,0.45)' }}>
                Complete your delivery address, then verify it before saving.
              </p>
              <div className="mb-4">
                <label className="field-label">House / Flat No. *</label>
                <input
                  type="text"
                  className={`field-input ${fieldErrors.houseNumber ? 'field-invalid' : ''}`}
                  placeholder="12A"
                  value={profile.address.houseNumber}
                  onChange={(e) => updateAddressField('houseNumber', e.target.value)}
                />
                {fieldErrors.houseNumber && <p className="field-error">{fieldErrors.houseNumber}</p>}
              </div>
              <div className="mb-4">
                <label className="field-label">Building / Society Name *</label>
                <input
                  type="text"
                  className={`field-input ${fieldErrors.buildingName ? 'field-invalid' : ''}`}
                  placeholder="ABC Society"
                  value={profile.address.buildingName}
                  onChange={(e) => updateAddressField('buildingName', e.target.value)}
                />
                {fieldErrors.buildingName && <p className="field-error">{fieldErrors.buildingName}</p>}
              </div>
              <div className="mb-4">
                <label className="field-label">Street / Road *</label>
                <input
                  type="text"
                  className={`field-input ${fieldErrors.street ? 'field-invalid' : ''}`}
                  placeholder="MG Road"
                  value={profile.address.street}
                  onChange={(e) => updateAddressField('street', e.target.value)}
                />
                {fieldErrors.street && <p className="field-error">{fieldErrors.street}</p>}
              </div>
              <div className="mb-4">
                <label className="field-label">Area / Locality *</label>
                <input
                  type="text"
                  className={`field-input ${fieldErrors.locality ? 'field-invalid' : ''}`}
                  placeholder="Baner"
                  value={profile.address.locality}
                  onChange={(e) => updateAddressField('locality', e.target.value)}
                />
                {fieldErrors.locality && <p className="field-error">{fieldErrors.locality}</p>}
              </div>
              <div className="mb-4">
                <label className="field-label">Landmark</label>
                <input
                  type="text"
                  className="field-input"
                  placeholder="Near XYZ Mall (optional)"
                  value={profile.address.landmark}
                  onChange={(e) => updateAddressField('landmark', e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-4 mb-4">
                <div>
                  <label className="field-label">City *</label>
                  <input
                    type="text"
                    className={`field-input ${fieldErrors.city ? 'field-invalid' : ''}`}
                    placeholder="Pune"
                    value={profile.address.city}
                    onChange={(e) => updateAddressField('city', e.target.value)}
                  />
                  {fieldErrors.city && <p className="field-error">{fieldErrors.city}</p>}
                </div>
                <div>
                  <label className="field-label">State *</label>
                  <input
                    type="text"
                    className={`field-input ${fieldErrors.state ? 'field-invalid' : ''}`}
                    placeholder="Maharashtra"
                    value={profile.address.state}
                    onChange={(e) => updateAddressField('state', e.target.value)}
                  />
                  {fieldErrors.state && <p className="field-error">{fieldErrors.state}</p>}
                </div>
              </div>
              <div className="mb-5">
                <label className="field-label">Pincode *</label>
                <input
                  type="text"
                  className={`field-input ${fieldErrors.pincode ? 'field-invalid' : ''}`}
                  placeholder="411044"
                  maxLength={6}
                  inputMode="numeric"
                  value={profile.address.pincode}
                  onChange={(e) => updateAddressField('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
                {fieldErrors.pincode && <p className="field-error">{fieldErrors.pincode}</p>}
              </div>

              <button
                onClick={handleVerifyAddress}
                disabled={verifying}
                className="px-8 py-3 rounded-sm font-bold text-xs uppercase tracking-[0.15em] transition-all flex items-center gap-2 disabled:opacity-70 border"
                style={{ borderColor: 'rgba(201,163,107,0.5)', color: '#C9A36B', background: 'transparent' }}
              >
                <span className="material-symbols-outlined text-base">{verifying ? 'hourglass_top' : 'verified'}</span>
                {verifying ? 'Verifying address…' : 'Verify Address'}
              </button>

              {verifyResult && (
                <div className="text-xs mt-3 font-bold" style={{ color: verifyResult.ok ? '#4ade80' : '#f87171' }}>
                  {verifyResult.ok ? '✓' : '✕'} {verifyResult.text}
                </div>
              )}

              <hr className="divider" />

              <button
                onClick={handleSaveProfile}
                disabled={saving || !addressVerified}
                title={!addressVerified ? 'Verify your address before saving' : undefined}
                className="px-8 py-3 rounded-sm font-bold text-xs uppercase tracking-[0.15em] transition-all flex items-center gap-2 disabled:opacity-40"
                style={{ background: '#C9A36B', color: '#453c2e' }}
              >
                <span className="material-symbols-outlined text-base">save</span>
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
              {!addressVerified && (
                <p className="text-[0.68rem] mt-2" style={{ color: 'rgba(239,224,205,0.4)' }}>
                  Verify your address above to enable saving.
                </p>
              )}
              {saveError && (
                <div className="text-xs mt-3 font-bold" style={{ color: '#f87171' }}>
                  {saveError}
                </div>
              )}
              {saveMsg && (
                <div className="text-xs mt-3 font-bold save-flash" style={{ color: '#4ade80' }}>
                  ✓ Profile saved successfully
                </div>
              )}
            </div>
          )}

          {tab === 'rentals' && (
            <div className="flex flex-col gap-4">
              {orders === null ? null : orders.length ? (
                orders.map((o) => <OrderRow key={o._id} order={o} />)
              ) : (
                <div className="card text-center py-12">
                  <span className="material-symbols-outlined text-5xl mb-4 block" style={{ color: 'rgba(201,163,107,0.3)' }}>
                    local_laundry_service
                  </span>
                  <p className="font-['Playfair_Display'] text-xl mb-2" style={{ color: 'rgba(201,163,107,0.7)' }}>
                    No rentals yet
                  </p>
                  <p className="text-sm mb-6" style={{ color: 'rgba(239,224,205,0.5)' }}>
                    Your confirmed rentals will appear here.
                  </p>
                  <a
                    href="/vault.html"
                    className="inline-block px-8 py-3 rounded-sm font-bold text-xs uppercase tracking-widest"
                    style={{ background: '#C9A36B', color: '#453c2e' }}
                  >
                    Browse the Vault
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Mobile bottom nav */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 backdrop-blur-md border-t flex justify-around items-center w-full px-2 py-3"
        style={{ background: 'rgba(239,224,205,0.95)', borderColor: 'rgba(201,163,107,0.3)' }}
      >
        <a className="flex flex-col items-center gap-1" style={{ color: '#5f2859' }} href="/index.html">
          <span className="material-symbols-outlined text-2xl">home</span>
          <span className="text-[9px] font-bold uppercase tracking-wider">Home</span>
        </a>
        <a className="flex flex-col items-center gap-1" style={{ color: '#5f2859' }} href="/vault.html">
          <span className="material-symbols-outlined text-2xl">checkroom</span>
          <span className="text-[9px] font-bold uppercase tracking-wider">Vault</span>
        </a>
        <a className="flex flex-col items-center gap-1" style={{ color: '#5f2859' }} href="/fit-match.html">
          <span className="material-symbols-outlined text-2xl">straighten</span>
          <span className="text-[9px] font-bold uppercase tracking-wider">Fit Match</span>
        </a>
        <a className="flex flex-col items-center gap-1" style={{ color: '#C9A36B' }} href="/account.html">
          <span className="material-symbols-outlined text-2xl">person</span>
          <span className="text-[9px] font-bold uppercase tracking-wider">Account</span>
        </a>
      </nav>
    </div>
  );
}
