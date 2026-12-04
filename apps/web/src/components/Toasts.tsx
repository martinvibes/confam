"use client";

import { CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type ToastTone = "success" | "error" | "info";

interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  body?: string;
  leaving?: boolean;
}

type Notify = (tone: ToastTone, title: string, body?: string) => void;

const ToastContext = createContext<Notify>(() => {});

/** Reports the result of something the visitor just did. */
export const useToast = () => useContext(ToastContext);

const LIFETIME_MS = 5_500;
const EXIT_MS = 220;
const ICONS = { success: CircleCheck, error: TriangleAlert, info: Info } as const;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((list) => list.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)));
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), EXIT_MS);
  }, []);

  const notify = useCallback<Notify>(
    (tone, title, body) => {
      const id = nextId.current++;
      // Keep the three most recent so a busy moment never stacks up the screen.
      setToasts((list) => [...list.slice(-2), { id, tone, title, body }]);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), LIFETIME_MS),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, []);

  const value = useMemo(() => notify, [notify]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => {
          const Icon = ICONS[toast.tone];
          return (
            <div
              key={toast.id}
              className="toast"
              data-tone={toast.tone}
              data-leaving={toast.leaving ? "true" : undefined}
              role={toast.tone === "error" ? "alert" : "status"}
            >
              <Icon size={20} aria-hidden="true" />
              <div>
                <b>{toast.title}</b>
                {toast.body ? <p>{toast.body}</p> : null}
              </div>
              <button type="button" onClick={() => dismiss(toast.id)} aria-label="Dismiss">
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
