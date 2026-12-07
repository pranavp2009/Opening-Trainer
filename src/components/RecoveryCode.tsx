import { useEffect, useState } from "react";
import { Button, Modal } from "./ui";

// A new recovery code is handed over once (after signup or a reset) and shown in
// a dialog on the next page. Kept in memory only — never stored in the browser.
let pending: string | null = null;
const listeners = new Set<() => void>();

export function showRecoveryCode(code: string) {
  pending = code;
  listeners.forEach((l) => l());
}

export function RecoveryCodeDialog() {
  const [code, setCode] = useState<string | null>(pending);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const on = () => setCode(pending);
    listeners.add(on);
    on();
    return () => {
      listeners.delete(on);
    };
  }, []);
  const close = () => {
    pending = null;
    setCode(null);
    setCopied(false);
  };
  return <RecoveryCodeModal code={code} onClose={close} copied={copied} setCopied={setCopied} />;
}

export function RecoveryCodeModal({ code, onClose, copied, setCopied }: { code: string | null; onClose: () => void; copied: boolean; setCopied: (v: boolean) => void }) {
  return (
    <Modal
      open={!!code}
      onClose={onClose}
      title="Save your recovery code"
      footer={
        <Button variant="primary" onClick={onClose}>
          I've saved it
        </Button>
      }
    >
      <div className="space-y-4 text-sm text-mist-200">
        <p>If you ever forget your password, this code lets you set a new one. It's shown only once — keep it somewhere safe, like a password manager.</p>
        <div className="flex items-center gap-3 rounded-xl border border-gold/30 bg-gold-soft/40 px-4 py-3">
          <code className="flex-1 select-all text-center font-mono text-lg tracking-wider text-gold">{code}</code>
          <Button
            size="sm"
            variant="subtle"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code ?? "");
                setCopied(true);
              } catch {
                /* clipboard blocked: the code is selectable */
              }
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="text-xs text-mist-400">You can replace it any time from your Profile page.</p>
      </div>
    </Modal>
  );
}
