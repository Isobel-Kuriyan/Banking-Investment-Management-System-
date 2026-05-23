import { useState, useEffect, useCallback } from "react";
import { getCustomerDashboard } from "../api";
import { colors, card } from "../theme";
import StatCard from "../components/StatCard";
import Badge from "../components/Badge";
import Table from "../components/Table";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

function fmt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return "—"; return new Date(d).toLocaleDateString(); }

export default function Dashboard({ customerId }) {
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    try { const d = await getCustomerDashboard(customerId); setData(d); }
    catch(e) { console.error(e); }
    finally { setLoading(false); }
  }, [customerId]);

  useEffect(() => {
    load();
    const timer = setInterval(() => load(), 15000);
    return () => clearInterval(timer);
  }, [load]);

  if (!customerId) return (
    <div style={{ padding: 40, textAlign: "center", color: colors.textMute }}>
      Please select a customer from the top navigation bar.
    </div>
  );
  if (loading) return (
    <div style={{ padding: 80, textAlign: "center", color: colors.textMute }}>Loading dashboard…</div>
  );
  if (!data) return (
    <div style={{ padding: 40, textAlign: "center", color: colors.red }}>Failed to load data.</div>
  );

  const { customer, bank_accounts, inv_accounts, holdings, recent_trades } = data;

  const totalBalance    = bank_accounts.reduce((s, a) => s + (Number(a.available_balance) || 0), 0);
  const totalInvested   = holdings.reduce((s, h) => s + (Number(h.quantity) * Number(h.avg_buy_price)), 0);
  const totalCurrentVal = holdings.reduce((s, h) => s + (Number(h.current_value) || 0), 0);
  const totalPnl        = totalCurrentVal - totalInvested;

  // Mock line chart data from recent trades
  const chartData = recent_trades.slice().reverse().map((t, i) => ({
    name: `T${i+1}`,
    value: Number(t.gross_value) || 0,
    side:  t.side,
  }));

  const tradeCols = [
    { key: "ticker",      label: "Stock",  render: v => <span style={{ fontWeight: 700, color: colors.purpleLt }}>{v}</span> },
    { key: "side",        label: "Side",   render: v => <Badge status={v} /> },
    { key: "quantity",    label: "Qty",    render: v => Number(v).toFixed(0) },
    { key: "price",       label: "Price",  render: v => `$${fmt(v)}` },
    { key: "gross_value", label: "Value",  render: v => `$${fmt(v)}` },
    { key: "trade_time",  label: "Date",   render: v => fmtDate(v) },
  ];

  return (
    <div style={{ padding: "32px 28px", maxWidth: 1200, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 32, flexWrap: "wrap" }}>
        <div style={{
          width: 56, height: 56, borderRadius: "50%",
          background: `linear-gradient(135deg, ${colors.purpleDk}, ${colors.teal})`,
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 22, fontWeight: 800, color: "#fff",
        }}>{customer.name[0]}</div>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 800 }}>{customer.name}</h1>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 4 }}>
            <span style={{ fontSize: 13, color: colors.textMute }}>{customer.email}</span>
            <Badge status={customer.kyc_status} />
          </div>
        </div>
      </div>

      {/* Key stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px,1fr))", gap: 16, marginBottom: 32 }}>
        <StatCard icon="🏦" label="Available Balance"  value={`$${fmt(totalBalance)}`}    accent={colors.teal} />
        <StatCard icon="💼" label="Portfolio Value"    value={`$${fmt(totalCurrentVal)}`} accent={colors.purple} />
        <StatCard icon="💰" label="Unrealised P&L"     value={
          <span style={{ color: totalPnl >= 0 ? colors.green : colors.red }}>
            {totalPnl >= 0 ? "+" : ""}${fmt(totalPnl)}
          </span>} accent={totalPnl >= 0 ? colors.green : colors.red} />
        <StatCard icon="📊" label="Total Trades"       value={recent_trades.length}       accent={colors.yellow} />
        <StatCard icon="🏛️"  label="Bank Accounts"     value={bank_accounts.length} />
        <StatCard icon="📁" label="Investment Accounts" value={inv_accounts.length} />
      </div>

      {/* Chart + Accounts row */}
      <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 24, marginBottom: 24 }}>
        {/* Trade activity chart */}
        <div style={card}>
          <h3 style={{ fontWeight: 700, marginBottom: 16 }}>Trade Activity</h3>
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.border} />
                <XAxis dataKey="name" tick={{ fill: colors.textMute, fontSize: 11 }} />
                <YAxis tick={{ fill: colors.textMute, fontSize: 11 }} tickFormatter={v => `$${(v/1000).toFixed(0)}k`} />
                <Tooltip formatter={v => [`$${fmt(v)}`, "Trade Value"]}
                  contentStyle={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 10, color: "#fff" }} />
                <Line type="monotone" dataKey="value" stroke={colors.purple} strokeWidth={2.5} dot={{ fill: colors.purple, r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div style={{ height: 220, display: "flex", alignItems: "center", justifyContent: "center", color: colors.textMute }}>
              No trade data
            </div>
          )}
        </div>

        {/* Bank accounts summary */}
        <div style={card}>
          <h3 style={{ fontWeight: 700, marginBottom: 16 }}>Bank Accounts</h3>
          {bank_accounts.map(a => (
            <div key={a.bank_account_id} style={{
              padding: "12px 14px", borderRadius: 12,
              background: "rgba(123,108,246,.08)",
              marginBottom: 10,
              border: `1px solid ${colors.border}`,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{a.account_type}</span>
                <Badge status={a.status} />
              </div>
              <div style={{ fontSize: 12, color: colors.textMute }}>{a.account_number}</div>
              <div style={{ fontWeight: 700, fontSize: 17, marginTop: 6 }}>
                {a.currency_code || "USD"} {fmt(a.available_balance)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Holdings overview */}
      {holdings.length > 0 && (
        <div style={{ ...card, marginBottom: 24 }}>
          <h3 style={{ fontWeight: 700, marginBottom: 16 }}>Portfolio Holdings</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px,1fr))", gap: 12 }}>
            {holdings.map((h, i) => {
              const pnl = Number(h.unrealised_pnl);
              return (
                <div key={i} style={{
                  padding: "14px 16px", borderRadius: 12,
                  background: "rgba(22,22,58,.8)",
                  border: `1px solid ${colors.border}`,
                }}>
                  <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4, color: colors.purpleLt }}>{h.ticker}</div>
                  <div style={{ fontSize: 12, color: colors.textMute, marginBottom: 8 }}>{Number(h.quantity).toFixed(0)} shares</div>
                  <div style={{ fontWeight: 700 }}>${fmt(h.current_value)}</div>
                  <div style={{ fontSize: 12, color: pnl >= 0 ? colors.green : colors.red, marginTop: 4 }}>
                    {pnl >= 0 ? "▲" : "▼"} ${Math.abs(pnl).toFixed(2)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent trades */}
      <div style={card}>
        <h3 style={{ fontWeight: 700, marginBottom: 16 }}>Recent Trades</h3>
        <Table columns={tradeCols} rows={recent_trades} emptyMsg="No trades yet" />
      </div>
    </div>
  );
}
