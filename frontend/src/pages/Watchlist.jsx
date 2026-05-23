import { useState, useEffect, useCallback } from "react";
import { getWatchlist, getAlerts, createAlert, getStocks } from "../api";
import { colors, card, btn } from "../theme";
import Table from "../components/Table";
import Badge from "../components/Badge";
import Modal from "../components/Modal";
import InputField, { SelectField } from "../components/InputField";

function fmt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

export default function Watchlist({ customerId }) {
  const [watchlist, setWatchlist] = useState([]);
  const [alerts,    setAlerts]    = useState([]);
  const [stocks,    setStocks]    = useState([]);
  const [modal,     setModal]     = useState(false);
  const [form,      setForm]      = useState({ condition: "ABOVE" });
  const [toast,     setToast]     = useState(null);

  const load = useCallback(async () => {
    if (!customerId) return;
    try {
      const [w, a, s] = await Promise.all([
        getWatchlist(customerId),
        getAlerts(customerId),
        getStocks(),
      ]);
      setWatchlist(w);
      setAlerts(a);
      setStocks(s.filter(x => x.is_active));
    } catch(e) { console.error(e); }
  }, [customerId]);

  useEffect(() => { load(); }, [load]);

  function showToast(msg, type = "success") {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  }

  async function handleCreateAlert(e) {
    e.preventDefault();
    try {
      await createAlert({ customer_id: customerId, stock_id: form.stock_id, condition: form.condition, trigger_price: form.trigger_price });
      showToast("Alert created ✓");
      setModal(false); setForm({ condition: "ABOVE" });
      const a = await getAlerts(customerId); setAlerts(a);
    } catch(ex) { showToast(ex.message, "error"); }
  }

  const wlCols = [
    { key: "ticker",        label: "Ticker",  render: v => <span style={{ fontWeight: 700, color: colors.purpleLt }}>{v}</span> },
    { key: "company_name",  label: "Company" },
    { key: "exchange",      label: "Exchange" },
    { key: "current_price", label: "Price",   render: v => `$${fmt(v)}` },
    { key: "currency_code", label: "Currency" },
  ];

  const alertCols = [
    { key: "ticker",        label: "Ticker",    render: v => <span style={{ fontWeight: 700, color: colors.purpleLt }}>{v}</span> },
    { key: "company_name",  label: "Company" },
    { key: "condition",     label: "Condition", render: v => <Badge status={v === "ABOVE" ? "ACTIVE" : "SELL"} /> },
    { key: "trigger_price", label: "Trigger",   render: v => `$${fmt(v)}` },
    { key: "current_price", label: "Current",   render: v => `$${fmt(v)}` },
    { key: "is_active",     label: "Active",    render: v => <Badge status={v ? "ACTIVE" : "INACTIVE"} /> },
  ];

  if (!customerId) return (
    <div style={{ padding: 40, textAlign: "center", color: colors.textMute }}>
      Please select a customer from the top navigation bar.
    </div>
  );

  return (
    <div style={{ padding: "32px 28px", maxWidth: 1200, margin: "0 auto" }}>
      {toast && (
        <div style={{
          position: "fixed", top: 80, right: 24, zIndex: 300,
          background: toast.type === "error" ? "rgba(240,98,98,.95)" : "rgba(62,230,162,.95)",
          color: "#fff", borderRadius: 12, padding: "12px 20px", fontWeight: 600, fontSize: 14,
          boxShadow: "0 8px 32px rgba(0,0,0,.4)",
        }}>{toast.msg}</div>
      )}

      <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 8 }}>Watchlist & Alerts</h1>
      <p style={{ color: colors.textMute, marginBottom: 32 }}>Track stocks you're interested in and set price alerts.</p>

      {/* Watchlist */}
      <div style={{ ...card, marginBottom: 24 }}>
        <h2 style={{ fontWeight: 700, fontSize: 18, marginBottom: 20 }}>Watchlist ({watchlist.length} stocks)</h2>
        <Table columns={wlCols} rows={watchlist} emptyMsg="Your watchlist is empty" />
      </div>

      {/* Price Alerts */}
      <div style={card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <h2 style={{ fontWeight: 700, fontSize: 18 }}>Price Alerts ({alerts.length} active)</h2>
          <button style={btn.primary} onClick={() => { setModal(true); setForm({ condition: "ABOVE" }); }}>
            + New Alert
          </button>
        </div>
        <Table columns={alertCols} rows={alerts} emptyMsg="No active alerts" />
      </div>

      {modal && (
        <Modal title="Create Price Alert" onClose={() => setModal(false)}>
          <form onSubmit={handleCreateAlert}>
            <SelectField label="Stock"
              value={form.stock_id || ""}
              onChange={v => setForm(f => ({ ...f, stock_id: v }))}
              options={[
                { value: "", label: "Select stock…" },
                ...stocks.map(s => ({ value: s.stock_id, label: `${s.ticker} — $${fmt(s.current_price)}` }))
              ]}
            />
            <SelectField label="Condition"
              value={form.condition}
              onChange={v => setForm(f => ({ ...f, condition: v }))}
              options={[
                { value: "ABOVE", label: "Price goes ABOVE" },
                { value: "BELOW", label: "Price goes BELOW" },
              ]}
            />
            <InputField label="Trigger Price ($)" type="number" min="0.01" step="0.01"
              value={form.trigger_price || ""}
              onChange={v => setForm(f => ({ ...f, trigger_price: v }))}
              placeholder="e.g. 200.00"
            />
            <button type="submit" style={{ ...btn.primary, width: "100%", padding: "12px" }}>
              Create Alert
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
