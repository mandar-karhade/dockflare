import { useMemo, useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronRight,
  Container,
  ExternalLink,
  Globe,
  Layers,
  Network,
  Plug,
  Search,
  Server,
  WifiOff,
} from "lucide-react";
import { formatErrorMessage } from "@/api/client";
import {
  AddDeviceModal,
  CreateTunnelModal,
  ImportTunnelModal,
} from "@/components/TunnelModals";
import { Btn, StatusDot } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import {
  buildAvailableHostOptions,
  buildHostGroups,
  findHostDockflareUrl,
  findHostGroup,
  getDeviceStats,
} from "@/lib/grouping";
import { countUniqueTunnelServices } from "@/lib/services";
import type { Project, TunnelInfo } from "@/types/dockflare";

const matchesQuery = (query: string, fields: (string | null | undefined)[]): boolean => {
  if (!query) return true;
  return fields.some((field) => field?.toLowerCase().includes(query));
};

const DockerProjectCard = ({
  deviceId,
  project,
  tunnel,
}: {
  deviceId: string;
  project: Project;
  tunnel: TunnelInfo | undefined;
}) => {
  const containers = project.containers.filter((c) => !c.is_cloudflared);
  const runningCount = containers.filter((c) => c.status === "running").length;
  const routes = tunnel?.routes ?? [];
  const tunnelStatus = project.tunnel?.status;

  return (
    <Link
      to="/devices/$deviceId/projects/$projectId"
      params={{ deviceId, projectId: project.project }}
      className="group flex flex-col justify-between rounded-xl border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-muted/25"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <StatusDot status={tunnelStatus ?? (runningCount > 0 ? "running" : "exited")} />
              <h3 className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                {project.project}
              </h3>
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {project.tunnel ? (
                <>
                  Tunnel <span className="font-mono text-foreground/80">{project.tunnel.name}</span>
                  {" · "}
                  <span className="tabular-nums">
                    {project.tunnel.status === "connected"
                      ? `${String(project.tunnel.connections)} conn`
                      : "offline"}
                  </span>
                </>
              ) : (
                "No tunnel configured"
              )}
            </p>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
            aria-hidden="true"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Container className="h-3.5 w-3.5" aria-hidden="true" />
            {runningCount}/{containers.length}{" "}
            {containers.length === 1 ? "service" : "services"} running
          </span>
          <span className="inline-flex items-center gap-1">
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            {routes.length} {routes.length === 1 ? "route" : "routes"}
          </span>
          {project.networks.length > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
              <Network className="h-3 w-3" aria-hidden="true" />
              {project.networks[0]}
              {project.networks.length > 1 ? ` +${String(project.networks.length - 1)}` : ""}
            </span>
          )}
        </div>
      </div>

      {routes.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1 border-t pt-3">
          {routes.slice(0, 2).map((route) => (
            <span
              key={`${route.hostname}-${route.path ?? ""}`}
              className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/80"
            >
              {route.hostname}
              {route.path ?? ""}
            </span>
          ))}
          {routes.length > 2 && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
              +{String(routes.length - 2)} more
            </span>
          )}
        </div>
      )}
    </Link>
  );
};

const RemoteProjectCard = ({
  deviceId,
  tunnel,
}: {
  deviceId: string;
  tunnel: TunnelInfo;
}) => {
  const serviceCount = countUniqueTunnelServices(tunnel.routes);

  return (
    <Link
      to="/devices/$deviceId/projects/$projectId"
      params={{ deviceId, projectId: tunnel.tunnel_id }}
      className="group flex flex-col justify-between rounded-xl border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-muted/25"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <StatusDot status={tunnel.status} />
              <h3 className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                {tunnel.name}
              </h3>
            </div>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
              {tunnel.status === "connected"
                ? `connected · ${String(tunnel.connections)} conn`
                : "offline"}
            </p>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
            aria-hidden="true"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            {serviceCount} {serviceCount === 1 ? "service" : "services"}
          </span>
          <span className="inline-flex items-center gap-1">
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            {tunnel.routes.length} {tunnel.routes.length === 1 ? "route" : "routes"}
          </span>
        </div>
      </div>

      {tunnel.routes.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1 border-t pt-3">
          {tunnel.routes.slice(0, 2).map((route) => (
            <span
              key={`${route.hostname}-${route.path ?? ""}`}
              className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/80"
            >
              {route.hostname}
              {route.path ?? ""}
            </span>
          ))}
          {tunnel.routes.length > 2 && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
              +{String(tunnel.routes.length - 2)} more
            </span>
          )}
        </div>
      )}
    </Link>
  );
};

export const DeviceDetailPage = () => {
  const { deviceId } = useParams({ from: "/devices/$deviceId" });
  const { data, isLoading, error } = useDashboardQuery();
  const { refreshAllMut } = useTunnelMutations();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "connected" | "other">("all");
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showAddDevice, setShowAddDevice] = useState(false);

  const tunnelById = useMemo(() => {
    const map = new Map<string, TunnelInfo>();
    for (const t of data?.tunnels ?? []) {
      map.set(t.tunnel_id, t);
    }
    return map;
  }, [data]);

  const groups = useMemo(() => (data ? buildHostGroups(data) : []), [data]);
  const device = useMemo(() => findHostGroup(groups, deviceId), [groups, deviceId]);
  const hostOptions = useMemo(() => (data ? buildAvailableHostOptions(data) : []), [data]);

  const filtered = useMemo(() => {
    if (!device) return { projects: [], tunnels: [], standalone: [] };
    const query = search.trim().toLowerCase();

    const projects = device.projects.filter((project) => {
      const isConnected = project.tunnel?.status === "connected";
      if (statusFilter === "connected" && !isConnected) return false;
      if (statusFilter === "other" && isConnected) return false;
      if (!query) return true;
      const tunnel = project.tunnel ? tunnelById.get(project.tunnel.tunnel_id) : undefined;
      return matchesQuery(query, [
        project.project,
        project.tunnel?.name,
        ...project.networks,
        ...project.containers.flatMap((c) => [c.name, c.service, c.hostname, c.image]),
        ...(tunnel?.routes.flatMap((r) => [r.hostname, r.service, r.path]) ?? []),
      ]);
    });

    const tunnels = device.tunnels.filter((tunnel) => {
      const isConnected = tunnel.status === "connected";
      if (statusFilter === "connected" && !isConnected) return false;
      if (statusFilter === "other" && isConnected) return false;
      if (!query) return true;
      return matchesQuery(query, [
        tunnel.name,
        tunnel.origin_ip,
        tunnel.host_label,
        ...tunnel.routes.flatMap((r) => [r.hostname, r.service, r.path]),
      ]);
    });

    const standalone = device.standalone.filter((c) => {
      if (statusFilter === "connected") return false;
      if (!query) return true;
      return matchesQuery(query, [c.name, c.image, c.service]);
    });

    return { projects, tunnels, standalone };
  }, [device, search, statusFilter, tunnelById]);

  if (isLoading) return <p className="text-muted-foreground">Loading device...</p>;
  if (error) {
    return (
      <div
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
      >
        Failed to load dashboard: {formatErrorMessage(error, "Unexpected error")}
      </div>
    );
  }
  if (!data) return null;

  if (!device) {
    return (
      <div className="space-y-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Devices
        </Link>
        <div className="rounded-xl border p-6 text-sm text-muted-foreground">
          Device <span className="font-mono font-semibold text-foreground">{deviceId}</span> was not
          found.
        </div>
      </div>
    );
  }

  const stats = getDeviceStats(device, tunnelById);
  const hostDockflareUrl = findHostDockflareUrl(device);
  const Icon = device.isOffline ? WifiOff : Server;
  const totalCount = device.projects.length + device.tunnels.length;
  const otherCount = totalCount - stats.connectedCount;
  const suggestedHost = device.hostId ?? device.machineLabel.split(" · ")[0] ?? "host";

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
      >
        <Link to="/" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Devices
        </Link>
        <span>/</span>
        <span className="font-mono font-semibold text-foreground">{device.ip}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
          {device.machineLabel}
        </span>
      </nav>

      {/* Device Header Card */}
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <h1 className="font-mono text-base font-semibold text-foreground">{device.ip}</h1>
              <span className="rounded bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                {device.machineLabel}
              </span>
              {device.isLocalHost && (
                <span className="rounded bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                  This Host
                </span>
              )}
              {device.hasAgent && (
                <span className="rounded bg-green-500/15 px-2 py-0.5 text-xs font-medium text-green-700 dark:text-green-400">
                  Agent connected
                </span>
              )}
              {!device.hasDockerInventory && !device.isOffline && (
                <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  Cloudflare only
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
              <span>
                <strong className="font-semibold text-foreground">{stats.projectCount}</strong>{" "}
                {device.isOffline
                  ? stats.projectCount === 1
                    ? "tunnel"
                    : "tunnels"
                  : stats.projectCount === 1
                    ? "project"
                    : "projects"}
              </span>
              {!device.isOffline && (
                <span>
                  <strong className="font-semibold text-foreground">{stats.connectedCount}</strong>{" "}
                  connected
                </span>
              )}
              <span>
                <strong className="font-semibold text-foreground">{stats.routeCount}</strong>{" "}
                {stats.routeCount === 1 ? "route" : "routes"}
              </span>
              {device.hasDockerInventory && stats.totalContainers > 0 && (
                <span>
                  <strong className="font-semibold text-foreground">
                    {stats.runningContainers}/{stats.totalContainers}
                  </strong>{" "}
                  containers running
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!device.hasDockerInventory && !device.isOffline && (
              <Btn
                onClick={() => {
                  setShowAddDevice(true);
                }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                  Connect Agent
                </span>
              </Btn>
            )}
            {hostDockflareUrl && (
              <a
                href={hostDockflareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                Open host Dockflare
                <ExternalLink className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              </a>
            )}
            <Btn
              variant="primary"
              onClick={() => {
                setShowCreate(true);
              }}
            >
              New Tunnel
            </Btn>
            <Btn
              onClick={() => {
                setShowImport(true);
              }}
            >
              Import
            </Btn>
            <Btn
              onClick={() => {
                refreshAllMut.mutate();
              }}
              disabled={refreshAllMut.isPending}
            >
              {refreshAllMut.isPending ? "Refreshing..." : "Refresh"}
            </Btn>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search projects on this device"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
            placeholder="Search projects, services, hostnames..."
            className="h-7 w-full rounded border bg-background pl-8 pr-2.5 text-xs"
          />
        </div>

        {!device.isOffline && totalCount > 0 && (
          <div className="ml-auto flex gap-0.5 rounded-lg bg-muted p-0.5">
            <button
              type="button"
              onClick={() => {
                setStatusFilter("all");
              }}
              className={`rounded px-2 py-1 text-xs font-medium tabular-nums ${statusFilter === "all" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              All ({totalCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setStatusFilter("connected");
              }}
              className={`rounded px-2 py-1 text-xs font-medium tabular-nums ${statusFilter === "connected" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Connected ({stats.connectedCount})
            </button>
            {otherCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("other");
                }}
                className={`rounded px-2 py-1 text-xs font-medium tabular-nums ${statusFilter === "other" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                Unexposed ({otherCount})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Projects Grid */}
      {filtered.projects.length === 0 &&
      filtered.tunnels.length === 0 &&
      filtered.standalone.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          <p>
            {totalCount === 0
              ? "No Docker projects or tunnels found on this device yet."
              : "No matching projects on this device."}
          </p>
          {(search || statusFilter !== "all") && (
            <div className="mt-3">
              <Btn
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                }}
              >
                Clear filters
              </Btn>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {(filtered.projects.length > 0 || filtered.tunnels.length > 0) && (
            <section aria-label="Projects" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  {device.isOffline ? "Offline tunnels" : "Projects"}{" "}
                  <span className="font-normal tabular-nums text-muted-foreground">
                    ({filtered.projects.length + filtered.tunnels.length})
                  </span>
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filtered.projects.map((project) => (
                  <DockerProjectCard
                    key={`${project.machine_key ?? device.key}:${project.project}`}
                    deviceId={device.slug}
                    project={project}
                    tunnel={project.tunnel ? tunnelById.get(project.tunnel.tunnel_id) : undefined}
                  />
                ))}
                {filtered.tunnels.map((tunnel) => (
                  <RemoteProjectCard
                    key={tunnel.tunnel_id}
                    deviceId={device.slug}
                    tunnel={tunnel}
                  />
                ))}
              </div>
            </section>
          )}

          {filtered.standalone.length > 0 && (
            <section aria-label="Standalone containers" className="space-y-3">
              <h2 className="text-sm font-semibold text-foreground">
                Standalone containers{" "}
                <span className="font-normal tabular-nums text-muted-foreground">
                  ({filtered.standalone.length})
                </span>
              </h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {filtered.standalone.map((container) => (
                  <article key={container.container_id} className="rounded-xl border bg-card p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <StatusDot status={container.status} />
                          <span className="truncate font-mono text-sm font-semibold text-foreground">
                            {container.name}
                          </span>
                        </div>
                        <div className="truncate font-mono text-xs text-muted-foreground">
                          {container.image}
                        </div>
                      </div>
                      {container.ports.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {container.ports.map((port) => (
                            <span
                              key={port}
                              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground"
                            >
                              :{port}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <CreateTunnelModal
        open={showCreate}
        onClose={() => {
          setShowCreate(false);
        }}
        hostId={device.hasDockerInventory ? device.hostId : undefined}
        hostOptions={hostOptions}
      />
      <ImportTunnelModal
        open={showImport}
        onClose={() => {
          setShowImport(false);
        }}
        defaultHostId={device.hasDockerInventory ? device.hostId : undefined}
        hostOptions={hostOptions}
      />
      <AddDeviceModal
        open={showAddDevice}
        onClose={() => {
          setShowAddDevice(false);
        }}
        agentAuthEnabled={Boolean(data.agent_auth_enabled)}
        suggestedHostId={suggestedHost}
      />
    </div>
  );
};
