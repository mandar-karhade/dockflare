import { sanitizeHostname } from "@/lib/routes";
import type {
  ContainerEntry,
  DashboardResponse,
  Project,
  TunnelInfo,
} from "@/types/dockflare";

export interface HostGroup {
  key: string;
  slug: string;
  ip: string;
  machineLabel: string;
  isLocalHost: boolean;
  isOffline: boolean;
  projects: Project[];
  tunnels: TunnelInfo[];
  standalone: ContainerEntry[];
}

export interface IpFilterOption {
  value: string;
  label: string;
  count: number;
}

export interface DeviceStats {
  projectCount: number;
  connectedCount: number;
  routeCount: number;
  runningContainers: number;
  totalContainers: number;
  previewNames: string[];
}

export const toDeviceSlug = (key: string): string =>
  key.replace(/::/g, "--").replace(/[^a-zA-Z0-9._-]/g, "-");

const formatMachineLabel = (
  hostLabel: string | null | undefined,
  arch: string | null | undefined,
  fallbackMachine: string,
): string => {
  const parts: string[] = [];
  if (hostLabel) parts.push(hostLabel);
  if (arch && !parts.includes(arch)) parts.push(arch);
  if (parts.length > 0) return parts.join(" · ");
  if (fallbackMachine && fallbackMachine !== "unknown") return fallbackMachine;
  return "Host";
};

const tunnelGroupKey = (tunnel: TunnelInfo): string => {
  if (tunnel.machine_key) return tunnel.machine_key;
  if (tunnel.origin_ip && tunnel.host_label) return `${tunnel.origin_ip}::${tunnel.host_label}`;
  if (tunnel.origin_ip && tunnel.arch) return `${tunnel.origin_ip}::${tunnel.arch}`;
  if (tunnel.origin_ip) return tunnel.origin_ip;
  if (tunnel.machine && tunnel.machine !== "unknown") return tunnel.machine;
  return "offline";
};

export const buildHostGroups = (data: DashboardResponse): HostGroup[] => {
  const localIp = data.local_ip ?? "Local Host";
  const localHostId = data.local_host_id ?? null;
  const localArch = data.local_arch ?? null;
  const localKey =
    data.local_machine_key ?? `${data.local_ip ?? "local"}::${localHostId ?? "this-host"}`;

  const associatedTunnelIds = new Set<string>();
  for (const project of data.projects) {
    if (project.tunnel) {
      associatedTunnelIds.add(project.tunnel.tunnel_id);
    }
  }

  const groups = new Map<string, HostGroup>();

  const standaloneContainers = data.standalone.filter((c) => !c.is_cloudflared);
  if (data.projects.length > 0 || standaloneContainers.length > 0) {
    groups.set(localKey, {
      key: localKey,
      slug: toDeviceSlug(localKey),
      ip: localIp,
      machineLabel: formatMachineLabel(localHostId, localArch, "local"),
      isLocalHost: true,
      isOffline: false,
      projects: [...data.projects].sort((a, b) => a.project.localeCompare(b.project)),
      tunnels: [],
      standalone: [...standaloneContainers].sort((a, b) => a.name.localeCompare(b.name)),
    });
  }

  for (const tunnel of data.tunnels) {
    if (associatedTunnelIds.has(tunnel.tunnel_id)) continue;

    const isLocalTunnel = Boolean(tunnel.has_local_sidecar) || tunnel.machine_key === localKey;
    const key = isLocalTunnel ? localKey : tunnelGroupKey(tunnel);
    const isOffline =
      key === "offline" || (!isLocalTunnel && !tunnel.origin_ip && tunnel.machine === "unknown");

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        slug: toDeviceSlug(key),
        ip: isOffline ? "Offline / Unknown IP" : (tunnel.origin_ip ?? tunnel.machine),
        machineLabel: isOffline
          ? "No active connector"
          : formatMachineLabel(
              isLocalTunnel ? localHostId : tunnel.host_label,
              isLocalTunnel ? localArch : tunnel.arch,
              tunnel.machine,
            ),
        isLocalHost: isLocalTunnel,
        isOffline,
        projects: [],
        tunnels: [],
        standalone: [],
      };
      groups.set(key, group);
    }
    group.tunnels.push(tunnel);
  }

  for (const group of groups.values()) {
    group.tunnels.sort((a, b) => a.name.localeCompare(b.name));
  }

  const sorted = Array.from(groups.values()).sort((a, b) => {
    if (a.isLocalHost !== b.isLocalHost) return a.isLocalHost ? -1 : 1;
    if (a.isOffline !== b.isOffline) return a.isOffline ? 1 : -1;
    const aSameLocalIp = Boolean(data.local_ip && a.ip === data.local_ip);
    const bSameLocalIp = Boolean(data.local_ip && b.ip === data.local_ip);
    if (aSameLocalIp !== bSameLocalIp) return aSameLocalIp ? -1 : 1;
    const aCount = a.projects.length + a.tunnels.length;
    const bCount = b.projects.length + b.tunnels.length;
    if (aCount !== bCount) return bCount - aCount;
    const ipCmp = a.ip.localeCompare(b.ip);
    return ipCmp !== 0 ? ipCmp : a.machineLabel.localeCompare(b.machineLabel);
  });

  // Guarantee unique slugs even if distinct host labels normalize identically.
  const usedSlugs = new Set<string>();
  for (const group of sorted) {
    let candidate = group.slug;
    let suffix = 2;
    while (usedSlugs.has(candidate)) {
      candidate = `${group.slug}-${String(suffix)}`;
      suffix += 1;
    }
    group.slug = candidate;
    usedSlugs.add(candidate);
  }

  return sorted;
};

export const findHostGroup = (groups: HostGroup[], deviceId: string): HostGroup | null =>
  groups.find((group) => group.slug === deviceId || group.key === deviceId) ?? null;

export const findDeviceForProject = (
  groups: HostGroup[],
  projectName: string,
): HostGroup | null =>
  groups.find((group) => group.projects.some((p) => p.project === projectName)) ?? null;

export const findDeviceForTunnel = (groups: HostGroup[], tunnelId: string): HostGroup | null =>
  groups.find(
    (group) =>
      group.tunnels.some((t) => t.tunnel_id === tunnelId) ||
      group.projects.some((p) => p.tunnel?.tunnel_id === tunnelId),
  ) ?? null;

export const getDeviceStats = (
  group: HostGroup,
  tunnelById: Map<string, TunnelInfo>,
): DeviceStats => {
  const projectCount = group.projects.length + group.tunnels.length;
  const connectedCount =
    group.projects.filter((p) => p.tunnel?.status === "connected").length +
    group.tunnels.filter((t) => t.status === "connected").length;

  let routeCount = 0;
  let runningContainers = 0;
  let totalContainers = 0;

  for (const project of group.projects) {
    const containers = project.containers.filter((c) => !c.is_cloudflared);
    totalContainers += containers.length;
    runningContainers += containers.filter((c) => c.status === "running").length;
    if (project.tunnel) {
      routeCount += tunnelById.get(project.tunnel.tunnel_id)?.routes.length ?? project.tunnel.route_count;
    }
  }

  for (const container of group.standalone) {
    totalContainers += 1;
    if (container.status === "running") runningContainers += 1;
  }

  for (const tunnel of group.tunnels) {
    routeCount += tunnel.routes.length;
  }

  const previewNames = [
    ...group.projects.map((p) => p.project),
    ...group.tunnels.map((t) => t.name),
  ];

  return {
    projectCount,
    connectedCount,
    routeCount,
    runningContainers,
    totalContainers,
    previewNames,
  };
};

export const findHostDockflareUrl = (group: HostGroup): string | null => {
  if (group.isLocalHost || group.isOffline) return null;
  const dockflareTunnels = group.tunnels.filter(
    (t) => t.status === "connected" && t.name.toLowerCase().includes("dockflare"),
  );
  for (const tunnel of dockflareTunnels) {
    const route = tunnel.routes.find((r) => r.hostname.trim().length > 0);
    if (route) {
      const host = sanitizeHostname(route.hostname);
      if (host) return `https://${host}`;
    }
  }
  return null;
};

export const buildIpFilterOptions = (groups: HostGroup[]): IpFilterOption[] => {
  const byIp = new Map<string, number>();
  let offlineCount = 0;

  for (const group of groups) {
    if (group.isOffline) {
      offlineCount += 1;
    } else {
      byIp.set(group.ip, (byIp.get(group.ip) ?? 0) + 1);
    }
  }

  const options: IpFilterOption[] = [{ value: "all", label: "All", count: groups.length }];
  for (const [ip, count] of byIp.entries()) {
    options.push({ value: ip, label: ip, count });
  }
  if (offlineCount > 0) {
    options.push({ value: "offline", label: "Offline", count: offlineCount });
  }
  return options;
};
