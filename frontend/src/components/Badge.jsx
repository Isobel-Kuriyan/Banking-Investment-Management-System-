import { colors } from "../theme";

const variants = {
  VERIFIED:   { bg: "rgba(62,230,162,.15)",  color: colors.green  },
  ACTIVE:     { bg: "rgba(62,230,162,.15)",  color: colors.green  },
  SETTLED:    { bg: "rgba(62,230,162,.15)",  color: colors.green  },
  FILLED:     { bg: "rgba(62,230,162,.15)",  color: colors.green  },
  COMPLETED:  { bg: "rgba(62,230,162,.15)",  color: colors.green  },
  BUY:        { bg: "rgba(62,230,162,.15)",  color: colors.green  },
  PENDING:    { bg: "rgba(245,197,66,.15)",  color: colors.yellow },
  OPEN:       { bg: "rgba(106,199,199,.15)", color: colors.teal   },
  PARTIAL:    { bg: "rgba(106,199,199,.15)", color: colors.teal   },
  SUSPENDED:  { bg: "rgba(240,98,98,.15)",   color: colors.red    },
  REJECTED:   { bg: "rgba(240,98,98,.15)",   color: colors.red    },
  CANCELLED:  { bg: "rgba(240,98,98,.15)",   color: colors.red    },
  FAILED:     { bg: "rgba(240,98,98,.15)",   color: colors.red    },
  SELL:       { bg: "rgba(240,98,98,.15)",   color: colors.red    },
  CLOSED:     { bg: "rgba(240,98,98,.15)",   color: colors.red    },
  INACTIVE:   { bg: "rgba(138,138,176,.15)", color: colors.textMute},
};

export default function Badge({ status }) {
  const v = variants[status] || { bg: "rgba(138,138,176,.15)", color: colors.textMute };
  return (
    <span style={{
      background:   v.bg,
      color:        v.color,
      borderRadius: "6px",
      padding:      "3px 9px",
      fontSize:     "11px",
      fontWeight:   600,
      letterSpacing:"0.04em",
      textTransform:"uppercase",
      whiteSpace:   "nowrap",
    }}>{status}</span>
  );
}
