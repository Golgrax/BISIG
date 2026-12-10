import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

type ToastVariant = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  message: string;
  variant: ToastVariant;
  duration: number;
}

interface ToastAPI {
  toast: (message: string, variant?: ToastVariant, duration?: number) => void;
  success: (message: string, duration?: number) => void;
  error: (message: string, duration?: number) => void;
  info: (message: string, duration?: number) => void;
}

const ToastContext = createContext<ToastAPI | null>(null);

const ToastPill: React.FC<{ item: ToastItem; onDismiss: () => void }> = ({ item, onDismiss }) => {
  const [paused, setPaused] = useState(false);
  const left = useRef(item.duration);

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = window.setTimeout(onDismiss, left.current);
    return () => {
      window.clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [paused, onDismiss]);

  return (
    <div
      role={item.variant === 'error' ? 'alert' : 'status'}
      className="kw-toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className={`kw-toast__dot is-${item.variant}`} aria-hidden="true" />
      <span className="kw-toast__msg">{item.message}</span>
      <button type="button" className="kw-toast__close" onClick={onDismiss} aria-label="Dismiss notification">
        <X size={14} />
      </button>
      <span className="kw-toast__bar" aria-hidden="true">
        <span
          className={`kw-toast__fill is-${item.variant}`}
          style={{ animationDuration: `${item.duration}ms`, animationPlayState: paused ? 'paused' : 'running' }}
        />
      </span>
    </div>
  );
};

/** Non-blocking toast provider patterned after Kawayan AI's DynamicIslandAlert. */
export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((cur) => cur.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((message: string, variant: ToastVariant = 'info', duration?: number) => {
    const id = ++seq.current;
    const ms = duration ?? (variant === 'error' ? 4500 : 3200);
    setItems((cur) => [...cur.filter((t) => t.message !== message).slice(-2), { id, message, variant, duration: ms }]);
  }, []);

  const api: ToastAPI = {
    toast: push,
    success: (m, d) => push(m, 'success', d),
    error: (m, d) => push(m, 'error', d),
    info: (m, d) => push(m, 'info', d),
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="kw-toasts" role="region" aria-label="Notifications">
        {items.map((item) => (
          <ToastPill key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = (): ToastAPI => {
  const ctx = useContext(ToastContext);
  if (ctx) return ctx;
  const noop = () => {};
  return { toast: noop, success: noop, error: noop, info: noop };
};
