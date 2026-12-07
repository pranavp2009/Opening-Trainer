import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Icon, Logo, Menu } from "./ui";
import { cx } from "../lib/util";
import { RecoveryCodeDialog } from "./RecoveryCode";

export function TopBar() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const link = ({ isActive }: { isActive: boolean }) =>
    cx("rounded-lg px-3 py-1.5 text-sm transition-colors", isActive ? "bg-white/[0.06] text-mist-100" : "text-mist-300 hover:text-mist-100");
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.05] bg-ink-950/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link to={user ? "/dashboard" : "/"} aria-label="Repertory home">
          <Logo />
        </Link>
        {user && (
          <nav className="ml-4 hidden items-center gap-1 sm:flex">
            <NavLink to="/dashboard" className={link}>
              Studies
            </NavLink>
            <NavLink to="/studies/new" className={link}>
              New study
            </NavLink>
            <NavLink to="/profile" className={link}>
              Profile
            </NavLink>
          </nav>
        )}
        <div className="ml-auto">
          {user ? (
            <Menu
              trigger={(toggle) => (
                <button onClick={toggle} className="flex items-center gap-2 rounded-full border border-white/10 bg-ink-850 py-1 pl-1 pr-3 text-sm text-mist-200 hover:border-white/20" aria-label="Account menu">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-good/20 text-xs font-semibold uppercase text-good-bright">
                    {user.displayName.slice(0, 1)}
                  </span>
                  <span className="hidden max-w-[140px] truncate sm:inline">{user.displayName}</span>
                </button>
              )}
              items={[
                { label: "Studies", icon: "book", onClick: () => nav("/dashboard") },
                { label: "New study", icon: "plus", onClick: () => nav("/studies/new") },
                { label: "Profile", icon: "user", onClick: () => nav("/profile") },
                {
                  label: "Log out",
                  icon: "logout",
                  onClick: async () => {
                    await logout();
                    nav("/");
                  },
                },
              ]}
            />
          ) : (
            <div className="flex items-center gap-2">
              <Link to="/login" className="rounded-lg px-3 py-2 text-sm text-mist-200 hover:text-white">
                Log in
              </Link>
              <Link to="/signup" className="rounded-lg bg-good px-4 py-2 text-sm font-semibold text-ink-950 hover:bg-good-bright">
                Get started
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function AppLayout() {
  return (
    <div className="min-h-screen">
      <TopBar />
      <main className="mx-auto max-w-6xl px-4 pb-24 pt-8 sm:px-6">
        <Outlet />
      </main>
      <RecoveryCodeDialog />
    </div>
  );
}

export function PageHeader({ title, subtitle, back, actions }: { title: React.ReactNode; subtitle?: React.ReactNode; back?: { to: string; label: string }; actions?: React.ReactNode }) {
  return (
    <div className="mb-8">
      {back && (
        <Link to={back.to} className="mb-3 inline-flex items-center gap-1 text-sm text-mist-400 hover:text-mist-100">
          <Icon name="back" className="h-4 w-4" /> {back.label}
        </Link>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-mist-100 sm:text-4xl">{title}</h1>
          {subtitle && <div className="mt-2 text-mist-300">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}
