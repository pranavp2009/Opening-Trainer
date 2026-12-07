import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Alert, Button, Field, Input, Logo } from "../components/ui";
import { safeNext } from "../lib/redirect";
import { showRecoveryCode } from "../components/RecoveryCode";
import { api, type User } from "../lib/api";

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <Link to="/" className="mb-10" aria-label="Home">
        <Logo />
      </Link>
      <div className="w-full max-w-sm rounded-2xl border border-white/[0.07] bg-ink-850 p-7 shadow-card">
        <h1 className="font-display text-2xl font-semibold text-mist-100">{title}</h1>
        <p className="mt-1 text-sm text-mist-300">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
      <p className="mt-6 text-sm text-mist-300">{footer}</p>
    </div>
  );
}


export function LoginPage() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !password) return setError("Enter your email and password.");
    setBusy(true);
    try {
      await login(email.trim(), password);
      nav(safeNext(params.get("next"), window.location.origin), { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to continue training your repertoire."
      footer={
        <>
          New here?{" "}
          <Link to="/signup" className="font-medium text-good-bright hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Email">
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Log in
        </Button>
        <p className="text-center text-sm">
          <Link to="/forgot-password" className="text-mist-300 hover:text-good-bright">
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function SignupPage() {
  const { signup } = useAuth();
  const nav = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    const fe: Record<string, string> = {};
    if (!name.trim()) fe.name = "Tell us what to call you.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) fe.email = "Enter a valid email address.";
    if (password.length < 8) fe.password = "Use at least 8 characters.";
    setFieldErr(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      const code = await signup(name.trim(), email.trim(), password);
      showRecoveryCode(code);
      nav("/dashboard", { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Save your studies and track progress on every device."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-good-bright hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Name" error={fieldErr.name}>
          <Input autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} placeholder="Magnus" autoFocus maxLength={60} />
        </Field>
        <Field label="Email" error={fieldErr.email}>
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </Field>
        <Field label="Password" error={fieldErr.password} hint="At least 8 characters.">
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const nav = useNavigate();
  const { setUser } = useAuth();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !code.trim()) return setError("Enter your email and recovery code.");
    if (password.length < 8) return setError("The new password must be at least 8 characters.");
    setBusy(true);
    try {
      const r = await api.post<{ user: User; recoveryCode: string }>("/api/auth/reset", { email: email.trim(), recoveryCode: code, newPassword: password });
      setUser(r.user);
      showRecoveryCode(r.recoveryCode);
      nav("/dashboard", { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Use the recovery code you saved when you created your account."
      footer={
        <>
          Remembered it?{" "}
          <Link to="/login" className="font-medium text-good-bright hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Email">
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
        </Field>
        <Field label="Recovery code" hint="Looks like ABCD-EFGH-JKLM-NPQR.">
          <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} className="font-mono uppercase" />
        </Field>
        <Field label="New password" hint="At least 8 characters. You'll be signed out everywhere else.">
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Set new password
        </Button>
        <p className="text-xs text-mist-400">
          Lost your recovery code too? Ask whoever runs this site to reset your password with <code>npm run reset-password</code>.
        </p>
      </form>
    </AuthShell>
  );
}
