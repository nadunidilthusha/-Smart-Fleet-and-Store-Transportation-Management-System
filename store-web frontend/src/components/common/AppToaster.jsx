import toast, { Toaster, resolveValue } from "react-hot-toast";
import { AlertCircle, AlertTriangle, Check, Info, Loader2, X } from "lucide-react";

const VARIANTS = {
  success: {
    accent: "#0d9488",
    text: "#0f766e",
    Icon: Check,
  },
  error: {
    accent: "#dc2626",
    text: "#b91c1c",
    Icon: AlertCircle,
  },
  warning: {
    accent: "#d97706",
    text: "#b45309",
    Icon: AlertTriangle,
  },
  info: {
    accent: "#2563eb",
    text: "#1d4ed8",
    Icon: Info,
  },
  loading: {
    accent: "#64748b",
    text: "#334155",
    Icon: Loader2,
  },
};

function resolveVariant(t) {
  if (t?.data?.variant && VARIANTS[t.data.variant]) return t.data.variant;
  if (t?.type === "success") return "success";
  if (t?.type === "error") return "error";
  if (t?.type === "loading") return "loading";
  return "info";
}

function ToastCard({ t }) {
  const variant = resolveVariant(t);
  const { accent, text, Icon } = VARIANTS[variant];
  const message = resolveValue(t.message, t);
  const spinning = variant === "loading";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-auto flex w-[min(420px,calc(100vw-2rem))] items-center gap-3 overflow-hidden rounded-xl bg-white py-3.5 pr-3 pl-0 shadow-[0_8px_24px_rgba(15,23,42,0.10)] transition-all duration-200 ${
        t.visible ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0"
      }`}
      style={{ borderLeft: `5px solid ${accent}` }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3 pl-3.5">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white"
          style={{ backgroundColor: accent }}
          aria-hidden="true"
        >
          <Icon size={16} strokeWidth={2.4} className={spinning ? "animate-spin" : undefined} />
        </span>
        <p className="min-w-0 flex-1 text-[14px] font-medium leading-snug" style={{ color: text }}>
          {message}
        </p>
      </div>
      {variant !== "loading" && (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={() => toast.dismiss(t.id)}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
        >
          <X size={16} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}

export default function AppToaster() {
  return (
    <Toaster
      position="top-right"
      reverseOrder={false}
      gutter={12}
      containerStyle={{ top: 72, right: 16, zIndex: 9999 }}
      toastOptions={{
        duration: 4000,
        success: { duration: 3500 },
        error: { duration: 5000 },
      }}
    >
      {(t) => <ToastCard t={t} />}
    </Toaster>
  );
}
