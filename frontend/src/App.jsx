import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { colors } from "./theme";

import { AuthProvider, useAuth } from "./context/AuthContext";
import Navbar      from "./components/Navbar";
import Login       from "./pages/Login";
import Register    from "./pages/Register";
import Home        from "./pages/Home";
import Dashboard   from "./pages/Dashboard";
import Banking     from "./pages/Banking";
import Stocks      from "./pages/Stocks";
import Trading     from "./pages/Trading";
import Portfolio   from "./pages/Portfolio";
import Watchlist   from "./pages/Watchlist";
import AdminPanel  from "./pages/AdminPanel";
import DbExplorer  from "./pages/DbExplorer";

/* ── Protected route wrapper ─────────────────────────────────────────── */
function ProtectedRoute({ children, adminOnly = false }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user)   return <Navigate to="/login" replace />;
  if (adminOnly && user.role === "CUSTOMER") return <Navigate to="/" replace />;
  return children;
}

function AdminRoute({ children }) {
  return <ProtectedRoute adminOnly>{children}</ProtectedRoute>;
}

function Spinner() {
  return (
    <div style={{ minHeight: "100vh", background: colors.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ color: colors.purple, fontSize: "1.2rem" }}>Loading…</div>
    </div>
  );
}

/* ── Dynamic dashboard redirect ──────────────────────────────────────── */
function DashboardRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "CUSTOMER") return <Navigate to="/admin" replace />;
  return <Navigate to={`/dashboard/${user.customer_id}`} replace />;
}

/* ── Customer route: only the owner can see it ───────────────────────── */
function CustomerPage({ children }) {
  return <ProtectedRoute>{children}</ProtectedRoute>;
}

/* ── Main app shell ──────────────────────────────────────────────────── */
function AppShell() {
  const { user } = useAuth();
  const customerId = user?.customer_id ?? null;

  return (
    <div style={{ background: colors.bg, minHeight: "100vh" }}>
      <Navbar />
      <Routes>
        {/* Public */}
        <Route path="/login"    element={<Login />} />
        <Route path="/register" element={<Register />} />

        {/* Root → smart redirect */}
        <Route path="/" element={<Home />} />

        {/* Dashboard redirect */}
        <Route path="/dashboard" element={<DashboardRedirect />} />

        {/* Customer pages */}
        <Route path="/dashboard/:cid" element={
          <CustomerPage><Dashboard customerId={customerId} /></CustomerPage>
        } />
        <Route path="/banking"   element={<CustomerPage><Banking   customerId={customerId} /></CustomerPage>} />
        <Route path="/trading"   element={<CustomerPage><Trading   customerId={customerId} /></CustomerPage>} />
        <Route path="/portfolio" element={<CustomerPage><Portfolio customerId={customerId} /></CustomerPage>} />
        <Route path="/watchlist" element={<CustomerPage><Watchlist customerId={customerId} /></CustomerPage>} />

        {/* Public market view */}
        <Route path="/stocks" element={<Stocks customerId={customerId} />} />

        {/* Admin only */}
        <Route path="/admin" element={<AdminRoute><AdminPanel /></AdminRoute>} />

        {/* DB explorer — any authenticated user */}
        <Route path="/db" element={<ProtectedRoute><DbExplorer /></ProtectedRoute>} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <footer style={{
        borderTop: `1px solid ${colors.border}`,
        padding:   "20px 32px",
        marginTop:  40,
        textAlign:  "center",
        color:      colors.textMute,
        fontSize:   12,
      }}>
        TradeVault — Integrated Banking &amp; Investment Management System · DBMS Project G-108
      </footer>
    </div>
  );
}

/* ── Root export ─────────────────────────────────────────────────────── */
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </BrowserRouter>
  );
}
