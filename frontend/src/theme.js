// Design tokens — 8.Finance dark purple palette
export const colors = {
  bg:       "#0d0d1a",
  card:     "#12122a",
  cardAlt:  "#16163a",
  border:   "#1e1e44",
  purple:   "#7b6cf6",
  purpleLt: "#9d8ff9",
  purpleDk: "#5b4fcf",
  teal:     "#6ac7c7",
  text:     "#ffffff",
  muted:    "#8a8ab0",
  textMute: "#8a8ab0",
  green:    "#3ee6a2",
  red:      "#f06262",
  yellow:   "#f5c542",
};

export const card = {
  background:   colors.card,
  border:       `1px solid ${colors.border}`,
  borderRadius: "16px",
  padding:      "24px",
};

export const btn = {
  primary: {
    background:   `linear-gradient(135deg, ${colors.purpleDk}, ${colors.purple})`,
    color:        "#fff",
    border:       "none",
    borderRadius: "12px",
    padding:      "10px 22px",
    fontWeight:   600,
    fontSize:     "14px",
    cursor:       "pointer",
  },
  ghost: {
    background:   "transparent",
    color:        colors.textMute,
    border:       `1px solid ${colors.border}`,
    borderRadius: "12px",
    padding:      "10px 22px",
    fontWeight:   500,
    fontSize:     "14px",
    cursor:       "pointer",
  },
  danger: {
    background:   "rgba(240,98,98,.15)",
    color:        colors.red,
    border:       `1px solid ${colors.red}`,
    borderRadius: "12px",
    padding:      "10px 22px",
    fontWeight:   600,
    fontSize:     "14px",
    cursor:       "pointer",
  },
};
