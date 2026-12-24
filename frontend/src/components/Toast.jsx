import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { CheckCircle2, XCircle, Loader2, Info, X } from "lucide-react";

const ToastContext = createContext(null);

const STYLES = {
  success: { box: "border-emerald-200 bg-white", icon: CheckCircle2, iconCls: "text-emerald-600" },
  error: { box: "border-rose-200 bg-white", icon: XCircle, iconCls: "text-rose-600" },
  info: { box: "border-indigo-200 bg-white", icon: Info, iconCls: "text-indigo-600" },
  loading: { box: "border-slate-200 bg-white", icon: Loader2, iconCls: "text-indigo-600 animate-spin" },
};

/**
 * App-wide toast notifications.
 *
 * Usage:
 *   const toast = useToast();
 *   toast.success("Saved");
 *   await toast.track("Creating backup in S3...", () => api.createBackup(name), {
 *     success: (res) => `Backup ${res.backup_id} saved`,
 *   });
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idRef = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (type, message, { duration = 4500, detail } = {}) => {
      const id = ++idRef.current;
      setToasts((list) => [...list.slice(-4), { id, type, message, detail, startedAt: Date.now() }]);
      if (type !== "loading" && duration) {
        setTimeout(() => dismiss(id), duration);
      }
      return id;
    },
    [dismiss]
  );

  const update = useCallback(
    (id, type, message, { duration = 4500, detail } = {}) => {
      setToasts((list) => list.map((t) => (t.id === id ? { ...t, type, message, detail } : t)));
      if (duration) setTimeout(() => dismiss(id), duration);
    },
    [dismiss]
  );

  const track = useCallback(
    async (loadingMessage, fn, { success, error } = {}) => {
      const id = push("loading", loadingMessage, { detail: "Working… cloud calls can take a few seconds." });
      const started = performance.now();
      try {
        const result = await fn();
        const secs = ((performance.now() - started) / 1000).toFixed(1);
        const msg = typeof success === "function" ? success(result) : success || "Done";
        if (msg === null) dismiss(id);
        else update(id, "success", msg, { detail: `Finished in ${secs}s` });
        return result;
      } catch (err) {
        const msg = typeof error === "function" ? error(err) : error || err.message;
        update(id, "error", msg, { duration: 7000 });
        throw err;
      }
    },
    [push, update, dismiss]
  );

  const api = {
    success: (m, o) => push("success", m, o),
    error: (m, o) => push("error", m, { duration: 7000, ...o }),
    info: (m, o) => push("info", m, o),
    track,
    dismiss,
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="fixed z-[60] bottom-4 right-4 left-4 sm:left-auto sm:w-96 flex flex-col gap-2 pointer-events-none"
        aria-live="polite"
      >
        {toasts.map((t) => {
          const s = STYLES[t.type] || STYLES.info;
          const Icon = s.icon;
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border shadow-lg ${s.box}`}
            >
              <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${s.iconCls}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-slate-900 break-words">{t.message}</div>
                {t.detail && <div className="text-xs text-slate-500 mt-0.5">{t.detail}</div>}
                {t.type === "loading" && (
                  <div className="mt-2 h-1 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full w-1/3 bg-indigo-500 rounded-full animate-[toastbar_1.2s_ease-in-out_infinite]" />
                  </div>
                )}
              </div>
              {t.type !== "loading" && (
                <button
                  type="button"
                  onClick={() => dismiss(t.id)}
                  className="text-slate-400 hover:text-slate-700"
                  aria-label="Dismiss notification"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

const NOOP_TOAST = {
  success: () => {},
  error: () => {},
  info: () => {},
  dismiss: () => {},
  track: async (_m, fn) => fn(),
};

export function useToast() {
  return useContext(ToastContext) || NOOP_TOAST;
}
