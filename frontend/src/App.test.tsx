import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import { ApiError, apiFetch } from "./api/client";
import type { DashboardResponse } from "./types/dockflare";

vi.mock("./api/client", async () => {
  const actual = await vi.importActual<typeof import("./api/client")>("./api/client");
  return {
    ...actual,
    apiFetch: vi.fn(),
  };
});

const mockApiFetch = vi.mocked(apiFetch);

const installLocalStorage = () => {
  const values = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
      removeItem: vi.fn((key: string) => values.delete(key)),
      clear: vi.fn(() => {
        values.clear();
      }),
    },
  });
};

const renderApp = (initialPath = "/") => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const history = createMemoryHistory({ initialEntries: [initialPath] });

  return {
    history,
    ...render(
      <QueryClientProvider client={queryClient}>
        <App history={history} />
      </QueryClientProvider>,
    ),
  };
};

const dashboard: DashboardResponse = {
  projects: [
    {
      project: "alpha",
      networks: ["alpha_default"],
      containers: [
        {
          container_id: "alpha-web",
          name: "alpha-web-1",
          service: "web",
          image: "nginx",
          status: "running",
          ports: [8080],
          networks: ["alpha_default"],
          is_cloudflared: false,
          hostname: "alpha.example.com",
          target_service_url: "http://web:8080",
          tunnel_name: "alpha-tunnel",
          tunnel_id: "tun-alpha",
        },
      ],
      tunnel: {
        tunnel_id: "tun-alpha",
        name: "alpha-tunnel",
        status: "connected",
        connections: 1,
        machine: "98.40.139.139 (arm64)",
        machine_key: "98.40.139.139::MacBook",
        host_label: "MacBook",
        origin_ip: "98.40.139.139",
        arch: "arm64",
        route_count: 1,
      },
    },
    {
      project: "beta",
      networks: ["beta_default"],
      containers: [
        {
          container_id: "beta-api",
          name: "beta-api-1",
          service: "api",
          image: "node",
          status: "running",
          ports: [3000],
          networks: ["beta_default"],
          is_cloudflared: false,
          hostname: null,
          target_service_url: null,
          tunnel_name: null,
          tunnel_id: null,
        },
      ],
      tunnel: null,
    },
  ],
  standalone: [],
  tunnels: [
    {
      tunnel_id: "tun-alpha",
      name: "alpha-tunnel",
      status: "connected",
      connections: 1,
      is_local: true,
      has_local_sidecar: true,
      machine: "98.40.139.139 (arm64)",
      machine_key: "98.40.139.139::MacBook",
      host_label: "MacBook",
      origin_ip: "98.40.139.139",
      arch: "arm64",
      routes: [{ hostname: "alpha.example.com", service: "http://web:8080", path: null }],
      sidecar: {
        name: "cftunnel-alpha",
        project: "alpha",
        networks: ["alpha_default"],
        status: "running",
      },
    },
    {
      tunnel_id: "tun-171h",
      name: "171h-dockflare",
      status: "connected",
      connections: 4,
      is_local: false,
      has_local_sidecar: false,
      machine: "98.40.139.139 (amd64)",
      machine_key: "98.40.139.139::171H",
      host_label: "171H",
      origin_ip: "98.40.139.139",
      arch: "amd64",
      routes: [{ hostname: "171h.example.com", service: "http://frontend:80", path: null }],
      sidecar: null,
    },
    {
      tunnel_id: "tun-orphan",
      name: "orphan-tunnel",
      status: "disconnected",
      connections: 0,
      is_local: false,
      has_local_sidecar: false,
      machine: "unknown",
      machine_key: "offline",
      host_label: null,
      origin_ip: null,
      arch: null,
      routes: [{ hostname: "orphan.example.com", service: "http://ghost:8080", path: null }],
      sidecar: null,
    },
  ],
  machines: {
    "98.40.139.139 (arm64)": 1,
    "98.40.139.139 (amd64)": 1,
    unknown: 1,
  },
  local_ip: "98.40.139.139",
  local_arch: "arm64",
  local_host_id: "MacBook",
  local_machine_key: "98.40.139.139::MacBook",
  total_tunnels: 3,
  total_projects: 2,
};

describe("Dockflare IP-grouped overview and project pages", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
  });

  beforeEach(() => {
    mockApiFetch.mockReset();
    installLocalStorage();
    window.scrollTo = vi.fn();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
    mockApiFetch.mockImplementation((path: string) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/zones") {
        return Promise.resolve({
          zones: [{ zone_id: "z-1234567890abcdef", zone_name: "example.com", status: "active", plan: "Free" }],
          total: 1,
        });
      }
      if (path === "/containers") {
        return Promise.resolve({
          projects: {
            beta: [
              {
                compose_service: "api",
                name: "beta-api-1",
                exposed_ports: [3000],
                status: "running",
                is_cloudflared: false,
              },
            ],
          },
        });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
  });

  test("groups projects and tunnels by IP + machine ID on overview and filters by IP and search", async () => {
    renderApp("/");

    const localGroup = await screen.findByRole("region", { name: "98.40.139.139 MacBook · arm64" });
    expect(within(localGroup).getByText("alpha")).toBeInTheDocument();
    expect(within(localGroup).getByText("beta")).toBeInTheDocument();
    expect(within(localGroup).getByText("This Host")).toBeInTheDocument();

    const lanGroup = screen.getByRole("region", { name: "98.40.139.139 171H · amd64" });
    expect(within(lanGroup).getByText("171h-dockflare")).toBeInTheDocument();

    const offlineGroup = screen.getByRole("region", {
      name: "Offline / Unknown IP No active connector",
    });
    expect(within(offlineGroup).getByText("orphan-tunnel")).toBeInTheDocument();

    // Filter to Offline
    fireEvent.click(screen.getByRole("button", { name: "Offline (1)" }));
    expect(screen.queryByText("alpha")).not.toBeInTheDocument();
    expect(screen.getByText("orphan-tunnel")).toBeInTheDocument();

    // Reset to All and search by hostname
    fireEvent.click(screen.getByRole("button", { name: "All (4)" }));
    fireEvent.change(screen.getByLabelText("Search projects, tunnels, hostnames, or IPs"), {
      target: { value: "171h.example.com" },
    });
    expect(screen.getByText("171h-dockflare")).toBeInTheDocument();
    expect(screen.queryByText("alpha")).not.toBeInTheDocument();
  });

  test("navigates to project detail page with full tunnel and route actions and tooltips", async () => {
    renderApp("/");

    fireEvent.click(await screen.findByRole("link", { name: /alpha/i }));

    expect(await screen.findByText("alpha-web-1")).toBeInTheDocument();
    expect(screen.getByText("alpha-tunnel")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit route" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete route" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export tunnel configuration" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh tunnel status" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recreate tunnel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Tunnel" })).toBeInTheDocument();

    // Tooltip hover + Escape dismissal
    const recreateBtn = screen.getByRole("button", { name: "Recreate tunnel" });
    fireEvent.mouseEnter(recreateBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Recreate tunnel");
    fireEvent.keyDown(recreateBtn, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // Recreate confirmation opens without triggering POST yet
    fireEvent.click(recreateBtn);
    expect(screen.getByRole("heading", { name: "Recreate Tunnel" })).toBeInTheDocument();
    expect(mockApiFetch.mock.calls.some(([path]) => path.endsWith("/recreate"))).toBe(false);
  });

  test("project-scoped create asks only for a name and seeds route targets on project page", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels" && options?.method === "POST") {
        return Promise.resolve({ tunnel_id: "tun-beta", name: "beta-tunnel", status: "created" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/projects/beta");

    fireEvent.click(await screen.findByRole("button", { name: "Create New" }));

    expect(screen.getByText("Create New Tunnel")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.queryByLabelText("Compose Project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Service")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "beta-tunnel" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ name: "beta-tunnel", primary_compose_project: "beta" }),
        }),
      );
    });
    await screen.findByText("beta-tunnel");
    expect(screen.getByText("http://api:3000")).toBeInTheDocument();
  });

  test("saves hostname edits inline with sanitized hostname and ServicePicker target", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/containers") {
        return Promise.resolve({
          projects: {
            beta: [
              {
                compose_service: "api",
                name: "beta-api-1",
                exposed_ports: [3000],
                status: "running",
                is_cloudflared: false,
              },
            ],
          },
        });
      }
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/projects/alpha");

    const row = (await screen.findByText("alpha-web-1")).closest("tr") as HTMLTableRowElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit route" }));
    fireEvent.change(within(row).getByDisplayValue("alpha.example.com"), {
      target: { value: "https://app-stage.anywebalert.com" },
    });
    fireEvent.focus(within(row).getByDisplayValue("http://web:8080"));
    fireEvent.click(await screen.findByRole("button", { name: /api\s+http:\/\/api:3000/ }));
    fireEvent.click(within(row).getByRole("button", { name: "Save route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            original: dashboard.tunnels[0]?.routes[0],
            replacement: {
              hostname: "app-stage.anywebalert.com",
              service: "http://api:3000",
              path: null,
            },
          }),
        }),
      );
    });
  });

  test("deletes a route inline and supports adding a new route on a remote tunnel page", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/containers") return Promise.resolve({ projects: {} });
      if (path === "/tunnels/tun-orphan/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/tunnels/tun-orphan");

    expect(await screen.findByRole("heading", { name: "orphan-tunnel" })).toBeInTheDocument();
    // Remote tunnel page exposes full tunnel-level actions too
    expect(screen.getByRole("button", { name: "Export tunnel configuration" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh tunnel status" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recreate tunnel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Tunnel" })).toBeInTheDocument();

    // Delete existing route
    fireEvent.click(screen.getByRole("button", { name: "Delete route" }));
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-orphan/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ original: dashboard.tunnels[2]?.routes[0], replacement: null }),
        }),
      );
    });

    // Add a new route
    fireEvent.click(screen.getByRole("button", { name: "Add Route" }));
    fireEvent.change(screen.getByLabelText("Target"), { target: { value: "http://app:9000" } });
    fireEvent.change(screen.getByLabelText("Hostname"), { target: { value: "new.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-orphan/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            original: null,
            replacement: { hostname: "new.example.com", service: "http://app:9000", path: null },
          }),
        }),
      );
    });
  });

  test("refresh action refreshes only the selected tunnel", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-alpha/refresh" && options?.method === "POST") {
        return Promise.resolve({ tunnel_id: "tun-alpha", status: "connected", connections: 1 });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/projects/alpha");

    fireEvent.click(await screen.findByRole("button", { name: "Refresh tunnel status" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/refresh",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  test("defaults to dark theme, toggles to light, and navigates to Zones", async () => {
    renderApp("/");

    expect(await screen.findByLabelText("Switch to light theme")).toBeInTheDocument();
    expect(document.documentElement).toHaveClass("dark");

    fireEvent.click(screen.getByLabelText("Switch to light theme"));
    expect(screen.getByLabelText("Switch to dark theme")).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass("dark");

    fireEvent.click(screen.getByRole("link", { name: "Zones" }));
    expect(await screen.findByText("example.com")).toBeInTheDocument();
  });

  test("displays detailed API error message when dashboard fails to load", async () => {
    mockApiFetch.mockImplementation((path: string) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") {
        return Promise.reject(new ApiError(401, "Authentication required"));
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp("/");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to load dashboard: Authentication required (HTTP 401)");
  });

  test("surfaces route save errors via alert and toast without mutating cached projects", async () => {
    const frozenProjects = Object.freeze([dashboard.projects[1], dashboard.projects[0]]);
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") {
        return Promise.resolve({
          ...dashboard,
          projects: frozenProjects,
        });
      }
      if (path === "/containers") return Promise.resolve({ projects: {} });
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.reject(new ApiError(409, "DNS already exists for conflict.example.com"));
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp("/projects/alpha");

    const row = (await screen.findByText("alpha-web-1")).closest("tr") as HTMLTableRowElement;
    fireEvent.click(within(row).getByRole("button", { name: "Edit route" }));
    fireEvent.change(within(row).getByDisplayValue("alpha.example.com"), {
      target: { value: "conflict.example.com" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Save route" }));

    const alerts = await screen.findAllByRole("alert");
    expect(
      alerts.some((node) =>
        (node.textContent || "").includes("DNS already exists for conflict.example.com (HTTP 409)"),
      ),
    ).toBe(true);
  });
});
