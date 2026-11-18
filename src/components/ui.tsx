import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { cx } from "../lib/util";

// ------------------------------------------------------------------ icons

const paths: Record<string, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  dots: (
    <g fill="currentColor" stroke="none">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </g>
  ),
  upload: <path d="M12 16V4m0 0l-4.5 4.5M12 4l4.5 4.5M4 16v2.5A1.5 1.5 0 005.5 20h13a1.5 1.5 0 001.5-1.5V16" />,
  download: <path d="M12 4v12m0 0l-4.5-4.5M12 16l4.5-4.5M4 16v2.5A1.5 1.5 0 005.5 20h13a1.5 1.5 0 001.5-1.5V16" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 008.5 21h7a1.5 1.5 0 001.5-1.5L18 7M9 7V4.5A.5.5 0 019.5 4h5a.5.5 0 01.5.5V7" />,
  copy: <path d="M9 9h10v11H9zM5 15V4h10" />,
  repeat: <path d="M4 12a8 8 0 0113.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 01-13.7 5.6L4 15M4 20v-5h5" />,
  next: <path d="M5 5l9 7-9 7zM18 5v14" />,
  back: <path d="M15 5l-7 7 7 7" />,
  chevron: <path d="M9 6l6 6-6 6" />,
  flip: <path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" />,
  bulb: <path d="M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0012 3z" />,
  search: <path d="M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4" />,
  user: <path d="M12 12a4 4 0 100-8 4 4 0 000 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5" />,
  logout: <path d="M15 4h3.5A1.5 1.5 0 0120 5.5v13a1.5 1.5 0 01-1.5 1.5H15M10 16l4-4-4-4M14 12H4" />,
  shuffle: <path d="M4 7h3.5c2 0 3.2 1 4.3 2.7l2.4 4.6c1 1.7 2.3 2.7 4.3 2.7H20M4 17h3.5c1.4 0 2.4-.5 3.2-1.4M14.3 8.4c.8-.9 1.8-1.4 3.2-1.4H20M17 4l3 3-3 3M17 14l3 3-3 3" />,
  target: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12h.01" />,
  book: <path d="M5 4.5A1.5 1.5 0 016.5 3H19v15H6.5A1.5 1.5 0 005 19.5v-15zM5 19.5A1.5 1.5 0 006.5 21H19M9 7h6" />,
  folder: <path d="M3.5 6.5A1.5 1.5 0 015 5h4l2 2h8a1.5 1.5 0 011.5 1.5v9A1.5 1.5 0 0119 19H5a1.5 1.5 0 01-1.5-1.5v-11z" />,
  volume: <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11" />,
  mute: <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5" />,
  alert: <path d="M12 8v5M12 16.5h.01M10.3 4.3L2.6 18a2 2 0 001.7 3h15.4a2 2 0 001.7-3L13.7 4.3a2 2 0 00-3.4 0z" />,
  info: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5M12 8h.01" />,
  reset: <path d="M4 12a8 8 0 108-8 8.5 8.5 0 00-6 2.5L4 8.5M4 4v4.5h4.5" />,
  file: <path d="M14 3H7a1.5 1.5 0 00-1.5 1.5v15A1.5 1.5 0 007 21h10a1.5 1.5 0 001.5-1.5V7.5zM14 3v4.5h4.5" />,
};

export function Icon({ name, className = "h-4 w-4" }: { name: keyof typeof paths | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      {paths[name]}
    </svg>
  );
}

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2.5", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#182031" />
        <path d="M11 25h10l-1.2-3.2c2-1.6 2.7-3.6 2.2-6.3l-3.4-.4 2.6-2.4c-.8-2.6-3-4.2-5.7-4.2l-1.2 2.3-1.1-1.4c-1.3 1-2 2.5-2 4.2 0 1.8.9 2.9 2.4 3.4-1.6.4-2.6 1.7-2.6 3.4 0 1 .3 1.8.9 2.4z" fill="#5fd394" />
      </svg>
      <span className="font-display text-xl font-semibold tracking-tight text-mist-100">Repertory</span>
    </span>
  );
}

// ---------------------------------------------------------------- buttons

type Variant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
const variants: Record<Variant, string> = {
  primary: "bg-good text-ink-950 hover:bg-good-bright font-semibold shadow-[0_6px_20px_-8px_rgba(63,182,122,.7)]",
  secondary: "bg-ink-700 text-mist-100 hover:bg-ink-600 border border-white/5",
  subtle: "bg-white/[0.04] text-mist-200 hover:bg-white/[0.08] hover:text-mist-100 border border-white/5",
  ghost: "text-mist-300 hover:text-mist-100 hover:bg-white/5",
  danger: "bg-bad/90 text-white hover:bg-bad font-semibold",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg"; loading?: boolean; icon?: string }) {
  const sizes = { sm: "h-8 px-3 text-sm gap-1.5", md: "h-10 px-4 text-sm gap-2", lg: "h-12 px-6 text-base gap-2" };
  return (
    <button
      className={cx(
        "inline-flex select-none items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-good/60 disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        className
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Spinner className="h-4 w-4" /> : icon ? <Icon name={icon} className={size === "lg" ? "h-5 w-5" : "h-4 w-4"} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-9 w-9 items-center justify-center rounded-lg text-mist-300 transition-colors hover:bg-white/5 hover:text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-good/60 disabled:opacity-40",
        className
      )}
      {...rest}
    >
      <Icon name={icon} className="h-[18px] w-[18px]" />
    </button>
  );
}

// ------------------------------------------------------------------ forms

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-mist-200">{label}</span>
      {children}
      {error ? <span className="mt-1.5 block text-xs text-bad">{error}</span> : hint ? <span className="mt-1.5 block text-xs text-mist-400">{hint}</span> : null}
    </label>
  );
}

const inputCls =
  "w-full rounded-lg border border-white/10 bg-ink-900 px-3.5 text-sm text-mist-100 placeholder:text-mist-400/70 transition focus:border-good/60 focus:outline-none focus:ring-2 focus:ring-good/20";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, "h-10", props.className)} />;
}
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(inputCls, "py-3 font-mono text-[13px] leading-relaxed", props.className)} />;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  className?: string;
}) {
  return (
    <div className={cx("inline-flex rounded-lg border border-white/5 bg-ink-900 p-1", className)} role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition-colors",
            value === o.value ? "bg-ink-700 text-mist-100 shadow" : "text-mist-300 hover:text-mist-100"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex w-full items-start gap-3 text-left">
      <span className={cx("mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors", checked ? "bg-good" : "bg-ink-600")}>
        <span className={cx("h-4 w-4 rounded-full bg-white shadow transition-transform", checked && "translate-x-4")} />
      </span>
      <span>
        <span className="block text-sm text-mist-100">{label}</span>
        {description && <span className="block text-xs text-mist-400">{description}</span>}
      </span>
    </button>
  );
}

// --------------------------------------------------------------- feedback

export function Spinner({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg className={cx("animate-spin", className)} viewBox="0 0 24 24" fill="none" aria-label="Loading">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" />
      <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function FullPageSpinner({ label }: { label?: string }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-mist-300">
      <Spinner className="h-7 w-7 text-good" />
      {label && <p className="text-sm">{label}</p>}
    </div>
  );
}

export function ProgressBar({ value, className, tone = "good" }: { value: number; className?: string; tone?: "good" | "gold" }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cx("h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]", className)} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx("h-full rounded-full transition-[width] duration-500", tone === "good" ? "bg-good" : "bg-gold")} style={{ width: `${v}%` }} />
    </div>
  );
}

export function ProgressRing({ value, size = 56 }: { value: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,.07)" strokeWidth="5" fill="none" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke="#3fb67a"
        strokeWidth="5"
        fill="none"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0, Math.min(100, value)) / 100)}
        className="transition-[stroke-dashoffset] duration-700"
      />
    </svg>
  );
}

export function Alert({ tone = "error", title, children }: { tone?: "error" | "warn" | "info" | "success"; title?: string; children?: ReactNode }) {
  const tones = {
    error: "border-bad/30 bg-bad-soft/60 text-red-100",
    warn: "border-gold/30 bg-gold-soft/50 text-amber-100",
    info: "border-sky-400/20 bg-sky-900/20 text-sky-100",
    success: "border-good/30 bg-good-soft/60 text-emerald-100",
  };
  const icon = { error: "alert", warn: "alert", info: "info", success: "check" }[tone];
  return (
    <div className={cx("flex gap-3 rounded-lg border px-4 py-3 text-sm", tones[tone])} role={tone === "error" ? "alert" : "status"}>
      <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx(title && "mt-1", "opacity-90")}>{children}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ icon = "book", title, children, action }: { icon?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-white/10 bg-ink-900/50 px-6 py-14 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-ink-800 text-good">
        <Icon name={icon} className="h-7 w-7" />
      </div>
      <h3 className="font-display text-xl text-mist-100">{title}</h3>
      {children && <p className="mt-2 max-w-md text-sm text-mist-300">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-2xl border border-white/[0.06] bg-ink-850 shadow-card", className)}>{children}</div>;
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "good" | "bad" | "gold" }) {
  return (
    <div className="rounded-xl border border-white/[0.05] bg-ink-900/60 px-4 py-3">
      <p className="text-xs uppercase tracking-wider text-mist-400">{label}</p>
      <p className={cx("mt-1 text-2xl font-semibold tabular-nums", tone === "good" ? "text-good-bright" : tone === "bad" ? "text-bad" : tone === "gold" ? "text-gold" : "text-mist-100")}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-mist-400">{sub}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ modal

export function Modal({ open, onClose, title, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; size?: "md" | "lg" }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx("w-full animate-pop rounded-t-2xl border border-white/10 bg-ink-850 shadow-2xl sm:rounded-2xl", size === "lg" ? "sm:max-w-2xl" : "sm:max-w-md")}
      >
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h2 className="font-display text-lg text-mist-100">{title}</h2>
          <IconButton icon="x" label="Close" onClick={onClose} />
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-white/5 px-5 py-4">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "Confirm",
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (open) {
      setErr("");
      setBusy(false);
    }
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr("");
              try {
                await onConfirm();
                onClose();
              } catch (e) {
                setErr((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-mist-200">
        {body}
        {err && <Alert>{err}</Alert>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------- menu

export function Menu({ trigger, items, align = "right" }: { trigger: (open: () => void) => ReactNode; items: ({ label: string; icon?: string; onClick: () => void; danger?: boolean } | null)[]; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      {trigger(() => setOpen((o) => !o))}
      {open && (
        <div role="menu" className={cx("absolute z-30 mt-1 min-w-[190px] animate-pop overflow-hidden rounded-xl border border-white/10 bg-ink-800 py-1 shadow-2xl", align === "right" ? "right-0" : "left-0")}>
          {items.filter(Boolean).map((it) => (
            <button
              key={it!.label}
              role="menuitem"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                it!.onClick();
              }}
              className={cx("flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm transition-colors hover:bg-white/5", it!.danger ? "text-bad" : "text-mist-200 hover:text-mist-100")}
            >
              {it!.icon && <Icon name={it!.icon} />}
              {it!.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ toast

type Toast = { id: number; text: string; tone: "success" | "error" | "info" };
const ToastCtx = createContext<(text: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast["tone"] = "success") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              "pointer-events-auto flex animate-pop items-center gap-2 rounded-full border px-4 py-2 text-sm shadow-xl",
              t.tone === "success" && "border-good/30 bg-ink-800 text-mist-100",
              t.tone === "error" && "border-bad/40 bg-ink-800 text-red-100",
              t.tone === "info" && "border-white/10 bg-ink-800 text-mist-100"
            )}
          >
            <Icon name={t.tone === "error" ? "alert" : t.tone === "success" ? "check" : "info"} className={cx("h-4 w-4", t.tone === "success" ? "text-good" : t.tone === "error" ? "text-bad" : "text-mist-300")} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function ColorBadge({ color }: { color: "white" | "black" | "both" }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-xs text-mist-200">
      <span
        className={cx(
          "h-2.5 w-2.5 rounded-full border border-white/40",
          color === "white" ? "bg-white" : color === "black" ? "bg-black" : "bg-[linear-gradient(90deg,#fff_50%,#000_50%)]"
        )}
      />
      {color === "white" ? "White" : color === "black" ? "Black" : "Both sides"}
    </span>
  );
}
