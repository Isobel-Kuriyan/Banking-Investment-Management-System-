import { colors, card } from "../theme";

export default function StatCard({ label, value, sub, accent, icon }) {
  return (
    <div style={{
      ...card,
      position:   "relative",
      overflow:   "hidden",
      minWidth:   0,
    }}>
      {/* glow */}
      <div style={{
        position:     "absolute", top: -30, right: -30,
        width:        100, height: 100,
        borderRadius: "50%",
        background:   accent || colors.purple,
        opacity:      0.12,
        filter:       "blur(30px)",
        pointerEvents:"none",
      }} />
      <div style={{ fontSize: 24, marginBottom: 10 }}>{icon}</div>
      <div style={{ fontSize: 13, color: colors.textMute, marginBottom: 6 }}>{label}</div>
      <div style={{
        fontSize:   "1.6rem",
        fontWeight: 700,
        color:      "#fff",
        lineHeight: 1.1,
      }}>{value}</div>
      {sub && (
        <div style={{ fontSize: 12, color: colors.textMute, marginTop: 6 }}>{sub}</div>
      )}
    </div>
  );
}
