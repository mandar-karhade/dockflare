import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import { ApiError, apiFetch } from "./api/client";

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
      clear: vi.fn(() => { values.clear(); }),
    },
  });
};

const installSessionStorage = () => {
  const values = new Map<string, string>();
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    value: {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => values.set(key, value)),
      removeItem: vi.fn((key: string) => values.delete(key)),
      clear: vi.fn(() => { values.clear(); }),
    },
  });
};

const renderApp = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>,
  );
};

const dashboard = {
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
        machine: "local",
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
      machine: "local",
      origin_ip: "127.0.0.1",
      routes: [{ hostname: "alpha.example.com", service: "http://web:8080", path: null }],
      sidecar: { name: "cftunnel-alpha", project: "alpha", networks: ["alpha_default"], status: "running" },
    },
    {
      tunnel_id: "tun-orphan",
      name: "orphan-tunnel",
      status: "disconnected",
      connections: 0,
      is_local: false,
      machine: "remote",
      origin_ip: null,
      routes: [{ hostname: "orphan.example.com", service: "http://ghost:8080", path: null }],
      sidecar: null,
    },
  ],
  machines: { local: 1, remote: 1 },
  local_ip: "127.0.0.1",
  total_tunnels: 2,
  total_projects: 2,
};

describe("dashboard actions", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
  });

  beforeEach(() => {
    mockApiFetch.mockReset();
    installLocalStorage();
    installSessionStorage();
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
    mockApiFetch.mockImplementation((path: string) => {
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
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
  });

  test("shows existing tunnel actions for a project that already has a tunnel", async () => {
    renderApp();

    const row = await screen.findByText("alpha-tunnel").then((node) => node.closest("tr"));

    expect(row).not.toBeNull();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Edit route" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Delete route" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Export tunnel configuration" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Refresh tunnel status" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Recreate tunnel" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByText("Delete Tunnel")).toBeInTheDocument();
  });

  test("action descriptions appear on hover and keyboard focus and dismiss on Escape", async () => {
    renderApp();
    const row = (await screen.findByText("alpha-tunnel")).closest("tr") as HTMLTableRowElement;
    const edit = within(row).getByRole("button", { name: "Edit route" });
    fireEvent.mouseEnter(edit);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Edit route");
    expect(row.contains(screen.getByRole("tooltip"))).toBe(false);
    fireEvent.mouseLeave(edit);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    fireEvent.focus(edit);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Edit route");
    fireEvent.keyDown(edit, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  test("recreate icon opens the existing confirmation without recreating the tunnel", async () => {
    renderApp();
    const row = (await screen.findByText("alpha-tunnel")).closest("tr") as HTMLTableRowElement;
    fireEvent.click(within(row).getByRole("button", { name: "Recreate tunnel" }));
    expect(screen.getByRole("heading", { name: "Recreate Tunnel" })).toBeInTheDocument();
    expect(mockApiFetch.mock.calls.some(([path]) => path.endsWith("/recreate"))).toBe(false);
  });

  test("shows project create once in the tunnel column for multiple services", async () => {
    const betaProject = dashboard.projects[1];
    const betaContainer = betaProject?.containers[0];
    if (!betaProject || !betaContainer) throw new Error("Missing beta test fixture");
    mockApiFetch.mockImplementation((path: string) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") {
        return Promise.resolve({
          ...dashboard,
          projects: [
            {
              ...betaProject,
              containers: [
                betaContainer,
                { ...betaContainer, container_id: "beta-worker", name: "beta-worker-1", service: "worker" },
              ],
            },
          ],
          tunnels: [],
        });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp();

    await screen.findByText("beta");

    expect(screen.getAllByText("Create New")).toHaveLength(1);
  });

  test("shows project-scoped create action when a local project has no tunnel", async () => {
    renderApp();

    const row = await screen.findByText("beta").then((node) => node.closest("tr"));

    expect(row).not.toBeNull();
    expect(within(row as HTMLTableRowElement).getByText("Create New")).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Edit route" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Export tunnel configuration" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Refresh tunnel status" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Recreate tunnel" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByText("Delete Tunnel")).not.toBeInTheDocument();
  });

  test("project-scoped create asks only for a name and seeds route targets after creation", async () => {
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
      if (path === "/tunnels" && options?.method === "POST") {
        return Promise.resolve({ tunnel_id: "tun-beta", name: "beta-tunnel", status: "created" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp();

    const row = await screen.findByText("beta").then((node) => node.closest("tr"));
    fireEvent.click(within(row as HTMLTableRowElement).getByText("Create New"));

    expect(screen.getByText("Create New Tunnel")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.queryByLabelText("Compose Project")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Service")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "beta-tunnel" } });
    fireEvent.click(screen.getByText("Create"));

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
    expect(screen.queryByText("Editing: beta-tunnel")).not.toBeInTheDocument();
    expect(screen.getByText("http://api:3000")).toBeInTheDocument();
  });

  test("saves hostname edits inline with sanitized hostname and service URL target", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp();

    const row = await screen.findByText("alpha-web-1").then((node) => node.closest("tr"));
    expect(within(row as HTMLTableRowElement).queryByDisplayValue("alpha.example.com")).not.toBeInTheDocument();
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Edit route" }));
    const hostname = within(row as HTMLTableRowElement).getByDisplayValue("alpha.example.com");
    fireEvent.change(hostname, { target: { value: "https://app-stage.anywebalert.com" } });
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Save route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            original: dashboard.tunnels[0]?.routes[0],
            replacement: { hostname: "app-stage.anywebalert.com", service: "http://web:8080", path: null },
          }),
        }),
      );
    });
  });

  test("shows saving state only on the row being saved", async () => {
    const alphaProject = dashboard.projects[0];
    if (!alphaProject) throw new Error("Missing alpha test fixture");
    const alphaContainer = alphaProject.containers[0];
    const twoRouteDashboard = {
      ...dashboard,
      projects: [
        {
          ...alphaProject,
          containers: [
            alphaContainer,
            {
              ...alphaContainer,
              container_id: "alpha-api",
              name: "alpha-api-1",
              service: "api",
              ports: [3000],
              hostname: "api.example.com",
              target_service_url: "http://api:3000",
            },
          ],
        },
      ],
      tunnels: [
        {
          ...dashboard.tunnels[0],
          routes: [
            { hostname: "alpha.example.com", service: "http://web:8080", path: null },
            { hostname: "api.example.com", service: "http://api:3000", path: null },
          ],
        },
      ],
    };
    let resolveSave: (value: unknown) => void = () => {};
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(twoRouteDashboard);
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return new Promise((resolve) => { resolveSave = resolve; });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp();

    const webRow = await screen.findByText("alpha-web-1").then((node) => node.closest("tr"));
    const apiRow = await screen.findByText("alpha-api-1").then((node) => node.closest("tr"));
    fireEvent.click(within(webRow as HTMLTableRowElement).getByRole("button", { name: "Edit route" }));
    fireEvent.click(within(webRow as HTMLTableRowElement).getByRole("button", { name: "Save route" }));

    expect(within(webRow as HTMLTableRowElement).getByRole("button", { name: "Saving route" })).toBeInTheDocument();
    expect(within(apiRow as HTMLTableRowElement).getByRole("button", { name: "Edit route" })).toBeInTheDocument();
    expect(within(apiRow as HTMLTableRowElement).queryByDisplayValue("api.example.com")).not.toBeInTheDocument();

    resolveSave({ status: "updated" });
  });

  test("deletes a route inline by saving the tunnel ingress without that target", async () => {
    mockApiFetch.mockImplementation((path: string, options?: RequestInit) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") return Promise.resolve(dashboard);
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.resolve({ status: "updated" });
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });
    renderApp();

    const row = await screen.findByText("alpha-web-1").then((node) => node.closest("tr"));
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Delete route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ original: dashboard.tunnels[0]?.routes[0], replacement: null }),
        }),
      );
    });
  });

  test("saves the service URL when picking a target from the dropdown", async () => {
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
    renderApp();

    const row = await screen.findByText("alpha-web-1").then((node) => node.closest("tr"));
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Edit route" }));
    fireEvent.focus(within(row as HTMLTableRowElement).getByDisplayValue("http://web:8080"));
    fireEvent.click(await screen.findByRole("button", { name: /api\s+http:\/\/api:3000/ }));
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Save route" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/ingress",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({
            original: dashboard.tunnels[0]?.routes[0],
            replacement: { hostname: "alpha.example.com", service: "http://api:3000", path: null },
          }),
        }),
      );
    });
  });

  test("allows editing one orphan route row at a time", async () => {
    renderApp();

    const row = await screen.findByText("orphan-tunnel").then((node) => node.closest("tr"));

    expect(row).not.toBeNull();
    expect(within(row as HTMLTableRowElement).queryByDisplayValue("orphan.example.com")).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Edit route" })).toBeInTheDocument();
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Edit route" }));
    expect(within(row as HTMLTableRowElement).getByDisplayValue("orphan.example.com")).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByDisplayValue("http://ghost:8080")).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Save route" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).getByRole("button", { name: "Delete route" })).toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Export tunnel configuration" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Refresh tunnel status" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByRole("button", { name: "Recreate tunnel" })).not.toBeInTheDocument();
    expect(within(row as HTMLTableRowElement).queryByText("Delete Tunnel")).not.toBeInTheDocument();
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
    renderApp();

    const row = await screen.findByText("alpha-tunnel").then((node) => node.closest("tr"));
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Refresh tunnel status" }));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/tunnels/tun-alpha/refresh",
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  test("defaults to dark theme and toggles to light", async () => {
    renderApp();

    expect(await screen.findByLabelText("Switch to light theme")).toBeInTheDocument();
    expect(document.documentElement).toHaveClass("dark");
    expect(window.localStorage.getItem("dockflare-theme")).toBe("dark");

    fireEvent.click(screen.getByLabelText("Switch to light theme"));

    expect(screen.getByLabelText("Switch to dark theme")).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass("dark");
    expect(window.localStorage.getItem("dockflare-theme")).toBe("light");
  });

  test.each([
    [{ target: false, hostname: true, path: false, tunnel: false, status: true }, true],
    [{ target: false, hostname: true, path: false, tunnel: false, status: false, project: true }, true],
    [{ target: false, hostname: false, path: false, tunnel: true, status: false, project: false }, false],
  ])("migrates legacy route visibility and reveals the editor", async (legacy, visible) => {
    window.sessionStorage.setItem("dockflare-dashboard-columns", JSON.stringify(legacy));
    renderApp();

    const row = (await screen.findByText("alpha-web-1")).closest("tr") as HTMLTableRowElement;
    expect(Boolean(screen.queryByRole("columnheader", { name: "Route" }))).toBe(visible);
    expect(screen.getByRole("columnheader", { name: "Tunnel" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Status" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Project" })).not.toBeInTheDocument();
    expect(within(row.cells[0] as HTMLTableCellElement).getByText("alpha")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Edit route" }));
    expect(screen.getByRole("columnheader", { name: "Route" })).toBeInTheDocument();
    expect(within(row).getByLabelText("Target")).toHaveValue("http://web:8080");
    expect(within(row).getByLabelText("Hostname")).toHaveValue("alpha.example.com");
    expect(within(row).getByLabelText("Path")).toHaveValue("");
  });

  test("hides dashboard columns for the session and resets the view", async () => {
    renderApp();

    expect(await screen.findByRole("columnheader", { name: "Route" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("Columns"));
    fireEvent.click(screen.getByLabelText("Route"));

    expect(screen.queryByRole("columnheader", { name: "Route" })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("dockflare-dashboard-columns")).toContain('"route":false');

    cleanup();
    renderApp();

    await screen.findByText("alpha-tunnel");
    expect(screen.queryByRole("columnheader", { name: "Route" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Columns"));
    fireEvent.click(screen.getByText("Reset View"));

    expect(screen.getByRole("columnheader", { name: "Route" })).toBeInTheDocument();
    expect(window.sessionStorage.getItem("dockflare-dashboard-columns")).toContain('"route":true');
  });

  test("displays detailed API error message when dashboard fails to load", async () => {
    mockApiFetch.mockImplementation((path: string) => {
      if (path === "/health") return Promise.resolve({ status: "ok" });
      if (path === "/dashboard") {
        return Promise.reject(new ApiError(401, "Authentication required"));
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp();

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
      if (path === "/tunnels/tun-alpha/ingress" && options?.method === "PUT") {
        return Promise.reject(new ApiError(409, "DNS already exists for conflict.example.com"));
      }
      return Promise.reject(new Error(`Unhandled API path: ${path}`));
    });

    renderApp();

    const row = await screen.findByText("alpha-web-1").then((node) => node.closest("tr"));
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Edit route" }));
    fireEvent.change(within(row as HTMLTableRowElement).getByDisplayValue("alpha.example.com"), {
      target: { value: "conflict.example.com" },
    });
    fireEvent.click(within(row as HTMLTableRowElement).getByRole("button", { name: "Save route" }));

    const alerts = await screen.findAllByRole("alert");
    expect(
      alerts.some((node) =>
        (node.textContent || "").includes("DNS already exists for conflict.example.com (HTTP 409)"),
      ),
    ).toBe(true);
  });
});
