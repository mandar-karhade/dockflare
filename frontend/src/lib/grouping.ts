import type {
  ContainerEntry,
  DashboardResponse,
  Project,
  TunnelInfo,
} from "@/types/dockflare";

export interface HostGroup {
  key: string;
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
    const isOffline = key === "offline" || (!isLocalTunnel && !tunnel.origin_ip && tunnel.machine === "unknown");

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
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

  return Array.from(groups.values()).sort((a, b) => {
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
};

export const buildIpFilterOptions = (groups: HostGroup[]): IpFilterOption[] => {
  const byIp = new Map<string, number>();
  let total = 0;
  let offlineCount = 0;

  for (const group of groups) {
    const count = group.projects.length + group.tunnels.length;
    total += count;
    if (group.isOffline) {
      offlineCount += count;
    } else {
      byIp.set(group.ip, (byIp.get(group.ip) ?? 0) + count);
    }
  }

  const options: IpFilterOption[] = [{ value: "all", label: "All", count: total }];
  for (const [ip, count] of byIp.entries()) {
    options.push({ value: ip, label: ip, count });
  }
  if (offlineCount > 0) {
    options.push({ value: "offline", label: "Offline", count: offlineCount });
  }
  return options;
};
