import { useState, useEffect, useRef, useCallback } from "react";
import { colors } from "../theme";
import {
  getDbTriggers, getDbViews, getDbIndexes, getDbProcedures,
  getDbTables, getDbActiveSessions, executeDbQuery,
  isolationDemo, lockDemo,
  demoOverdraft, demoConcurrentLock, demoRepeatableRead,
  demoDeadlock, demoAtomicity,
} from "../api";

// ─── Tab definitions ──────────────────────────────────────────────────────────
const TABS = [
  "Tables", "Active Sessions", "Triggers", "Views",
  "Indexes", "Procedures", "Isolation Demo", "Lock Demo",
  "Navigation Guide", "Query Executor", "Txn Demo",
];

// ─── Complex SQL examples ─────────────────────────────────────────────────────
const SQL_EXAMPLES = [
  {
    label: "Customer Portfolio P&L (5-table JOIN)",
    sql: `SELECT
  c.name            AS customer,
  s.ticker,
  s.company_name,
  ph.quantity,
  ph.avg_buy_price,
  sp.price          AS current_price,
  ROUND((sp.price - ph.avg_buy_price) * ph.quantity, 2) AS unrealized_pnl,
  ROUND(((sp.price - ph.avg_buy_price) / ph.avg_buy_price) * 100, 2) AS pnl_pct
FROM customer c
JOIN investment_account ia
  ON c.customer_id = ia.customer_id
JOIN portfolio_holding ph
  ON ia.investment_account_id = ph.investment_account_id
JOIN stock s
  ON ph.stock_id = s.stock_id
JOIN stock_price sp
  ON s.stock_id = sp.stock_id
WHERE sp.as_of_time = (
  SELECT MAX(sp2.as_of_time)
  FROM stock_price sp2
  WHERE sp2.stock_id = s.stock_id
)
  AND ph.quantity > 0
ORDER BY unrealized_pnl DESC;`,
  },
  {
    label: "Top Traders by Volume (aggregation + multi-JOIN)",
    sql: `SELECT
  c.name,
  c.email,
  COUNT(t.trade_id)                                            AS total_trades,
  ROUND(SUM(t.gross_value), 2)                                 AS total_volume,
  ROUND(SUM(CASE WHEN t.side='BUY'  THEN t.gross_value ELSE 0 END), 2) AS buy_volume,
  ROUND(SUM(CASE WHEN t.side='SELL' THEN t.gross_value ELSE 0 END), 2) AS sell_volume
FROM customer c
JOIN investment_account ia
  ON c.customer_id = ia.customer_id
JOIN orders o
  ON ia.investment_account_id = o.investment_account_id
JOIN trade t
  ON o.order_id = t.order_id
GROUP BY c.customer_id, c.name, c.email
ORDER BY total_volume DESC
LIMIT 10;`,
  },
  {
    label: "Bank Accounts with Balance & Transaction Stats",
    sql: `SELECT
  c.name                                       AS customer,
  ba.account_number,
  ba.account_type,
  ab.available_balance,
  ab.blocked_balance,
  COUNT(bt.bank_txn_id)                        AS txn_count,
  ROUND(SUM(CASE WHEN bt.direction='CREDIT' THEN bt.amount ELSE 0 END), 2) AS total_credits,
  ROUND(SUM(CASE WHEN bt.direction='DEBIT'  THEN bt.amount ELSE 0 END), 2) AS total_debits
FROM customer c
JOIN bank_account ba
  ON c.customer_id = ba.customer_id
JOIN account_balance ab
  ON ba.bank_account_id = ab.bank_account_id
LEFT JOIN bank_txn bt
  ON ba.bank_account_id = bt.bank_account_id
GROUP BY
  c.customer_id, ba.bank_account_id, ba.account_number,
  ba.account_type, ab.available_balance, ab.blocked_balance
ORDER BY ab.available_balance DESC;`,
  },
  {
    label: "Daily Trade Activity per Customer",
    sql: `SELECT
  c.name,
  DATE(t.trade_time)           AS trade_date,
  s.ticker,
  COUNT(t.trade_id)            AS trades,
  ROUND(SUM(t.quantity), 4)    AS total_qty,
  ROUND(SUM(t.gross_value), 2) AS total_value,
  ROUND(AVG(t.price), 4)       AS avg_price
FROM customer c
JOIN investment_account ia
  ON c.customer_id = ia.customer_id
JOIN orders o
  ON ia.investment_account_id = o.investment_account_id
JOIN trade t
  ON o.order_id = t.order_id
JOIN stock s
  ON t.stock_id = s.stock_id
GROUP BY c.customer_id, trade_date, s.stock_id
ORDER BY trade_date DESC, total_value DESC;`,
  },
  {
    label: "Watchlist vs Current Price (alert proximity)",
    sql: `SELECT
  c.name                              AS customer,
  s.ticker,
  s.company_name,
  pa.condition                        AS alert_type,
  pa.trigger_price,
  sp.price                            AS current_price,
  ROUND(ABS(sp.price - pa.trigger_price), 4) AS price_gap,
  CASE
    WHEN pa.condition='ABOVE' AND sp.price >= pa.trigger_price THEN 'TRIGGERED'
    WHEN pa.condition='BELOW' AND sp.price <= pa.trigger_price THEN 'TRIGGERED'
    ELSE 'WAITING'
  END                                 AS alert_status
FROM customer c
JOIN price_alert pa
  ON c.customer_id = pa.customer_id
JOIN stock s
  ON pa.stock_id = s.stock_id
JOIN stock_price sp
  ON s.stock_id = sp.stock_id
WHERE pa.is_active = 1
  AND sp.as_of_time = (
    SELECT MAX(sp2.as_of_time)
    FROM stock_price sp2
    WHERE sp2.stock_id = s.stock_id
  )
ORDER BY price_gap ASC;`,
  },
  {
    label: "Settlement Status with Trade Details",
    sql: `SELECT
  se.settlement_id,
  c.name                      AS customer,
  s.ticker,
  t.side,
  ROUND(t.quantity, 4)        AS qty,
  ROUND(t.price, 4)           AS fill_price,
  ROUND(t.gross_value, 2)     AS gross_value,
  se.scheduled_date,
  se.settled_at,
  se.status                   AS settlement_status
FROM settlement se
JOIN trade t
  ON se.trade_id = t.trade_id
JOIN orders o
  ON t.order_id = o.order_id
JOIN investment_account ia
  ON o.investment_account_id = ia.investment_account_id
JOIN customer c
  ON ia.customer_id = c.customer_id
JOIN stock s
  ON t.stock_id = s.stock_id
ORDER BY se.scheduled_date DESC, se.settlement_id DESC
LIMIT 50;`,
  },
  {
    label: "Audit Log — KYC Changes (self-join for history)",
    sql: `SELECT
  al.audit_id,
  c.name                          AS customer,
  c.email,
  al.action                       AS event,
  al.role_value                   AS old_status,
  al.new_value                    AS new_status,
  al.source_time                  AS changed_at
FROM audit_log al
JOIN customer c
  ON al.customer_id = c.customer_id
WHERE al.action LIKE '%KYC%'
ORDER BY al.source_time DESC
LIMIT 50;`,
  },
  {
    label: "Stock Price Change % in Last 10 Entries (window function)",
    sql: `SELECT
  s.ticker,
  sp.price,
  sp.as_of_time,
  LAG(sp.price) OVER (PARTITION BY sp.stock_id ORDER BY sp.as_of_time) AS prev_price,
  ROUND(
    (sp.price - LAG(sp.price) OVER (PARTITION BY sp.stock_id ORDER BY sp.as_of_time))
    / LAG(sp.price) OVER (PARTITION BY sp.stock_id ORDER BY sp.as_of_time) * 100,
    4
  )                               AS pct_change
FROM stock_price sp
JOIN stock s ON sp.stock_id = s.stock_id
WHERE sp.as_of_time >= (SELECT MAX(as_of_time) - INTERVAL 1 HOUR FROM stock_price)
ORDER BY sp.stock_id, sp.as_of_time DESC;`,
  },
];

// ─── Shared style helpers ─────────────────────────────────────────────────────
function pill(text, color = colors.purple) {
  return (
    <span style={{
      background: color + "22", color, border: `1px solid ${color}44`,
      borderRadius: 6, padding: "2px 8px", fontSize: "0.74rem", fontWeight: 600,
    }}>{text}</span>
  );
}

function CodeBlock({ text }) {
  return (
    <pre style={{
      background: "#0a0a18", border: `1px solid ${colors.border}`,
      borderRadius: 8, padding: "0.8rem", overflowX: "auto",
      fontSize: "0.78rem", color: "#c9d1d9", lineHeight: 1.6,
      whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0,
    }}>{text}</pre>
  );
}

function SectionCard({ children, style }) {
  return (
    <div style={{
      background: colors.card, border: `1px solid ${colors.border}`,
      borderRadius: 12, padding: "1.2rem", ...style,
    }}>{children}</div>
  );
}

function StepBadge({ n }) {
  return (
    <div style={{
      width: 28, height: 28, borderRadius: "50%", flexShrink: 0,
      background: `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
      display: "flex", alignItems: "center", justifyContent: "center",
      color: "#fff", fontWeight: 700, fontSize: "0.82rem",
    }}>{n}</div>
  );
}

// ─── Txn Demo sub-components (module level — avoids React remount on re-render) ─
function TxnBadge({ ok: isOk, label }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5,
      background: isOk ? "#22c55e22" : "#ef444422",
      color: isOk ? "#22c55e" : "#ef4444",
      border: `1px solid ${isOk ? "#22c55e44" : "#ef444444"}`,
      borderRadius: 6, padding: "3px 10px", fontSize: "0.8rem", fontWeight: 700,
    }}>
      {isOk ? "✓" : "✘"} {label}
    </span>
  );
}

function TxnKV({ label, value, valueColor }) {
  return (
    <div style={{ display: "flex", gap: "0.5rem", alignItems: "baseline", flexWrap: "wrap" }}>
      <span style={{ color: colors.muted, fontSize: "0.82rem", minWidth: 160 }}>{label}</span>
      <span style={{ color: valueColor || "#fff", fontWeight: 600, fontSize: "0.88rem", fontFamily: "monospace" }}>{value}</span>
    </div>
  );
}

function TxnPhaseRow({ ev }) {
  const sessColor = ev.session === "A" ? colors.green : colors.purple;
  const isBlocked = ev.status === "BLOCKED" || ev.status === "STILL_BLOCKED";
  const isAcq     = ev.status === "LOCK_ACQUIRED" || ev.status === "ACQUIRED" || ev.status === "COMMITTED";
  return (
    <div style={{
      display: "flex", gap: "0.6rem", alignItems: "flex-start",
      padding: "0.4rem 0.6rem", borderRadius: 6,
      background: isBlocked ? "#ef444408" : isAcq ? "#22c55e08" : "transparent",
      borderLeft: `3px solid ${isBlocked ? "#ef4444" : isAcq ? "#22c55e" : sessColor}`,
    }}>
      <span style={{
        background: sessColor + "22", color: sessColor,
        border: `1px solid ${sessColor}44`,
        borderRadius: 5, padding: "1px 7px", fontSize: "0.74rem", fontWeight: 700, flexShrink: 0,
      }}>Sess {ev.session}</span>
      <span style={{ color: colors.muted, fontSize: "0.74rem", flexShrink: 0, minWidth: 60, marginTop: 1 }}>
        Phase {ev.phase}
      </span>
      <span style={{ color: isBlocked ? "#ef4444" : isAcq ? "#22c55e" : "#e2e8f0", fontSize: "0.84rem" }}>
        {ev.message}
      </span>
    </div>
  );
}

function TxnScenarioCard({ id, num, title, tagColor, tagLabel, subtitle, apiFn, onRunExtra, loadingContent, result, isLoading, txnErr, onRun, children }) {
  return (
    <SectionCard>
      {/* header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap", marginBottom: "0.9rem" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "0.7rem" }}>
          <div style={{
            width: 34, height: 34, borderRadius: "50%", flexShrink: 0, marginTop: 2,
            background: `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
            display: "flex", alignItems: "center", justifyContent: "center",
            color: "#fff", fontWeight: 800, fontSize: "0.9rem",
          }}>{num}</div>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              <span style={{ color: "#fff", fontWeight: 700, fontSize: "0.98rem" }}>{title}</span>
              <span style={{
                background: tagColor + "22", color: tagColor,
                border: `1px solid ${tagColor}44`,
                borderRadius: 6, padding: "1px 8px", fontSize: "0.72rem", fontWeight: 700,
              }}>{tagLabel}</span>
            </div>
            <div style={{ color: colors.muted, fontSize: "0.82rem", marginTop: 3 }}>{subtitle}</div>
          </div>
        </div>
        <button
          onClick={() => { onRunExtra?.(); onRun(id, apiFn); }}
          disabled={isLoading}
          style={{
            padding: "0.48rem 1.2rem", flexShrink: 0,
            background: isLoading ? colors.cardAlt : `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
            border: `1px solid ${isLoading ? colors.border : "transparent"}`,
            borderRadius: 8, color: isLoading ? colors.muted : "#fff",
            fontWeight: 700, cursor: isLoading ? "not-allowed" : "pointer",
            fontSize: "0.85rem", transition: "all 0.15s",
            minWidth: 110, textAlign: "center",
          }}
        >
          {isLoading ? "Running…" : "▶  Run"}
        </button>
      </div>

      {/* error */}
      {txnErr && (
        <div style={{
          background: "#ef444411", border: "1px solid #ef444433",
          borderRadius: 8, padding: "0.55rem 0.9rem", color: "#ef4444",
          fontSize: "0.84rem", marginBottom: "0.8rem",
        }}>⚠ {txnErr}</div>
      )}

      {/* loading slot (optional per-scenario content while running) */}
      {isLoading && loadingContent && loadingContent()}

      {/* result slot */}
      {!isLoading && result && children(result)}
    </SectionCard>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function DbExplorer() {
  const [tab, setTab]               = useState("Tables");
  const [tables, setTables]         = useState([]);
  const [sessions, setSessions]     = useState([]);
  const [triggers, setTriggers]     = useState([]);
  const [views, setViews]           = useState([]);
  const [indexes, setIndexes]       = useState([]);
  const [procs, setProcs]           = useState([]);
  const [isoResult, setIsoResult]   = useState(null);
  const [lockResult, setLockResult] = useState(null);
  const [isoLevel, setIsoLevel]     = useState("REPEATABLE READ");
  const [lockAid, setLockAid]       = useState(1);
  const [loading, setLoading]       = useState(false);
  const [error, setError]           = useState("");
  const [lastRefresh, setLastRefresh] = useState(null);

  // ── Txn Demo state (5 scenarios) ──────────────────────────────────────────
  const [txnResults, setTxnResults]   = useState({});   // keyed by scenario id
  const [txnLoading, setTxnLoading]   = useState({});   // keyed by scenario id
  const [txnError,   setTxnError]     = useState({});   // keyed by scenario id

  // Countdown for scenario 2 (concurrent lock — 5 s hold)
  const [lkCountdown, setLkCountdown] = useState(null); // null | 5 | 4 | 3 | 2 | 1 | 0
  const lkTimerRef = useRef(null);

  function startLkCountdown() {
    clearInterval(lkTimerRef.current);
    setLkCountdown(5);
    let v = 5;
    lkTimerRef.current = setInterval(() => {
      v -= 1;
      setLkCountdown(v);
      if (v <= 0) clearInterval(lkTimerRef.current);
    }, 1000);
  }

  async function runTxnDemo(id, apiFn) {
    setTxnLoading(p => ({ ...p, [id]: true }));
    setTxnError(p => ({ ...p, [id]: "" }));
    setTxnResults(p => ({ ...p, [id]: null }));
    try {
      const r = await apiFn();
      setTxnResults(p => ({ ...p, [id]: r }));
    } catch (e) {
      setTxnError(p => ({ ...p, [id]: e.message }));
    } finally {
      setTxnLoading(p => ({ ...p, [id]: false }));
      if (id === "concurrent") setLkCountdown(null);
    }
  }

  // Query executor state
  const [querySql, setQuerySql]         = useState(SQL_EXAMPLES[0].sql);
  const [queryResult, setQueryResult]   = useState(null);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError]     = useState("");
  const [selectedExample, setSelectedExample] = useState(0);

  const intervalRef = useRef(null);

  // ── Load data for each tab ────────────────────────────────────────────────
  const loadTables = useCallback(async () => {
    try {
      const d = await getDbTables();
      setTables(d);
      setLastRefresh(new Date().toLocaleTimeString());
    } catch (e) { /* silent refresh errors */ }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const d = await getDbActiveSessions();
      setSessions(d);
      setLastRefresh(new Date().toLocaleTimeString());
    } catch (e) { /* silent */ }
  }, []);

  async function loadTab(t) {
    setLoading(true); setError("");
    try {
      if (t === "Tables")         { await loadTables(); }
      if (t === "Active Sessions"){ await loadSessions(); }
      if (t === "Triggers")       { const d = await getDbTriggers();  setTriggers(d); }
      if (t === "Views")          { const d = await getDbViews();      setViews(d); }
      if (t === "Indexes")        { const d = await getDbIndexes();    setIndexes(d); }
      if (t === "Procedures")     { const d = await getDbProcedures(); setProcs(d); }
    } catch (e) { setError(e.message); }
    finally     { setLoading(false); }
  }

  // Auto-refresh every 5 s for live tabs
  useEffect(() => {
    loadTab(tab);
    clearInterval(intervalRef.current);
    if (tab === "Tables" || tab === "Active Sessions") {
      intervalRef.current = setInterval(() => {
        if (tab === "Tables")          loadTables();
        if (tab === "Active Sessions") loadSessions();
      }, 5000);
    }
    return () => clearInterval(intervalRef.current);
  }, [tab]); // eslint-disable-line

  async function runIsoDemo() {
    setLoading(true); setError("");
    try   { setIsoResult(await isolationDemo(isoLevel, 1)); }
    catch (e) { setError(e.message); }
    finally   { setLoading(false); }
  }

  async function runLockDemo() {
    setLoading(true); setError("");
    try   { setLockResult(await lockDemo(lockAid)); }
    catch (e) { setError(e.message); }
    finally   { setLoading(false); }
  }

  async function runQuery() {
    if (!querySql.trim()) return;
    setQueryLoading(true); setQueryError(""); setQueryResult(null);
    try   { setQueryResult(await executeDbQuery(querySql)); }
    catch (e) { setQueryError(e.message); }
    finally   { setQueryLoading(false); }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={{ padding: "1.5rem", maxWidth: 1200, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ marginBottom: "1.5rem" }}>
        <h1 style={{ fontSize: "1.6rem", fontWeight: 700, color: "#fff", margin: 0 }}>
          🗄️ DB Explorer
        </h1>
        <p style={{ color: colors.muted, fontSize: "0.85rem", marginTop: 4 }}>
          Inspect tables, triggers, views, procedures — run queries — observe concurrency live
        </p>
      </div>

      {error && (
        <div style={{
          background: "rgba(240,98,98,0.1)", border: `1px solid ${colors.red}44`,
          borderRadius: 8, padding: "0.6rem 1rem", color: colors.red,
          marginBottom: "1rem", fontSize: "0.88rem",
        }}>{error}</div>
      )}

      {/* Tab bar */}
      <div style={{ display: "flex", gap: "0.4rem", marginBottom: "1.5rem", flexWrap: "wrap" }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: "0.45rem 0.9rem",
            background: tab === t ? colors.purple : colors.cardAlt,
            border: `1px solid ${tab === t ? colors.purple : colors.border}`,
            borderRadius: 8, color: tab === t ? "#fff" : colors.muted,
            fontWeight: tab === t ? 600 : 400, cursor: "pointer", fontSize: "0.84rem",
            transition: "all 0.15s",
          }}>{t}</button>
        ))}
      </div>

      {/* ══ TABLES ═══════════════════════════════════════════════════════════ */}
      {tab === "Tables" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.8rem" }}>
            <span style={{ color: colors.muted, fontSize: "0.85rem" }}>
              {tables.length} tables in <code style={{ color: colors.purpleLt }}>tradeplatformm</code>
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
              {lastRefresh && (
                <span style={{ color: colors.muted, fontSize: "0.78rem" }}>
                  Last refresh: {lastRefresh}
                </span>
              )}
              <span style={{ display: "flex", alignItems: "center", gap: 5, color: colors.green, fontSize: "0.78rem" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: colors.green, display: "inline-block", animation: "pulse 2s infinite" }} />
                Live (5 s)
              </span>
            </div>
          </div>

          <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${colors.border}` }}>
                    {["Table Name", "Rows", "Data (MB)", "Index (MB)", "Engine", "Last Updated"].map(h => (
                      <th key={h} style={{ textAlign: "left", padding: "0.65rem 0.9rem", color: colors.muted, fontWeight: 500 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tables.map((tbl, i) => (
                    <tr key={tbl.table_name} style={{
                      borderBottom: `1px solid ${colors.border}22`,
                      background: i % 2 === 0 ? "transparent" : "rgba(255,255,255,0.01)",
                    }}>
                      <td style={{ padding: "0.5rem 0.9rem", color: colors.teal, fontFamily: "monospace", fontWeight: 600 }}>
                        {tbl.table_name}
                      </td>
                      <td style={{ padding: "0.5rem 0.9rem" }}>
                        <span style={{
                          background: tbl.row_count > 0 ? colors.purple + "22" : "transparent",
                          color: tbl.row_count > 0 ? colors.purpleLt : colors.muted,
                          borderRadius: 5, padding: "2px 7px", fontWeight: tbl.row_count > 0 ? 700 : 400,
                        }}>
                          {tbl.row_count.toLocaleString()}
                        </span>
                      </td>
                      <td style={{ padding: "0.5rem 0.9rem", color: colors.muted }}>{tbl.data_mb ?? "—"}</td>
                      <td style={{ padding: "0.5rem 0.9rem", color: colors.muted }}>{tbl.index_mb ?? "—"}</td>
                      <td style={{ padding: "0.5rem 0.9rem" }}>{pill(tbl.engine || "InnoDB", colors.teal)}</td>
                      <td style={{ padding: "0.5rem 0.9rem", color: colors.muted, fontSize: "0.78rem" }}>
                        {tbl.update_time ? new Date(tbl.update_time).toLocaleString() : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ══ ACTIVE SESSIONS ══════════════════════════════════════════════════ */}
      {tab === "Active Sessions" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.8rem" }}>
            <span style={{ color: colors.muted, fontSize: "0.85rem" }}>
              {sessions.length} active session{sessions.length !== 1 ? "s" : ""} right now
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 5, color: colors.green, fontSize: "0.78rem" }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: colors.green, display: "inline-block" }} />
              Live (5 s)
            </span>
          </div>

          {/* Multi-user tip */}
          <div style={{
            background: "rgba(123,108,246,0.07)", border: `1px solid ${colors.purple}33`,
            borderRadius: 10, padding: "0.9rem 1.1rem", marginBottom: "1rem", fontSize: "0.85rem",
          }}>
            <strong style={{ color: colors.purpleLt }}>Multi-user tip:</strong>
            <span style={{ color: colors.muted, marginLeft: 6 }}>
              Open this app in a second browser tab and log in as a different user — both sessions will appear here simultaneously. Each tab has its own isolated <code style={{ color: colors.purpleLt }}>sessionStorage</code> token, so different users can coexist.
            </span>
          </div>

          {sessions.length === 0 ? (
            <SectionCard>
              <p style={{ color: colors.muted, textAlign: "center", margin: 0 }}>No active sessions found.</p>
            </SectionCard>
          ) : (
            <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
                  <thead>
                    <tr style={{ borderBottom: `1px solid ${colors.border}` }}>
                      {["Session ID", "Name", "Email", "Role", "Type", "Created", "Last Seen"].map(h => (
                        <th key={h} style={{ textAlign: "left", padding: "0.65rem 0.9rem", color: colors.muted, fontWeight: 500 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s, i) => (
                      <tr key={s.session_id ?? s.token ?? `${s.email ?? "session"}-${i}`} style={{ borderBottom: `1px solid ${colors.border}22`, background: i % 2 === 0 ? "transparent" : "rgba(255,255,255,0.01)" }}>
                        <td style={{ padding: "0.5rem 0.9rem", color: colors.muted, fontFamily: "monospace" }}>#{s.session_id}</td>
                        <td style={{ padding: "0.5rem 0.9rem", color: "#fff", fontWeight: 600 }}>{s.name}</td>
                        <td style={{ padding: "0.5rem 0.9rem", color: colors.muted, fontSize: "0.8rem" }}>{s.email}</td>
                        <td style={{ padding: "0.5rem 0.9rem" }}>{pill(s.role, colors.purple)}</td>
                        <td style={{ padding: "0.5rem 0.9rem" }}>{pill(s.user_type, s.user_type === "CUSTOMER" ? colors.teal : colors.yellow)}</td>
                        <td style={{ padding: "0.5rem 0.9rem", color: colors.muted, fontSize: "0.78rem" }}>
                          {s.created_at ? new Date(s.created_at).toLocaleString() : "—"}
                        </td>
                        <td style={{ padding: "0.5rem 0.9rem", color: colors.green, fontSize: "0.78rem" }}>
                          {s.last_seen_at ? new Date(s.last_seen_at).toLocaleString() : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ══ TRIGGERS ═════════════════════════════════════════════════════════ */}
      {tab === "Triggers" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ color: colors.muted, fontSize: "0.85rem" }}>
            {triggers.length} triggers in <code style={{ color: colors.purpleLt }}>tradeplatformm</code>
          </div>
          {triggers.map(tr => (
            <SectionCard key={tr.trigger_name}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "0.8rem", flexWrap: "wrap" }}>
                <span style={{ color: "#fff", fontWeight: 700, fontFamily: "monospace", fontSize: "0.95rem" }}>{tr.trigger_name}</span>
                {pill(tr.timing, colors.purple)}
                {pill(tr.event, tr.event === "INSERT" ? colors.green : tr.event === "DELETE" ? colors.red : colors.yellow)}
                <span style={{ color: colors.muted, fontSize: "0.82rem" }}>ON</span>
                {pill(tr.table, colors.teal)}
              </div>
              <CodeBlock text={tr.body} />
            </SectionCard>
          ))}
        </div>
      )}

      {/* ══ VIEWS ════════════════════════════════════════════════════════════ */}
      {tab === "Views" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ color: colors.muted, fontSize: "0.85rem" }}>{views.length} views</div>
          {views.map(v => (
            <SectionCard key={v.view_name}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "0.8rem" }}>
                <span style={{ color: "#fff", fontWeight: 700, fontFamily: "monospace" }}>{v.view_name}</span>
                {pill("VIEW", colors.teal)}
              </div>
              <CodeBlock text={v.definition} />
            </SectionCard>
          ))}
        </div>
      )}

      {/* ══ INDEXES ══════════════════════════════════════════════════════════ */}
      {tab === "Indexes" && (
        <div style={{ background: colors.card, border: `1px solid ${colors.border}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ padding: "1rem 1.2rem", borderBottom: `1px solid ${colors.border}` }}>
            <span style={{ color: "#fff", fontWeight: 600 }}>Indexes ({indexes.length})</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.84rem" }}>
              <thead>
                <tr>
                  {["Table", "Index Name", "Columns", "Unique", "Type"].map(h => (
                    <th key={h} style={{ textAlign: "left", padding: "0.6rem 0.8rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {indexes.map((idx, i) => (
                  <tr key={`${idx.table_name ?? "table"}-${idx.index_name ?? "index"}-${i}`} style={{ borderBottom: `1px solid ${colors.border}22` }}>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.teal, fontFamily: "monospace", fontSize: "0.82rem" }}>{idx.table_name}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.purpleLt, fontFamily: "monospace", fontSize: "0.82rem" }}>{idx.index_name}</td>
                    <td style={{ padding: "0.45rem 0.8rem", color: "#fff" }}>{idx.columns}</td>
                    <td style={{ padding: "0.45rem 0.8rem" }}>
                      {!idx.non_unique ? pill("UNIQUE", colors.green) : <span style={{ color: colors.muted, fontSize: "0.78rem" }}>—</span>}
                    </td>
                    <td style={{ padding: "0.45rem 0.8rem", color: colors.muted, fontSize: "0.82rem" }}>{idx.index_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ══ PROCEDURES ═══════════════════════════════════════════════════════ */}
      {tab === "Procedures" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ color: colors.muted, fontSize: "0.85rem" }}>{procs.length} routines</div>
          {procs.map(p => (
            <SectionCard key={p.name}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "0.8rem" }}>
                <span style={{ color: "#fff", fontWeight: 700, fontFamily: "monospace" }}>{p.name}</span>
                {pill(p.type, colors.purple)}
                <span style={{ color: colors.muted, fontSize: "0.78rem" }}>Created {p.created?.slice(0, 10)}</span>
              </div>
              <CodeBlock text={p.body} />
            </SectionCard>
          ))}
        </div>
      )}

      {/* ══ ISOLATION DEMO ═══════════════════════════════════════════════════ */}
      {tab === "Isolation Demo" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>
          <SectionCard>
            <h3 style={{ color: "#fff", margin: "0 0 0.5rem" }}>Transaction Isolation Level Demo</h3>
            <p style={{ color: colors.muted, fontSize: "0.85rem", margin: "0 0 1.2rem" }}>
              Queries <code style={{ color: colors.purpleLt }}>stock_price</code> under different isolation levels, illustrating MySQL's MVCC behaviour.
              TradeVault uses <strong style={{ color: colors.purple }}>REPEATABLE READ</strong> for order placement.
            </p>
            <div style={{ display: "flex", gap: "1rem", alignItems: "flex-end", flexWrap: "wrap" }}>
              <div>
                <label style={{ display: "block", color: colors.muted, fontSize: "0.82rem", marginBottom: 5 }}>Isolation Level</label>
                <select value={isoLevel} onChange={e => setIsoLevel(e.target.value)}
                  style={{ padding: "0.55rem 1rem", background: colors.cardAlt, border: `1px solid ${colors.border}`, borderRadius: 8, color: "#fff", fontSize: "0.9rem" }}>
                  {["READ UNCOMMITTED", "READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"].map(l => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </div>
              <button onClick={runIsoDemo} disabled={loading} style={{
                padding: "0.55rem 1.3rem",
                background: `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
                border: "none", borderRadius: 8, color: "#fff", fontWeight: 600, cursor: "pointer",
              }}>Run Demo</button>
            </div>
          </SectionCard>

          {isoResult && (
            <SectionCard>
              <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", marginBottom: "0.8rem" }}>
                {pill(isoResult.isolation_level, colors.purple)}
                <span style={{ color: colors.muted, fontSize: "0.85rem" }}>{isoResult.note}</span>
              </div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr>
                    {["Stock ID", "Price", "As of Time"].map(h => (
                      <th key={h} style={{ textAlign: "left", padding: "0.5rem 0.7rem", color: colors.muted, borderBottom: `1px solid ${colors.border}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {isoResult.prices?.map((p, i) => (
                    <tr key={`${p.stock_id ?? "stock"}-${p.as_of_time ?? i}-${i}`}>
                      <td style={{ padding: "0.4rem 0.7rem", color: colors.muted }}>{p.stock_id}</td>
                      <td style={{ padding: "0.4rem 0.7rem", color: colors.green, fontWeight: 600 }}>${p.price}</td>
                      <td style={{ padding: "0.4rem 0.7rem", color: colors.muted }}>{p.as_of_time}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SectionCard>
          )}
        </div>
      )}

      {/* ══ LOCK DEMO ════════════════════════════════════════════════════════ */}
      {tab === "Lock Demo" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>
          <SectionCard>
            <h3 style={{ color: "#fff", margin: "0 0 0.5rem" }}>SELECT … FOR UPDATE Lock Demo</h3>
            <p style={{ color: colors.muted, fontSize: "0.85rem", margin: "0 0 1.2rem" }}>
              Acquires an exclusive row-level lock on an <code style={{ color: colors.purpleLt }}>account_balance</code> row,
              reads it, then immediately commits to release. This is the same pattern used in deposit / withdraw / trade.
            </p>
            <div style={{ display: "flex", gap: "1rem", alignItems: "flex-end", flexWrap: "wrap" }}>
              <div>
                <label style={{ display: "block", color: colors.muted, fontSize: "0.82rem", marginBottom: 5 }}>Bank Account ID</label>
                <input
                  type="number" value={lockAid} onChange={e => setLockAid(e.target.value)} min={1}
                  style={{ padding: "0.55rem 0.8rem", width: 100, background: colors.cardAlt, border: `1px solid ${colors.border}`, borderRadius: 8, color: "#fff", fontSize: "0.9rem" }}
                />
              </div>
              <button onClick={runLockDemo} disabled={loading} style={{
                padding: "0.55rem 1.3rem",
                background: `linear-gradient(135deg, ${colors.teal}, ${colors.purple})`,
                border: "none", borderRadius: 8, color: "#fff", fontWeight: 600, cursor: "pointer",
              }}>Acquire &amp; Release Lock</button>
            </div>
          </SectionCard>

          {lockResult && (
            <SectionCard>
              <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", marginBottom: "0.8rem" }}>
                {pill("LOCK ACQUIRED + RELEASED", colors.green)}
                <span style={{ color: colors.muted, fontSize: "0.85rem" }}>Account #{lockResult.locked_account}</span>
              </div>
              <div style={{ display: "flex", gap: "1.5rem", flexWrap: "wrap" }}>
                <div>
                  <div style={{ color: colors.muted, fontSize: "0.78rem", marginBottom: 3 }}>Available Balance</div>
                  <div style={{ color: colors.green, fontWeight: 700, fontSize: "1.3rem" }}>
                    ${parseFloat(lockResult.balance?.available_balance ?? 0).toLocaleString()}
                  </div>
                </div>
                <div>
                  <div style={{ color: colors.muted, fontSize: "0.78rem", marginBottom: 3 }}>Blocked Balance</div>
                  <div style={{ color: colors.yellow, fontWeight: 700, fontSize: "1.3rem" }}>
                    ${parseFloat(lockResult.balance?.blocked_balance ?? 0).toLocaleString()}
                  </div>
                </div>
              </div>
              <p style={{ color: colors.muted, fontSize: "0.82rem", marginTop: "0.8rem" }}>{lockResult.note}</p>
            </SectionCard>
          )}

          <div style={{ background: "rgba(123,108,246,0.07)", border: `1px solid ${colors.purple}33`, borderRadius: 12, padding: "1.2rem" }}>
            <h4 style={{ color: colors.purpleLt, margin: "0 0 0.7rem", fontSize: "0.95rem" }}>How it works</h4>
            <CodeBlock text={`-- Order placement (REPEATABLE READ isolation)
START TRANSACTION;
  SELECT * FROM investment_account WHERE investment_account_id=? FOR UPDATE;
  SELECT available_balance FROM account_balance WHERE bank_account_id=? FOR UPDATE;

  INSERT INTO orders (...) VALUES (...);
  INSERT INTO order_fill (...) VALUES (...);
  INSERT INTO trade (...) VALUES (...);
  -- Triggers fire: portfolio_holding, daily_limit_usage, audit_log updated
COMMIT;`} />
            <p style={{ color: colors.muted, fontSize: "0.82rem", marginTop: "0.6rem" }}>
              The <strong style={{ color: "#fff" }}>deadlock retry decorator</strong> retries up to 3× with exponential back-off if MySQL returns errno 1213.
              Locks are always acquired in consistent ID order to prevent deadlock cycles.
            </p>
          </div>
        </div>
      )}

      {/* ══ NAVIGATION GUIDE ═════════════════════════════════════════════════ */}
      {tab === "Navigation Guide" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>

          {/* ── Multi-user ── */}
          <SectionCard>
            <h3 style={{ color: colors.purpleLt, margin: "0 0 1rem", fontSize: "1.05rem" }}>
              👥 Observing Multi-User Sessions
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.8rem" }}>
              {[
                ["Open two browser tabs", "Open the app in Tab A and Tab B in the same browser (or different browsers)."],
                ["Log in as User 1", "In Tab A, go to /login and sign in as Customer 1 (e.g. alice@example.com)."],
                ["Log in as User 2", "In Tab B, go to /login and sign in as a different customer or an Admin account."],
                ["Visit DB Explorer → Active Sessions", "In either tab navigate to DB Explorer → Active Sessions. Both sessions appear in the live table. The table auto-refreshes every 5 seconds."],
                ["Why it works", "Tokens are stored in sessionStorage (per-tab) instead of localStorage (shared). Each tab maintains a completely independent session — no logout interference."],
              ].map(([title, detail], i) => (
                <div key={i} style={{ display: "flex", gap: "0.8rem", alignItems: "flex-start" }}>
                  <StepBadge n={i + 1} />
                  <div>
                    <div style={{ color: "#fff", fontWeight: 600, fontSize: "0.9rem" }}>{title}</div>
                    <div style={{ color: colors.muted, fontSize: "0.84rem", marginTop: 2 }}>{detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          {/* ── Trigger handling ── */}
          <SectionCard>
            <h3 style={{ color: colors.teal, margin: "0 0 1rem", fontSize: "1.05rem" }}>
              ⚡ Observing Trigger Handling
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.8rem" }}>
              {[
                ["Go to Triggers tab", "In DB Explorer click the Triggers tab to read all 11 trigger definitions. Note triggers like trg_update_portfolio_after_trade and trg_audit_kyc_change."],
                ["Place a BUY order", "Navigate to Trading → pick any stock → place a BUY MARKET order for 1 share. Make sure your account has been deposited from Banking first."],
                ["Check portfolio_holding", `In Query Executor run:\nSELECT * FROM portfolio_holding ORDER BY holding_id DESC LIMIT 5;\nYou'll see the trigger trg_update_portfolio_after_trade auto-created/updated the row — no application code did it.`],
                ["Check audit_log", `Run:\nSELECT * FROM audit_log ORDER BY source_time DESC LIMIT 10;\nEvery trade fires trg_update_daily_limit_after_trade and logs to audit_log automatically.`],
                ["Trigger a KYC change (Admin)", "Log in as Admin → Admin Panel → update a customer's KYC status. Then query:\nSELECT * FROM audit_log WHERE action LIKE '%KYC%' ORDER BY source_time DESC LIMIT 5;"],
              ].map(([title, detail], i) => (
                <div key={i} style={{ display: "flex", gap: "0.8rem", alignItems: "flex-start" }}>
                  <StepBadge n={i + 1} />
                  <div style={{ flex: 1 }}>
                    <div style={{ color: "#fff", fontWeight: 600, fontSize: "0.9rem" }}>{title}</div>
                    <div style={{ color: colors.muted, fontSize: "0.84rem", marginTop: 2, whiteSpace: "pre-line" }}>{detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          {/* ── Conflict / concurrency ── */}
          <SectionCard>
            <h3 style={{ color: colors.yellow, margin: "0 0 1rem", fontSize: "1.05rem" }}>
              🔒 Observing Conflict & Concurrency Handling
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "0.8rem" }}>
              {[
                ["Understand the lock pattern", "Every order placement wraps in a transaction at REPEATABLE READ isolation and uses SELECT … FOR UPDATE on investment_account and account_balance rows."],
                ["Simulate concurrent orders (two tabs)", "Log in as the same customer in Tab A and Tab B. Open Trading in both. Try to submit two large orders simultaneously — only one will succeed; the second will wait for the lock and then either succeed (if funds remain) or be rejected."],
                ["Try the Lock Demo", "Go to Lock Demo tab, enter an account_balance ID and click Acquire & Release Lock. This demonstrates the same SELECT … FOR UPDATE mechanic used in trades."],
                ["Trigger a balance conflict", "Deposit exactly ₹100. Now try to place two orders each costing ₹100 from two tabs simultaneously. Only one fills — the trigger trg_check_funds_before_order blocks the second."],
                ["Observe deadlock retry", "The backend's @retry_on_deadlock decorator silently retries up to 3× when MySQL returns errno 1213. You can see this working by checking server logs while submitting concurrent transfers between two accounts."],
                ["Check isolation with Isolation Demo", "Switch to Isolation Demo tab. Try READ UNCOMMITTED vs REPEATABLE READ. Under READ UNCOMMITTED you would see uncommitted price changes; under REPEATABLE READ your snapshot is stable for the transaction duration."],
              ].map(([title, detail], i) => (
                <div key={i} style={{ display: "flex", gap: "0.8rem", alignItems: "flex-start" }}>
                  <StepBadge n={i + 1} />
                  <div>
                    <div style={{ color: "#fff", fontWeight: 600, fontSize: "0.9rem" }}>{title}</div>
                    <div style={{ color: colors.muted, fontSize: "0.84rem", marginTop: 2 }}>{detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          {/* ── Quick reference ── */}
          <SectionCard>
            <h3 style={{ color: colors.muted, margin: "0 0 0.8rem", fontSize: "0.95rem" }}>
              📋 Quick Reference — Key Tables to Watch
            </h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "0.6rem" }}>
              {[
                ["auth_session", "Active sessions", colors.purple],
                ["portfolio_holding", "Trigger output (trades)", colors.teal],
                ["audit_log", "Trigger output (all events)", colors.yellow],
                ["daily_limit_usage", "Per-day trade limits", colors.green],
                ["account_balance", "Balance (locking target)", colors.red],
                ["orders", "Order book state", colors.purple],
                ["trade", "Executed fills", colors.teal],
                ["settlement", "T+2 settlement queue", colors.muted],
              ].map(([tbl, desc, c]) => (
                <div key={tbl} style={{ background: colors.cardAlt, borderRadius: 8, padding: "0.6rem 0.8rem", border: `1px solid ${colors.border}` }}>
                  <div style={{ color: c, fontFamily: "monospace", fontSize: "0.82rem", fontWeight: 700 }}>{tbl}</div>
                  <div style={{ color: colors.muted, fontSize: "0.78rem", marginTop: 2 }}>{desc}</div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {/* ══ QUERY EXECUTOR ═══════════════════════════════════════════════════ */}
      {tab === "Query Executor" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>

          {/* Example picker */}
          <SectionCard>
            <h3 style={{ color: "#fff", margin: "0 0 0.8rem", fontSize: "1rem" }}>
              Example Queries
            </h3>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "1rem" }}>
              {SQL_EXAMPLES.map((ex, i) => (
                <button key={i} onClick={() => { setSelectedExample(i); setQuerySql(ex.sql); setQueryResult(null); setQueryError(""); }}
                  style={{
                    padding: "0.35rem 0.75rem", fontSize: "0.8rem",
                    background: selectedExample === i ? colors.purple : colors.cardAlt,
                    border: `1px solid ${selectedExample === i ? colors.purple : colors.border}`,
                    borderRadius: 6, color: selectedExample === i ? "#fff" : colors.muted,
                    cursor: "pointer", transition: "all 0.15s",
                  }}>
                  {ex.label}
                </button>
              ))}
            </div>

            {/* SQL editor */}
            <textarea
              value={querySql}
              onChange={e => { setQuerySql(e.target.value); setQueryResult(null); setQueryError(""); }}
              rows={12}
              spellCheck={false}
              style={{
                width: "100%", boxSizing: "border-box",
                background: "#0a0a18", border: `1px solid ${colors.border}`,
                borderRadius: 8, padding: "0.8rem", color: "#c9d1d9",
                fontFamily: "monospace", fontSize: "0.82rem", lineHeight: 1.6,
                resize: "vertical", outline: "none",
              }}
            />

            <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginTop: "0.8rem" }}>
              <button onClick={runQuery} disabled={queryLoading} style={{
                padding: "0.55rem 1.5rem",
                background: `linear-gradient(135deg, ${colors.purple}, ${colors.teal})`,
                border: "none", borderRadius: 8, color: "#fff", fontWeight: 700,
                cursor: queryLoading ? "not-allowed" : "pointer", fontSize: "0.9rem",
              }}>
                {queryLoading ? "Running…" : "▶ Run Query"}
              </button>
              <span style={{ color: colors.muted, fontSize: "0.8rem" }}>
                Only SELECT, SHOW, DESCRIBE, and EXPLAIN are permitted
              </span>
            </div>
          </SectionCard>

          {/* Error */}
          {queryError && (
            <div style={{
              background: "rgba(240,98,98,0.1)", border: `1px solid ${colors.red}44`,
              borderRadius: 8, padding: "0.7rem 1rem", color: colors.red, fontSize: "0.88rem",
            }}>{queryError}</div>
          )}

          {/* Results */}
          {queryResult && (
            <SectionCard>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.8rem" }}>
                <div style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
                  {pill(`${queryResult.row_count} rows`, colors.green)}
                  {pill(`${queryResult.columns.length} columns`, colors.teal)}
                </div>
              </div>

              {queryResult.row_count === 0 ? (
                <p style={{ color: colors.muted, margin: 0 }}>Query returned 0 rows.</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                    <thead>
                      <tr style={{ borderBottom: `1px solid ${colors.border}` }}>
                        {queryResult.columns.map(col => (
                          <th key={col} style={{
                            textAlign: "left", padding: "0.5rem 0.7rem",
                            color: colors.purpleLt, fontWeight: 600,
                            whiteSpace: "nowrap", fontFamily: "monospace",
                          }}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {queryResult.rows.map((row, ri) => (
                        <tr key={queryResult.columns.map(col => String(row[col] ?? "")).join("|") || `row-${ri}`} style={{
                          borderBottom: `1px solid ${colors.border}22`,
                          background: ri % 2 === 0 ? "transparent" : "rgba(255,255,255,0.015)",
                        }}>
                          {queryResult.columns.map(col => {
                            const val = row[col];
                            const str = val === null ? "NULL" : String(val);
                            const isNull = val === null;
                            const isNum = !isNull && !isNaN(Number(val)) && str !== "";
                            return (
                              <td key={col} style={{
                                padding: "0.4rem 0.7rem",
                                color: isNull ? colors.muted : isNum ? colors.green : "#fff",
                                fontStyle: isNull ? "italic" : "normal",
                                fontFamily: isNum ? "monospace" : "inherit",
                                maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                              }} title={str}>{str}</td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          )}
        </div>
      )}

      {/* ══ TXN DEMO ═════════════════════════════════════════════════════════ */}
      {tab === "Txn Demo" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.2rem" }}>

          {/* intro */}
          <div style={{
            background: "rgba(123,108,246,0.07)", border: `1px solid ${colors.purple}33`,
            borderRadius: 10, padding: "0.9rem 1.1rem", fontSize: "0.85rem",
          }}>
            <strong style={{ color: colors.purpleLt }}>Task 6 — Live Transaction Demonstrations</strong>
            <span style={{ color: colors.muted, marginLeft: 8 }}>
              Click <strong style={{ color: "#fff" }}>▶ Run</strong> on each scenario to execute it against the live MySQL database and see real results. No scripts — everything runs inside the app.
            </span>
          </div>

          {/* ── Scenario 1: Overdraft trigger ────────────────────────────── */}
          <TxnScenarioCard
            id="overdraft" num={1} apiFn={demoOverdraft}
            title="Trigger Enforcement — Overdraft Blocked"
            tagLabel="BEFORE INSERT trigger" tagColor={colors.red}
            subtitle="trg_check_balance_before_txn fires and rejects a $50,000 withdrawal on a $12,000 account"
            result={txnResults["overdraft"]}
            isLoading={txnLoading["overdraft"]}
            txnErr={txnError["overdraft"]}
            onRun={runTxnDemo}
          >
            {r => (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.2rem" }}>
                  <TxnBadge ok={r.trigger_fired}     label={r.trigger_fired ? "Trigger fired" : "Trigger did NOT fire"} />
                  <TxnBadge ok={r.balance_unchanged} label="Balance unchanged" />
                </div>
                <TxnKV label="Trigger"              value={r.trigger_name} valueColor={colors.purpleLt} />
                <TxnKV label="Timing"               value={r.trigger_timing} />
                <TxnKV label="Rule"                 value={r.trigger_rule} />
                <TxnKV label="Account #"            value={r.account_id} />
                <TxnKV label="Attempted withdrawal" value={`$${r.attempted_withdrawal?.toLocaleString()}`} valueColor={colors.red} />
                <TxnKV label="Balance before"       value={`$${r.balance_before?.toLocaleString()} ${r.currency}`} valueColor={colors.green} />
                <TxnKV label="Balance after"        value={`$${r.balance_after?.toLocaleString()} ${r.currency}`} valueColor={colors.green} />
                {r.error_message && (
                  <div style={{
                    background: "#ef444411", border: "1px solid #ef444433",
                    borderRadius: 8, padding: "0.5rem 0.8rem", color: "#ef4444",
                    fontFamily: "monospace", fontSize: "0.82rem", marginTop: "0.3rem",
                  }}>MySQL 1644: "{r.error_message}"</div>
                )}
              </div>
            )}
          </TxnScenarioCard>

          {/* ── Scenario 2: Concurrent lock ──────────────────────────────── */}
          <TxnScenarioCard
            id="concurrent" num={2} apiFn={demoConcurrentLock}
            onRunExtra={startLkCountdown}
            title="SELECT … FOR UPDATE — Row-Level Locking"
            tagLabel="Concurrency" tagColor={colors.teal}
            subtitle="Session A holds FOR UPDATE for 5 s — Session B's NOWAIT fails instantly (lock proven), then succeeds after A commits"
            result={txnResults["concurrent"]}
            isLoading={txnLoading["concurrent"]}
            txnErr={txnError["concurrent"]}
            onRun={runTxnDemo}
            loadingContent={() => (
              <div style={{
                background: colors.cardAlt, border: `1px solid ${colors.border}`,
                borderRadius: 12, padding: "1.2rem 1.4rem",
                display: "flex", flexDirection: "column", gap: "1rem",
              }}>
                {/* Session A */}
                <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
                  <span style={{
                    background: "#22c55e22", color: "#22c55e", border: "1px solid #22c55e44",
                    borderRadius: 6, padding: "3px 10px", fontSize: "0.78rem", fontWeight: 700, flexShrink: 0,
                  }}>Session A</span>
                  <span style={{ color: lkCountdown > 0 ? "#22c55e" : colors.muted, fontSize: "0.88rem" }}>
                    {lkCountdown > 0
                      ? "🔒 Holding the FOR UPDATE lock on account #1 …"
                      : "✅ Committed — lock released"}
                  </span>
                </div>

                {/* Big countdown circle */}
                {lkCountdown > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: "1.2rem" }}>
                    <div style={{
                      width: 80, height: 80, borderRadius: "50%", flexShrink: 0,
                      border: `4px solid ${colors.teal}`,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: "2.2rem", fontWeight: 900, color: colors.teal,
                      boxShadow: `0 0 18px ${colors.teal}44`,
                      transition: "all 0.4s ease",
                    }}>{lkCountdown}</div>
                    <div>
                      <div style={{ color: "#fff", fontWeight: 700, fontSize: "0.95rem" }}>
                        Lock releases in {lkCountdown} second{lkCountdown !== 1 ? "s" : ""}
                      </div>
                      <div style={{ color: colors.muted, fontSize: "0.82rem", marginTop: 3 }}>
                        Session A is sleeping with the row lock held
                      </div>
                    </div>
                  </div>
                )}

                {/* Session B */}
                <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
                  <span style={{
                    background: `${colors.purple}22`, color: colors.purple,
                    border: `1px solid ${colors.purple}44`,
                    borderRadius: 6, padding: "3px 10px", fontSize: "0.78rem", fontWeight: 700, flexShrink: 0,
                  }}>Session B</span>
                  <span style={{ color: lkCountdown > 0 ? colors.red : colors.yellow, fontSize: "0.88rem" }}>
                    {lkCountdown === null
                      ? "⏳ Starting …"
                      : lkCountdown > 0
                        ? "⛔ NOWAIT failed — lock IS held by Session A"
                        : "⏳ Waiting for A to commit …"}
                  </span>
                </div>

                {/* Progress bar */}
                <div style={{ background: colors.border, borderRadius: 4, height: 6, overflow: "hidden" }}>
                  <div style={{
                    height: "100%", borderRadius: 4,
                    background: `linear-gradient(90deg, ${colors.purple}, ${colors.teal})`,
                    width: `${lkCountdown !== null ? ((5 - lkCountdown) / 5) * 100 : 0}%`,
                    transition: "width 0.9s linear",
                  }} />
                </div>
              </div>
            )}
          >
            {r => (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
                <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.2rem" }}>
                  <TxnBadge ok={r.session_b_was_blocked} label={r.session_b_was_blocked ? "Session B was blocked ✓" : "Session B was NOT blocked"} />
                  <TxnBadge ok={true} label="Locking verified" />
                </div>
                <TxnKV label="Account locked" value={`#${r.account_id}`} />
                <TxnKV label="Lock type"      value={r.lock_type} valueColor={colors.teal} />
                {r.block_error && (
                  <div style={{
                    background: "#ef444411", border: "1px solid #ef444433",
                    borderRadius: 8, padding: "0.5rem 0.8rem", color: "#ef4444",
                    fontFamily: "monospace", fontSize: "0.82rem",
                  }}>NOWAIT error: "{r.block_error}"</div>
                )}
                {/* Phase timeline */}
                <div style={{ marginTop: "0.4rem" }}>
                  <div style={{ color: colors.muted, fontSize: "0.78rem", marginBottom: "0.4rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em" }}>Phase-by-Phase Timeline</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    {(r.phases || []).map((ev, i) => (
                      <TxnPhaseRow key={`${ev.session ?? "?"}-${ev.phase ?? i}-${ev.status ?? "unknown"}-${i}`} ev={ev} />
                    ))}
                  </div>
                </div>
                <div style={{
                  background: "#22c55e08", border: "1px solid #22c55e22",
                  borderRadius: 8, padding: "0.55rem 0.8rem", color: colors.muted,
                  fontSize: "0.82rem", marginTop: "0.3rem",
                }}>💡 {r.key_insight}</div>
              </div>
            )}
          </TxnScenarioCard>

          {/* ── Scenario 3: REPEATABLE READ ──────────────────────────────── */}
          <TxnScenarioCard
            id="rr" num={3} apiFn={demoRepeatableRead}
            title="REPEATABLE READ — Consistent Snapshot"
            tagLabel="Isolation" tagColor={colors.purple}
            subtitle="Order session reads AAPL price twice; market worker commits a new price in between — both reads return the same value"
            result={txnResults["rr"]}
            isLoading={txnLoading["rr"]}
            txnErr={txnError["rr"]}
            onRun={runTxnDemo}
          >
            {r => (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.2rem" }}>
                  <TxnBadge ok={r.snapshot_consistent} label={r.snapshot_consistent ? "Snapshot consistent ✓" : "Phantom read detected!"} />
                </div>
                <TxnKV label="Stock"           value={r.stock} />
                <TxnKV label="Isolation level" value={r.isolation_level} valueColor={colors.purple} />
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.6rem", marginTop: "0.4rem" }}>
                  {[
                    { label: "Read #1 (txn start)",       val: r.price_at_txn_start,              color: colors.green },
                    { label: "Price injected mid-txn",    val: r.price_injected_while_txn_open,    color: colors.red   },
                    { label: "Read #2 (mid-txn)",         val: r.price_at_second_read,             color: colors.green },
                  ].map(({ label, val, color }) => (
                    <div key={label} style={{
                      background: colors.cardAlt, border: `1px solid ${colors.border}`,
                      borderRadius: 8, padding: "0.65rem 0.8rem",
                    }}>
                      <div style={{ color: colors.muted, fontSize: "0.74rem", marginBottom: 4 }}>{label}</div>
                      <div style={{ color, fontWeight: 700, fontFamily: "monospace", fontSize: "1.05rem" }}>
                        ${val?.toFixed(2) ?? "—"}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{
                  background: "#7b6cf611", border: `1px solid ${colors.purple}33`,
                  borderRadius: 8, padding: "0.55rem 0.8rem", color: colors.muted,
                  fontSize: "0.82rem", marginTop: "0.3rem",
                }}>💡 {r.explanation}</div>
              </div>
            )}
          </TxnScenarioCard>

          {/* ── Scenario 4: Deadlock ─────────────────────────────────────── */}
          <TxnScenarioCard
            id="deadlock" num={4} apiFn={demoDeadlock}
            title="Deadlock Detection & Retry"
            tagLabel="Concurrency" tagColor={colors.yellow}
            subtitle="Two transactions hold locks the other needs — MySQL detects the cycle and kills one (errno 1213)"
            result={txnResults["deadlock"]}
            isLoading={txnLoading["deadlock"]}
            txnErr={txnError["deadlock"]}
            onRun={runTxnDemo}
          >
            {r => (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.2rem" }}>
                  <TxnBadge ok={r.deadlock_detected} label={r.deadlock_detected ? "Deadlock detected by MySQL" : "No deadlock this run"} />
                  {r.victim && <TxnBadge ok={false} label={`${r.victim} chosen as victim`} />}
                  {r.winner && <TxnBadge ok={true}  label={`${r.winner} completed`} />}
                </div>
                <div style={{
                  background: colors.cardAlt, border: `1px solid ${colors.yellow}33`,
                  borderRadius: 8, padding: "0.65rem 0.9rem", fontFamily: "monospace", fontSize: "0.8rem", color: "#e2e8f0",
                }}>
                  <div style={{ color: colors.yellow, fontWeight: 700, marginBottom: 4 }}>Lock Cycle:</div>
                  <div>Txn-1 &nbsp;holds lock(account #{r.accounts_involved?.[0]}) &nbsp;→&nbsp; <span style={{ color: colors.red }}>wants lock(account #{r.accounts_involved?.[1]})</span></div>
                  <div>Txn-2 &nbsp;holds lock(account #{r.accounts_involved?.[1]}) &nbsp;→&nbsp; <span style={{ color: colors.red }}>wants lock(account #{r.accounts_involved?.[0]})</span></div>
                  <div style={{ color: colors.red, marginTop: 4 }}>↻ Circular dependency → MySQL errno {r.mysql_errno}</div>
                </div>
                {r.mysql_error && (
                  <div style={{
                    background: "#ef444411", border: "1px solid #ef444433",
                    borderRadius: 8, padding: "0.5rem 0.8rem", color: "#ef4444",
                    fontFamily: "monospace", fontSize: "0.82rem",
                  }}>"{r.mysql_error}"</div>
                )}
                <div style={{
                  background: "#f59e0b08", border: `1px solid ${colors.yellow}33`,
                  borderRadius: 8, padding: "0.55rem 0.8rem", color: colors.muted, fontSize: "0.82rem",
                }}>🔄 {r.retry_mechanism}</div>
              </div>
            )}
          </TxnScenarioCard>

          {/* ── Scenario 5: Atomicity ────────────────────────────────────── */}
          <TxnScenarioCard
            id="atomicity" num={5} apiFn={demoAtomicity}
            title="Atomicity — Partial Failure → Full Rollback"
            tagLabel="ACID" tagColor={colors.green}
            subtitle="Step 1 deducts $1,000; Step 2 fails (FK violation on stock_id=9999) — entire transaction rolls back"
            result={txnResults["atomicity"]}
            isLoading={txnLoading["atomicity"]}
            txnErr={txnError["atomicity"]}
            onRun={runTxnDemo}
          >
            {r => (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
                <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", marginBottom: "0.2rem" }}>
                  <TxnBadge ok={r.rolled_back} label={r.rolled_back ? "Full rollback confirmed" : "Rollback failed!"} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                  {(r.transaction_steps || []).map(s => {
                    const ok2 = s.status === "SUCCESS";
                    return (
                      <div key={s.step} style={{
                        display: "flex", gap: "0.6rem", alignItems: "flex-start",
                        padding: "0.45rem 0.7rem", borderRadius: 6,
                        background: ok2 ? "#22c55e08" : "#ef444408",
                        border: `1px solid ${ok2 ? "#22c55e22" : "#ef444422"}`,
                      }}>
                        <span style={{
                          background: ok2 ? "#22c55e22" : "#ef444422",
                          color: ok2 ? "#22c55e" : "#ef4444",
                          borderRadius: 5, padding: "1px 7px", fontSize: "0.74rem", fontWeight: 700, flexShrink: 0,
                        }}>Step {s.step}</span>
                        <div style={{ flex: 1 }}>
                          <code style={{ color: "#c9d1d9", fontSize: "0.8rem" }}>{s.sql}</code>
                          {s.note && <div style={{ color: ok2 ? "#22c55e" : "#ef4444", fontSize: "0.78rem", marginTop: 2 }}>{ok2 ? "✓ " : "✘ "}{s.note}</div>}
                        </div>
                        <span style={{ color: ok2 ? "#22c55e" : "#ef4444", fontWeight: 700, fontSize: "0.8rem", flexShrink: 0 }}>{ok2 ? "SUCCESS" : "FAILED"}</span>
                      </div>
                    );
                  })}
                  <div style={{
                    display: "flex", gap: "0.6rem", alignItems: "center",
                    padding: "0.45rem 0.7rem", borderRadius: 6,
                    background: "#7b6cf611", border: `1px solid ${colors.purple}33`,
                  }}>
                    <span style={{
                      background: colors.purple + "22", color: colors.purpleLt,
                      borderRadius: 5, padding: "1px 7px", fontSize: "0.74rem", fontWeight: 700,
                    }}>ROLLBACK</span>
                    <span style={{ color: colors.purpleLt, fontSize: "0.84rem" }}>
                      All steps undone — Step 1's balance deduction also reversed
                    </span>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.6rem", marginTop: "0.2rem" }}>
                  {[
                    { label: "Balance before transaction", val: r.balance_before, color: colors.green },
                    { label: "Balance after rollback",     val: r.balance_after,  color: colors.green },
                  ].map(({ label, val, color }) => (
                    <div key={label} style={{
                      background: colors.cardAlt, border: `1px solid ${colors.border}`,
                      borderRadius: 8, padding: "0.65rem 0.8rem",
                    }}>
                      <div style={{ color: colors.muted, fontSize: "0.74rem", marginBottom: 4 }}>{label}</div>
                      <div style={{ color, fontWeight: 700, fontFamily: "monospace", fontSize: "1.05rem" }}>
                        ${val?.toLocaleString() ?? "—"} {r.currency}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{
                  background: "#22c55e08", border: "1px solid #22c55e22",
                  borderRadius: 8, padding: "0.55rem 0.8rem", color: colors.muted, fontSize: "0.82rem",
                }}>💡 {r.explanation}</div>
              </div>
            )}
          </TxnScenarioCard>

        </div>
      )}

      {/* Global loading indicator */}
      {loading && tab !== "Tables" && tab !== "Active Sessions" && (
        <div style={{ textAlign: "center", color: colors.purple, padding: "2rem", fontSize: "1.1rem" }}>
          Loading…
        </div>
      )}
    </div>
  );
}
