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
        {
          container_id: "alpha-worker",
          name: "alpha-worker-1",
          service: "worker",
          image: "python:3.12",
          status: "running",
          ports: [9000],
          networks: ["alpha_default"],
          is_cloudflared: false,
          hostname: null,
          target_service_url: null,
          tunnel_name: null,
          tunnel_id: null,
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

describe("Dockflare devices, projects, and service cards", () => {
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
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/zones") {
        return Promise.resolve({
          zones: [
            {
              zone_id: "z-1234567890abcdef",
              zone_name: "example.com",
              status: "active",
              plan: "Free",
            },
          ],
          total: 1,
        });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
  });

  test("renders separate device cards on overview, drills into a device page, then into a project with service cards", async () => {
    renderApp("/");

    const localDevice = await screen.findByRole("link", { name: "98.40.139.139 MacBook · arm64" });
    expect(within(localDevice).getByText("This Host")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "98.40.139.139 171H · amd64" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Offline / Unknown IP No active connector" }),
    ).toBeInTheDocument();

    // Filter devices by IP / Offline
    fireEvent.click(screen.getByRole("button", { name: "Offline (1)" }));
    expect(
      screen.queryByRole("link", { name: "98.40.139.139 MacBook · arm64" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Offline / Unknown IP No active connector" }),
    ).toBeInTheDocument();

    // Reset to All and search by hostname -> shows matching device with direct project jump link
    fireEvent.click(screen.getByRole("button", { name: "All (3)" }));
    fireEvent.change(screen.getByLabelText("Search devices, projects, hostnames, or IPs"), {
      target: { value: "171h.example.com" },
    });
    expect(screen.getByRole("link", { name: "171h-dockflare" })).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "98.40.139.139 MacBook · arm64" }),
    ).not.toBeInTheDocument();

    // Clear search and drill into This Host device page
    fireEvent.change(screen.getByLabelText("Search devices, projects, hostnames, or IPs"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("link", { name: "98.40.139.139 MacBook · arm64" }));

    // Device page lists ONLY this device's projects
    expect(await screen.findByRole("link", { name: /alpha/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /beta/i })).toBeInTheDocument();
    expect(screen.queryByText("171h-dockflare")).not.toBeInTheDocument();

    // Drill into project "alpha" -> shows each service as its own card with actions
    fireEvent.click(screen.getByRole("link", { name: /alpha/i }));

    const webCard = await screen.findByRole("article", { name: "Service web" });
    const workerCard = screen.getByRole("article", { name: "Service worker" });
    expect(within(webCard).getByText("alpha-web-1")).toBeInTheDocument();
    expect(within(webCard).getByText("alpha.example.com")).toBeInTheDocument();
    expect(within(webCard).getByRole("button", { name: "Edit route" })).toBeInTheDocument();
    expect(within(webCard).getByRole("button", { name: "Delete route" })).toBeInTheDocument();
    expect(within(workerCard).getByText("alpha-worker-1")).toBeInTheDocument();
    expect(within(workerCard).getByRole("button", { name: /Expose service/i })).toBeInTheDocument();

    // Tunnel-level controls + tooltip + recreate modal
    expect(screen.getByRole("button", { name: "Export tunnel configuration" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh tunnel status" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Tunnel" })).toBeInTheDocument();

    const recreateBtn = screen.getByRole("button", { name: "Recreate tunnel" });
    fireEvent.mouseEnter(recreateBtn);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Recreate tunnel");
    fireEvent.keyDown(recreateBtn, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.click(recreateBtn);
    expect(screen.getByRole("heading", { name: "Recreate Tunnel" })).toBeInTheDocument();
    expect(mockApiFetch.mock.calls.some(([path]) => path.endsWith("/recreate"))).toBe(false);
  });

  test("exposes an unexposed service directly from its service card", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/devices/98.40.139.139--MacBook/projects/alpha");

    const workerCard = await screen.findByRole("article", { name: "Service worker" });
    fireEvent.click(within(workerCard).getByRole("button", { name: /Expose service/i }));
    expect(within(workerCard).getByDisplayValue("http://worker:9000")).toBeInTheDocument();

    fireEvent.change(within(workerCard).getByLabelText("Hostname"), {
      target: { value: "worker.example.com" },
    });
    fireEvent.click(within(workerCard).getByRole("button", { name: "Save route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            original: null,
            replacement: {
              hostname: "worker.example.com",
              service: "http://worker:9000",
              path: null,
            },
          }),
        }),
      );
    });
  });

  test("project-scoped create asks only for a name and exposes default targets on service cards", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels" && options?.method === "POST") {
        return Promise.resolve({ tunnel_id: "tun-beta", name: "beta-tunnel", status: "created" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/devices/98.40.139.139--MacBook/projects/beta");

    const [createButton] = await screen.findAllByRole("button", { name: "Create Tunnel" });
    if (!createButton) throw new Error("Expected Create Tunnel button");
    fireEvent.click(createButton);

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
          body: JSON.stringify({
            name: "beta-tunnel",
            primary_compose_project: "beta",
            host_id: "MacBook",
          }),
        }),
      );
    });
    await screen.findByText("beta-tunnel");
    const apiCard = screen.getByRole("article", { name: "Service api" });
    expect(within(apiCard).getByText("http://api:3000")).toBeInTheDocument();
    expect(within(apiCard).getByRole("button", { name: /Expose service/i })).toBeInTheDocument();
  });

  test("saves hostname edits inline on a service card with project-scoped ServicePicker targets", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/projects/alpha");

    const webCard = await screen.findByRole("article", { name: "Service web" });
    fireEvent.click(within(webCard).getByRole("button", { name: "Edit route" }));
    fireEvent.change(within(webCard).getByDisplayValue("alpha.example.com"), {
      target: { value: "https://app-stage.anywebalert.com" },
    });
    fireEvent.focus(within(webCard).getByDisplayValue("http://web:8080"));

    // Only services belonging to "alpha" appear; unrelated project "beta" (api:3000) is excluded
    expect(within(webCard).getByText("alpha services")).toBeInTheDocument();
    expect(within(webCard).queryByText("http://api:3000")).not.toBeInTheDocument();
    fireEvent.click(within(webCard).getByRole("button", { name: /worker\s+http:\/\/worker:9000/ }));
    fireEvent.click(within(webCard).getByRole("button", { name: "Save route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            original: dashboard.tunnels[0]?.routes[0],
            replacement: {
              hostname: "app-stage.anywebalert.com",
              service: "http://worker:9000",
              path: null,
            },
          }),
        }),
      );
    });
  });

  test("deletes a route and adds a new service route on a remote project page without leaking local containers", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-orphan/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/tunnels/tun-orphan");

    expect(await screen.findByRole("heading", { name: "orphan-tunnel" })).toBeInTheDocument();
    const ghostCard = screen.getByRole("article", { name: "Service ghost" });
    expect(within(ghostCard).getByText("orphan.example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export tunnel configuration" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh tunnel status" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recreate tunnel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Tunnel" })).toBeInTheDocument();

    // Delete existing route
    fireEvent.click(within(ghostCard).getByRole("button", { name: "Delete route" }));
    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-orphan/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ original: dashboard.tunnels[2]?.routes[0], replacement: null }),
        }),
      );
    });

    // Add a new service route card — ServicePicker must NOT show local Mac projects (alpha/beta)
    fireEvent.click(screen.getByRole("button", { name: /Add Service Route/i }));
    const newCard = screen.getByRole("article", { name: "New service route" });
    const targetInput = within(newCard).getByLabelText("Target");
    fireEvent.focus(targetInput);
    expect(within(newCard).getByText("orphan-tunnel services")).toBeInTheDocument();
    expect(within(newCard).queryByText("http://web:8080")).not.toBeInTheDocument();
    expect(within(newCard).queryByText("http://api:3000")).not.toBeInTheDocument();

    fireEvent.change(targetInput, {
      target: { value: "http://app:9000" },
    });
    fireEvent.change(within(newCard).getByLabelText("Hostname"), {
      target: { value: "new.example.com" },
    });
    fireEvent.click(within(newCard).getByRole("button", { name: "Save route" }));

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
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-alpha/refresh" && options?.method === "POST") {
        return Promise.resolve({ tunnel_id: "tun-alpha", status: "connected", connections: 1 });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp("/devices/98.40.139.139--MacBook/projects/alpha");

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
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") {
        return Promise.reject(new ApiError(401, "Authentication required"));
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp("/");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Failed to load dashboard: Authentication required (HTTP 401)",
    );
  });

  test("surfaces route save errors via alert and toast without mutating cached projects", async () => {
    const frozenProjects = Object.freeze([dashboard.projects[1], dashboard.projects[0]]);
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") {
        return Promise.resolve({
          ...dashboard,
          projects: frozenProjects,
        });
      }
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.reject(new ApiError(409, "DNS already exists for conflict.example.com"));
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp("/devices/98.40.139.139--MacBook/projects/alpha");

    const webCard = await screen.findByRole("article", { name: "Service web" });
    fireEvent.click(within(webCard).getByRole("button", { name: "Edit route" }));
    fireEvent.change(within(webCard).getByDisplayValue("alpha.example.com"), {
      target: { value: "conflict.example.com" },
    });
    fireEvent.click(within(webCard).getByRole("button", { name: "Save route" }));

    const alerts = await screen.findAllByRole("alert");
    expect(
      alerts.some((node) =>
        (node.textContent || "").includes("DNS already exists for conflict.example.com (HTTP 409)"),
      ),
    ).toBe(true);
  });

  test("renders connected remote agent projects with all services as cards and routes Create Tunnel to agent host_id", async () => {
    const multiHostDashboard: DashboardResponse = {
      ...dashboard,
      agent_auth_enabled: true,
      has_local_docker: true,
      agents: [
        {
          host_id: "161H",
          public_ip: "98.40.139.139",
          arch: "amd64",
          hostname: "home-161",
          agent_version: "0.1.0",
          connected_at: "2026-12-13T00:00:00Z",
          last_seen: "2026-12-13T00:01:00Z",
          inventory_updated_at: "2026-12-13T00:01:00Z",
          container_count: 2,
          project_count: 1,
          machine_key: "98.40.139.139::161H",
        },
      ],
      projects: [
        ...dashboard.projects,
        {
          project: "anywebalert-stage",
          host_id: "161H",
          machine_key: "98.40.139.139::161H",
          origin_ip: "98.40.139.139",
          arch: "amd64",
          is_local_host: false,
          agent_connected: true,
          networks: ["anywebalert-stage_default"],
          containers: [
            {
              container_id: "awa-web",
              name: "anywebalert-stage-web-1",
              service: "web",
              image: "anywebalert:latest",
              status: "running",
              ports: [5560],
              networks: ["anywebalert-stage_default"],
              is_cloudflared: false,
              hostname: null,
              target_service_url: null,
              tunnel_name: null,
              tunnel_id: null,
            },
            {
              container_id: "awa-db",
              name: "anywebalert-stage-db-1",
              service: "db",
              image: "postgres:16-alpine",
              status: "running",
              ports: [5432],
              networks: ["anywebalert-stage_default"],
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
    };

    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve({ authenticated: true, username: "admin", auth_method: "session" });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(multiHostDashboard);
      if (path === "/tunnels" && options?.method === "POST") {
        return Promise.resolve({
          tunnel_id: "tun-awa",
          name: "anywebalert-stage",
          host_id: "161H",
          status: "created",
        });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp("/");

    // Add Device modal works from Devices toolbar
    fireEvent.click(await screen.findByRole("button", { name: /Add Device/i }));
    expect(screen.getByRole("heading", { name: "Connect a Device Agent" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    // Agent device shows Agent connected badge
    const agentDevice = screen.getByRole("link", { name: "98.40.139.139 161H · amd64" });
    expect(within(agentDevice).getByText("Agent connected")).toBeInTheDocument();
    fireEvent.click(agentDevice);

    // Drill into anywebalert-stage on 161H -> shows BOTH web and unexposed db as Service Cards!
    fireEvent.click(await screen.findByRole("link", { name: /anywebalert-stage/i }));
    expect(await screen.findByText("Agent · 161H")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Service web" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Service db" })).toBeInTheDocument();

    // Create Tunnel routes directly to host_id: "161H"
    const [createBtn] = screen.getAllByRole("button", { name: "Create Tunnel" });
    if (!createBtn) throw new Error("Expected Create Tunnel button");
    fireEvent.click(createBtn);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "anywebalert-stage" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            name: "anywebalert-stage",
            primary_compose_project: "anywebalert-stage",
            host_id: "161H",
          }),
        }),
      );
    });
  });

  test("renders dedicated login landing page when unauthenticated, signs in, and signs out", async () => {
    let signedIn = false;
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/auth/session") {
        return Promise.resolve(
          signedIn
            ? { authenticated: true, username: "admin", auth_method: "session" }
            : { authenticated: false, username: null, auth_method: null },
        );
      }
      if (path === "/auth/login" && options?.method === "POST") {
        const raw = typeof options.body === "string" ? options.body : "{}";
        const body = JSON.parse(raw) as { username: string; password: string };
        if (body.username === "admin" && body.password === "secret") {
          signedIn = true;
          return Promise.resolve({
            authenticated: true,
            username: "admin",
            auth_method: "session",
          });
        }
        return Promise.reject(new ApiError(401, "Invalid username or password"));
      }
      if (path === "/auth/logout" && options?.method === "POST") {
        signedIn = false;
        return Promise.resolve({ authenticated: false, username: null, auth_method: null });
      }
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp("/");

    expect(await screen.findByRole("heading", { name: "Sign in to Dockflare" })).toBeInTheDocument();
    expect(mockApiFetch.mock.calls.some(([p]) => p === "/dashboard")).toBe(false);

    // Invalid login shows inline error
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "admin" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid username or password (HTTP 401)",
    );

    // Valid login unlocks dashboard
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByRole("link", { name: "98.40.139.139 MacBook · arm64" }),
    ).toBeInTheDocument();

    // Sign out returns cleanly to login page
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in to Dockflare" })).toBeInTheDocument();
  });
});
