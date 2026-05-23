import { useState, useEffect, useCallback, useRef } from "react";
import { getBankAccounts, getTransactions, deposit, withdraw, transfer } from "../api";
import { colors, card, btn } from "../theme";
import StatCard from "../components/StatCard";
import Badge from "../components/Badge";
import Table from "../components/Table";
import Modal from "../components/Modal";
import InputField from "../components/InputField";
import TransactionCountdown from "../components/TransactionCountdown";

function fmt(n) { return n == null ? "—" : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDate(d) { if (!d) return "—"; return new Date(d).toLocaleString(); }

export default function Banking({ customerId }) {
  const [accounts,   setAccounts]   = useState([]);
  const [selAcct,    setSelAcct]    = useState(null);
  const [txns,       setTxns]       = useState([]);
  const [loading,    setLoading]    = useState(false);
  const [modal,      setModal]      = useState(null); // "deposit"|"withdraw"|"transfer"
  const [form,       setForm]       = useState({});
  const [toast,      setToast]      = useState(null);
  const [txnCountdown, setTxnCountdown] = useState({ open: false, seconds: 5, label: "" });
  const countdownRef = useRef(null);

  const loadAccounts = useCallback(async (preferredAccountId = null) => {
    if (!customerId) return;
    setLoading(true);
    try {
      const data = await getBankAccounts(customerId);
      setAccounts(data);
      setSelAcct(prev =>
        data.find(a => a.bank_account_id === (preferredAccountId || prev?.bank_account_id)) ||
        data[0] ||
        null
      );
    }
    catch(e) { setToast({ msg: e.message, type: "error" }); }
    finally { setLoading(false); }
  }, [customerId]);

  useEffect(() => { loadAccounts(); }, [loadAccounts]);

  useEffect(() => {
    if (!selAcct) return;
    getTransactions(selAcct.bank_account_id).then(setTxns).catch(() => {});
  }, [selAcct]);
  useEffect(() => () => clearInterval(countdownRef.current), []);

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

  async function handleAction(e) {
    e.preventDefault();
    try {
      if (modal === "deposit") {
        await runWithTxnCountdown("Deposit funds", () =>
          deposit({ bank_account_id: selAcct.bank_account_id, amount: form.amount, currency_code: selAcct.currency_code || "USD", description: form.description || "Deposit", hold_seconds: 5 })
        );
        showToast("Deposit successful ✓");
      } else if (modal === "withdraw") {
        await runWithTxnCountdown("Withdraw funds", () =>
          withdraw({ bank_account_id: selAcct.bank_account_id, amount: form.amount, currency_code: selAcct.currency_code || "USD", description: form.description || "Withdrawal", hold_seconds: 5 })
        );
        showToast("Withdrawal successful ✓");
      } else if (modal === "transfer") {
        if (!form.to_account_number?.trim()) throw new Error("Enter a destination bank account number");
        await runWithTxnCountdown("Transfer funds", () =>
          transfer({
            from_account_id: selAcct.bank_account_id,
            to_account_number: form.to_account_number.trim(),
            amount: form.amount,
            currency_code: selAcct.currency_code || "USD",
            hold_seconds: 5,
          })
        );
        showToast("Transfer successful ✓");
      }
      setModal(null); setForm({});
      await loadAccounts(selAcct?.bank_account_id);
    } catch(e) {
      showToast(e.message, "error");
    }
  }

  const totalBalance = accounts.reduce((s, a) => s + (Number(a.available_balance) || 0), 0);

  const txnCols = [
    { key: "bank_txn_id",  label: "ID"          },
    { key: "txn_type",     label: "Type",   render: v => <Badge status={v} /> },
    { key: "direction",    label: "Dir",    render: v => <span style={{ color: v === "IN" ? colors.green : colors.red, fontWeight: 600 }}>{v}</span> },
    { key: "amount",       label: "Amount", render: (v,r) => <span style={{ color: r.direction === "IN" ? colors.green : colors.red }}>
        {r.direction === "IN" ? "+" : "-"}{fmt(v)} {r.currency_code}
      </span> },
    { key: "description",  label: "Description" },
    { key: "reference_type", label: "Ref" },
    { key: "txn_time",     label: "Time",   render: v => fmtDate(v) },
  ];

  if (!customerId) return (
    <div style={{ padding: 40, textAlign: "center", color: colors.textMute }}>
      Please select a customer from the top navigation bar.
    </div>
  );

  return (
    <div style={{ padding: "32px 28px", maxWidth: 1200, margin: "0 auto" }}>
      <TransactionCountdown open={txnCountdown.open} seconds={txnCountdown.seconds} label={txnCountdown.label} />
      {/* Toast */}
      {toast && (
        <div style={{
          position: "fixed", top: 80, right: 24, zIndex: 300,
          background: toast.type === "error" ? "rgba(240,98,98,.95)" : "rgba(62,230,162,.95)",
          color: "#fff", borderRadius: 12, padding: "12px 20px", fontWeight: 600, fontSize: 14,
          boxShadow: "0 8px 32px rgba(0,0,0,.4)",
        }}>{toast.msg}</div>
      )}

      <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 8 }}>Banking</h1>
      <p style={{ color: colors.textMute, marginBottom: 32 }}>Manage your bank accounts, deposits, withdrawals and transfers.</p>

      {/* Stats row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px,1fr))", gap: 16, marginBottom: 32 }}>
        <StatCard icon="💰" label="Total Available Balance" value={`$${fmt(totalBalance)}`} accent={colors.green} />
        <StatCard icon="🏦" label="Linked Accounts" value={accounts.length} />
        <StatCard icon="📄" label="Recent Transactions" value={txns.length} />
      </div>

      {/* Account tabs */}
      <div style={{ ...card, marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 20 }}>
          <h2 style={{ fontWeight: 700, fontSize: 18 }}>Accounts</h2>
          <div style={{ display: "flex", gap: 10 }}>
            <button style={btn.primary}  onClick={() => { setModal("deposit");  setForm({}); }}>+ Deposit</button>
            <button style={btn.ghost}    onClick={() => { setModal("withdraw"); setForm({}); }}>Withdraw</button>
            <button style={{...btn.ghost, color:"#fff"}} onClick={() => { setModal("transfer"); setForm({}); }}>Transfer</button>
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {accounts.map(a => (
            <div key={a.bank_account_id}
              onClick={() => setSelAcct(a)}
              style={{
                ...card,
                cursor:      "pointer",
                minWidth:    220,
                border:      selAcct?.bank_account_id === a.bank_account_id
                               ? `1px solid ${colors.purple}` : `1px solid ${colors.border}`,
                background:  selAcct?.bank_account_id === a.bank_account_id
                               ? "rgba(123,108,246,.15)" : colors.card,
                transition:  "all .2s",
              }}>
              <div style={{ fontSize: 12, color: colors.textMute, marginBottom: 4 }}>{a.account_type} · {a.account_number}</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>
                {a.currency_code || "USD"} {fmt(a.available_balance)}
              </div>
              <Badge status={a.status} />
            </div>
          ))}
        </div>
      </div>

      {/* Transaction history */}
      {selAcct && (
        <div style={card}>
          <h2 style={{ fontWeight: 700, fontSize: 18, marginBottom: 20 }}>
            Transactions — {selAcct.account_number}
          </h2>
          <Table columns={txnCols} rows={txns} emptyMsg="No transactions yet" />
        </div>
      )}

      {/* Modals */}
      {(modal === "deposit" || modal === "withdraw") && (
        <Modal title={modal === "deposit" ? "Deposit Funds" : "Withdraw Funds"} onClose={() => setModal(null)}>
          <form onSubmit={handleAction}>
            <InputField label="Amount (USD)" type="number" min="0.01" step="0.01"
              value={form.amount || ""} onChange={v => setForm(f => ({ ...f, amount: v }))}
              placeholder="Enter amount" />
            <InputField label="Description (optional)" type="text"
              value={form.description || ""} onChange={v => setForm(f => ({ ...f, description: v }))}
              placeholder="Note" />
            <button type="submit" style={{ ...btn.primary, width: "100%", padding: "12px" }}>
              {modal === "deposit" ? "Deposit" : "Withdraw"}
            </button>
          </form>
        </Modal>
      )}
      {modal === "transfer" && (
        <Modal title="Transfer Funds" onClose={() => setModal(null)}>
          <form onSubmit={handleAction}>
            <p style={{ fontSize: 13, color: colors.textMute, marginBottom: 16 }}>
              From: <strong style={{ color: "#fff" }}>{selAcct?.account_number}</strong>
            </p>
            <InputField label="Destination Account Number" type="text"
              value={form.to_account_number || ""} onChange={v => setForm(f => ({ ...f, to_account_number: v }))}
              placeholder="Enter bank account number" />
            <InputField label="Amount (USD)" type="number" min="0.01" step="0.01"
              value={form.amount || ""} onChange={v => setForm(f => ({ ...f, amount: v }))}
              placeholder="Enter amount" />
            <p style={{ fontSize: 13, color: colors.textMute, marginBottom: 16 }}>
              Enter any valid bank account number to send funds.
            </p>
            <button type="submit" style={{ ...btn.primary, width: "100%", padding: "12px" }}>
              Transfer
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
