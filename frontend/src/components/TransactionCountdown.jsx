import { colors } from "../theme";

export default function TransactionCountdown({ open, seconds, label }) {
  if (!open) return null;

  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const progress = ((5 - Math.min(safeSeconds, 5)) / 5) * 100;
  const isCounting = safeSeconds > 0;

  return (
    <div style={{
      position: "fixed",
      inset: 0,
      zIndex: 400,
      background: "rgba(5,7,20,.82)",
      backdropFilter: "blur(8px)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 24,
    }}>
      <div style={{
        width: "min(92vw, 480px)",
        background: `linear-gradient(180deg, ${colors.cardAlt}, ${colors.card})`,
        border: `1px solid ${colors.border}`,
        borderRadius: 24,
        padding: "28px 24px",
        boxShadow: "0 28px 90px rgba(0,0,0,.45)",
        textAlign: "center",
      }}>
        <div style={{
          fontSize: 12,
          letterSpacing: "0.18em",
          textTransform: "uppercase",
          color: colors.teal,
          fontWeight: 800,
          marginBottom: 14,
        }}>
          Live Transaction
        </div>

        <div style={{
          width: 112,
          height: 112,
          margin: "0 auto 18px",
          borderRadius: "50%",
          border: `5px solid ${colors.teal}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 42,
          fontWeight: 900,
          color: colors.teal,
          boxShadow: `0 0 28px ${colors.teal}33`,
        }}>
          {safeSeconds}
        </div>

        <div style={{ fontSize: 24, fontWeight: 800, color: "#fff", marginBottom: 8 }}>
          {label || "Processing transaction"}
        </div>

        <div style={{ color: colors.textMute, fontSize: 14, lineHeight: 1.6, marginBottom: 18 }}>
          {isCounting
            ? `Submitting securely in ${safeSeconds} second${safeSeconds !== 1 ? "s" : ""}...`
            : "Finalizing your transaction with the database..."}
        </div>

        <div style={{
          height: 8,
          borderRadius: 999,
          background: colors.border,
          overflow: "hidden",
          marginBottom: 14,
        }}>
          <div style={{
            width: `${progress}%`,
            height: "100%",
            borderRadius: 999,
            background: `linear-gradient(90deg, ${colors.purple}, ${colors.teal})`,
            transition: "width 0.9s linear",
          }} />
        </div>

        <div style={{ color: colors.muted, fontSize: 12 }}>
          {isCounting ? "Countdown visible for real transactions" : "Waiting for confirmation from the server"}
        </div>
      </div>
    </div>
  );
}
