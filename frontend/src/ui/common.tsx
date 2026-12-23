import { useEffect, useId, useRef, useState, type ReactNode } from "react";

const base = import.meta.env.BASE_URL;
export const paperArt = (name: string) => base + "paper/" + name + ".webp";
export const artwork = (name: string) => base + "art/" + name + ".webp";

export function Heading({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="feature-heading">
    <div><h1 id="title">{title}</h1>{description && <p>{description}</p>}</div>{children}
  </header>;
}

export function Dialog({ title, children, close, busy = false }: {
  title: string; children: ReactNode; close: () => void; busy?: boolean;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ui-dialog" aria-labelledby={id} onCancel={(event) => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <div className="panel-heading"><h2 id={id}>{title}</h2>
      <button type="button" className="round-button" aria-label="关闭" disabled={busy} onClick={close}>×</button>
    </div>
    {children}
  </dialog>;
}

export function Notice({ error = false, children }: { error?: boolean; children: ReactNode }) {
  return <p className={error ? "ui-notice error" : "ui-notice"} role={error ? "alert" : "status"}>{children}</p>;
}

export function MoodPicker({ moods, value, onChange }: {
  moods: readonly (readonly [string, string])[]; value: string; onChange: (label: string) => void;
}) {
  return <div className="mood-options" role="group" aria-label="选择心情">
    {moods.map(([icon, label]) => <button type="button" key={label} aria-pressed={label === value} onClick={() => onChange(label)}>
      <span aria-hidden="true">{icon}</span>{label}
    </button>)}
  </div>;
}

export function useDraft<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = sessionStorage.getItem("egghero:" + key);
      return saved === null ? initial : JSON.parse(saved) as T;
    } catch { return initial; }
  });
  useEffect(() => {
    try {
      const storageKey = "egghero:" + key;
      const serialized = JSON.stringify(value);
      if (serialized === JSON.stringify(initial)) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, serialized);
    } catch { /* The draft stays available in this view if browser storage is disabled. */ }
  }, [initial, key, value]);
  return [value, setValue] as const;
}

export function usePreference(key: string, initial: boolean) {
  const storageKey = "egghero:" + key;
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey) ?? sessionStorage.getItem(storageKey);
      return saved === null ? initial : saved === "true";
    } catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, String(value)); } catch { /* Keep the in-memory choice. */ }
  }, [storageKey, value]);
  return [value, setValue] as const;
}

export function quietReplies() {
  return !!document.querySelector(".app-shell.reduce-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function savedTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
