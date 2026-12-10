import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  Container,
  Globe,
  Network,
  Search,
  Server,
  WifiOff,
} from "lucide-react";
import { formatErrorMessage } from "@/api/client";
import { CreateTunnelModal, ImportTunnelModal } from "@/components/TunnelModals";
import { Btn, StatusDot } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import { buildHostGroups, buildIpFilterOptions, type HostGroup } from "@/lib/grouping";
import type { Project, TunnelInfo } from "@/types/dockflare";

const matchesQuery = (query: string, fields: (string | null | undefined)[]): boolean => {
  if (!query) return true;
  return fields.some((field) => field?.toLowerCase().includes(query));
};

const ProjectCard = ({
  project,
  tunnel,
}: {
  project: Project;
  tunnel: TunnelInfo | undefined;
}) => {
  const containers = project.containers.filter((c) => !c.is_cloudflared);
  const runningCount = containers.filter((c) => c.status === "running").length;
  const routes = tunnel?.routes ?? [];
  const tunnelStatus = project.tunnel?.status;

  return (
    <Link
      to="/projects/$projectName"
      params={{ projectName: project.project }}
      className="group flex flex-col justify-between rounded-lg border bg-card p-3.5 transition-colors hover:border-primary/50 hover:bg-muted/30"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <StatusDot
                status={
                  tunnelStatus ?? (runningCount > 0 ? "running" : "exited")
                }
              />
              <h3 className="truncate text-sm font-semibold text-foreground group-hover:text-primary">
                {project.project}
              </h3>
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {project.tunnel ? (
                <>
                  Tunnel <span className="font-mono text-foreground/80">{project.tunnel.name}</span>
                  {" · "}
                  {project.tunnel.status === "connected"
                    ? `${String(project.tunnel.connections)} conn`
                    : "offline"}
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

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Container className="h-3.5 w-3.5" aria-hidden="true" />
            {runningCount}/{containers.length} running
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
        <div className="mt-3 flex flex-wrap gap-1 border-t pt-2">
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
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              +{String(routes.length - 2)} more
            </span>
          )}
        </div>
      )}
    </Link>
  );
};

const TunnelCard = ({ tunnel }: { tunnel: TunnelInfo }) => (
  <Link
    to="/tunnels/$tunnelId"
    params={{ tunnelId: tunnel.tunnel_id }}
    className="group flex flex-col justify-between rounded-lg border bg-card p-3.5 transition-colors hover:border-primary/50 hover:bg-muted/30"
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
          <p className="mt-0.5 text-xs text-muted-foreground">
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

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          {tunnel.routes.length} {tunnel.routes.length === 1 ? "route" : "routes"}
        </span>
      </div>
    </div>

    {tunnel.routes.length > 0 && (
      <div className="mt-3 flex flex-wrap gap-1 border-t pt-2">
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
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
            +{String(tunnel.routes.length - 2)} more
          </span>
        )}
      </div>
    )}
  </Link>
);

const HostGroupSection = ({
  group,
  tunnelById,
  collapsed,
  onToggle,
}: {
  group: HostGroup;
  tunnelById: Map<string, TunnelInfo>;
  collapsed: boolean;
  onToggle: () => void;
}) => {
  const totalItems = group.projects.length + group.tunnels.length;
  const connectedCount =
    group.projects.filter((p) => p.tunnel?.status === "connected").length +
    group.tunnels.filter((t) => t.status === "connected").length;
  const Icon = group.isOffline ? WifiOff : Server;

  return (
    <section
      aria-label={`${group.ip} ${group.machineLabel}`}
      className="rounded-lg border bg-card/40"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left transition-colors hover:bg-muted/40"
      >
        {collapsed ? (
          <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        )}
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className="font-mono text-sm font-semibold text-foreground">{group.ip}</span>
        <span className="rounded bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
          {group.machineLabel}
        </span>
        {group.isLocalHost && (
          <span className="rounded bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
            This Host
          </span>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          {totalItems} {totalItems === 1 ? "item" : "items"}
          {!group.isOffline && ` · ${String(connectedCount)} connected`}
        </span>
      </button>

      {!collapsed && (
        <div className="border-t p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {group.projects.map((project) => (
              <ProjectCard
                key={project.project}
                project={project}
                tunnel={project.tunnel ? tunnelById.get(project.tunnel.tunnel_id) : undefined}
              />
            ))}
            {group.tunnels.map((tunnel) => (
              <TunnelCard key={tunnel.tunnel_id} tunnel={tunnel} />
            ))}
          </div>

          {group.standalone.length > 0 && (
            <div className="mt-4 rounded-md border bg-muted/20 p-3">
              <div className="mb-2 text-xs font-medium text-muted-foreground">
                Standalone Containers ({group.standalone.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {group.standalone.map((container) => (
                  <div
                    key={container.container_id}
                    className="inline-flex items-center gap-1.5 rounded border bg-background px-2.5 py-1 text-xs"
                  >
                    <StatusDot status={container.status} />
                    <span className="font-mono">{container.name}</span>
                    {container.ports.length > 0 && (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        :{container.ports.join(",")}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export const OverviewPage = () => {
  const { data, isLoading, error } = useDashboardQuery();
  const { refreshAllMut } = useTunnelMutations();

  const [selectedIp, setSelectedIp] = useState("all");
  const [search, setSearch] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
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

  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allGroups
      .filter((group) => {
        if (selectedIp === "all") return true;
        if (selectedIp === "offline") return group.isOffline;
        return !group.isOffline && group.ip === selectedIp;
      })
      .map((group) => {
        if (!query) return group;
        const groupMatches = matchesQuery(query, [group.ip, group.machineLabel]);
        if (groupMatches) return group;

        const projects = group.projects.filter((project) => {
          const tunnel = project.tunnel ? tunnelById.get(project.tunnel.tunnel_id) : undefined;
          return matchesQuery(query, [
            project.project,
            project.tunnel?.name,
            ...project.networks,
            ...project.containers.flatMap((c) => [c.name, c.service, c.hostname]),
            ...(tunnel?.routes.flatMap((r) => [r.hostname, r.service, r.path]) ?? []),
          ]);
        });
        const tunnels = group.tunnels.filter((tunnel) =>
          matchesQuery(query, [
            tunnel.name,
            tunnel.origin_ip,
            tunnel.machine,
            tunnel.host_label,
            ...tunnel.routes.flatMap((r) => [r.hostname, r.service, r.path]),
          ]),
        );
        const standalone = group.standalone.filter((c) =>
          matchesQuery(query, [c.name, c.image, c.service]),
        );
        return { ...group, projects, tunnels, standalone };
      })
      .filter(
        (group) =>
          group.projects.length > 0 || group.tunnels.length > 0 || group.standalone.length > 0,
      );
  }, [allGroups, selectedIp, search, tunnelById]);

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
            aria-label="Search projects, tunnels, hostnames, or IPs"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
            placeholder="Search projects, hostnames, IPs..."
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
              className={`rounded px-2 py-1 text-xs font-medium ${selectedIp === option.value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {option.label} ({option.count})
            </button>
          ))}
        </div>
      </div>

      {/* Grouped Host Sections */}
      {filteredGroups.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          <p>No matching projects or tunnels.</p>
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
        <div className="space-y-4">
          {filteredGroups.map((group) => (
            <HostGroupSection
              key={group.key}
              group={group}
              tunnelById={tunnelById}
              collapsed={Boolean(collapsedGroups[group.key])}
              onToggle={() => {
                setCollapsedGroups((current) => ({
                  ...current,
                  [group.key]: !current[group.key],
                }));
              }}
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
