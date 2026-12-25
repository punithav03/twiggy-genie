import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { CartPanel } from './components/CartPanel';
import { TopBar } from './components/TopBar';
import { useAuth } from './lib/auth';
import { CartProvider, useCart } from './lib/cart';
import { TrackerProvider } from './lib/tracker';
import { GroupJoin } from './pages/GroupJoin';
import { Menu } from './pages/Menu';
import { Restaurants } from './pages/Restaurants';
import { Connect } from './pages/Connect';
import { Genie } from './pages/Genie';
import { Orders } from './pages/Orders';
import { Profile } from './pages/Profile';
import { SignIn } from './pages/SignIn';
import { SignUp } from './pages/SignUp';
import { Track } from './pages/Track';

function Protected() {
  const { user, loading } = useAuth();
  if (loading) return <div className="boot" aria-label="Loading"><span className="spinner" /></div>;
  if (!user) return <Navigate to="/signin" replace />;
  return <CartProvider><TrackerProvider><Outlet /><CartPanel /></TrackerProvider></CartProvider>;
}

function WithBar() {
  const { panelOpen } = useCart();
  return <div className={`app${panelOpen ? ' cart-open' : ''}`}><TopBar /><Outlet /></div>;
}

function PublicOnly({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  return user ? <Navigate to="/" replace /> : <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/signin" element={<PublicOnly><SignIn /></PublicOnly>} />
      <Route path="/signup" element={<PublicOnly><SignUp /></PublicOnly>} />
      {/* Group order links work for anyone, signed in or not. */}
      <Route path="/g/:code" element={<GroupJoin />} />
      <Route element={<Protected />}>
        <Route index element={<Genie />} />
        <Route element={<WithBar />}>
          <Route path="/restaurants" element={<Restaurants />} />
          <Route path="/restaurants/:id" element={<Menu />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:id" element={<Track />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/connect" element={<Connect />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
