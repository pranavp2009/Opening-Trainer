import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { api, type User } from "./api";
import { FullPageSpinner } from "../components/ui";

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (displayName: string, email: string, password: string) => Promise<string>;
  logout: () => Promise<void>;
  setUser: (u: User) => void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    // Retry on network/server errors so a brief outage doesn't look like a logout.
    const check = async (attempt = 0): Promise<void> => {
      try {
        const r = await api.get<{ user: User | null }>("/api/auth/me");
        if (!cancelled) setUser(r.user);
      } catch (e) {
        const status = (e as { status?: number }).status ?? 0;
        if ((status === 0 || status >= 500) && attempt < 4 && !cancelled) {
          await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
          return check(attempt + 1);
        }
        if (!cancelled) setUser(null);
      }
    };
    check().finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.post<{ user: User }>("/api/auth/login", { email, password });
    setUser(r.user);
  }, []);
  const signup = useCallback(async (displayName: string, email: string, password: string) => {
    const r = await api.post<{ user: User; recoveryCode: string }>("/api/auth/signup", { displayName, email, password });
    setUser(r.user);
    return r.recoveryCode;
  }, []);
  const logout = useCallback(async () => {
    await api.post("/api/auth/logout").catch(() => {});
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, loading, login, signup, logout, setUser }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside provider");
  return c;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageSpinner />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

export function RedirectIfAuthed({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}
