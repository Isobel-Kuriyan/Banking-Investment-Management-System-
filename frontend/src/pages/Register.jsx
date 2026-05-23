import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { createCustomer } from "../api";
import { colors } from "../theme";

export default function Register() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "", date_of_birth: "", address: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function set(k) { return e => setForm(f => ({ ...f, [k]: e.target.value })); }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await createCustomer(form);
      navigate("/login");
    } catch (err) {
      setError(err.message || "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  const field = (label, key, type = "text", placeholder = "") => (
    <div>
      <label style={{ display: "block", color: colors.muted, fontSize: "0.82rem", marginBottom: 6 }}>{label}</label>
      <input
        type={type} value={form[key]} onChange={set(key)}
        placeholder={placeholder}
        style={{
          width: "100%", padding: "0.7rem 1rem",
          background: colors.cardAlt, border: `1px solid ${colors.border}`,
          borderRadius: 8, color: "#fff", fontSize: "0.95rem", outline: "none",
          boxSizing: "border-box",
        }}
      />
    </div>
  );

  return (
    <div style={{
      minHeight: "100vh", background: colors.bg,
      display: "flex", alignItems: "center", justifyContent: "center",
      padding: "2rem", position: "relative", overflow: "hidden",
    }}>
      <div style={{
        position: "absolute", top: "-10%", right: "-5%", width: 500, height: 500, borderRadius: "50%",
        background: "radial-gradient(circle, rgba(123,108,246,0.15) 0%, transparent 70%)", pointerEvents: "none",
      }} />

      <div style={{ width: "100%", maxWidth: 460, position: "relative", zIndex: 1 }}>
        <div style={{ textAlign: "center", marginBottom: "1.5rem" }}>
          <span style={{ fontSize: "1.6rem", fontWeight: 800, color: "#fff" }}>
            <span style={{ color: colors.purple }}>Trade</span>Vault
          </span>
          <p style={{ color: colors.muted, fontSize: "0.9rem", marginTop: 4 }}>Create your account</p>
        </div>

        <div style={{
          background: colors.card, border: `1px solid ${colors.border}`,
          borderRadius: 16, padding: "2rem",
          boxShadow: "0 8px 40px rgba(0,0,0,0.4)",
        }}>
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            {field("Full Name", "name", "text", "Alice Smith")}
            {field("Email Address", "email", "email", "alice@example.com")}
            {field("Phone", "phone", "tel", "+1-555-0100")}
            {field("Password", "password", "password", "min 6 characters")}
            {field("Date of Birth", "date_of_birth", "date")}
            {field("Address", "address", "text", "123 Main St, New York")}

            {error && (
              <div style={{
                background: "rgba(240,98,98,0.12)", border: "1px solid rgba(240,98,98,0.3)",
                borderRadius: 8, padding: "0.6rem 0.9rem", color: colors.red, fontSize: "0.88rem",
              }}>{error}</div>
            )}

            <button
              type="submit" disabled={busy}
              style={{
                padding: "0.8rem", marginTop: "0.4rem",
                background: busy ? colors.purpleDk : `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
                border: "none", borderRadius: 10, color: "#fff",
                fontWeight: 700, fontSize: "1rem",
                cursor: busy ? "not-allowed" : "pointer", opacity: busy ? 0.7 : 1,
              }}>
              {busy ? "Creating account…" : "Create Account"}
            </button>
          </form>
        </div>

        <p style={{ textAlign: "center", color: colors.muted, fontSize: "0.85rem", marginTop: "1.2rem" }}>
          Already have an account?{" "}
          <span onClick={() => navigate("/login")}
            style={{ color: colors.purple, cursor: "pointer", fontWeight: 600 }}>
            Sign in
          </span>
        </p>
      </div>
    </div>
  );
}
