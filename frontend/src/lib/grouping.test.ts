import { describe, expect, test } from "vitest";
import { buildHostGroups, buildIpFilterOptions } from "@/lib/grouping";
import type { DashboardResponse } from "@/types/dockflare";

const makeDashboard = (): DashboardResponse => ({
  projects: [
    {
      project: "beta",
      networks: ["beta_default"],
      containers: [],
      tunnel: null,
    },
    {
      project: "alpha",
      networks: ["alpha_default"],
      containers: [],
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
      sidecar: { name: "cftunnel-alpha", project: "alpha", networks: ["alpha_default"], status: "running" },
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
      routes: [{ hostname: "171h-dockflare.abbrv8.com", service: "http://frontend:80", path: null }],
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
  test("groups by IP and machine ID, pinning This Host first and Offline last", () => {
    const groups = buildHostGroups(makeDashboard());

    expect(groups.map((g) => g.key)).toEqual([
      "98.40.139.139::MacBook",
      "98.40.139.139::171H",
      "152.53.135.70::070R",
      "offline",
    ]);
    expect(groups[0]?.isLocalHost).toBe(true);
    expect(groups[0]?.projects.map((p) => p.project)).toEqual(["alpha", "beta"]);
    expect(groups[0]?.standalone.map((c) => c.name)).toEqual(["watchtower"]);
    expect(groups[1]?.machineLabel).toBe("171H · amd64");
    expect(groups[2]?.machineLabel).toBe("070R · amd64");
    expect(groups[3]?.isOffline).toBe(true);

    const ipOptions = buildIpFilterOptions(groups);
    expect(ipOptions).toEqual([
      { value: "all", label: "All", count: 5 },
      { value: "98.40.139.139", label: "98.40.139.139", count: 3 },
      { value: "152.53.135.70", label: "152.53.135.70", count: 1 },
      { value: "offline", label: "Offline", count: 1 },
    ]);
  });
});
