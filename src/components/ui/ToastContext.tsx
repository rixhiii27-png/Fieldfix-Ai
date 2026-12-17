import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';

export type ToastTone = 'success' | 'warning' | 'critical' | 'info';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_META: Record<
  ToastTone,
  { border: string; text: string; bg: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  success: {
    border: 'border-[#6B9E78]/55',
    text: 'text-[#6B9E78]',
    bg: 'bg-[#12100E]',
    Icon: CheckCircle2,
  },
  warning: {
    border: 'border-[#C68B45]/55',
    text: 'text-[#C68B45]',
    bg: 'bg-[#12100E]',
    Icon: AlertTriangle,
  },
  critical: {
    border: 'border-[#C84B59]/65',
    text: 'text-[#E07A86]',
    bg: 'bg-[#181412]',
    Icon: ShieldAlert,
  },
  info: {
    border: 'border-[#A9927D]/55',
    text: 'text-[#A9927D]',
    bg: 'bg-[#12100E]',
    Icon: Info,
  },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 4500);
    },
    [dismissToast]
  );

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-5 right-3 sm:right-4 z-[90] flex flex-col gap-2 w-[min(360px,calc(100vw-1.5rem))] pointer-events-none no-print"
      >
        {toasts.map((toast) => {
          const meta = TONE_META[toast.tone];
          const Icon = meta.Icon;
          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto ${meta.bg} border ${meta.border} rounded-2xl p-3.5 shadow-xl shadow-black/65 flex items-start gap-3 transition-transform duration-150 ff-sheet-enter`}
            >
              <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${meta.text}`} />
              <div className="min-w-0 flex-1">
                <p className="font-display text-xs font-semibold text-[#F2F4F3] leading-snug">
                  {toast.title}
                </p>
                {toast.description && (
                  <p className="text-[11px] text-[#A9927D] mt-0.5 leading-relaxed">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="text-[#8A7A68] hover:text-[#F2F4F3] p-1.5 -m-1 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      pushToast: () => {},
      dismissToast: () => {},
    };
  }
  return ctx;
}
