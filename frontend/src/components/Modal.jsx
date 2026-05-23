import { colors, card, btn } from "../theme";

export default function Modal({ title, children, onClose }) {
  return (
    <div style={{
      position:        "fixed", inset: 0, zIndex: 200,
      background:      "rgba(0,0,0,.7)",
      backdropFilter:  "blur(6px)",
      display:         "flex", alignItems: "center", justifyContent: "center",
    }} onClick={onClose}>
      <div style={{
        ...card,
        minWidth:  360,
        maxWidth:  520,
        width:     "90vw",
        maxHeight: "90vh",
        overflowY: "auto",
        boxShadow: "0 24px 80px rgba(0,0,0,.6)",
      }} onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
          <h3 style={{ fontWeight: 700, fontSize: 18 }}>{title}</h3>
          <button onClick={onClose} style={{
            ...btn.ghost, padding: "4px 10px", fontSize: 18, lineHeight: 1,
          }}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}
