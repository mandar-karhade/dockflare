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
  hostId: string | null;
  isLocalHost: boolean;
  hasAgent: boolean;
  hasDockerInventory: boolean;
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

export interface HostOption {
  hostId: string;
  label: string;
  isLocal: boolean;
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

  const ensureGroup = (params: {
    key: string;
    ip: string;
    machineLabel: string;
    hostId: string | null;
    isLocalHost: boolean;
    hasAgent: boolean;
    isOffline: boolean;
  }): HostGroup => {
    let group = groups.get(params.key);
    if (!group) {
      group = {
        key: params.key,
        slug: toDeviceSlug(params.key),
        ip: params.ip,
        machineLabel: params.machineLabel,
        hostId: params.hostId,
        isLocalHost: params.isLocalHost,
        hasAgent: params.hasAgent,
        hasDockerInventory: params.isLocalHost || params.hasAgent,
        isOffline: params.isOffline,
        projects: [],
        tunnels: [],
        standalone: [],
      };
      groups.set(params.key, group);
    } else {
      if (params.hasAgent) {
        group.hasAgent = true;
        group.hasDockerInventory = true;
      }
      if (params.isLocalHost) {
        group.isLocalHost = true;
        group.hasDockerInventory = true;
      }
      if (!group.hostId && params.hostId) {
        group.hostId = params.hostId;
      }
    }
    return group;
  };

  // 1. Seed connected agents so even empty freshly-connected hosts appear immediately
  for (const agent of data.agents ?? []) {
    const isHubHost = Boolean(
      data.has_local_docker !== false && localHostId && agent.host_id === localHostId,
    );
    const key = isHubHost
      ? localKey
      : (agent.machine_key ?? `${agent.public_ip ?? "agent"}::${agent.host_id}`);
    ensureGroup({
      key,
      ip: agent.public_ip ?? "Agent Host",
      machineLabel: formatMachineLabel(agent.host_id, agent.arch, agent.host_id),
      hostId: agent.host_id,
      isLocalHost: isHubHost,
      hasAgent: !isHubHost,
      isOffline: false,
    });
  }

  // 2. Group Docker Compose projects by their owning host (local Hub OR connected Agent)
  for (const project of data.projects) {
    const isProjectLocal =
      project.is_local_host ?? (!project.agent_connected && (!project.machine_key || project.machine_key === localKey));
    const hasAgent = Boolean(project.agent_connected);
    const key = isProjectLocal
      ? localKey
      : (project.machine_key ?? `${project.origin_ip ?? "agent"}::${project.host_id ?? "host"}`);
    const group = ensureGroup({
      key,
      ip: isProjectLocal ? localIp : (project.origin_ip ?? "Agent Host"),
      machineLabel: isProjectLocal
        ? formatMachineLabel(localHostId, localArch, "local")
        : formatMachineLabel(project.host_id, project.arch, project.host_id ?? "Host"),
      hostId: isProjectLocal ? localHostId : (project.host_id ?? null),
      isLocalHost: isProjectLocal,
      hasAgent,
      isOffline: false,
    });
    group.projects.push(project);
  }

  // 3. Group standalone non-cloudflared containers by their owning host
  for (const container of data.standalone) {
    if (container.is_cloudflared) continue;
    const isContainerLocal =
      container.is_local_host ??
      (!container.agent_connected && (!container.machine_key || container.machine_key === localKey));
    const hasAgent = Boolean(container.agent_connected);
    const key = isContainerLocal
      ? localKey
      : (container.machine_key ??
        `${container.origin_ip ?? "agent"}::${container.host_id ?? "host"}`);
    const group = ensureGroup({
      key,
      ip: isContainerLocal ? localIp : (container.origin_ip ?? "Agent Host"),
      machineLabel: isContainerLocal
        ? formatMachineLabel(localHostId, localArch, "local")
        : formatMachineLabel(container.host_id, container.arch, container.host_id ?? "Host"),
      hostId: isContainerLocal ? localHostId : (container.host_id ?? null),
      isLocalHost: isContainerLocal,
      hasAgent,
      isOffline: false,
    });
    group.standalone.push(container);
  }

  // 4. Group unassociated tunnels (including Cloudflare-only fallback hosts & offline tunnels)
  for (const tunnel of data.tunnels) {
    if (associatedTunnelIds.has(tunnel.tunnel_id)) continue;

    const isLocalTunnel = Boolean(tunnel.has_local_sidecar) || tunnel.machine_key === localKey;
    const hasAgent = Boolean(tunnel.agent_connected);
    const key = isLocalTunnel ? localKey : tunnelGroupKey(tunnel);
    const isOffline =
      !isLocalTunnel &&
      !hasAgent &&
      (key === "offline" || (!tunnel.origin_ip && tunnel.machine === "unknown"));

    const group = ensureGroup({
      key,
      ip: isOffline
        ? "Offline / Unknown IP"
        : isLocalTunnel
          ? localIp
          : (tunnel.origin_ip ?? tunnel.machine),
      machineLabel: isOffline
        ? "No active connector"
        : formatMachineLabel(
            isLocalTunnel ? localHostId : (tunnel.host_id ?? tunnel.host_label),
            isLocalTunnel ? localArch : tunnel.arch,
            tunnel.machine,
          ),
      hostId: isLocalTunnel ? localHostId : (tunnel.host_id ?? null),
      isLocalHost: isLocalTunnel,
      hasAgent,
      isOffline,
    });
    group.tunnels.push(tunnel);
  }

  for (const group of groups.values()) {
    group.projects.sort((a, b) => a.project.localeCompare(b.project));
    group.tunnels.sort((a, b) => a.name.localeCompare(b.name));
    group.standalone.sort((a, b) => a.name.localeCompare(b.name));
  }

  const sorted = Array.from(groups.values()).sort((a, b) => {
    if (a.isLocalHost !== b.isLocalHost) return a.isLocalHost ? -1 : 1;
    if (a.isOffline !== b.isOffline) return a.isOffline ? 1 : -1;
    if (a.hasAgent !== b.hasAgent) return a.hasAgent ? -1 : 1;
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

export const buildAvailableHostOptions = (data: DashboardResponse): HostOption[] => {
  const options: HostOption[] = [];
  const seen = new Set<string>();

  if (data.has_local_docker !== false && data.local_host_id) {
    options.push({
      hostId: data.local_host_id,
      label: `${data.local_host_id} (This Host)`,
      isLocal: true,
    });
    seen.add(data.local_host_id);
  }

  for (const agent of data.agents ?? []) {
    if (seen.has(agent.host_id)) continue;
    options.push({
      hostId: agent.host_id,
      label: `${agent.host_id} (Agent · ${agent.arch})`,
      isLocal: false,
    });
    seen.add(agent.host_id);
  }

  return options;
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
      routeCount +=
        tunnelById.get(project.tunnel.tunnel_id)?.routes.length ?? project.tunnel.route_count;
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
  if (group.isLocalHost || group.isOffline || group.hasAgent) return null;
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
