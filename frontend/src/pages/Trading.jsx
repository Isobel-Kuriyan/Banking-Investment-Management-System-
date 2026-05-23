import { useState, useEffect, useCallback, useRef } from "react";
import { getStocks, getInvAccounts, placeOrder, getOrders } from "../api";
import { colors, card, btn } from "../theme";
import StatCard from "../components/StatCard";
import Badge from "../components/Badge";
import Table from "../components/Table";
import TransactionCountdown from "../components/TransactionCountdown";

function fmt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return "—"; return new Date(d).toLocaleString(); }

export default function Trading({ customerId }) {
  const [stocks,    setStocks]    = useState([]);
  const [invAccts,  setInvAccts]  = useState([]);
  const [selAcct,   setSelAcct]   = useState(null);
  const [orders,    setOrders]    = useState([]);
  const [form,      setForm]      = useState({ order_type: "MARKET", side: "BUY", currency_code: "USD", payment_method: "BANK" });
  const [selStock,  setSelStock]  = useState(null);
  const [toast,     setToast]     = useState(null);
  const [loading,   setLoading]   = useState(false);
  const [txnCountdown, setTxnCountdown] = useState({ open: false, seconds: 5, label: "" });
  const countdownRef = useRef(null);

  const loadOrders = useCallback(async (accountId) => {
    if (!accountId) {
      setOrders([]);
      return;
    }
    try {
      const data = await getOrders(accountId);
      setOrders(data);
    } catch (e) {
      showToast(e.message, "error");
    }
  }, []);

  const loadAll = useCallback(async () => {
    if (!customerId) return;
    try {
      const [s, ia] = await Promise.all([getStocks(), getInvAccounts(customerId)]);
      setStocks(s.filter(x => x.is_active));
      setInvAccts(ia);
      setSelAcct(prev => ia.find(a => a.investment_account_id === prev?.investment_account_id) || ia[0] || null);
      setSelStock(prev => s.find(x => x.stock_id === prev?.stock_id) || null);
      if (ia.length === 0) setOrders([]);
    } catch(e) {
      console.error(e);
      showToast(e.message, "error");
    }
  }, [customerId]);

  useEffect(() => {
    loadAll();
    const timer = setInterval(() => loadAll(), 15000);
    return () => clearInterval(timer);
  }, [loadAll]);
  useEffect(() => { loadOrders(selAcct?.investment_account_id); }, [selAcct, loadOrders]);
  useEffect(() => () => clearInterval(countdownRef.current), []);

  async function handleAcctChange(iaid) {
    const a = invAccts.find(a => a.investment_account_id === Number(iaid));
    setSelAcct(a);
  }

  function showToast(msg, type = "success") {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  }

  async function runWithTxnCountdown(label, task) {
    clearInterval(countdownRef.current);
    setTxnCountdown({ open: true, seconds: 5, label });

    let seconds = 5;
    const countdownPromise = new Promise(resolve => {
      countdownRef.current = setInterval(() => {
        seconds -= 1;
        setTxnCountdown({ open: true, seconds: Math.max(seconds, 0), label });
        if (seconds <= 0) {
          clearInterval(countdownRef.current);
          countdownRef.current = null;
          resolve();
        }
      }, 1000);
    });

    const taskPromise = Promise.resolve()
      .then(task)
      .then(
        result => ({ ok: true, result }),
        error => ({ ok: false, error }),
      );

    const [taskResult] = await Promise.all([taskPromise, countdownPromise]);
    clearInterval(countdownRef.current);
    countdownRef.current = null;
    setTxnCountdown({ open: false, seconds: 5, label: "" });

    if (!taskResult.ok) throw taskResult.error;
    return taskResult.result;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!selAcct) return showToast("Select an investment account first", "error");
    if (!selStock) return showToast("Select a stock", "error");
    if (!form.quantity || Number(form.quantity) <= 0) return showToast("Enter a valid quantity", "error");
    if (form.order_type === "LIMIT" && (!form.limit_price || Number(form.limit_price) <= 0)) {
      return showToast("Enter a valid limit price", "error");
    }

    setLoading(true);
    try {
      const res = await runWithTxnCountdown(
        `${form.side} ${selStock?.ticker || "stock"}`,
        () => placeOrder({
          investment_account_id: selAcct.investment_account_id,
          stock_id:      selStock.stock_id,
          order_type:    form.order_type,
          quantity:      form.quantity,
          limit_price:   form.order_type === "LIMIT" ? form.limit_price : undefined,
          side:          form.side,
          currency_code: form.currency_code,
          payment_method:form.payment_method,
          hold_seconds: 5,
        })
      );
      showToast(
        res.status === "FILLED"
          ? `Order filled — ID ${res.order_id} (${res.order_ref_id}) ✓`
          : `Order placed as ${res.status} — ID ${res.order_id} (${res.order_ref_id}) ✓`
      );
      setForm(f => ({ ...f, quantity: "", limit_price: "" }));
      await loadOrders(selAcct.investment_account_id);
    } catch(e) {
      showToast(e.message, "error");
    } finally {
      setLoading(false);
    }
  }

  const orderCols = [
    { key: "order_ref_id",  label: "Ref"     },
    { key: "ticker",         label: "Stock"   },
    { key: "side",           label: "Side",   render: v => <Badge status={v} /> },
    { key: "order_type",     label: "Type"    },
    { key: "quantity",       label: "Qty",    render: v => Number(v).toFixed(0) },
    { key: "limit_price",    label: "Limit",  render: v => v ? `$${fmt(v)}` : "MARKET" },
    { key: "status",         label: "Status", render: v => <Badge status={v} /> },
    { key: "created_at",     label: "Placed", render: v => fmtDate(v) },
  ];

  if (!customerId) return (
    <div style={{ padding: 40, textAlign: "center", color: colors.textMute }}>
      Please select a customer from the top navigation bar.
    </div>
  );

  const currentPrice = selStock?.current_price;
  const estimatedVal = form.quantity && currentPrice ? (Number(form.quantity) * Number(currentPrice)).toFixed(2) : null;

  return (
    <div style={{ padding: "32px 28px", maxWidth: 1200, margin: "0 auto" }}>
      <TransactionCountdown open={txnCountdown.open} seconds={txnCountdown.seconds} label={txnCountdown.label} />
      {toast && (
        <div style={{
          position: "fixed", top: 80, right: 24, zIndex: 300,
          background: toast.type === "error" ? "rgba(240,98,98,.95)" : "rgba(62,230,162,.95)",
          color: "#fff", borderRadius: 12, padding: "12px 20px", fontWeight: 600, fontSize: 14,
          boxShadow: "0 8px 32px rgba(0,0,0,.4)", maxWidth: 400,
        }}>{toast.msg}</div>
      )}

      <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 8 }}>Trading</h1>
      <p style={{ color: colors.textMute, marginBottom: 32 }}>Place buy and sell orders on live stocks.</p>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.6fr", gap: 24, marginBottom: 32 }}>
        {/* Order form */}
        <div style={card}>
          <h2 style={{ fontWeight: 700, fontSize: 18, marginBottom: 20 }}>Place Order</h2>

          {/* Account selector */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 13, color: colors.textMute, display: "block", marginBottom: 6 }}>Investment Account</label>
            <select value={selAcct?.investment_account_id || ""} onChange={e => handleAcctChange(e.target.value)}
              style={{ width: "100%", background: "#0d0d1a", border: `1px solid ${colors.border}`, borderRadius: 10, padding: "10px 14px", color: "#fff", fontSize: 14, outline: "none" }}>
              {invAccts.map(a => <option key={a.investment_account_id} value={a.investment_account_id}>
                {a.broker_number} ({a.status})
              </option>)}
            </select>
          </div>

          {/* Stock selector */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 13, color: colors.textMute, display: "block", marginBottom: 6 }}>Stock</label>
            <select value={selStock?.stock_id || ""} onChange={e => {
              const s = stocks.find(x => x.stock_id === Number(e.target.value));
              setSelStock(s || null);
            }}
              style={{ width: "100%", background: "#0d0d1a", border: `1px solid ${colors.border}`, borderRadius: 10, padding: "10px 14px", color: "#fff", fontSize: 14, outline: "none" }}>
              <option value="">Select stock…</option>
              {stocks.map(s => <option key={s.stock_id} value={s.stock_id}>{s.ticker} — {s.company_name} (${fmt(s.current_price)} · {Number(s.available_shares ?? 0).toLocaleString()} avail.)</option>)}
            </select>
          </div>

          {/* Buy / Sell toggle */}
          <div style={{ display: "flex", gap: 0, marginBottom: 16, borderRadius: 12, overflow: "hidden", border: `1px solid ${colors.border}` }}>
            {["BUY","SELL"].map(s => (
              <button key={s} type="button" onClick={() => setForm(f => ({ ...f, side: s }))}
                style={{
                  flex: 1, padding: "10px", fontSize: 14, fontWeight: 700, cursor: "pointer", border: "none",
                  background: form.side === s ? (s === "BUY" ? "rgba(62,230,162,.25)" : "rgba(240,98,98,.25)") : "transparent",
                  color:      form.side === s ? (s === "BUY" ? colors.green : colors.red) : colors.textMute,
                  transition: "all .15s",
                }}>{s}</button>
            ))}
          </div>

          {/* Order type */}
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            {["MARKET","LIMIT"].map(t => (
              <button key={t} type="button" onClick={() => setForm(f => ({ ...f, order_type: t }))}
                style={{
                  flex: 1, padding: "8px", fontSize: 13, fontWeight: 600, cursor: "pointer",
                  border: `1px solid ${form.order_type === t ? colors.purple : colors.border}`,
                  borderRadius: 10,
                  background: form.order_type === t ? "rgba(123,108,246,.2)" : "transparent",
                  color: form.order_type === t ? colors.purpleLt : colors.textMute,
                }}>{t}</button>
            ))}
          </div>

          <form onSubmit={handleSubmit}>
            {/* Quantity */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 13, color: colors.textMute, display: "block", marginBottom: 6 }}>Quantity</label>
              <input type="number" min="1" step="1" value={form.quantity || ""}
                onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))}
                placeholder="Number of shares"
                style={{ width: "100%", background: "#0d0d1a", border: `1px solid ${colors.border}`, borderRadius: 10, padding: "10px 14px", color: "#fff", fontSize: 14, outline: "none" }} />
            </div>
            {form.order_type === "LIMIT" && (
              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 13, color: colors.textMute, display: "block", marginBottom: 6 }}>Limit Price ($)</label>
                <input type="number" min="0.01" step="0.01" value={form.limit_price || ""}
                  onChange={e => setForm(f => ({ ...f, limit_price: e.target.value }))}
                  placeholder="Price per share"
                  style={{ width: "100%", background: "#0d0d1a", border: `1px solid ${colors.border}`, borderRadius: 10, padding: "10px 14px", color: "#fff", fontSize: 14, outline: "none" }} />
              </div>
            )}

            {/* Estimated value */}
            {estimatedVal && (
              <div style={{ background: "rgba(123,108,246,.12)", borderRadius: 10, padding: "10px 14px", marginBottom: 16, fontSize: 13 }}>
                Estimated value: <strong style={{ color: colors.purple }}>${fmt(estimatedVal)}</strong>
                {selStock && <span style={{ color: colors.textMute }}> @ ${fmt(currentPrice)}</span>}
              </div>
            )}

            <button type="submit" disabled={loading} style={{
              ...btn.primary, width: "100%", padding: "12px",
              background: form.side === "SELL"
                ? "linear-gradient(135deg,#c0392b,#e74c3c)"
                : `linear-gradient(135deg, ${colors.purpleDk}, ${colors.purple})`,
              opacity: loading ? 0.7 : 1,
            }}>
              {loading ? "Placing…" : `${form.side} ${selStock?.ticker || "Stock"}`}
            </button>
          </form>
        </div>

        {/* Stock info panel */}
        <div>
          {selStock ? (
            <div style={card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
                <div>
                  <div style={{ fontWeight: 900, fontSize: 28 }}>{selStock.ticker}</div>
                  <div style={{ color: colors.textMute, fontSize: 14, marginTop: 4 }}>{selStock.company_name}</div>
                </div>
                <Badge status={selStock.is_active ? "ACTIVE" : "INACTIVE"} />
              </div>
              <div style={{ fontSize: 42, fontWeight: 800, marginBottom: 8, color: "#fff" }}>
                ${fmt(selStock.current_price)}
              </div>
              <div style={{ color: colors.textMute, fontSize: 13, marginBottom: 24 }}>
                Exchange: {selStock.exchange} · Currency: {selStock.currency_code || "USD"}
              </div>
              <div style={{ color: colors.textMute, fontSize: 13, marginBottom: 16 }}>
                Market inventory: <strong style={{ color: "#fff" }}>{Number(selStock.available_shares ?? 0).toLocaleString()}</strong> / {Number(selStock.total_shares ?? 0).toLocaleString()} shares available
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div style={{ background: "rgba(123,108,246,.1)", borderRadius: 12, padding: "14px" }}>
                  <div style={{ fontSize: 12, color: colors.textMute }}>Market Order Est.</div>
                  <div style={{ fontWeight: 700, fontSize: 16, marginTop: 4 }}>
                    {form.quantity ? `$${fmt(Number(form.quantity)*Number(selStock.current_price))}` : "—"}
                  </div>
                </div>
                <div style={{ background: "rgba(106,199,199,.1)", borderRadius: 12, padding: "14px" }}>
                  <div style={{ fontSize: 12, color: colors.textMute }}>Stock ID</div>
                  <div style={{ fontWeight: 700, fontSize: 16, marginTop: 4 }}>#{selStock.stock_id}</div>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ ...card, display: "flex", alignItems: "center", justifyContent: "center", height: 200, color: colors.textMute }}>
              Select a stock to see details
            </div>
          )}

          <div style={{ ...card, marginTop: 16 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 12 }}>
              <StatCard icon="📊" label="Total Orders" value={orders.length} />
              <StatCard icon="✅" label="Filled" value={orders.filter(o=>o.status==="FILLED").length} accent={colors.green} />
              <StatCard icon="⏳" label="Open/Pending" value={orders.filter(o=>["OPEN","PENDING","PARTIAL"].includes(o.status)).length} accent={colors.yellow} />
            </div>
          </div>
        </div>
      </div>

      {/* Order history */}
      <div style={card}>
        <h2 style={{ fontWeight: 700, fontSize: 18, marginBottom: 20 }}>Order History</h2>
        <Table
          columns={orderCols}
          rows={orders}
          emptyMsg={invAccts.length === 0 ? "No investment accounts available for this customer" : "No orders placed yet"}
        />
      </div>
    </div>
  );
}
