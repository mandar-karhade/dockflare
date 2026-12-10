import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { version } from "../package.json";
import { apiFetch } from "@/api/client";
import { StatusDot, ThemeToggle } from "@/components/ui";
import { useTheme } from "@/hooks/useTheme";
import { ToastProvider } from "@/hooks/useToast";
import { DashboardView } from "@/pages/DashboardView";
import { ZonesView } from "@/pages/ZonesView";
import type { Tab } from "@/types/dockflare";

export const App = () => {
  const [tab, setTab] = useState<Tab>("dashboard");
  const { theme, toggleTheme } = useTheme();
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<{ status: string }>("/health"),
  });

  return (
    <ToastProvider>
      <div className="min-h-screen bg-background">
        <header className="border-b">
          <div className="flex items-center gap-4 px-6 py-2">
            <h1 className="text-lg font-bold">Dockflare</h1>
            <span
              className="font-mono text-xs text-muted-foreground"
              aria-label={`Dockflare version ${version}`}
            >
              {version}
            </span>
            {health && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <StatusDot status="running" />
                connected
              </span>
            )}
            <nav className="ml-6 flex gap-0.5 rounded-lg bg-muted p-0.5">
              {(
                [
                  ["dashboard", "Dashboard"],
                  ["zones", "Zones"],
                ] as const
              ).map(([key, label]) => (
                <button
                  type="button"
                  key={key}
                  onClick={() => {
                    setTab(key);
                  }}
                  className={`rounded px-3 py-1 text-sm font-medium ${tab === key ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {label}
                </button>
              ))}
            </nav>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </header>
        <div className="px-6 py-3">
          {tab === "dashboard" && <DashboardView />}
          {tab === "zones" && <ZonesView />}
        </div>
      </div>
    </ToastProvider>
  );
};
