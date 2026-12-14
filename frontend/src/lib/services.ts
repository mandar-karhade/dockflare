import { defaultTarget } from "@/lib/routes";
import type { ContainerEntry, Project, TunnelInfo, TunnelRoute } from "@/types/dockflare";

export interface ProjectServiceRoute {
  key: string;
  route: TunnelRoute;
}

export interface ProjectServiceItem {
  id: string;
  name: string;
  containerName: string | null;
  image: string | null;
  status: string;
  ports: number[];
  defaultTarget: string;
  source: "container" | "ingress";
  routes: ProjectServiceRoute[];
}

export interface ServiceOption {
  value: string;
  service: string;
  status?: string;
}

export const parseServiceTarget = (
  serviceUrl: string,
): { host: string; port: number | null; protocol: string } => {
  const trimmed = serviceUrl.trim();
  if (!trimmed) return { host: "", port: null, protocol: "http" };
  try {
    const parsed = new URL(trimmed.includes("://") ? trimmed : `http://${trimmed}`);
    const portNum = parsed.port ? Number.parseInt(parsed.port, 10) : null;
    return {
      host: parsed.hostname,
      port: Number.isNaN(portNum) ? null : portNum,
      protocol: parsed.protocol.replace(":", "") || "http",
    };
  } catch {
    const withoutScheme = trimmed.replace(/^[a-zA-Z]+:\/\//, "");
    const hostPort = withoutScheme.split("/")[0] ?? "";
    const [host = "", portStr = ""] = hostPort.split(":");
    const portNum = portStr ? Number.parseInt(portStr, 10) : null;
    return {
      host,
      port: Number.isNaN(portNum) ? null : portNum,
      protocol: "http",
    };
  }
};

const serviceGroupKey = (route: TunnelRoute): string => {
  const { host, port } = parseServiceTarget(route.service);
  if (!host) return route.service.trim() || "service";
  return port !== null ? `${host}:${String(port)}` : host;
};

export const countUniqueTunnelServices = (routes: TunnelRoute[]): number => {
  const keys = new Set<string>();
  for (const route of routes) {
    if (!route.hostname.trim() && !route.service.trim()) continue;
    keys.add(serviceGroupKey(route));
  }
  return keys.size;
};

const containerMatchesHost = (container: ContainerEntry, host: string): boolean => {
  if (!host) return false;
  return (
    container.service === host ||
    container.name === host ||
    container.name.endsWith(`-${host}-1`) ||
    container.name.endsWith(`_${host}_1`)
  );
};

const findMatchingContainerIndex = (
  containers: ContainerEntry[],
  route: TunnelRoute,
): number => {
  const { host, port } = parseServiceTarget(route.service);

  const exactIdx = containers.findIndex(
    (c) =>
      c.target_service_url === route.service &&
      (!c.hostname || c.hostname === route.hostname),
  );
  if (exactIdx >= 0) return exactIdx;

  const portMatchIdx = containers.findIndex(
    (c) => containerMatchesHost(c, host) && (port === null || c.ports.includes(port)),
  );
  if (portMatchIdx >= 0) return portMatchIdx;

  return containers.findIndex((c) => containerMatchesHost(c, host));
};

export const buildLocalProjectServices = (
  project: Project,
  tunnelRoutes: TunnelRoute[],
  tunnelId: string | null,
): ProjectServiceItem[] => {
  const containers = project.containers
    .filter((c) => !c.is_cloudflared)
    .sort((a, b) => (a.service ?? a.name).localeCompare(b.service ?? b.name));

  const items: ProjectServiceItem[] = containers.map((c) => ({
    id: `container:${c.container_id}`,
    name: c.service ?? c.name,
    containerName: c.service && c.name !== c.service ? c.name : null,
    image: c.image || null,
    status: c.status,
    ports: c.ports,
    defaultTarget: c.target_service_url ?? defaultTarget(c),
    source: "container",
    routes: [],
  }));

  const unmatchedGroups = new Map<string, ProjectServiceItem>();
  const keyPrefix = tunnelId ?? project.project;

  tunnelRoutes.forEach((route, idx) => {
    if (!route.hostname.trim()) return;
    const routeEntry: ProjectServiceRoute = {
      key: `${keyPrefix}:route:${String(idx)}`,
      route,
    };

    const matchIdx = findMatchingContainerIndex(containers, route);
    if (matchIdx >= 0) {
      items[matchIdx]?.routes.push(routeEntry);
      return;
    }

    const groupKey = serviceGroupKey(route);
    let extra = unmatchedGroups.get(groupKey);
    if (!extra) {
      const { host, port } = parseServiceTarget(route.service);
      extra = {
        id: `ingress:${groupKey}`,
        name: host || route.service,
        containerName: null,
        image: null,
        status: "external",
        ports: port !== null ? [port] : [],
        defaultTarget: route.service,
        source: "ingress",
        routes: [],
      };
      unmatchedGroups.set(groupKey, extra);
    }
    extra.routes.push(routeEntry);
  });

  const extraItems = Array.from(unmatchedGroups.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  return [...items, ...extraItems];
};

export const buildTunnelServices = (tunnel: TunnelInfo): ProjectServiceItem[] => {
  const grouped = new Map<string, ProjectServiceItem>();

  tunnel.routes.forEach((route, idx) => {
    const groupKey = serviceGroupKey(route);
    let item = grouped.get(groupKey);
    if (!item) {
      const { host, port } = parseServiceTarget(route.service);
      item = {
        id: `ingress:${groupKey}`,
        name: host || route.service || `service-${String(idx + 1)}`,
        containerName: null,
        image: null,
        status: tunnel.status,
        ports: port !== null ? [port] : [],
        defaultTarget: route.service,
        source: "ingress",
        routes: [],
      };
      grouped.set(groupKey, item);
    }
    item.routes.push({
      key: `${tunnel.tunnel_id}:route:${String(idx)}`,
      route,
    });
  });

  return Array.from(grouped.values()).sort((a, b) => a.name.localeCompare(b.name));
};

export const buildProjectServiceOptions = (services: ProjectServiceItem[]): ServiceOption[] => {
  const seen = new Map<string, ServiceOption>();

  const addOption = (service: string, value: string, status?: string) => {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.set(trimmed, { service, value: trimmed, status });
  };

  for (const item of services) {
    if (item.source === "container") {
      if (item.ports.length > 0) {
        for (const port of item.ports) {
          addOption(item.name, `http://${item.name}:${String(port)}`, item.status);
        }
      } else {
        addOption(item.name, `http://${item.name}`, item.status);
      }
    } else {
      addOption(item.name, item.defaultTarget, item.status);
    }

    for (const { route } of item.routes) {
      addOption(item.name, route.service, item.status);
    }
  }

  return Array.from(seen.values()).sort((a, b) => {
    const svcCmp = a.service.localeCompare(b.service);
    return svcCmp !== 0 ? svcCmp : a.value.localeCompare(b.value);
  });
};
