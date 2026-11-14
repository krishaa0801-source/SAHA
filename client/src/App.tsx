import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { fetchCurrentUser } from './lib/auth';

// Every page below is lazy — a /login visitor previously downloaded the
// code for checkout, account management, and order confirmation too, all
// in one chunk. Same reasoning as the /admin section below: each route
// only pays for the page it actually lands on.
const LoginPage = lazy(() => import('./pages/LoginPage'));
const SignupPage = lazy(() => import('./pages/SignupPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const CartPage = lazy(() => import('./pages/CartPage'));
const OrderConfirmationPage = lazy(() => import('./pages/OrderConfirmationPage'));

// Most visitors never touch /admin — lazy-loading the whole section keeps
// it out of the bundle everyone else downloads for login/signup/account/cart.
const AdminGuard = lazy(() => import('./components/admin/AdminGuard'));
const AdminLayout = lazy(() => import('./components/admin/AdminLayout'));
const ToastProvider = lazy(() => import('./components/admin/ToastProvider'));
const DashboardPage = lazy(() => import('./pages/admin/DashboardPage'));
const OrdersPage = lazy(() => import('./pages/admin/OrdersPage'));
const ProductsPage = lazy(() => import('./pages/admin/ProductsPage'));
const ProductFormPage = lazy(() => import('./pages/admin/ProductFormPage'));
const RodOrderPage = lazy(() => import('./pages/admin/RodOrderPage'));
const UnitsPage = lazy(() => import('./pages/admin/UnitsPage'));
const CategoriesPage = lazy(() => import('./pages/admin/CategoriesPage'));
const ReviewsPage = lazy(() => import('./pages/admin/ReviewsPage'));
const CouponsPage = lazy(() => import('./pages/admin/CouponsPage'));
const PricingPage = lazy(() => import('./pages/admin/PricingPage'));

const AUTH_ONLY_PATHS = new Set(['/login', '/signup']);

export default function App() {
  const [checkedAuth, setCheckedAuth] = useState(false);
  const location = useLocation();

  useEffect(() => {
    // Only /login and /signup redirect an already-authenticated visitor
    // straight to the home page — /account.html and /cart.html do their
    // own auth check (and redirect to /login when signed out).
    if (!AUTH_ONLY_PATHS.has(location.pathname)) {
      setCheckedAuth(true);
      return;
    }
    let cancelled = false;
    fetchCurrentUser().then((user) => {
      if (cancelled) return;
      if (user) {
        // Same destination as a fresh login/signup (LoginPage/SignupPage).
        // Home is a plain static page, not a route in this SPA, so it needs
        // a real navigation rather than react-router's navigate(); replace()
        // keeps /login out of history so Back doesn't bounce straight here
        // again.
        window.location.replace('/index.html');
        return;
      }
      setCheckedAuth(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  if (!checkedAuth) return null;

  return (
    <Routes>
      <Route path="/login" element={<Suspense fallback={null}><LoginPage /></Suspense>} />
      <Route path="/signup" element={<Suspense fallback={null}><SignupPage /></Suspense>} />
      <Route path="/account" element={<Suspense fallback={null}><AccountPage /></Suspense>} />
      <Route path="/account.html" element={<Suspense fallback={null}><AccountPage /></Suspense>} />
      <Route path="/cart" element={<Suspense fallback={null}><CartPage /></Suspense>} />
      <Route path="/cart.html" element={<Suspense fallback={null}><CartPage /></Suspense>} />
      <Route path="/order-confirmed" element={<Suspense fallback={null}><OrderConfirmationPage /></Suspense>} />
      <Route
        path="/admin"
        element={
          <Suspense fallback={null}>
            <ToastProvider>
              <AdminGuard>
                <AdminLayout />
              </AdminGuard>
            </ToastProvider>
          </Suspense>
        }
      >
        <Route
          index
          element={
            <Suspense fallback={null}>
              <DashboardPage />
            </Suspense>
          }
        />
        <Route
          path="products"
          element={
            <Suspense fallback={null}>
              <ProductsPage />
            </Suspense>
          }
        />
        <Route
          path="products/new"
          element={
            <Suspense fallback={null}>
              <ProductFormPage />
            </Suspense>
          }
        />
        <Route
          path="products/:id"
          element={
            <Suspense fallback={null}>
              <ProductFormPage />
            </Suspense>
          }
        />
        <Route
          path="rod-order"
          element={
            <Suspense fallback={null}>
              <RodOrderPage />
            </Suspense>
          }
        />
        <Route
          path="units"
          element={
            <Suspense fallback={null}>
              <UnitsPage />
            </Suspense>
          }
        />
        <Route
          path="orders"
          element={
            <Suspense fallback={null}>
              <OrdersPage />
            </Suspense>
          }
        />
        <Route
          path="categories"
          element={
            <Suspense fallback={null}>
              <CategoriesPage />
            </Suspense>
          }
        />
        <Route
          path="reviews"
          element={
            <Suspense fallback={null}>
              <ReviewsPage />
            </Suspense>
          }
        />
        <Route
          path="coupons"
          element={
            <Suspense fallback={null}>
              <CouponsPage />
            </Suspense>
          }
        />
        <Route
          path="pricing"
          element={
            <Suspense fallback={null}>
              <PricingPage />
            </Suspense>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
