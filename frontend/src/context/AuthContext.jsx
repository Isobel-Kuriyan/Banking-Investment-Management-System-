import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { loginUser, logoutUser, getMe } from "../api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null);
  const [token, setToken]     = useState(() => sessionStorage.getItem("tv_token") || null);
  const [loading, setLoading] = useState(true);

  // On mount — re-hydrate session from stored token
  useEffect(() => {
    if (!token) { setLoading(false); return; }
    getMe(token)
      .then(data => setUser(data))
      .catch(() => {
        sessionStorage.removeItem("tv_token");
        setToken(null);
      })
      .finally(() => setLoading(false));
  }, []);  // eslint-disable-line

  const login = useCallback(async (email, password, role = "CUSTOMER") => {
    const data = await loginUser(email, password, role);
    sessionStorage.setItem("tv_token", data.token);
    setToken(data.token);
    setUser(data);
    return data;
  }, []);

  const logout = useCallback(async () => {
    if (token) {
      try { await logoutUser(token); } catch (_) {}
    }
    sessionStorage.removeItem("tv_token");
    setToken(null);
    setUser(null);
  }, [token]);

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
