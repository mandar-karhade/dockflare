import { describe, expect, test } from "vitest";
import {
  buildAvailableHostOptions,
  buildHostGroups,
  buildIpFilterOptions,
  findHostDockflareUrl,
  findHostGroup,
  getDeviceStats,
} from "@/lib/grouping";
import type { DashboardResponse, TunnelInfo } from "@/types/dockflare";

const makeDashboard = (): DashboardResponse => ({
  projects: [
    {
      project: "beta",
      networks: ["beta_default"],
      containers: [
        {
          container_id: "beta-1",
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
    {
      project: "alpha",
      networks: ["alpha_default"],
      containers: [
        {
          container_id: "alpha-1",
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
        connections: 2,
        machine: "98.40.139.139 (arm64)",
        machine_key: "98.40.139.139::MacBook",
        host_label: "MacBook",
        origin_ip: "98.40.139.139",
        arch: "arm64",
        route_count: 1,
      },
    },
  ],
  standalone: [
    {
      container_id: "solo-1",
      name: "watchtower",
      service: null,
      image: "containrrr/watchtower",
      status: "running",
      ports: [],
      networks: ["bridge"],
      is_cloudflared: false,
      hostname: null,
      target_service_url: null,
      tunnel_name: null,
      tunnel_id: null,
    },
  ],
  tunnels: [
    {
      tunnel_id: "tun-alpha",
      name: "alpha-tunnel",
      status: "connected",
      connections: 2,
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
      routes: [
        { hostname: "171h-dockflare.abbrv8.com", service: "http://frontend:80", path: null },
      ],
      sidecar: null,
    },
    {
      tunnel_id: "tun-remote",
      name: "soprolink",
      status: "connected",
      connections: 4,
      is_local: false,
      has_local_sidecar: false,
      machine: "152.53.135.70 (amd64)",
      machine_key: "152.53.135.70::070R",
      host_label: "070R",
      origin_ip: "152.53.135.70",
      arch: "amd64",
      routes: [],
      sidecar: null,
    },
    {
      tunnel_id: "tun-offline",
      name: "stale-app",
      status: "disconnected",
      connections: 0,
      is_local: false,
      has_local_sidecar: false,
      machine: "unknown",
      machine_key: "offline",
      host_label: null,
      origin_ip: null,
      arch: null,
      routes: [],
      sidecar: null,
    },
  ],
  machines: {
    "98.40.139.139 (arm64)": 1,
    "98.40.139.139 (amd64)": 1,
    "152.53.135.70 (amd64)": 1,
    unknown: 1,
  },
  local_ip: "98.40.139.139",
  local_arch: "arm64",
  local_host_id: "MacBook",
  local_machine_key: "98.40.139.139::MacBook",
  total_tunnels: 4,
  total_projects: 2,
});

describe("buildHostGroups", () => {
  test("groups devices by IP and machine ID, generates URL slugs, and computes stats", () => {
    const dashboard = makeDashboard();
    const groups = buildHostGroups(dashboard);
    const tunnelById = new Map<string, TunnelInfo>(
      dashboard.tunnels.map((t) => [t.tunnel_id, t]),
    );

    expect(groups.map((g) => g.key)).toEqual([
      "98.40.139.139::MacBook",
      "98.40.139.139::171H",
      "152.53.135.70::070R",
      "offline",
    ]);
    expect(groups.map((g) => g.slug)).toEqual([
      "98.40.139.139--MacBook",
      "98.40.139.139--171H",
      "152.53.135.70--070R",
      "offline",
    ]);

    const [localGroup, host171] = groups;
    if (!localGroup || !host171) throw new Error("Expected local and 171H groups");
    expect(findHostGroup(groups, "98.40.139.139--171H")?.machineLabel).toBe("171H · amd64");
    expect(findHostDockflareUrl(host171)).toBe("https://171h-dockflare.abbrv8.com");
    expect(findHostDockflareUrl(localGroup)).toBeNull();

    const localStats = getDeviceStats(localGroup, tunnelById);
    expect(localStats).toEqual({
      projectCount: 2,
      connectedCount: 1,
      routeCount: 1,
      runningContainers: 3,
      totalContainers: 3,
      previewNames: ["alpha", "beta"],
    });

    const ipOptions = buildIpFilterOptions(groups);
    expect(ipOptions).toEqual([
      { value: "all", label: "All", count: 4 },
      { value: "98.40.139.139", label: "98.40.139.139", count: 2 },
      { value: "152.53.135.70", label: "152.53.135.70", count: 1 },
      { value: "offline", label: "Offline", count: 1 },
    ]);
  });

  test("groups multi-host agent projects onto their own devices and lists target host options", () => {
    const base = makeDashboard();
    base.agents = [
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
      {
        host_id: "199R",
        public_ip: "203.0.113.99",
        arch: "amd64",
        hostname: "vps-199",
        agent_version: "0.1.0",
        connected_at: "2026-12-13T00:00:00Z",
        last_seen: "2026-12-13T00:01:00Z",
        inventory_updated_at: null,
        container_count: 0,
        project_count: 0,
        machine_key: "203.0.113.99::199R",
      },
    ];
    base.projects.push({
      project: "anywebalert-stage",
      host_id: "161H",
      machine_key: "98.40.139.139::161H",
      origin_ip: "98.40.139.139",
      arch: "amd64",
      is_local_host: false,
      agent_connected: true,
      networks: ["anywebalert-stage_default"],
      containers: [],
      tunnel: null,
    });

    const groups = buildHostGroups(base);
    // Order: This Host -> Agent-connected hosts -> Cloudflare-only hosts -> Offline
    expect(groups.map((g) => g.key)).toEqual([
      "98.40.139.139::MacBook",
      "98.40.139.139::161H",
      "203.0.113.99::199R",
      "98.40.139.139::171H",
      "152.53.135.70::070R",
      "offline",
    ]);

    const agent161 = findHostGroup(groups, "98.40.139.139--161H");
    expect(agent161?.hasAgent).toBe(true);
    expect(agent161?.hasDockerInventory).toBe(true);
    expect(agent161?.projects.map((p) => p.project)).toEqual(["anywebalert-stage"]);

    const emptyAgent = findHostGroup(groups, "203.0.113.99--199R");
    expect(emptyAgent?.hasAgent).toBe(true);
    expect(emptyAgent?.projects).toEqual([]);

    expect(buildAvailableHostOptions(base)).toEqual([
      { hostId: "MacBook", label: "MacBook (This Host)", isLocal: true },
      { hostId: "161H", label: "161H (Agent · amd64)", isLocal: false },
      { hostId: "199R", label: "199R (Agent · amd64)", isLocal: false },
    ]);
  });
});
