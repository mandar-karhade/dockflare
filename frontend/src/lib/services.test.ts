import { describe, expect, test } from "vitest";
import {
  buildLocalProjectServices,
  buildProjectServiceOptions,
  buildTunnelServices,
  countUniqueTunnelServices,
  parseServiceTarget,
} from "@/lib/services";
import type { Project, TunnelInfo } from "@/types/dockflare";

describe("services helpers", () => {
  test("parseServiceTarget parses scheme, host, and port", () => {
    expect(parseServiceTarget("http://app:5550")).toEqual({
      host: "app",
      port: 5550,
      protocol: "http",
    });
    expect(parseServiceTarget("https://127.0.0.1:18080/health")).toEqual({
      host: "127.0.0.1",
      port: 18080,
      protocol: "https",
    });
    expect(parseServiceTarget("http://backend")).toEqual({
      host: "backend",
      port: null,
      protocol: "http",
    });
  });

  test("buildLocalProjectServices groups multi-route and unexposed services into cards", () => {
    const project: Project = {
      project: "medtech",
      networks: ["medtech_default"],
      containers: [
        {
          container_id: "c-web",
          name: "medtech-web-1",
          service: "web",
          image: "nginx:alpine",
          status: "running",
          ports: [3000],
          networks: ["medtech_default"],
          is_cloudflared: false,
          hostname: "app.medtech.test",
          target_service_url: "http://web:3000",
          tunnel_name: "medtech",
          tunnel_id: "tun-1",
        },
        {
          container_id: "c-db",
          name: "medtech-db-1",
          service: "db",
          image: "postgres:16",
          status: "running",
          ports: [5432],
          networks: ["medtech_default"],
          is_cloudflared: false,
          hostname: null,
          target_service_url: null,
          tunnel_name: null,
          tunnel_id: null,
        },
        {
          container_id: "c-cf",
          name: "cftunnel-medtech",
          service: null,
          image: "cloudflare/cloudflared:latest",
          status: "running",
          ports: [],
          networks: ["medtech_default"],
          is_cloudflared: true,
          hostname: null,
          target_service_url: null,
          tunnel_name: null,
          tunnel_id: null,
        },
      ],
      tunnel: null,
    };

    const services = buildLocalProjectServices(
      project,
      [
        { hostname: "app.medtech.test", service: "http://web:3000", path: null },
        { hostname: "www.medtech.test", service: "http://web:3000", path: "/docs" },
        { hostname: "metrics.medtech.test", service: "http://prometheus:9090", path: null },
      ],
      "tun-1",
    );

    expect(services.map((s) => s.name)).toEqual(["db", "web", "prometheus"]);
    expect(services[0]?.routes).toHaveLength(0);
    expect(services[0]?.defaultTarget).toBe("http://db:5432");
    expect(services[1]?.routes.map((r) => r.route.hostname)).toEqual([
      "app.medtech.test",
      "www.medtech.test",
    ]);
    expect(services[2]?.source).toBe("ingress");
    expect(services[2]?.ports).toEqual([9090]);
  });

  test("buildTunnelServices groups duplicate service targets into one service card", () => {
    const tunnel: TunnelInfo = {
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
      routes: [
        { hostname: "api.sopro.test", service: "http://backend:5571", path: null },
        { hostname: "app.sopro.test", service: "http://web:5570", path: null },
        { hostname: "www.sopro.test", service: "http://web:5570", path: null },
      ],
      sidecar: null,
    };

    const services = buildTunnelServices(tunnel);
    expect(countUniqueTunnelServices(tunnel.routes)).toBe(2);
    expect(services.map((s) => s.name)).toEqual(["backend", "web"]);
    expect(services[0]?.ports).toEqual([5571]);
    expect(services[1]?.routes).toHaveLength(2);
    expect(buildProjectServiceOptions(services)).toEqual([
      { service: "backend", value: "http://backend:5571", status: "connected" },
      { service: "web", value: "http://web:5570", status: "connected" },
    ]);
  });
});
