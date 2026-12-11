import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Search, Server, WifiOff } from "lucide-react";
import { formatErrorMessage } from "@/api/client";
import { CreateTunnelModal, ImportTunnelModal } from "@/components/TunnelModals";
import { Btn, StatusDot } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import {
  buildHostGroups,
  buildIpFilterOptions,
  getDeviceStats,
  type HostGroup,
} from "@/lib/grouping";
import type { Project, TunnelInfo } from "@/types/dockflare";

const matchesQuery = (query: string, fields: (string | null | undefined)[]): boolean => {
  if (!query) return true;
  return fields.some((field) => field?.toLowerCase().includes(query));
};

interface MatchedDevice {
  group: HostGroup;
  matchedProjects: Project[];
  matchedTunnels: TunnelInfo[];
  matchedStandaloneCount: number;
}

const DeviceCard = ({
  match,
  tunnelById,
  hasSearch,
}: {
  match: MatchedDevice;
  tunnelById: Map<string, TunnelInfo>;
  hasSearch: boolean;
}) => {
  const { group, matchedProjects, matchedTunnels } = match;
  const stats = getDeviceStats(group, tunnelById);
  const Icon = group.isOffline ? WifiOff : Server;

  const statusTone = group.isOffline
    ? "disconnected"
    : stats.connectedCount > 0 || stats.runningContainers > 0
      ? "connected"
      : "exited";

  const body = (
    <>
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusDot status={statusTone} />
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate font-mono text-sm font-semibold text-foreground group-hover:text-primary">
                {group.ip}
              </span>
              {group.isLocalHost && (
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                  This Host
                </span>
              )}
            </div>
            <div className="font-mono text-xs text-muted-foreground">{group.machineLabel}</div>
          </div>
          <ChevronRight
            className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
            aria-hidden="true"
          />
        </div>

        {/* Metrics row */}
        <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/25 px-3 py-2 text-xs">
          <div>
            <div className="text-[11px] text-muted-foreground">
              {group.isOffline ? "Tunnels" : "Projects"}
            </div>
            <div className="font-semibold tabular-nums text-foreground">{stats.projectCount}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Connected</div>
            <div className="font-semibold tabular-nums text-foreground">{stats.connectedCount}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Routes</div>
            <div className="font-semibold tabular-nums text-foreground">{stats.routeCount}</div>
          </div>
        </div>

        {group.isLocalHost && stats.totalContainers > 0 && (
          <div className="text-xs tabular-nums text-muted-foreground">
            {stats.runningContainers}/{stats.totalContainers} local containers running
          </div>
        )}
      </div>

      {/* Project preview chips or direct search-hit links */}
      {hasSearch && (matchedProjects.length > 0 || matchedTunnels.length > 0) ? (
        <div className="mt-3 space-y-1.5 border-t pt-3">
          <div className="text-[11px] font-medium text-muted-foreground">Matching projects</div>
          <div className="flex flex-wrap gap-1.5">
            {matchedProjects.slice(0, 4).map((project) => (
              <Link
                key={project.project}
                to="/devices/$deviceId/projects/$projectId"
                params={{ deviceId: group.slug, projectId: project.project }}
                className="rounded border bg-background px-2 py-0.5 font-mono text-[11px] text-primary hover:border-primary/50 hover:bg-muted/40"
              >
                {project.project}
              </Link>
            ))}
            {matchedTunnels.slice(0, 4).map((tunnel) => (
              <Link
                key={tunnel.tunnel_id}
                to="/devices/$deviceId/projects/$projectId"
                params={{ deviceId: group.slug, projectId: tunnel.tunnel_id }}
                className="rounded border bg-background px-2 py-0.5 font-mono text-[11px] text-primary hover:border-primary/50 hover:bg-muted/40"
              >
                {tunnel.name}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        stats.previewNames.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1 border-t pt-3">
            {stats.previewNames.slice(0, 4).map((name) => (
              <span
                key={name}
                className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/80"
              >
                {name}
              </span>
            ))}
            {stats.previewNames.length > 4 && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                +{String(stats.previewNames.length - 4)} more
              </span>
            )}
          </div>
        )
      )}
    </>
  );

  if (hasSearch) {
    return (
      <article
        aria-label={`${group.ip} ${group.machineLabel}`}
        className="flex flex-col justify-between rounded-xl border bg-card p-4 transition-colors hover:border-primary/40"
      >
        <Link
          to="/devices/$deviceId"
          params={{ deviceId: group.slug }}
          className="group block"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusDot status={statusTone} />
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-mono text-sm font-semibold text-foreground group-hover:text-primary">
                  {group.ip}
                </span>
                {group.isLocalHost && (
                  <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                    This Host
                  </span>
                )}
              </div>
              <div className="font-mono text-xs text-muted-foreground">{group.machineLabel}</div>
            </div>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
              aria-hidden="true"
            />
          </div>
        </Link>

        <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border bg-muted/25 px-3 py-2 text-xs">
          <div>
            <div className="text-[11px] text-muted-foreground">
              {group.isOffline ? "Tunnels" : "Projects"}
            </div>
            <div className="font-semibold tabular-nums text-foreground">{stats.projectCount}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Connected</div>
            <div className="font-semibold tabular-nums text-foreground">{stats.connectedCount}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Routes</div>
            <div className="font-semibold tabular-nums text-foreground">{stats.routeCount}</div>
          </div>
        </div>

        {(matchedProjects.length > 0 || matchedTunnels.length > 0) && (
          <div className="mt-3 space-y-1.5 border-t pt-3">
            <div className="text-[11px] font-medium text-muted-foreground">Matching projects</div>
            <div className="flex flex-wrap gap-1.5">
              {matchedProjects.slice(0, 6).map((project) => (
                <Link
                  key={project.project}
                  to="/devices/$deviceId/projects/$projectId"
                  params={{ deviceId: group.slug, projectId: project.project }}
                  className="rounded border bg-background px-2 py-0.5 font-mono text-[11px] text-primary hover:border-primary/50 hover:bg-muted/40"
                >
                  {project.project}
                </Link>
              ))}
              {matchedTunnels.slice(0, 6).map((tunnel) => (
                <Link
                  key={tunnel.tunnel_id}
                  to="/devices/$deviceId/projects/$projectId"
                  params={{ deviceId: group.slug, projectId: tunnel.tunnel_id }}
                  className="rounded border bg-background px-2 py-0.5 font-mono text-[11px] text-primary hover:border-primary/50 hover:bg-muted/40"
                >
                  {tunnel.name}
                </Link>
              ))}
            </div>
          </div>
        )}
      </article>
    );
  }

  return (
    <Link
      to="/devices/$deviceId"
      params={{ deviceId: group.slug }}
      aria-label={`${group.ip} ${group.machineLabel}`}
      className="group flex flex-col justify-between rounded-xl border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-muted/25"
    >
      {body}
    </Link>
  );
};

export const DevicesPage = () => {
  const { data, isLoading, error } = useDashboardQuery();
  const { refreshAllMut } = useTunnelMutations();

  const [selectedIp, setSelectedIp] = useState("all");
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const tunnelById = useMemo(() => {
    const map = new Map<string, TunnelInfo>();
    for (const t of data?.tunnels ?? []) {
      map.set(t.tunnel_id, t);
    }
    return map;
  }, [data]);

  const allGroups = useMemo(() => (data ? buildHostGroups(data) : []), [data]);
  const ipFilters = useMemo(() => buildIpFilterOptions(allGroups), [allGroups]);

  const trimmedQuery = search.trim().toLowerCase();

  const matchedDevices = useMemo<MatchedDevice[]>(() => {
    return allGroups
      .filter((group) => {
        if (selectedIp === "all") return true;
        if (selectedIp === "offline") return group.isOffline;
        return !group.isOffline && group.ip === selectedIp;
      })
      .map((group) => {
        if (!trimmedQuery) {
          return {
            group,
            matchedProjects: group.projects,
            matchedTunnels: group.tunnels,
            matchedStandaloneCount: group.standalone.length,
          };
        }

        const deviceMatches = matchesQuery(trimmedQuery, [group.ip, group.machineLabel]);
        const matchedProjects = group.projects.filter((project) => {
          const tunnel = project.tunnel ? tunnelById.get(project.tunnel.tunnel_id) : undefined;
          return matchesQuery(trimmedQuery, [
            project.project,
            project.tunnel?.name,
            ...project.networks,
            ...project.containers.flatMap((c) => [c.name, c.service, c.hostname]),
            ...(tunnel?.routes.flatMap((r) => [r.hostname, r.service, r.path]) ?? []),
          ]);
        });
        const matchedTunnels = group.tunnels.filter((tunnel) =>
          matchesQuery(trimmedQuery, [
            tunnel.name,
            tunnel.origin_ip,
            tunnel.machine,
            tunnel.host_label,
            ...tunnel.routes.flatMap((r) => [r.hostname, r.service, r.path]),
          ]),
        );
        const matchedStandaloneCount = group.standalone.filter((c) =>
          matchesQuery(trimmedQuery, [c.name, c.image, c.service]),
        ).length;

        if (deviceMatches) {
          return {
            group,
            matchedProjects: matchedProjects.length > 0 ? matchedProjects : group.projects,
            matchedTunnels: matchedTunnels.length > 0 ? matchedTunnels : group.tunnels,
            matchedStandaloneCount:
              matchedStandaloneCount > 0 ? matchedStandaloneCount : group.standalone.length,
          };
        }

        return {
          group,
          matchedProjects,
          matchedTunnels,
          matchedStandaloneCount,
        };
      })
      .filter(
        (m) =>
          !trimmedQuery ||
          m.matchedProjects.length > 0 ||
          m.matchedTunnels.length > 0 ||
          m.matchedStandaloneCount > 0,
      );
  }, [allGroups, selectedIp, trimmedQuery, tunnelById]);

  const totals = useMemo(() => {
    let projects = 0;
    let connected = 0;
    for (const group of allGroups) {
      const stats = getDeviceStats(group, tunnelById);
      projects += stats.projectCount;
      connected += stats.connectedCount;
    }
    return { devices: allGroups.length, projects, connected };
  }, [allGroups, tunnelById]);

  if (isLoading) return <p className="text-muted-foreground">Loading...</p>;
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

  return (
    <div className="space-y-4">
      {/* Page header & summary */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold text-foreground">Devices</h1>
          <p className="text-xs tabular-nums text-muted-foreground">
            {totals.devices} {totals.devices === 1 ? "device" : "devices"} · {totals.projects}{" "}
            {totals.projects === 1 ? "project" : "projects"} · {totals.connected} connected
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Btn
          onClick={() => {
            setShowCreate(true);
          }}
          variant="primary"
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

        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search devices, projects, hostnames, or IPs"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
            placeholder="Search devices, projects, hostnames..."
            className="h-7 w-full rounded border bg-background pl-8 pr-2.5 text-xs"
          />
        </div>

        <div className="ml-auto flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5">
          {ipFilters.map((option) => (
            <button
              type="button"
              key={option.value}
              onClick={() => {
                setSelectedIp(option.value);
              }}
              className={`rounded px-2 py-1 text-xs font-medium tabular-nums ${selectedIp === option.value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {option.label} ({option.count})
            </button>
          ))}
        </div>
      </div>

      {/* Device Cards Grid */}
      {matchedDevices.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          <p>No matching devices or projects.</p>
          {(search || selectedIp !== "all") && (
            <div className="mt-3">
              <Btn
                onClick={() => {
                  setSearch("");
                  setSelectedIp("all");
                }}
              >
                Clear filters
              </Btn>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {matchedDevices.map((match) => (
            <DeviceCard
              key={match.group.key}
              match={match}
              tunnelById={tunnelById}
              hasSearch={Boolean(trimmedQuery)}
            />
          ))}
        </div>
      )}

      <CreateTunnelModal
        open={showCreate}
        onClose={() => {
          setShowCreate(false);
        }}
      />
      <ImportTunnelModal
        open={showImport}
        onClose={() => {
          setShowImport(false);
        }}
      />
    </div>
  );
};
