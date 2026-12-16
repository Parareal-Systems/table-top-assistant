import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast, toasts, useSignal } from "../lib/store.ts";
import { errorText } from "../lib/api.ts";

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  // on the page itself: inside the top bar it would lie under what covers the table
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true">
        <div className="modal-head"><h2 className="grow">{title}</h2><button className="ghost icon" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`field ${className ?? ""}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Tabs<T extends string>({ tabs, value, onChange, compact }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (k: T) => void; compact?: boolean }) {
  return (
    <div className={`tabs${compact ? " compact" : ""}`} role="tablist">
      {tabs.map((t) => <button key={t.key} role="tab" aria-selected={value === t.key} className={value === t.key ? "active" : ""} onClick={() => onChange(t.key)}>{t.label}</button>)}
    </div>
  );
}

export function Seg<T extends string>({ options, value, onChange }: { options: { key: T; label: ReactNode }[]; value: T; onChange: (k: T) => void }) {
  return <div className="seg">{options.map((o) => <button key={o.key} className={value === o.key ? "active" : ""} onClick={() => onChange(o.key)} type="button">{o.label}</button>)}</div>;
}

/** A button for async work: shows a spinner and reports failures as toasts. */
export function Busy({ onClick, children, className, disabled, title }: { onClick: () => Promise<unknown>; children: ReactNode; className?: string; disabled?: boolean; title?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className={className} disabled={disabled || busy} title={title} onClick={async () => {
      setBusy(true);
      try { await onClick(); } catch (e) { toast(errorText(e), "error", 7000); } finally { setBusy(false); }
    }}>{busy && <span className="spinner" />}{children}</button>
  );
}

export function Toasts() {
  const list = useSignal(toasts);
  return <div className="toasts" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.level}`}>{t.text}</div>)}</div>;
}

export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div>; }

export function Loading({ what }: { what?: string }) {
  return <div className="muted" style={{ padding: 24 }}><span className="spinner" /> Loading{what ? ` ${what}` : ""}…</div>;
}

export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return <div className="card" style={{ borderColor: "var(--danger)" }}><b>Something went wrong.</b> <span className="muted">{error}</span>{retry && <> <button className="small" onClick={retry}>Try again</button></>}</div>;
}

/** Comma-separated list input. */
export function ListInput({ value, onChange, placeholder }: { value: string[] | undefined; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState((value ?? []).join(", "));
  useEffect(() => { setText((value ?? []).join(", ")); }, [(value ?? []).join("\u0000")]);
  return <input value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => onChange(text.split(",").map((s) => s.trim()).filter(Boolean))} />;
}

/** Picks several ids from a list, shown as chips. */
export function MultiPick({ options, value, onChange, placeholder }: { options: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const left = options.filter((o) => !value.includes(o.id));
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 6 }}>
        {value.map((id) => <span key={id} className="chip">{options.find((o) => o.id === id)?.label ?? id}<button onClick={() => onChange(value.filter((v) => v !== id))} aria-label="Remove">✕</button></span>)}
        {!value.length && <span className="muted small">{placeholder ?? "None"}</span>}
      </div>
      {left.length > 0 && (
        <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">Add…</option>
          {left.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )}
    </div>
  );
}

export function Avatar({ name, src, size = 40 }: { name: string; src?: string; size?: number }) {
  return <div className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>{src ? <img src={src} alt="" /> : initials(name)}</div>;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
}

export function Dot({ tone }: { tone: "good" | "warn" | "bad" | "off" }) { return <span className={`dot ${tone === "off" ? "" : tone}`} />; }

/** A section that folds. `open` is only where it starts: typing in it never closes it. */
export function Fold({ title, open, className, children }: { title: ReactNode; open?: boolean; className?: string; children: ReactNode }) {
  const [now, setNow] = useState(!!open);
  return <details className={className} open={now} onToggle={(e) => setNow(e.currentTarget.open)}><summary>{title}</summary>{now && children}</details>;
}
