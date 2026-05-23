import { Link, useLocation, useNavigate } from "react-router-dom";
import { colors } from "../theme";
import { useAuth } from "../context/AuthContext";

export default function Navbar() {
  const { pathname } = useLocation();
  const navigate     = useNavigate();
  const { user, logout } = useAuth();

  const isAdmin    = user && user.role !== "CUSTOMER";
  const customerId = user?.customer_id;

  const customerLinks = [
    { to: "/",                            label: "Home"       },
    { to: `/dashboard/${customerId}`,     label: "Dashboard"  },
    { to: "/stocks",                      label: "Markets"    },
    { to: "/banking",                     label: "Banking"    },
    { to: "/trading",                     label: "Trading"    },
    { to: "/portfolio",                   label: "Portfolio"  },
    { to: "/watchlist",                   label: "Watchlist"  },
    { to: "/db",                          label: "DB Explorer"},
  ];

  const adminLinks = [
    { to: "/admin",   label: "Admin Panel" },
    { to: "/stocks",  label: "Markets"     },
    { to: "/db",      label: "DB Explorer" },
  ];

  const links = user ? (isAdmin ? adminLinks : customerLinks) : [{ to: "/", label: "Home" }];

  async function handleLogout() {
    await logout();
    navigate("/login");
  }

  const roleColors = {
    CUSTOMER: colors.teal,
    ADMIN:    colors.purple,
    OPS:      colors.yellow,
    COMPLIANCE: "#ff9f43",
    RISK:     colors.red,
    TRADE_OPS: colors.green,
  };

  return (
    <nav style={{
      position:       "sticky", top: 0, zIndex: 100,
      background:     "rgba(13,13,26,.92)",
      backdropFilter: "blur(20px)",
      borderBottom:   `1px solid ${colors.border}`,
      display:        "flex", alignItems: "center",
      padding:        "0 24px", height: "64px", gap: "24px",
    }}>
      {/* Logo */}
      <Link to="/" style={{ textDecoration: "none", display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <div style={{
          width: 34, height: 34, borderRadius: 9,
          background: `linear-gradient(135deg, ${colors.purpleDk}, ${colors.teal})`,
          display: "flex", alignItems: "center", justifyContent: "center",
          fontWeight: 900, fontSize: 14, color: "#fff",
        }}>TV</div>
        <span style={{ fontWeight: 800, fontSize: 17, color: "#fff" }}>TradeVault</span>
      </Link>

      {/* Nav links */}
      <div style={{ display: "flex", gap: 2, flex: 1, overflowX: "auto" }}>
        {links.map(({ to, label }) => {
          const active = to === "/" ? pathname === "/" : pathname.startsWith(to.split("/:")[0]);
          return (
            <Link key={to + label} to={to} style={{
              textDecoration: "none",
              padding:        "6px 12px",
              borderRadius:   "8px",
              fontSize:       "13.5px",
              fontWeight:     active ? 600 : 400,
              color:          active ? "#fff" : colors.textMute,
              background:     active ? "rgba(123,108,246,.2)" : "transparent",
              transition:     "all .2s",
              whiteSpace:     "nowrap",
            }}>{label}</Link>
          );
        })}
      </div>

      {/* Right side: user info or login */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
        {user ? (
          <>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 13, color: "#fff", fontWeight: 600 }}>{user.name}</div>
              <div style={{ fontSize: 11, color: roleColors[user.role] || colors.muted, fontWeight: 600 }}>
                {user.role}
                {user.kyc_status && (
                  <span style={{
                    marginLeft: 6, fontSize: 10,
                    color: user.kyc_status === "VERIFIED" ? colors.green : user.kyc_status === "REJECTED" ? colors.red : colors.yellow,
                  }}>● {user.kyc_status}</span>
                )}
              </div>
            </div>
            <button onClick={handleLogout} style={{
              padding:      "5px 14px",
              background:   "rgba(240,98,98,.12)",
              color:        colors.red,
              border:       `1px solid ${colors.red}44`,
              borderRadius: "8px",
              fontSize:     "13px",
              cursor:       "pointer",
              fontWeight:   600,
            }}>Logout</button>
          </>
        ) : (
          <Link to="/login" style={{
            padding:      "6px 16px",
            background:   `linear-gradient(135deg, ${colors.purpleDk}, ${colors.purple})`,
            color:        "#fff",
            borderRadius: "8px",
            textDecoration: "none",
            fontSize:     "13.5px",
            fontWeight:   600,
          }}>Sign In</Link>
        )}
      </div>
    </nav>
  );
}
