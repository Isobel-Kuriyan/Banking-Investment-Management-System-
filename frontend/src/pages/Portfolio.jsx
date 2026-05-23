import { useState, useEffect, useCallback } from "react";
import { getInvAccounts, getHoldings, getPortfolioVal, getTradeSummary } from "../api";
import { colors, card } from "../theme";
import StatCard from "../components/StatCard";
import Badge from "../components/Badge";
import Table from "../components/Table";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";

function fmt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return "—"; return new Date(d).toLocaleDateString(); }

const PIE_COLORS = ["#7b6cf6","#6ac7c7","#b9a9ff","#5b4fcf","#3ee6a2","#f5c542","#f06262","#9d8ff9","#4ecdc4","#45b7d1"];

export default function Portfolio({ customerId }) {
  const [invAccts,  setInvAccts]  = useState([]);
  const [selAcct,   setSelAcct]   = useState(null);
  const [holdings,  setHoldings]  = useState([]);
  const [valuation, setValuation] = useState(null);
  const [trades,    setTrades]    = useState([]);
  const [loading,   setLoading]   = useState(true);

  const load = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    try {
      const [ia, val, tr] = await Promise.all([
        getInvAccounts(customerId),
        getPortfolioVal(customerId),
        getTradeSummary(customerId),
      ]);
      setInvAccts(ia);
      setValuation(val);
      setTrades(tr);
      if (ia[0]) {
        setSelAcct(ia[0]);
        const h = await getHoldings(ia[0].investment_account_id);
        setHoldings(h);
      }
    } catch(e) { console.error(e); }
    finally { setLoading(false); }
  }, [customerId]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load(), 15000);
    return () => clearInterval(timer);
  }, [load]);

  async function handleAcctChange(iaid) {
    const a = invAccts.find(a => a.investment_account_id === Number(iaid));
    setSelAcct(a);
    if (a) {
      const h = await getHoldings(a.investment_account_id);
      setHoldings(h);
    }
  }

  const holdingsCols = [
    { key: "ticker",        label: "Ticker", render: (v) => <span style={{ fontWeight: 700, color: colors.purpleLt }}>{v}</span> },
    { key: "company_name",  label: "Company" },
    { key: "quantity",      label: "Qty",      render: v => Number(v).toFixed(0) },
    { key: "avg_buy_price", label: "Avg Buy",  render: v => `$${fmt(v)}` },
    { key: "current_price", label: "Current",  render: v => `$${fmt(v)}` },
    { key: "current_value", label: "Value",    render: v => <strong>${fmt(v)}</strong> },
    { key: "unrealised_pnl",label: "P&L",     render: (v) => {
      const n = Number(v);
      return <span style={{ color: n >= 0 ? colors.green : colors.red, fontWeight: 600 }}>
        {n >= 0 ? "+" : ""}${fmt(v)}
      </span>;
    }},
    { key: "pnl_pct",       label: "P&L %",   render: (v) => {
      const n = Number(v);
      return <span style={{ color: n >= 0 ? colors.green : colors.red }}>
        {n >= 0 ? "+" : ""}{Number(v).toFixed(2)}%
      </span>;
    }},
  ];

  const tradeCols = [
    { key: "ticker",      label: "Ticker" },
    { key: "side",        label: "Side",  render: v => <Badge status={v} /> },
    { key: "quantity",    label: "Qty",   render: v => Number(v).toFixed(0) },
    { key: "price",       label: "Price", render: v => `$${fmt(v)}` },
    { key: "gross_value", label: "Value", render: v => `$${fmt(v)}` },
    { key: "trade_time",  label: "Date",  render: v => fmtDate(v) },
    { key: "order_type",  label: "Type"  },
  ];

  const pieData = holdings.map(h => ({
    name:  h.ticker,
    value: Number(h.current_value) || 0,
  })).filter(d => d.value > 0);

  const barData = trades.slice(0, 12).map(t => ({
    name:  t.ticker,
    value: Number(t.gross_value) || 0,
    side:  t.side,
  }));

  if (!customerId) return (
    <div style={{ padding: 40, textAlign: "center", color: colors.textMute }}>
      Please select a customer from the top navigation bar.
    </div>
  );

  if (loading) return (
    <div style={{ padding: 80, textAlign: "center", color: colors.textMute }}>Loading portfolio…</div>
  );

  return (
    <div style={{ padding: "32px 28px", maxWidth: 1200, margin: "0 auto" }}>
      <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 8 }}>Portfolio</h1>
      <p style={{ color: colors.textMute, marginBottom: 32 }}>Your holdings, P&L, and trade history.</p>

      {/* Valuation stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px,1fr))", gap: 16, marginBottom: 32 }}>
        <StatCard icon="💎" label="Total Invested"   value={`$${fmt(valuation?.total_invested)}`}      accent={colors.purple} />
        <StatCard icon="📈" label="Current Value"    value={`$${fmt(valuation?.total_current_value)}`} accent={colors.teal} />
        <StatCard icon="💰" label="Unrealised P&L"   value={(() => {
          const v = Number(valuation?.total_pnl);
          return <span style={{ color: v >= 0 ? colors.green : colors.red }}>{v >= 0 ? "+" : ""}${fmt(valuation?.total_pnl)}</span>;
        })()} accent={Number(valuation?.total_pnl) >= 0 ? colors.green : colors.red} />
        <StatCard icon="🎯" label="Positions" value={valuation?.num_positions || 0} />
      </div>

      {/* Charts row */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr", gap: 24, marginBottom: 32 }}>
        {/* Pie chart */}
        <div style={{ ...card }}>
          <h3 style={{ fontWeight: 700, marginBottom: 16 }}>Allocation</h3>
          {pieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={pieData} cx="50%" cy="50%" innerRadius={65} outerRadius={100} paddingAngle={3} dataKey="value">
                  {pieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => [`$${fmt(v)}`, "Value"]} contentStyle={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 10, color: "#fff" }} />
              </PieChart>
            </ResponsiveContainer>
          ) : <div style={{ height: 260, display: "flex", alignItems: "center", justifyContent: "center", color: colors.textMute }}>No holdings</div>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", marginTop: 8 }}>
            {pieData.map((d, i) => (
              <div key={d.name} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <div style={{ width: 8, height: 8, borderRadius: "50%", background: PIE_COLORS[i % PIE_COLORS.length] }} />
                <span style={{ color: colors.textMute }}>{d.name}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Bar chart - trade values */}
        <div style={{ ...card }}>
          <h3 style={{ fontWeight: 700, marginBottom: 16 }}>Recent Trade Values</h3>
          {barData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={barData} margin={{ top: 0, right: 0, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} />
                <XAxis dataKey="name" tick={{ fill: colors.textMute, fontSize: 11 }} />
                <YAxis tick={{ fill: colors.textMute, fontSize: 11 }} tickFormatter={v => `$${(v/1000).toFixed(0)}k`} />
                <Tooltip formatter={(v) => [`$${fmt(v)}`, "Value"]} contentStyle={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 10, color: "#fff" }} />
                <Bar dataKey="value" radius={[6,6,0,0]}>
                  {barData.map((d, i) => <Cell key={i} fill={d.side === "BUY" ? colors.purple : colors.red} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <div style={{ height: 260, display: "flex", alignItems: "center", justifyContent: "center", color: colors.textMute }}>No trades</div>}
        </div>
      </div>

      {/* Investment account picker */}
      <div style={{ ...card, marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <h2 style={{ fontWeight: 700, fontSize: 18 }}>Holdings</h2>
          <select value={selAcct?.investment_account_id || ""} onChange={e => handleAcctChange(e.target.value)}
            style={{ background: "#0d0d1a", border: `1px solid ${colors.border}`, borderRadius: 10, padding: "8px 14px", color: "#fff", fontSize: 13, outline: "none" }}>
            {invAccts.map(a => <option key={a.investment_account_id} value={a.investment_account_id}>
              {a.broker_number} ({a.status})
            </option>)}
          </select>
        </div>
      </div>

      <div style={{ ...card, marginBottom: 24 }}>
        <Table columns={holdingsCols} rows={holdings} emptyMsg="No holdings in this account" />
      </div>

      {/* Trade history */}
      <div style={card}>
        <h2 style={{ fontWeight: 700, fontSize: 18, marginBottom: 20 }}>Trade History</h2>
        <Table columns={tradeCols} rows={trades} emptyMsg="No trades yet" />
      </div>
    </div>
  );
}
