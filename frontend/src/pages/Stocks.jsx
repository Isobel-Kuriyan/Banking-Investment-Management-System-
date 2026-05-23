import { useState, useEffect, useCallback } from "react";
import { getStocks } from "../api";
import { colors, card } from "../theme";
import Badge from "../components/Badge";

function fmt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtInt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 }); }
function fmtTime(d) { if (!d) return "—"; return new Date(d).toLocaleTimeString(); }

function StockCard({ stock }) {
  return (
    <div style={{
      ...card,
      transition:  "transform .2s, border-color .2s",
      cursor:      "pointer",
    }}
    onMouseEnter={e => { e.currentTarget.style.transform="translateY(-3px)"; e.currentTarget.style.borderColor=colors.purple; }}
    onMouseLeave={e => { e.currentTarget.style.transform="translateY(0)";    e.currentTarget.style.borderColor=colors.border; }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 18 }}>{stock.ticker}</div>
          <div style={{ fontSize: 12, color: colors.textMute, marginTop: 2 }}>{stock.exchange}</div>
        </div>
        <Badge status={stock.is_active ? "ACTIVE" : "INACTIVE"} />
      </div>
      <div style={{ fontSize: 13, color: colors.textMute, marginBottom: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {stock.company_name}
      </div>
      <div style={{ fontSize: 12, color: colors.textMute, marginBottom: 10 }}>
        Available shares: <strong style={{ color: "#fff" }}>{fmtInt(stock.available_shares)}</strong> / {fmtInt(stock.total_shares)}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <div style={{ fontSize: 22, fontWeight: 700 }}>
          ${fmt(stock.current_price)}
        </div>
        <div style={{
          fontSize: 13, fontWeight: 600, padding: "3px 10px", borderRadius: 8,
          background: "rgba(123,108,246,.15)",
          color: colors.purpleLt,
        }}>
          Updated {fmtTime(stock.as_of_time)}
        </div>
      </div>
    </div>
  );
}

export default function Stocks() {
  const [stocks,  setStocks]  = useState([]);
  const [search,  setSearch]  = useState("");
  const [loading, setLoading] = useState(true);
  const [filter,  setFilter]  = useState("ALL");

  const loadStocks = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getStocks();
      setStocks(data);
    } catch (e) {
      console.error(e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStocks();
    const timer = setInterval(() => loadStocks(true), 15000);
    return () => clearInterval(timer);
  }, [loadStocks]);

  const filtered = stocks.filter(s => {
    const q = search.toLowerCase();
    const match = s.ticker.toLowerCase().includes(q) || s.company_name.toLowerCase().includes(q);
    if (filter === "ACTIVE")   return match && s.is_active;
    if (filter === "INACTIVE") return match && !s.is_active;
    return match;
  });

  return (
    <div style={{ padding: "32px 28px", maxWidth: 1200, margin: "0 auto" }}>
      <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 8 }}>Markets</h1>
      <p style={{ color: colors.textMute, marginBottom: 32 }}>Live stock prices and market data.</p>

      {/* Controls */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 28 }}>
        <input
          placeholder="Search ticker or company…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{
            flex: 1, minWidth: 220,
            background: colors.card, border: `1px solid ${colors.border}`,
            borderRadius: 12, padding: "10px 16px", color: "#fff", fontSize: 14, outline: "none",
          }}
        />
        {["ALL","ACTIVE","INACTIVE"].map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{
            background:   filter === f ? colors.purpleDk : "transparent",
            color:        filter === f ? "#fff" : colors.textMute,
            border:       `1px solid ${filter === f ? colors.purple : colors.border}`,
            borderRadius: 10, padding: "8px 18px", fontSize: 13, cursor: "pointer", fontWeight: 600,
          }}>{f}</button>
        ))}
      </div>

      {loading ? (
        <div style={{ textAlign: "center", padding: 60, color: colors.textMute }}>Loading markets…</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px,1fr))", gap: 16 }}>
          {filtered.map(s => <StockCard key={s.stock_id} stock={s} />)}
          {filtered.length === 0 && (
            <div style={{ gridColumn: "1/-1", textAlign: "center", padding: 60, color: colors.textMute }}>
              No stocks match your search.
            </div>
          )}
        </div>
      )}

      {/* Market summary bar */}
      <div style={{ ...card, marginTop: 32, display: "flex", gap: 32, flexWrap: "wrap" }}>
        <div><div style={{ fontSize: 12, color: colors.textMute }}>Total Listed</div><div style={{ fontWeight: 700, fontSize: 18 }}>{stocks.length}</div></div>
        <div><div style={{ fontSize: 12, color: colors.textMute }}>Active</div><div style={{ fontWeight: 700, fontSize: 18, color: colors.green }}>{stocks.filter(s=>s.is_active).length}</div></div>
        <div><div style={{ fontSize: 12, color: colors.textMute }}>Delisted</div><div style={{ fontWeight: 700, fontSize: 18, color: colors.red }}>{stocks.filter(s=>!s.is_active).length}</div></div>
        <div><div style={{ fontSize: 12, color: colors.textMute }}>Exchanges</div><div style={{ fontWeight: 700, fontSize: 18 }}>{[...new Set(stocks.map(s=>s.exchange))].join(", ")}</div></div>
      </div>
    </div>
  );
}
