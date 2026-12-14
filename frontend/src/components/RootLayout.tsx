import { useEffect, useState } from "react";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, LogOut } from "lucide-react";
import { version } from "../../package.json";
import {
  apiFetch,
  subscribeUnauthorized,
  type AuthSessionResponse,
} from "@/api/client";
import { StatusDot, ThemeToggle } from "@/components/ui";
import { useTheme } from "@/hooks/useTheme";
import { ToastProvider } from "@/hooks/useToast";
import { LoginPage } from "@/pages/LoginPage";

const AUTH_SESSION_QUERY_KEY = ["auth-session"] as const;

export const RootLayout = () => {
  const { theme, toggleTheme } = useTheme();
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  const {
    data: session,
    isPending: isAuthPending,
  } = useQuery({
    queryKey: AUTH_SESSION_QUERY_KEY,
    queryFn: () => apiFetch<AuthSessionResponse>("/auth/session"),
    retry: false,
    staleTime: 60_000,
  });

  const authenticated = Boolean(session?.authenticated);

  useEffect(() => {
    return subscribeUnauthorized(() => {
      queryClient.setQueryData<AuthSessionResponse>(AUTH_SESSION_QUERY_KEY, {
        authenticated: false,
        username: null,
        auth_method: null,
      });
    });
  }, [queryClient]);

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<{ status: string }>("/health"),
    enabled: authenticated,
  });

  const handleAuthenticated = (nextSession: AuthSessionResponse) => {
    queryClient.setQueryData<AuthSessionResponse>(AUTH_SESSION_QUERY_KEY, nextSession);
    void queryClient.invalidateQueries({
      predicate: (query) => query.queryKey[0] !== AUTH_SESSION_QUERY_KEY[0],
    });
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await apiFetch<AuthSessionResponse>("/auth/logout", { method: "POST" });
    } catch {
      // Clear local session state even if the network call fails.
    } finally {
      queryClient.clear();
      queryClient.setQueryData<AuthSessionResponse>(AUTH_SESSION_QUERY_KEY, {
        authenticated: false,
        username: null,
        auth_method: null,
      });
      setSigningOut(false);
    }
  };

  if (isAuthPending) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <div className="flex items-center gap-2 text-sm">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Checking session…</span>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginPage
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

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
                Devices
              </Link>
              <Link
                to="/zones"
                className={`rounded px-3 py-1 text-sm font-medium ${isZones ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                Zones
              </Link>
            </nav>
            <div className="ml-auto flex items-center gap-2">
              {session?.auth_method === "session" && (
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={signingOut}
                  aria-label="Sign out"
                  title={session.username ? `Sign out (${session.username})` : "Sign out"}
                  className="inline-flex h-8 items-center gap-1.5 rounded border bg-background px-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted disabled:opacity-60"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign out
                </button>
              )}
              <ThemeToggle theme={theme} onToggle={toggleTheme} className="" />
            </div>
          </div>
        </header>
        <main className="px-6 py-4">
          <Outlet />
        </main>
      </div>
    </ToastProvider>
  );
};
