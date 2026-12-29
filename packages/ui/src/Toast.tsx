import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
}

type Show = (text: string, tone?: Toast["tone"]) => void;

const ToastContext = createContext<Show | null>(null);

/** Shows short messages in the corner of the window. Errors stay until dismissed. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.filter((toast) => toast.id !== id));
  }, []);
  const show = useCallback<Show>((text, tone = "info") => {
    const id = nextId.current++;
    // A repeated message replaces the one on screen.
    setToasts((all) => [...all.filter((toast) => toast.text !== text), { id, text, tone }]);
  }, []);

  const region = useRef<HTMLDivElement>(null);
  // Showing the popover again lifts it above a dialog that opened in the meantime.
  useEffect(() => {
    region.current?.hidePopover?.();
    region.current?.showPopover?.();
  }, [toasts]);

  return (
    <ToastContext value={show}>
      {children}
      <div ref={region} popover="manual" className="w-toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  useEffect(() => {
    if (toast.tone === "error") return;
    const timer = setTimeout(() => onDismiss(toast.id), 4000);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);
  return (
    <div className={`w-toast w-toast-${toast.tone}`}>
      <span>{toast.text}</span>
      <button type="button" onClick={() => onDismiss(toast.id)}>
        Dismiss
      </button>
    </div>
  );
}

export function useToast(): Show {
  const show = useContext(ToastContext);
  if (!show) throw new Error("useToast needs a ToastProvider above it");
  return show;
}
