// In Vite dev mode, "/api" is proxied to localhost:8000 via vite.config.js.
// Set VITE_API_URL in .env to override (e.g. for production).
const BASE = import.meta.env.VITE_API_URL || "";

function getToken() {
  return sessionStorage.getItem("tv_token") || null;
}

async function apiFetch(path, opts = {}, token = null) {
  const tok = token || getToken();
  const headers = { "Content-Type": "application/json" };
  if (tok) headers["Authorization"] = `Bearer ${tok}`;
  const res = await fetch(`${BASE}${path}`, { headers, ...opts });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "API error");
  return json.data ?? json;
}

// ── Auth ─────────────────────────────────────────────────────────────────────
export const loginUser   = (email, password, role) =>
  apiFetch("/api/auth/login",  { method: "POST", body: JSON.stringify({ email, password, role }) });
export const logoutUser  = (tok) =>
  apiFetch("/api/auth/logout", { method: "POST" }, tok);
export const getMe       = (tok) =>
  apiFetch("/api/auth/me", {}, tok);

// ── Customers ────────────────────────────────────────────────────────────────
export const getCustomers         = ()       => apiFetch("/api/customers");
export const getCustomer          = (id)     => apiFetch(`/api/customers/${id}`);
export const createCustomer       = (body)   => apiFetch("/api/customers", { method: "POST", body: JSON.stringify(body) });
export const getCustomerDashboard = (id)     => apiFetch(`/api/customers/${id}/dashboard`);

// ── Bank accounts ────────────────────────────────────────────────────────────
export const getBankAccounts  = (cid)  => apiFetch(`/api/customers/${cid}/bank-accounts`);
export const getTransactions  = (aid)  => apiFetch(`/api/bank-accounts/${aid}/transactions`);
export const deposit          = (body) => apiFetch("/api/bank-accounts/deposit",  { method: "POST", body: JSON.stringify(body) });
export const withdraw         = (body) => apiFetch("/api/bank-accounts/withdraw", { method: "POST", body: JSON.stringify(body) });
export const transfer         = (body) => apiFetch("/api/bank-accounts/transfer", { method: "POST", body: JSON.stringify(body) });

// ── Stocks ───────────────────────────────────────────────────────────────────
export const getStocks        = ()      => apiFetch("/api/stocks");
export const getStock         = (id)    => apiFetch(`/api/stocks/${id}`);
export const getStockHistory  = (id)    => apiFetch(`/api/stocks/${id}/price-history`);

// ── Investment / Portfolio ───────────────────────────────────────────────────
export const getInvAccounts   = (cid)  => apiFetch(`/api/customers/${cid}/investment-accounts`);
export const getHoldings      = (iaid) => apiFetch(`/api/investment-accounts/${iaid}/holdings`);
export const getOrders        = (iaid) => apiFetch(`/api/investment-accounts/${iaid}/orders`);
export const placeOrder       = (body) => apiFetch("/api/orders", { method: "POST", body: JSON.stringify(body) });

// ── Watchlist & Alerts ───────────────────────────────────────────────────────
export const getWatchlist     = (cid)  => apiFetch(`/api/customers/${cid}/watchlist`);
export const addToWatchlist   = (cid, stock_id) =>
  apiFetch(`/api/customers/${cid}/watchlist`, { method: "POST", body: JSON.stringify({ stock_id }) });
export const getAlerts        = (cid)  => apiFetch(`/api/customers/${cid}/alerts`);
export const createAlert      = (body) => apiFetch("/api/alerts", { method: "POST", body: JSON.stringify(body) });

// ── Views ────────────────────────────────────────────────────────────────────
export const getPortfolioVal  = (cid)  => apiFetch(`/api/views/portfolio-valuation/${cid}`);
export const getTradeSummary  = (cid)  => apiFetch(`/api/views/trade-summary/${cid}`);
export const getDailyUsage    = (cid)  => apiFetch(`/api/views/daily-usage/${cid}`);

// ── Audit ────────────────────────────────────────────────────────────────────
export const getAuditLog      = (cid)  => apiFetch(`/api/customers/${cid}/audit-log`);

// ── Admin ────────────────────────────────────────────────────────────────────
export const adminListCustomers = ()        => apiFetch("/api/admin/customers");
export const adminUpdateKyc     = (cid, s)  => apiFetch(`/api/admin/kyc/${cid}`, { method: "PATCH", body: JSON.stringify({ kyc_status: s }) });
export const adminSettle        = ()        => apiFetch("/api/admin/settle", { method: "POST" });
export const adminAuditLog      = ()        => apiFetch("/api/admin/audit-log");
export const adminDailyUsage    = ()        => apiFetch("/api/admin/daily-usage");
export const adminAllOrders     = ()        => apiFetch("/api/admin/orders");

// ── DB introspection ─────────────────────────────────────────────────────────
export const getDbStats          = ()          => apiFetch("/api/db/stats");
export const getDbTriggers       = ()          => apiFetch("/api/db/triggers");
export const getDbViews          = ()          => apiFetch("/api/db/views");
export const getDbIndexes        = ()          => apiFetch("/api/db/indexes");
export const getDbProcedures     = ()          => apiFetch("/api/db/procedures");
export const getDbTables         = ()          => apiFetch("/api/db/tables");
export const getDbActiveSessions = ()          => apiFetch("/api/db/active-sessions");
export const executeDbQuery      = (sql)       =>
  apiFetch("/api/db/execute-query", { method: "POST", body: JSON.stringify({ sql }) });
export const isolationDemo       = (level, sid) =>
  apiFetch("/api/db/isolation-demo", { method: "POST", body: JSON.stringify({ level, stock_id: sid }) });
export const lockDemo            = (aid)       =>
  apiFetch("/api/db/lock-demo", { method: "POST", body: JSON.stringify({ bank_account_id: aid }) });

// ── Task 6 — Transaction demo endpoints ──────────────────────────────────────
export const demoOverdraft       = ()  => apiFetch("/api/db/demo/overdraft",       { method: "POST" });
export const demoConcurrentLock  = ()  => apiFetch("/api/db/demo/concurrent-lock", { method: "POST" });
export const demoRepeatableRead  = ()  => apiFetch("/api/db/demo/repeatable-read", { method: "POST" });
export const demoDeadlock        = ()  => apiFetch("/api/db/demo/deadlock",        { method: "POST" });
export const demoAtomicity       = ()  => apiFetch("/api/db/demo/atomicity",       { method: "POST" });
