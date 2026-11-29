import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useAppStore();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2 max-w-lg w-[calc(100vw-2rem)] sm:w-auto pointer-events-none">
      {toasts.map((toast) => {
        const iconMap = {
          success: <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />,
          info: <Info className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />,
          warning: <AlertCircle className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0 mt-0.5" />,
          error: <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />,
        };
        const borderMap = {
          success: 'border-neutral-200 dark:border-zinc-800',
          info: 'border-neutral-200 dark:border-zinc-800',
          warning: 'border-amber-300 dark:border-amber-500/40',
          error: 'border-red-300 dark:border-red-500/40',
        };
        return (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start justify-between gap-3 w-full sm:min-w-[320px] max-w-lg rounded-lg border ${borderMap[toast.type]} bg-white dark:bg-[#0A0A0C] px-4 py-3 text-sm text-neutral-900 dark:text-neutral-100 shadow-lg`}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {iconMap[toast.type]}
              <span className="font-medium break-words whitespace-normal leading-relaxed">
                {toast.title}
              </span>
            </div>
            <button
              onClick={() => dismissToast(toast.id)}
              className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 p-0.5 rounded shrink-0 mt-0.5"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
