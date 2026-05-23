import { colors } from "../theme";

export default function Table({ columns, rows, emptyMsg = "No data" }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr>
            {columns.map(c => (
              <th key={c.key} style={{
                textAlign:    "left",
                padding:      "10px 14px",
                color:        colors.textMute,
                fontWeight:   500,
                borderBottom: `1px solid ${colors.border}`,
                whiteSpace:   "nowrap",
              }}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} style={{
                textAlign: "center", padding: "32px", color: colors.textMute,
              }}>{emptyMsg}</td>
            </tr>
          ) : rows.map((row, i) => (
            <tr key={i} style={{
              borderBottom: `1px solid ${colors.border}`,
              transition:   "background .15s",
            }}
            onMouseEnter={e => e.currentTarget.style.background = "rgba(123,108,246,.07)"}
            onMouseLeave={e => e.currentTarget.style.background = "transparent"}
            >
              {columns.map(c => (
                <td key={c.key} style={{
                  padding:   "12px 14px",
                  color:     "#fff",
                  whiteSpace:"nowrap",
                }}>
                  {c.render ? c.render(row[c.key], row) : (row[c.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
