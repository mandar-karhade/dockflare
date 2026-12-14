import { useState, type FormEvent } from "react";
import { Eye, EyeOff, LoaderCircle, Lock } from "lucide-react";
import { version } from "../../package.json";
import { apiFetch, formatErrorMessage, type AuthSessionResponse } from "@/api/client";
import { ThemeToggle } from "@/components/ui";
import type { Theme } from "@/types/dockflare";

export const LoginPage = ({
  theme,
  onToggleTheme,
  onAuthenticated,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSessionResponse) => void;
}) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setError("Enter both username and password.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const session = await apiFetch<AuthSessionResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: trimmedUser, password }),
      });
      onAuthenticated(session);
    } catch (err) {
      setError(formatErrorMessage(err, "Unable to sign in"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b">
        <div className="flex items-center justify-between px-6 py-2.5">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold tracking-tight">Dockflare</span>
            <span
              className="font-mono text-xs text-muted-foreground"
              aria-label={`Dockflare version ${version}`}
            >
              {version}
            </span>
          </div>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} className="" />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <section
          aria-label="Sign in"
          className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm"
        >
          <div className="mb-6 flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted text-foreground">
              <Lock className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">Sign in to Dockflare</h1>
              <p className="mt-1 text-xs text-muted-foreground">
                Manage Cloudflare tunnels and Docker hosts across your fleet.
              </p>
            </div>
          </div>

          <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
            <div>
              <label htmlFor="dockflare-username" className="mb-1.5 block text-xs font-medium">
                Username
              </label>
              <input
                id="dockflare-username"
                name="username"
                type="text"
                autoComplete="username"
                autoFocus
                required
                disabled={submitting}
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                }}
                placeholder="admin"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="dockflare-password" className="mb-1.5 block text-xs font-medium">
                Password
              </label>
              <div className="relative">
                <input
                  id="dockflare-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  disabled={submitting}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                  }}
                  placeholder="••••••••••••"
                  className="w-full rounded-md border bg-background py-2 pl-3 pr-9 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowPassword((prev) => !prev);
                  }}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive dark:text-red-400"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {submitting ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <p className="mt-5 border-t pt-4 text-[11px] text-muted-foreground">
            Use your Hub credentials (<span className="font-mono">DOCKFLARE_BASIC_AUTH_USER</span>).
          </p>
        </section>
      </main>
    </div>
  );
};
