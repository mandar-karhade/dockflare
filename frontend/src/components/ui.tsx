import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle, Moon, Sun, type LucideIcon } from "lucide-react";
import type { ProjectTunnel, Theme } from "@/types/dockflare";

export const Dot = ({ color }: { color: string }) => (
  <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color}`} />
);

export const StatusDot = ({ status }: { status: string }) => {
  const color =
    status === "running" || status === "connected" || status === "active"
      ? "bg-green-500"
      : status === "exited" || status === "disconnected"
        ? "bg-red-400"
        : "bg-yellow-400";
  return <Dot color={color} />;
};

export const ThemeToggle = ({
  theme,
  onToggle,
  className = "ml-auto",
}: {
  theme: Theme;
  onToggle: () => void;
  className?: string;
}) => {
  const isDark = theme === "dark";
  const Icon = isDark ? Moon : Sun;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={`Switch to ${isDark ? "light" : "dark"} theme`}
      title={`Switch to ${isDark ? "light" : "dark"} theme`}
      className={`${className} inline-flex h-8 items-center gap-2 rounded border bg-background px-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted`.trim()}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {isDark ? "Dark" : "Light"}
    </button>
  );
};

export const TunnelSummary = ({
  tunnel,
  hideName = false,
}: {
  tunnel: Pick<ProjectTunnel, "name" | "status" | "connections" | "machine">;
  hideName?: boolean;
}) => (
  <div>
    {!hideName && (
      <span
        className={`text-xs font-medium ${tunnel.status === "connected" ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
      >
        {tunnel.name}
      </span>
    )}
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {hideName && <StatusDot status={tunnel.status} />}
      <span>
        {tunnel.status === "connected"
          ? `connected · ${String(tunnel.connections)} Cloudflare connection${tunnel.connections === 1 ? "" : "s"}`
          : "offline"}
      </span>
    </div>
    {tunnel.machine !== "unknown" && (
      <div className="font-mono text-[10px] text-muted-foreground">{tunnel.machine}</div>
    )}
  </div>
);

export const Modal = ({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-lg rounded-lg border bg-background p-6 shadow-lg"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
          >
            X
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const Btn = ({
  children,
  onClick,
  variant = "default",
  disabled,
  type = "button",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "default" | "primary" | "danger" | "ghost";
  disabled?: boolean;
  type?: "button" | "submit";
}) => {
  const styles = {
    default: "border hover:bg-muted",
    primary: "bg-primary text-primary-foreground hover:bg-primary/90",
    danger: "text-red-500 hover:bg-red-50 dark:hover:bg-red-950 border-transparent",
    ghost: "text-primary hover:bg-primary/10 border-transparent",
  }[variant];
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`rounded border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${styles}`}
    >
      {children}
    </button>
  );
};

export const ActionIcon = ({
  label,
  icon: Icon,
  onClick,
  disabled,
  busy,
  tone = "default",
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: "default" | "danger" | "warning";
}) => {
  const tooltipId = useId();
  const [position, setPosition] = useState<{ top: number; right: number } | null>(null);
  const showTooltip = (event: React.SyntheticEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setPosition({
      top: rect.bottom + 36 > window.innerHeight ? rect.top - 32 : rect.bottom + 6,
      right: window.innerWidth - rect.right,
    });
  };
  useEffect(() => {
    if (!position) return;
    const close = () => {
      setPosition(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [position]);
  const color = {
    default: "text-muted-foreground hover:text-foreground",
    danger: "text-red-600 dark:text-red-400",
    warning: "text-amber-700 dark:text-amber-400",
  }[tone];
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-describedby={position ? tooltipId : undefined}
        aria-busy={busy || undefined}
        disabled={disabled}
        onMouseEnter={showTooltip}
        onMouseLeave={() => {
          setPosition(null);
        }}
        onFocus={showTooltip}
        onBlur={() => {
          setPosition(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setPosition(null);
        }}
        onClick={() => {
          setPosition(null);
          onClick();
        }}
        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${color}`}
      >
        {busy ? (
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Icon className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      {position &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            style={position}
            className="pointer-events-none fixed z-50 rounded border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm"
          >
            {label}
          </div>,
          document.body,
        )}
    </>
  );
};
