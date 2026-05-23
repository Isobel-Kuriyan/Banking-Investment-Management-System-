import { colors } from "../theme";

export default function InputField({ label, type = "text", value, onChange, placeholder, min, step }) {
  return (
    <div style={{ marginBottom: 16 }}>
      {label && (
        <label style={{ display: "block", fontSize: 13, color: colors.textMute, marginBottom: 6, fontWeight: 500 }}>
          {label}
        </label>
      )}
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        min={min}
        step={step}
        style={{
          width:        "100%",
          background:   "#0d0d1a",
          border:       `1px solid ${colors.border}`,
          borderRadius: "10px",
          padding:      "10px 14px",
          color:        "#fff",
          fontSize:     "14px",
          outline:      "none",
        }}
      />
    </div>
  );
}

export function SelectField({ label, value, onChange, options }) {
  return (
    <div style={{ marginBottom: 16 }}>
      {label && (
        <label style={{ display: "block", fontSize: 13, color: colors.textMute, marginBottom: 6, fontWeight: 500 }}>
          {label}
        </label>
      )}
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{
          width:        "100%",
          background:   "#0d0d1a",
          border:       `1px solid ${colors.border}`,
          borderRadius: "10px",
          padding:      "10px 14px",
          color:        "#fff",
          fontSize:     "14px",
          outline:      "none",
          cursor:       "pointer",
        }}
      >
        {options.map(o => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  );
}
