import { createContext, useCallback, useContext, useRef, useState } from "react";
import { X } from "lucide-react";

export type ToastTone = "info" | "success" | "error";

export interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  notify: (tone: ToastTone, message: string) => void;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue>({
  notify: () => undefined,
  dismiss: () => undefined,
});

const TOAST_TTL_MS = 5000;

export const ToastProvider = ({ children }: { children: React.ReactNode }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (tone: ToastTone, message: string) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { id, tone, message }]);
      window.setTimeout(() => {
        dismiss(id);
      }, TOAST_TTL_MS);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ notify, dismiss }}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex max-w-md flex-col gap-2"
        >
          {toasts.map((toast) => {
            const style = {
              info: "border bg-popover text-popover-foreground",
              success:
                "border-green-500/40 bg-green-50 text-green-900 dark:bg-green-950/90 dark:text-green-100",
              error:
                "border-destructive/50 bg-red-50 text-red-900 dark:bg-red-950/95 dark:text-red-100",
            }[toast.tone];
            return (
              <div
                key={toast.id}
                role={toast.tone === "error" ? "alert" : "status"}
                className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs shadow-lg ${style}`}
              >
                <span className="flex-1 leading-relaxed">{toast.message}</span>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => {
                    dismiss(toast.id);
                  }}
                  className="rounded p-0.5 opacity-70 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useToast = () => useContext(ToastContext);
