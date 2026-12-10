import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { version } from "../../package.json";
import { apiFetch } from "@/api/client";
import { StatusDot, ThemeToggle } from "@/components/ui";
import { useTheme } from "@/hooks/useTheme";
import { ToastProvider } from "@/hooks/useToast";

export const RootLayout = () => {
  const { theme, toggleTheme } = useTheme();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<{ status: string }>("/health"),
  });

  const isZones = pathname.startsWith("/zones");

  return (
    <ToastProvider>
      <div className="min-h-screen bg-background">
        <header className="border-b">
          <div className="flex items-center gap-4 px-6 py-2">
            <Link to="/" className="text-lg font-bold hover:opacity-90">
              Dockflare
            </Link>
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
              <Link
                to="/"
                className={`rounded px-3 py-1 text-sm font-medium ${!isZones ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                Dashboard
              </Link>
              <Link
                to="/zones"
                className={`rounded px-3 py-1 text-sm font-medium ${isZones ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                Zones
              </Link>
            </nav>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </header>
        <main className="px-6 py-4">
          <Outlet />
        </main>
      </div>
    </ToastProvider>
  );
};
