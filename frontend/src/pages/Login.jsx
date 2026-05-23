import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { colors } from "../theme";

export default function Login() {
  const { login } = useAuth();
  const navigate   = useNavigate();

  const [tab, setTab]         = useState("customer"); // "customer" | "admin"
  const [email, setEmail]     = useState("");
  const [password, setPassword] = useState("");
  const [error, setError]     = useState("");
  const [busy, setBusy]       = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const role = tab === "admin" ? "ADMIN" : "CUSTOMER";
      const data = await login(email, password, role);
      if (data.role === "CUSTOMER") {
        navigate(`/dashboard/${data.customer_id}`);
      } else {
        navigate("/admin");
      }
    } catch (err) {
      setError(err.message || "Login failed");
    } finally {
      setBusy(false);
    }
  }

  const isAdmin = tab === "admin";

  return (
    <div style={{
      minHeight: "100vh",
      background: colors.bg,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "2rem",
      position: "relative",
      overflow: "hidden",
    }}>
      {/* Background glow orbs */}
      <div style={{
        position: "absolute", top: "-10%", left: "-5%",
        width: 500, height: 500, borderRadius: "50%",
        background: "radial-gradient(circle, rgba(123,108,246,0.18) 0%, transparent 70%)",
        pointerEvents: "none",
      }} />
      <div style={{
        position: "absolute", bottom: "-10%", right: "-5%",
        width: 400, height: 400, borderRadius: "50%",
        background: "radial-gradient(circle, rgba(106,199,199,0.12) 0%, transparent 70%)",
        pointerEvents: "none",
      }} />

      <div style={{
        width: "100%", maxWidth: 420, position: "relative", zIndex: 1,
      }}>
        {/* Logo / Brand */}
        <div style={{ textAlign: "center", marginBottom: "2rem" }}>
          <div style={{
            display: "inline-flex", alignItems: "center", gap: "0.6rem",
            marginBottom: "0.5rem",
          }}>
            <div style={{
              width: 40, height: 40, borderRadius: 10,
              background: "linear-gradient(135deg, #7b6cf6, #6ac7c7)",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 20, fontWeight: 800,
            }}>T</div>
            <span style={{ fontSize: "1.6rem", fontWeight: 800, color: "#fff" }}>TradeVault</span>
          </div>
          <p style={{ color: colors.muted, fontSize: "0.9rem" }}>Banking &amp; Investment Platform</p>
        </div>

        {/* Card */}
        <div style={{
          background: colors.card,
          border: `1px solid ${colors.border}`,
          borderRadius: 16,
          padding: "2rem",
          boxShadow: "0 8px 40px rgba(0,0,0,0.4)",
        }}>
          {/* Tabs */}
          <div style={{
            display: "flex", borderRadius: 10, overflow: "hidden",
            border: `1px solid ${colors.border}`, marginBottom: "1.8rem",
          }}>
            {["customer", "admin"].map(t => (
              <button key={t} onClick={() => { setTab(t); setError(""); }}
                style={{
                  flex: 1, padding: "0.65rem",
                  background: tab === t ? colors.purple : "transparent",
                  color: tab === t ? "#fff" : colors.muted,
                  border: "none", cursor: "pointer",
                  fontWeight: tab === t ? 600 : 400,
                  fontSize: "0.9rem",
                  transition: "all 0.2s",
                  textTransform: "capitalize",
                }}>
                {t === "customer" ? "Customer Login" : "Admin Login"}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>
            <div>
              <label style={{ display: "block", color: colors.muted, fontSize: "0.82rem", marginBottom: 6 }}>
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder={isAdmin ? "admin@platform.com" : "customer@example.com"}
                required
                style={{
                  width: "100%", padding: "0.7rem 1rem",
                  background: colors.cardAlt, border: `1px solid ${colors.border}`,
                  borderRadius: 8, color: "#fff", fontSize: "0.95rem", outline: "none",
                  boxSizing: "border-box",
                }}
              />
            </div>

            <div>
              <label style={{ display: "block", color: colors.muted, fontSize: "0.82rem", marginBottom: 6 }}>
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                style={{
                  width: "100%", padding: "0.7rem 1rem",
                  background: colors.cardAlt, border: `1px solid ${colors.border}`,
                  borderRadius: 8, color: "#fff", fontSize: "0.95rem", outline: "none",
                  boxSizing: "border-box",
                }}
              />
            </div>

            {error && (
              <div style={{
                background: "rgba(240,98,98,0.12)", border: "1px solid rgba(240,98,98,0.3)",
                borderRadius: 8, padding: "0.6rem 0.9rem", color: colors.red,
                fontSize: "0.88rem",
              }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              style={{
                padding: "0.8rem",
                background: busy ? colors.purpleDk : `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
                border: "none", borderRadius: 10,
                color: "#fff", fontWeight: 700, fontSize: "1rem",
                cursor: busy ? "not-allowed" : "pointer",
                transition: "opacity 0.2s",
                opacity: busy ? 0.7 : 1,
              }}>
              {busy ? "Signing in…" : `Sign in as ${isAdmin ? "Admin" : "Customer"}`}
            </button>
          </form>

          {/* Demo credentials hint */}
          <div style={{
            marginTop: "1.4rem", padding: "0.8rem",
            background: "rgba(123,108,246,0.08)", borderRadius: 8,
            border: "1px solid rgba(123,108,246,0.2)",
          }}>
            <p style={{ color: colors.muted, fontSize: "0.78rem", marginBottom: 4, fontWeight: 600 }}>
              Demo credentials
            </p>
            {!isAdmin ? (
              <p style={{ color: colors.muted, fontSize: "0.78rem" }}>
                Any seeded customer email — password: <code style={{ color: colors.purpleLt }}>pass123</code>
                <br />e.g. <code style={{ color: colors.teal }}>alice@example.com</code>
              </p>
            ) : (
              <p style={{ color: colors.muted, fontSize: "0.78rem" }}>
                <code style={{ color: colors.teal }}>superadmin@platform.com</code> / <code style={{ color: colors.purpleLt }}>superpass!1</code>
              </p>
            )}
          </div>
        </div>

        {/* Register link */}
        <p style={{ textAlign: "center", color: colors.muted, fontSize: "0.85rem", marginTop: "1.2rem" }}>
          New customer?{" "}
          <span
            onClick={() => navigate("/register")}
            style={{ color: colors.purple, cursor: "pointer", fontWeight: 600 }}>
            Create an account
          </span>
        </p>
      </div>
    </div>
  );
}
