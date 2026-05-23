import { Link } from "react-router-dom";
import { colors, btn } from "../theme";

function GlowOrb({ style }) {
  return (
    <div style={{
      borderRadius: "50%",
      filter:       "blur(80px)",
      pointerEvents:"none",
      position:     "absolute",
      ...style,
    }} />
  );
}

function FeatureCard({ icon, title, desc }) {
  return (
    <div style={{
      background:   "rgba(22,22,58,.7)",
      border:       "1px solid rgba(123,108,246,.2)",
      borderRadius: "20px",
      padding:      "28px",
      backdropFilter: "blur(10px)",
      transition:   "transform .2s, border-color .2s",
    }}
    onMouseEnter={e => { e.currentTarget.style.transform="translateY(-4px)"; e.currentTarget.style.borderColor="rgba(123,108,246,.5)"; }}
    onMouseLeave={e => { e.currentTarget.style.transform="translateY(0)";    e.currentTarget.style.borderColor="rgba(123,108,246,.2)"; }}
    >
      <div style={{ fontSize: 36, marginBottom: 16 }}>{icon}</div>
      <div style={{ fontWeight: 700, fontSize: 17, marginBottom: 10 }}>{title}</div>
      <div style={{ fontSize: 14, color: colors.textMute, lineHeight: 1.7 }}>{desc}</div>
    </div>
  );
}

function SecurityItem({ text }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
      <div style={{
        width: 8, height: 8, borderRadius: "50%",
        background: `linear-gradient(${colors.purpleDk}, ${colors.teal})`,
        flexShrink: 0,
      }} />
      <span style={{ fontSize: 15, fontWeight: 500 }}>{text}</span>
    </div>
  );
}

export default function Home() {
  return (
    <div style={{ background: colors.bg, minHeight: "100vh", overflow: "hidden" }}>

      {/* ── HERO ─────────────────────────────────────────────── */}
      <section style={{ position: "relative", minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", padding: "80px 24px" }}>
        <GlowOrb style={{ width: 600, height: 600, top: "50%", left: "50%", transform: "translate(-50%,-50%)", background: `radial-gradient(circle, ${colors.purpleDk}55, transparent 70%)` }} />
        <GlowOrb style={{ width: 300, height: 300, top: "20%", right: "10%", background: `${colors.teal}22` }} />
        <GlowOrb style={{ width: 200, height: 200, bottom: "15%", left: "5%", background: `${colors.purple}33` }} />

        {/* Animated 3D-style ring */}
        <div style={{ position: "absolute", width: 320, height: 320, borderRadius: "50%", border: "2px solid rgba(123,108,246,.2)", top: "50%", left: "50%", transform: "translate(-50%,-50%)", animation: "spin 20s linear infinite" }} />
        <div style={{ position: "absolute", width: 440, height: 440, borderRadius: "50%", border: "1px solid rgba(123,108,246,.1)", top: "50%", left: "50%", transform: "translate(-50%,-50%) rotate(45deg)", animation: "spin 30s linear infinite reverse" }} />

        <div style={{ position: "relative", zIndex: 2, maxWidth: 700 }}>
          <div style={{
            display: "inline-block", background: "rgba(123,108,246,.15)", border: "1px solid rgba(123,108,246,.3)",
            borderRadius: "30px", padding: "6px 18px", fontSize: 13, color: colors.purpleLt,
            marginBottom: 24, fontWeight: 500,
          }}>
            Banking × Investment — One Platform
          </div>
          <h1 style={{
            fontSize: "clamp(2.8rem, 7vw, 5.5rem)", fontWeight: 900,
            lineHeight: 1.05, marginBottom: 24,
            background: "linear-gradient(135deg, #fff 40%, #9d8ff9)",
            WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent",
          }}>
            TradeVault
          </h1>
          <p style={{ fontSize: "clamp(1rem, 2.5vw, 1.3rem)", color: colors.textMute, maxWidth: 500, margin: "0 auto 40px", lineHeight: 1.7 }}>
            Manage your bank accounts and invest in stocks — seamlessly connected, real-time enforced.
          </p>
          <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap" }}>
            <Link to="/banking" style={{ textDecoration: "none" }}>
              <button style={{ ...btn.primary, padding: "14px 32px", fontSize: 16, borderRadius: "14px" }}>
                Banking Dashboard
              </button>
            </Link>
            <Link to="/stocks" style={{ textDecoration: "none" }}>
              <button style={{ ...btn.ghost, padding: "14px 32px", fontSize: 16, borderRadius: "14px", color: "#fff" }}>
                View Markets
              </button>
            </Link>
          </div>
        </div>

        <style>{`@keyframes spin { from { transform:translate(-50%,-50%) rotate(0deg);} to { transform:translate(-50%,-50%) rotate(360deg);} }`}</style>
      </section>

      {/* ── FEATURES ─────────────────────────────────────────── */}
      <section style={{ padding: "80px 24px", maxWidth: 1100, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 60 }}>
          <h2 style={{ fontSize: "clamp(1.8rem,4vw,2.8rem)", fontWeight: 800, marginBottom: 16 }}>
            Everything in one place
          </h2>
          <p style={{ color: colors.textMute, fontSize: 16, maxWidth: 500, margin: "0 auto" }}>
            From bank deposits to stock portfolios — the entire financial lifecycle managed through a single DBMS-driven platform.
          </p>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px,1fr))", gap: 24 }}>
          <FeatureCard icon="🏦" title="Bank Account Management" desc="Create accounts, deposit or withdraw funds, and track every transaction with full audit history." />
          <FeatureCard icon="📈" title="Stock Trading" desc="Place market or limit orders on live stocks. Triggers enforce balance checks and KYC at the database level." />
          <FeatureCard icon="💼" title="Portfolio & P&L" desc="View your holdings, average buy price, current value, and unrealised P&L — updated in real time." />
          <FeatureCard icon="👁️" title="Watchlist & Alerts" desc="Monitor stocks you care about and set price alerts with ABOVE / BELOW conditions." />
          <FeatureCard icon="💳" title="Card & FX Support" desc="Link debit, credit, and prepaid cards. FX policies and card limits auto-enforced per transaction." />
          <FeatureCard icon="📋" title="Full Audit Trail" desc="Every KYC change, trade, and settlement is automatically recorded in the audit log via DB triggers." />
        </div>
      </section>

      {/* ── SECURITY ─────────────────────────────────────────── */}
      <section style={{ padding: "80px 24px", background: "rgba(18,18,42,.5)" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 60, alignItems: "center" }}>
          <div>
            <h2 style={{ fontSize: "clamp(1.8rem,4vw,2.6rem)", fontWeight: 800, marginBottom: 20 }}>
              Taking security<br />to the next level
            </h2>
            <p style={{ color: colors.textMute, fontSize: 15, marginBottom: 32, lineHeight: 1.8 }}>
              Every critical operation is protected by multiple layers of database-level constraints and triggers — not just application logic.
            </p>
            <SecurityItem text="11 custom DB triggers for order & balance validation" />
            <SecurityItem text="KYC verification enforced at DB level" />
            <SecurityItem text="Risk profile max-order-value guard" />
            <SecurityItem text="Overdraft prevention via BEFORE INSERT trigger" />
            <SecurityItem text="Auto-settlement scheduled event (T+2)" />
          </div>
          {/* Visual block grid */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
            {["#7b6cf6","#6ac7c7","#b9a9ff","#9d8ff9","#5b4fcf","#7b6cf6","#6ac7c7","#b9a9ff","#5b4fcf"].map((c,i) => (
              <div key={i} style={{
                height: 80, borderRadius: "12px",
                background: `linear-gradient(135deg, ${c}88, ${c}22)`,
                border: `1px solid ${c}44`,
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 24,
              }}>
                {["🔒","⚡","🛡️","📊","💎","🔐","✅","🏛️","🔑"][i]}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── TOKENOMICS-style DB STATS ─────────────────────────── */}
      <section style={{ padding: "80px 24px" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          <h2 style={{ fontSize: "clamp(1.6rem,3.5vw,2.4rem)", fontWeight: 800, marginBottom: 10 }}>
            Database at a glance
          </h2>
          <p style={{ color: colors.textMute, fontSize: 15, marginBottom: 40 }}>
            15 stocks · 10 customers · 13 completed trades · 9 investment accounts
          </p>

          {/* Distribution bar */}
          <div style={{ marginBottom: 40 }}>
            <div style={{ display: "flex", height: 20, borderRadius: 10, overflow: "hidden", gap: 3 }}>
              {[
                { pct: 30, color: colors.purple },
                { pct: 20, color: colors.teal },
                { pct: 15, color: colors.purpleLt },
                { pct: 15, color: "#5b4fcf" },
                { pct: 12, color: "#b9a9ff" },
                { pct:  8, color: "#3ee6a2" },
              ].map((s, i) => (
                <div key={i} style={{ flex: s.pct, background: s.color, borderRadius: 10 }} />
              ))}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 24px", marginTop: 12, fontSize: 13, color: colors.textMute }}>
              <span>🟣 Banking (30%)</span>
              <span>🟦 Trading (20%)</span>
              <span>🔵 Portfolio (15%)</span>
              <span>💜 Settlement (15%)</span>
              <span>🟪 Cards & FX (12%)</span>
              <span>🟢 Audit & Alerts (8%)</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── CTA ──────────────────────────────────────────────── */}
      <section style={{ padding: "80px 24px", textAlign: "center",
        background: `radial-gradient(ellipse at 50% 50%, ${colors.purpleDk}33, transparent 70%)` }}>
        <h2 style={{ fontSize: "clamp(1.8rem,4vw,3rem)", fontWeight: 900, marginBottom: 20 }}>
          Step by step, understand<br />your financial world
        </h2>
        <p style={{ color: colors.textMute, fontSize: 16, marginBottom: 36, maxWidth: 480, margin: "0 auto 36px" }}>
          Select a customer above to explore banking, trading, and portfolio management in a fully connected system.
        </p>
        <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap" }}>
          <Link to="/trading" style={{ textDecoration: "none" }}>
            <button style={{ ...btn.primary, padding: "14px 36px", fontSize: 16, borderRadius: "14px" }}>
              Start Trading
            </button>
          </Link>
          <Link to="/portfolio" style={{ textDecoration: "none" }}>
            <button style={{ ...btn.ghost, padding: "14px 36px", fontSize: 16, borderRadius: "14px", color: "#fff" }}>
              View Portfolio
            </button>
          </Link>
        </div>
      </section>

    </div>
  );
}
