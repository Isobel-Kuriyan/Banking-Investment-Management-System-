import { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { colors } from "../theme";
import {
  adminListCustomers, adminUpdateKyc, adminSettle,
  adminAuditLog, adminDailyUsage, adminAllOrders,
  getDbStats,
} from "../api";

const TABS = ["Overview", "Customers", "Orders", "Audit Log", "Daily Usage", "DB Stats"];

export default function AdminPanel() {
  const { user } = useAuth();
  const [tab, setTab]             = useState("Overview");
  const [customers, setCustomers] = useState([]);
  const [orders, setOrders]       = useState([]);
  const [audit, setAudit]         = useState([]);
  const [usage, setUsage]         = useState([]);
  const [dbStats, setDbStats]     = useState(null);
  const [loading, setLoading]     = useState(false);
  const [msg, setMsg]             = useState("");
  const [kycTarget, setKycTarget] = useState(null);

  useEffect(() => {
    loadTab(tab);
  }, [tab]);  // eslint-disable-line

  async function loadTab(t) {
    setLoading(true); setMsg("");
    try {
      if (t === "Overview" || t === "DB Stats") {
        const s = await getDbStats();
        setDbStats(s);
      }
      if (t === "Customers") {
        const c = await adminListCustomers();
        setCustomers(c);
      }
      if (t === "Orders") {
        const o = await adminAllOrders();
        setOrders(o);
      }
      if (t === "Audit Log") {
        const a = await adminAuditLog();
        setAudit(a);
      }
      if (t === "Daily Usage") {
        const u = await adminDailyUsage();
        setUsage(u);
      }
    } catch (e) {
      setMsg("Error: " + e.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSettle() {
    if (!window.confirm("Run T+2 settlement procedure now?")) return;
    setLoading(true);
    try {
      const r = await adminSettle();
      setMsg("✓ " + (r.message || "Settlement done"));
    } catch (e) {
      setMsg("Error: " + e.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleKyc(cid, status) {
    setLoading(true);
    try {
      await adminUpdateKyc(cid, status);
      setMsg(`✓ Customer ${cid} KYC set to ${status}`);
      const c = await adminListCustomers();
      setCustomers(c);
    } catch (e) {
      setMsg("Error: " + e.message);
    } finally {
      setLoading(false);
    }
  }

  const statCard = (label, value, color = colors.purple) => (
    <div key={label} style={{
      background: colors.card, border: `1px solid ${colors.border}`,
      borderRadius: 12, padding: "1.2rem 1.5rem", flex: 1, minWidth: 140,
    }}>
      <div style={{ color: colors.muted, fontSize: "0.78rem", marginBottom: 6 }}>{label}</div>
      <div style={{ color, fontSize: "1.7rem", fontWeight: 700 }}>{value ?? "—"}</div>
    </div>
  );

  const kycBadge = (status) => {
    const map = { VERIFIED: colors.green, PENDING: colors.yellow, REJECTED: colors.red };
    return (
      <span style={{
        background: (map[status] || "#888") + "22",
        color: map[status] || "#888",
        border: `1px solid ${(map[status] || "#888") + "55"}`,
        borderRadius: 6, padding: "2px 8px", fontSize: "0.75rem", fontWeight: 600,
      }}>{status}</span>
    );
  };

  return (
    <div style={{ padding: "1.5rem", maxWidth: 1200, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "1.5rem" }}>
        <div>
          <h1 style={{ fontSize: "1.6rem", fontWeight: 700, color: "#fff", margin: 0 }}>Admin Panel</h1>
          <p style={{ color: colors.muted, fontSize: "0.85rem", margin: "4px 0 0" }}>
            Logged in as <span style={{ color: colors.purpleLt }}>{user?.name}</span>{" "}
            <span style={{
              background: colors.purple + "33", color: colors.purple,
              borderRadius: 6, padding: "2px 8px", fontSize: "0.75rem", fontWeight: 700,
            }}>{user?.role}</span>
          </p>
        </div>
        <button onClick={handleSettle} disabled={loading} style={{
          padding: "0.6rem 1.2rem",
          background: loading ? colors.purpleDk : `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
          border: "none", borderRadius: 8, color: "#fff", fontWeight: 600, cursor: "pointer",
        }}>
          {loading ? "…" : "⚡ Run Settlement"}
        </button>
      </div>

      {msg && (
        <div style={{
          background: msg.startsWith("✓") ? "rgba(62,230,162,0.1)" : "rgba(240,98,98,0.1)",
          border: `1px solid ${msg.startsWith("✓") ? colors.green : colors.red}44`,
          borderRadius: 8, padding: "0.6rem 1rem", color: msg.startsWith("✓") ? colors.green : colors.red,
          marginBottom: "1rem", fontSize: "0.88rem",
        }}>{msg}</div>
      )}

      {/* Tabs */}
      <div style={{ display: "flex", gap: "0.4rem", marginBottom: "1.5rem", flexWrap: "wrap" }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: "0.45rem 1rem",
            background: tab === t ? colors.purple : colors.cardAlt,
            border: `1px solid ${tab === t ? colors.purple : colors.border}`,
            borderRadius: 8, color: tab === t ? "#fff" : colors.muted,
            fontWeight: tab === t ? 600 : 400, cursor: "pointer", fontSize: "0.88rem",
          }}>{t}</button>
        ))}
      </div>

      {/* ── Overview ── */}
      {tab === "Overview" && dbStats && (
        <div>
          <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", marginBottom: "1.5rem" }}>
            {statCard("Customers", dbStats.summary?.customers, colors.teal)}
            {statCard("Orders", dbStats.summary?.orders, colors.purple)}
            {statCard("Trades", dbStats.summary?.trades, colors.green)}
            {statCard("Transactions", dbStats.summary?.txns, colors.yellow)}
          </div>
          <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, padding: "1.2rem" }}>
            <h3 style={{ color: "#fff", margin: "0 0 1rem", fontSize: "1rem" }}>Table Sizes</h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
              <thead>
                <tr>
                  {["Table", "Rows (est)", "Engine"].map(h => (
                    <th key={h} style={{ textAlign: "left", padding: "0.5rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dbStats.tables?.map(t => (
                  <tr key={t.table_name} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                    <td style={{ padding: "0.45rem 0.5rem", color: colors.purpleLt, fontFamily: "monospace" }}>{t.table_name}</td>
                    <td style={{ padding: "0.45rem 0.5rem", color: "#fff" }}>{t.table_rows ?? 0}</td>
                    <td style={{ padding: "0.45rem 0.5rem", color: colors.muted }}>{t.engine}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Customers ── */}
      {tab === "Customers" && (
        <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ padding: "1rem 1.2rem", borderBottom: `1px solid ${colors.border}` }}>
            <span style={{ color: "#fff", fontWeight: 600 }}>All Customers ({customers.length})</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
              <thead>
                <tr>
                  {["ID", "Name", "Email", "Phone", "KYC Status", "Bank Accts", "Inv Accts", "Actions"].map(h => (
                    <th key={h} style={{ textAlign: "left", padding: "0.6rem 0.8rem", color: colors.muted, borderBottom: `1px solid ${colors.border}`, whiteSpace: "nowrap" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {customers.map(c => (
                  <tr key={c.customer_id} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                    <td style={{ padding: "0.5rem 0.8rem", color: colors.muted }}>{c.customer_id}</td>
                    <td style={{ padding: "0.5rem 0.8rem", color: "#fff", fontWeight: 500 }}>{c.name}</td>
                    <td style={{ padding: "0.5rem 0.8rem", color: colors.muted }}>{c.email}</td>
                    <td style={{ padding: "0.5rem 0.8rem", color: colors.muted }}>{c.phone}</td>
                    <td style={{ padding: "0.5rem 0.8rem" }}>{kycBadge(c.kyc_status)}</td>
                    <td style={{ padding: "0.5rem 0.8rem", color: "#fff", textAlign: "center" }}>{c.bank_accounts}</td>
                    <td style={{ padding: "0.5rem 0.8rem", color: "#fff", textAlign: "center" }}>{c.inv_accounts}</td>
                    <td style={{ padding: "0.5rem 0.8rem" }}>
                      <div style={{ display: "flex", gap: "0.4rem" }}>
                        {["VERIFIED", "PENDING", "REJECTED"].map(s => (
                          <button key={s} onClick={() => handleKyc(c.customer_id, s)}
                            disabled={c.kyc_status === s}
                            style={{
                              padding: "3px 8px", fontSize: "0.72rem",
                              background: c.kyc_status === s ? "transparent" : colors.cardAlt,
                              border: `1px solid ${colors.border}`,
                              borderRadius: 5, color: c.kyc_status === s ? colors.border : colors.muted,
                              cursor: c.kyc_status === s ? "default" : "pointer",
                            }}>{s[0]}{s.slice(1,3).toLowerCase()}</button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Orders ── */}
      {tab === "Orders" && (
        <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ padding: "1rem 1.2rem", borderBottom: `1px solid ${colors.border}` }}>
            <span style={{ color: "#fff", fontWeight: 600 }}>All Orders ({orders.length})</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
              <thead>
                <tr>
                  {["Ref", "Customer", "Stock", "Side", "Type", "Qty", "Status", "Time"].map(h => (
                    <th key={h} style={{ textAlign: "left", padding: "0.6rem 0.8rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {orders.map(o => (
                  <tr key={o.order_id} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.purpleLt, fontFamily: "monospace", fontSize: "0.8rem" }}>{o.order_ref_id}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: "#fff" }}>{o.customer_name}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.teal, fontWeight: 600 }}>{o.ticker}</td>
                    <td style={{ padding: "0.45rem 0.8rem" }}>
                      <span style={{ color: o.side === "BUY" ? colors.green : colors.red, fontWeight: 700 }}>{o.side}</span>
                    </td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.muted }}>{o.order_type}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: "#fff" }}>{o.quantity}</td>
                    <td style={{ padding: "0.45rem 0.8rem" }}>
                      <span style={{
                        background: o.status === "FILLED" ? colors.green + "22" : o.status === "CANCELLED" ? colors.red + "22" : colors.yellow + "22",
                        color: o.status === "FILLED" ? colors.green : o.status === "CANCELLED" ? colors.red : colors.yellow,
                        borderRadius: 5, padding: "2px 7px", fontSize: "0.75rem", fontWeight: 600,
                      }}>{o.status}</span>
                    </td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.muted, fontSize: "0.78rem" }}>{o.created_at?.slice(0,16)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Audit Log ── */}
      {tab === "Audit Log" && (
        <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ padding: "1rem 1.2rem", borderBottom: `1px solid ${colors.border}` }}>
            <span style={{ color: "#fff", fontWeight: 600 }}>Audit Log ({audit.length} entries)</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.83rem" }}>
              <thead>
                <tr>
                  {["Time", "Customer", "Action", "Table", "Record ID", "Details"].map(h => (
                    <th key={h} style={{ textAlign: "left", padding: "0.6rem 0.8rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {audit.map(a => (
                  <tr key={a.log_id} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                    <td style={{ padding: "0.4rem 0.8rem", color: colors.muted, fontSize: "0.78rem", whiteSpace: "nowrap" }}>{a.source_time?.slice(0,16)}</td>
                    <td style={{ padding: "0.4rem 0.8rem", color: "#fff" }}>{a.customer_name || a.customer_id}</td>
                    <td style={{ padding: "0.4rem 0.8rem", color: colors.purpleLt, fontWeight: 600 }}>{a.action_type}</td>
                    <td style={{ padding: "0.4rem 0.8rem", color: colors.teal, fontFamily: "monospace", fontSize: "0.8rem" }}>{a.source_table}</td>
                    <td style={{ padding: "0.4rem 0.8rem", color: colors.muted }}>{a.record_id}</td>
                    <td style={{ padding: "0.4rem 0.8rem", color: colors.muted, fontSize: "0.78rem", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Daily Usage ── */}
      {tab === "Daily Usage" && (
        <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ padding: "1rem 1.2rem", borderBottom: `1px solid ${colors.border}` }}>
            <span style={{ color: "#fff", fontWeight: 600 }}>Daily Transaction Limits</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
              <thead>
                <tr>
                  {["Customer", "Date", "Txn Count", "Total Volume", "Trade Count", "Trade Volume"].map(h => (
                    <th key={h} style={{ textAlign: "left", padding: "0.6rem 0.8rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {usage.map((u, i) => (
                  <tr key={i} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                    <td style={{ padding: "0.45rem 0.8rem", color: "#fff" }}>{u.customer_name}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.muted }}>{u.usage_date}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.muted, textAlign: "center" }}>—</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.muted }}>—</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: "#fff", textAlign: "center" }}>{u.trade_count ?? 0}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.green }}>${parseFloat(u.total_trade_volume ?? 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── DB Stats ── */}
      {tab === "DB Stats" && dbStats && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
            {statCard("Tables", dbStats.tables?.length, colors.teal)}
            {statCard("Customers", dbStats.summary?.customers, colors.purple)}
            {statCard("Orders", dbStats.summary?.orders, colors.green)}
            {statCard("Trades", dbStats.summary?.trades, colors.yellow)}
          </div>
          <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, padding: "1.2rem" }}>
            <h3 style={{ color: "#fff", margin: "0 0 1rem", fontSize: "1rem" }}>All Tables</h3>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr>
                    {["Table Name", "Rows (est)", "Data Size", "Index Size", "Engine", "Last Updated"].map(h => (
                      <th key={h} style={{ textAlign: "left", padding: "0.5rem 0.7rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dbStats.tables?.map(t => (
                    <tr key={t.table_name} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                      <td style={{ padding: "0.45rem 0.7rem", color: colors.purpleLt, fontFamily: "monospace" }}>{t.table_name}</td>
                      <td style={{ padding: "0.45rem 0.7rem", color: "#fff" }}>{t.table_rows ?? 0}</td>
                      <td style={{ padding: "0.45rem 0.7rem", color: colors.muted }}>{((t.data_length || 0) / 1024).toFixed(1)} KB</td>
                      <td style={{ padding: "0.45rem 0.7rem", color: colors.muted }}>{((t.index_length || 0) / 1024).toFixed(1)} KB</td>
                      <td style={{ padding: "0.45rem 0.7rem", color: colors.teal }}>{t.engine}</td>
                      <td style={{ padding: "0.45rem 0.7rem", color: colors.muted, fontSize: "0.78rem" }}>{t.update_time?.slice(0,16) || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {loading && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(13,13,26,0.6)", display: "flex",
          alignItems: "center", justifyContent: "center", zIndex: 999,
        }}>
          <div style={{ color: colors.purple, fontSize: "1.2rem" }}>Loading…</div>
        </div>
      )}
    </div>
  );
}
