import toast from "react-hot-toast";

const DEDUPE_MS = 2000;
const recent = new Map();

function dedupe(type, message) {
  const key = `${type}:${message}`;
  const now = Date.now();
  if (recent.has(key) && now - recent.get(key) < DEDUPE_MS) return false;
  recent.set(key, now);
  return true;
}

function extractMessage(error, fallback = "Something went wrong. Please try again.") {
  if (!error) return fallback;
  if (typeof error === "string") return error;
  const data = error?.response?.data;
  if (typeof data?.message === "string" && data.message.trim()) return data.message;
  if (typeof data?.error === "string" && data.error.trim()) return data.error;
  if (typeof error?.message === "string" && error.message.trim() && !error.message.startsWith("Request failed")) {
    return error.message;
  }
  if (!error?.response) return "Network error. Please check your connection.";
  const status = error.response?.status;
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You do not have permission to perform this action.";
  if (status === 404) return "The requested resource was not found.";
  if (status >= 500) return "Server error. Please try again later.";
  return fallback;
}

const blank = {
  style: { background: "transparent", boxShadow: "none", padding: 0, margin: 0 },
  className: "",
  icon: null,
};

export const notify = {
  success(message, options = {}) {
    if (!message || !dedupe("success", message)) return null;
    return toast.success(message, {
      duration: 3500,
      position: "top-right",
      ...blank,
      data: { variant: "success" },
      ...options,
    });
  },

  error(messageOrError, options = {}) {
    const message = extractMessage(messageOrError);
    if (!message || !dedupe("error", message)) return null;
    return toast.error(message, {
      duration: 5000,
      position: "top-right",
      ...blank,
      data: { variant: "error" },
      ...options,
    });
  },

  warning(message, options = {}) {
    if (!message || !dedupe("warning", message)) return null;
    return toast(message, {
      duration: 4500,
      position: "top-right",
      ...blank,
      data: { variant: "warning" },
      ...options,
    });
  },

  info(message, options = {}) {
    if (!message || !dedupe("info", message)) return null;
    return toast(message, {
      duration: 4000,
      position: "top-right",
      ...blank,
      data: { variant: "info" },
      ...options,
    });
  },

  loading(message, options = {}) {
    return toast.loading(message || "Please wait…", {
      position: "top-right",
      ...blank,
      data: { variant: "loading" },
      ...options,
    });
  },

  dismiss(id) {
    if (id) toast.dismiss(id);
    else toast.dismiss();
  },

  promise(promise, messages = {}) {
    return toast.promise(
      promise,
      {
        loading: messages.loading || "Please wait…",
        success: messages.success || "Completed successfully.",
        error: (err) => extractMessage(err, messages.error || "Operation failed."),
      },
      { position: "top-right", ...blank }
    );
  },

  fromError(error, fallback) {
    return this.error(extractMessage(error, fallback));
  },
};

export default notify;
