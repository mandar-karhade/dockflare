import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  Download,
  ExternalLink,
  Info,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { formatErrorMessage } from "@/api/client";
import { NewServiceRouteCard, ServiceCard } from "@/components/ServiceCard";
import {
  AddDeviceModal,
  CreateTunnelModal,
  DeleteTunnelModal,
  RecreateTunnelModal,
} from "@/components/TunnelModals";
import { ActionIcon, Btn, TunnelSummary } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import {
  buildHostGroups,
  findDeviceForProject,
  findDeviceForTunnel,
  findHostDockflareUrl,
  findHostGroup,
  type HostGroup,
} from "@/lib/grouping";
import { buildDraftRoutes, toApiRoute } from "@/lib/routes";
import {
  buildLocalProjectServices,
  buildProjectServiceOptions,
  buildTunnelServices,
} from "@/lib/services";
import type {
  DashboardResponse,
  DraftTunnel,
  EditableRoute,
  Project,
  TunnelInfo,
  TunnelRoute,
} from "@/types/dockflare";

interface ResolvedProjectView {
  data: DashboardResponse;
  device: HostGroup | null;
  dockerProject: Project | null;
  remoteTunnel: TunnelInfo | null;
  requestedId: string;
}

const ProjectDetailView = ({
  data,
  device,
  dockerProject,
  remoteTunnel,
  requestedId,
}: ResolvedProjectView) => {
  const navigate = useNavigate();
  const {
    deleteMut,
    recreateMut,
    refreshTunnelMut,
    saveIngressMut,
    handleExport,
  } = useTunnelMutations();

  const [showCreate, setShowCreate] = useState(false);
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [draftTunnel, setDraftTunnel] = useState<DraftTunnel | null>(null);
  const [routeDrafts, setRouteDrafts] = useState<Record<string, EditableRoute>>({});
  const [editingRouteKey, setEditingRouteKey] = useState<string | null>(null);
  const [savingRouteKey, setSavingRouteKey] = useState<string | null>(null);
  const [addingForServiceId, setAddingForServiceId] = useState<string | null>(null);
  const [newServiceRoute, setNewServiceRoute] = useState<EditableRoute>({
    hostname: "",
    service: "",
    path: "",
  });
  const [addingGlobalRoute, setAddingGlobalRoute] = useState(false);
  const [newGlobalRoute, setNewGlobalRoute] = useState<EditableRoute>({
    hostname: "",
    service: "",
    path: "",
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRecreate, setConfirmRecreate] = useState(false);

  // Clear local optimistic draft tunnel once dashboard refetch returns the real tunnel.
  useEffect(() => {
    if (!draftTunnel || !dockerProject?.tunnel) return;
    if (dockerProject.tunnel.tunnel_id === draftTunnel.tunnel_id) {
      setDraftTunnel(null);
    }
  }, [dockerProject, draftTunnel]);

  const draftMatchesProject = Boolean(
    dockerProject &&
      draftTunnel &&
      draftTunnel.project === dockerProject.project &&
      (!draftTunnel.machine_key ||
        !dockerProject.machine_key ||
        draftTunnel.machine_key === dockerProject.machine_key),
  );

  const activeTunnelSummary = dockerProject
    ? (dockerProject.tunnel ?? (draftMatchesProject ? draftTunnel : null))
    : remoteTunnel;

  const fullTunnel = useMemo(() => {
    if (remoteTunnel) return remoteTunnel;
    if (!activeTunnelSummary) return null;
    return data.tunnels.find((t) => t.tunnel_id === activeTunnelSummary.tunnel_id) ?? null;
  }, [remoteTunnel, activeTunnelSummary, data.tunnels]);

  const tunnelRoutes: TunnelRoute[] = useMemo(() => {
    if (fullTunnel) return fullTunnel.routes;
    if (draftTunnel && activeTunnelSummary?.tunnel_id === draftTunnel.tunnel_id) {
      return draftTunnel.routes;
    }
    return [];
  }, [fullTunnel, draftTunnel, activeTunnelSummary]);

  const services = useMemo(() => {
    if (dockerProject) {
      return buildLocalProjectServices(
        dockerProject,
        tunnelRoutes,
        activeTunnelSummary?.tunnel_id ?? null,
      );
    }
    if (remoteTunnel) {
      return buildTunnelServices(remoteTunnel);
    }
    return [];
  }, [dockerProject, remoteTunnel, tunnelRoutes, activeTunnelSummary]);

  const serviceOptions = useMemo(() => buildProjectServiceOptions(services), [services]);

  const getDraft = (key: string, initial: EditableRoute) => routeDrafts[key] ?? initial;

  const updateDraft = (key: string, initial: EditableRoute, patch: Partial<EditableRoute>) => {
    setRouteDrafts((current) => ({ ...current, [key]: { ...(current[key] ?? initial), ...patch } }));
  };

  const cancelEdit = (key: string) => {
    setRouteDrafts((current) =>
      Object.fromEntries(Object.entries(current).filter(([k]) => k !== key)),
    );
    setEditingRouteKey((current) => (current === key ? null : current));
  };

  const saveRoute = (
    routeKey: string,
    original: TunnelRoute | null,
    draft: EditableRoute | null,
  ) => {
    const tunnelId = activeTunnelSummary?.tunnel_id;
    if (!tunnelId) return;
    const replacement = draft ? toApiRoute(draft) : null;
    setSavingRouteKey(routeKey);
    saveIngressMut.mutate(
      { tunnelId, original, replacement },
      {
        onSuccess: () => {
          setRouteDrafts((current) =>
            Object.fromEntries(Object.entries(current).filter(([k]) => k !== routeKey)),
          );
          setEditingRouteKey((current) => (current === routeKey ? null : current));
          if (routeKey === "__new_global__") {
            setAddingGlobalRoute(false);
            setNewGlobalRoute({ hostname: "", service: "", path: "" });
          }
          if (routeKey.startsWith("add:")) {
            setAddingForServiceId(null);
            setNewServiceRoute({ hostname: "", service: "", path: "" });
          }
        },
        onSettled: () => {
          setSavingRouteKey((current) => (current === routeKey ? null : current));
        },
      },
    );
  };

  if (!dockerProject && !remoteTunnel) {
    return (
      <div className="space-y-3">
        {device ? (
          <Link
            to="/devices/$deviceId"
            params={{ deviceId: device.slug }}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to {device.ip} ({device.machineLabel})
          </Link>
        ) : (
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Devices
          </Link>
        )}
        <div className="rounded-xl border p-6 text-sm text-muted-foreground">
          Project <span className="font-mono font-semibold text-foreground">{requestedId}</span> was
          not found.
        </div>
      </div>
    );
  }

  const projectTitle = dockerProject?.project ?? remoteTunnel?.name ?? requestedId;
  const hostIp =
    device?.ip ??
    dockerProject?.origin_ip ??
    remoteTunnel?.origin_ip ??
    data.local_ip ??
    "Local Host";
  const hostMachine =
    device?.machineLabel ??
    ([dockerProject?.host_id ?? remoteTunnel?.host_label, dockerProject?.arch ?? remoteTunnel?.arch]
      .filter(Boolean)
      .join(" · ") ||
      data.local_host_id ||
      data.local_arch ||
      "local");
  const hasDockerInventory = Boolean(dockerProject);
  const isLocalHost = Boolean(
    dockerProject && (dockerProject.is_local_host ?? (!dockerProject.agent_connected && device?.isLocalHost !== false)),
  );
  const isAgentHost = Boolean(
    dockerProject && (dockerProject.agent_connected || device?.hasAgent),
  );
  const targetHostId = dockerProject?.host_id ?? device?.hostId ?? null;
  const hostDockflareUrl = device ? findHostDockflareUrl(device) : null;
  const suggestedHost = device?.hostId ?? hostMachine.split(" · ")[0] ?? "host";

  const runningCount = hasDockerInventory
    ? services.filter((s) => s.source === "container" && s.status === "running").length
    : 0;
  const exposedCount = services.filter((s) => s.routes.length > 0).length;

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
        {device ? (
          <Link
            to="/devices/$deviceId"
            params={{ deviceId: device.slug }}
            className="inline-flex items-center gap-1.5 hover:text-foreground"
          >
            <span className="font-mono">{hostIp}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
              {hostMachine}
            </span>
          </Link>
        ) : (
          <>
            <span className="font-mono">{hostIp}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
              {hostMachine}
            </span>
          </>
        )}
        <span>/</span>
        <span className="font-semibold text-foreground">{projectTitle}</span>
      </nav>

      {/* Project & Tunnel Header Card */}
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-semibold text-foreground">{projectTitle}</h1>
              {isLocalHost && (
                <span className="rounded bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                  This Host
                </span>
              )}
              {isAgentHost && (
                <span className="rounded bg-green-500/15 px-2 py-0.5 text-xs font-medium text-green-700 dark:text-green-400">
                  Agent · {targetHostId ?? hostMachine}
                </span>
              )}
              {dockerProject?.networks.map((net) => (
                <span
                  key={net}
                  className="rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                >
                  {net}
                </span>
              ))}
            </div>

            {activeTunnelSummary ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-4">
                  <TunnelSummary
                    tunnel={activeTunnelSummary}
                    hideName={activeTunnelSummary.name === projectTitle}
                  />
                  {fullTunnel?.sidecar && (
                    <div className="text-xs text-muted-foreground">
                      Sidecar:{" "}
                      <span className="font-mono text-foreground">{fullTunnel.sidecar.name}</span>{" "}
                      ({fullTunnel.sidecar.status})
                    </div>
                  )}
                </div>
                <div className="font-mono text-[11px] text-muted-foreground">
                  ID: {activeTunnelSummary.tunnel_id}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                No Cloudflare Tunnel attached to this Docker project yet.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeTunnelSummary ? (
              <>
                <ActionIcon
                  label="Export tunnel configuration"
                  icon={Download}
                  onClick={() => {
                    void handleExport(activeTunnelSummary.tunnel_id);
                  }}
                />
                <ActionIcon
                  label={
                    refreshTunnelMut.isPending
                      ? "Refreshing tunnel status"
                      : "Refresh tunnel status"
                  }
                  icon={RefreshCw}
                  busy={refreshTunnelMut.isPending}
                  disabled={refreshTunnelMut.isPending}
                  onClick={() => {
                    refreshTunnelMut.mutate(activeTunnelSummary.tunnel_id);
                  }}
                />
                <ActionIcon
                  label="Recreate tunnel"
                  icon={RotateCcw}
                  tone="warning"
                  onClick={() => {
                    setConfirmRecreate(true);
                  }}
                />
                <Btn
                  variant="danger"
                  onClick={() => {
                    setConfirmDelete(true);
                  }}
                >
                  Delete Tunnel
                </Btn>
              </>
            ) : (
              <Btn
                variant="primary"
                onClick={() => {
                  setShowCreate(true);
                }}
              >
                Create Tunnel
              </Btn>
            )}
          </div>
        </div>
      </div>

      {/* Cloudflare-only remote visibility note (disappears once host connects an agent) */}
      {!hasDockerInventory && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3.5 py-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Showing services routed through Cloudflare Tunnel. Connect the lightweight Dockflare
              Agent on this device to view and expose all Docker services from here.
            </span>
          </div>
          <div className="flex items-center gap-3">
            {!device?.isOffline && (
              <button
                type="button"
                onClick={() => {
                  setShowAddDevice(true);
                }}
                className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
              >
                <Plug className="h-3 w-3" aria-hidden="true" />
                Connect Agent
              </button>
            )}
            {hostDockflareUrl && (
              <a
                href={hostDockflareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
              >
                Open host Dockflare
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      )}

      {saveIngressMut.error && (
        <p role="alert" className="text-xs text-destructive">
          {formatErrorMessage(saveIngressMut.error, "Failed to update route")}
        </p>
      )}

      {/* Services Card Grid */}
      <section aria-label="Services" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Services{" "}
              <span className="font-normal tabular-nums text-muted-foreground">
                ({services.length})
              </span>
            </h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {hasDockerInventory
                ? `${String(runningCount)} running · ${String(exposedCount)} exposed`
                : `${String(tunnelRoutes.length)} ${tunnelRoutes.length === 1 ? "route" : "routes"}`}
            </span>
          </div>

          {activeTunnelSummary && !addingGlobalRoute && (
            <Btn
              variant="ghost"
              onClick={() => {
                setAddingForServiceId(null);
                setAddingGlobalRoute(true);
              }}
            >
              <span className="inline-flex items-center gap-1">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Service Route
              </span>
            </Btn>
          )}
        </div>

        {services.length === 0 && !addingGlobalRoute ? (
          <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
            <p>
              {hasDockerInventory
                ? "No containers found in this Docker project."
                : "No services or ingress routes configured for this project yet."}
            </p>
            {activeTunnelSummary && (
              <div className="mt-3">
                <Btn
                  variant="primary"
                  onClick={() => {
                    setAddingGlobalRoute(true);
                  }}
                >
                  Add Service Route
                </Btn>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {services.map((service) => (
              <ServiceCard
                key={service.id}
                service={service}
                projectName={projectTitle}
                serviceOptions={serviceOptions}
                hasTunnel={Boolean(activeTunnelSummary)}
                editingRouteKey={editingRouteKey}
                savingRouteKey={savingRouteKey}
                addingForServiceId={addingForServiceId}
                newServiceRoute={newServiceRoute}
                getDraft={getDraft}
                onUpdateDraft={updateDraft}
                onStartEdit={(key) => {
                  setAddingForServiceId(null);
                  setAddingGlobalRoute(false);
                  setEditingRouteKey(key);
                }}
                onCancelEdit={cancelEdit}
                onSaveRoute={saveRoute}
                onStartAddForService={(serviceId, defaultTargetUrl) => {
                  setEditingRouteKey(null);
                  setAddingGlobalRoute(false);
                  setAddingForServiceId(serviceId);
                  setNewServiceRoute({
                    hostname: "",
                    service: defaultTargetUrl,
                    path: "",
                  });
                }}
                onUpdateNewServiceRoute={(patch) => {
                  setNewServiceRoute((current) => ({ ...current, ...patch }));
                }}
                onCancelAddForService={() => {
                  setAddingForServiceId(null);
                  setNewServiceRoute({ hostname: "", service: "", path: "" });
                }}
                onCreateTunnel={
                  !activeTunnelSummary && hasDockerInventory
                    ? () => {
                        setShowCreate(true);
                      }
                    : undefined
                }
              />
            ))}

            {addingGlobalRoute && activeTunnelSummary && (
              <NewServiceRouteCard
                route={newGlobalRoute}
                projectName={projectTitle}
                serviceOptions={serviceOptions}
                isSaving={savingRouteKey === "__new_global__"}
                onChange={(patch) => {
                  setNewGlobalRoute((current) => ({ ...current, ...patch }));
                }}
                onSave={() => {
                  saveRoute("__new_global__", null, newGlobalRoute);
                }}
                onCancel={() => {
                  setAddingGlobalRoute(false);
                  setNewGlobalRoute({ hostname: "", service: "", path: "" });
                }}
              />
            )}
          </div>
        )}
      </section>

      {dockerProject && (
        <CreateTunnelModal
          open={showCreate}
          onClose={() => {
            setShowCreate(false);
          }}
          project={dockerProject.project}
          hostId={targetHostId}
          onCreated={(created) => {
            setDraftTunnel({
              tunnel_id: created.tunnel_id,
              name: created.name,
              project: dockerProject.project,
              machine_key: dockerProject.machine_key,
              status: "connected",
              connections: 0,
              machine: hostIp ? `${hostIp} (${dockerProject.arch ?? data.local_arch ?? "host"})` : "local",
              routes: buildDraftRoutes(dockerProject),
            });
          }}
        />
      )}

      <AddDeviceModal
        open={showAddDevice}
        onClose={() => {
          setShowAddDevice(false);
        }}
        agentAuthEnabled={Boolean(data.agent_auth_enabled)}
        suggestedHostId={suggestedHost}
      />

      {confirmDelete && activeTunnelSummary && (
        <DeleteTunnelModal
          tunnelId={activeTunnelSummary.tunnel_id}
          tunnelName={activeTunnelSummary.name}
          onClose={() => {
            setConfirmDelete(false);
          }}
          onConfirm={(id) => {
            deleteMut.mutate(id, {
              onSuccess: () => {
                setConfirmDelete(false);
                setDraftTunnel(null);
                if (!hasDockerInventory) {
                  if (device) {
                    void navigate({
                      to: "/devices/$deviceId",
                      params: { deviceId: device.slug },
                    });
                  } else {
                    void navigate({ to: "/" });
                  }
                }
              },
            });
          }}
          isPending={deleteMut.isPending}
          error={deleteMut.error}
        />
      )}

      {confirmRecreate && activeTunnelSummary && (
        <RecreateTunnelModal
          tunnelId={activeTunnelSummary.tunnel_id}
          tunnelName={activeTunnelSummary.name}
          onClose={() => {
            setConfirmRecreate(false);
          }}
          onConfirm={(id) => {
            recreateMut.mutate(id, {
              onSuccess: () => {
                setConfirmRecreate(false);
                if (!hasDockerInventory) {
                  if (device) {
                    void navigate({
                      to: "/devices/$deviceId",
                      params: { deviceId: device.slug },
                    });
                  } else {
                    void navigate({ to: "/" });
                  }
                }
              },
            });
          }}
          isPending={recreateMut.isPending}
          error={recreateMut.error}
        />
      )}
    </div>
  );
};

export const ProjectDetailPage = () => {
  const { deviceId, projectId } = useParams({ from: "/devices/$deviceId/projects/$projectId" });
  const { data, isLoading, error } = useDashboardQuery();

  const resolved = useMemo(() => {
    if (!data) return null;
    const groups = buildHostGroups(data);
    const device = findHostGroup(groups, deviceId);
    const dockerProject =
      device?.projects.find((p) => p.project === projectId) ??
      data.projects.find((p) => p.project === projectId) ??
      null;
    const remoteTunnel = dockerProject
      ? null
      : (device?.tunnels.find((t) => t.tunnel_id === projectId || t.name === projectId) ??
        data.tunnels.find((t) => t.tunnel_id === projectId || t.name === projectId) ??
        null);
    const resolvedDevice =
      device ??
      (dockerProject ? findDeviceForProject(groups, dockerProject.project) : null) ??
      (remoteTunnel ? findDeviceForTunnel(groups, remoteTunnel.tunnel_id) : null);

    return { device: resolvedDevice, dockerProject, remoteTunnel };
  }, [data, deviceId, projectId]);

  if (isLoading) return <p className="text-muted-foreground">Loading project...</p>;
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
  if (!data || !resolved) return null;

  return (
    <ProjectDetailView
      data={data}
      device={resolved.device}
      dockerProject={resolved.dockerProject}
      remoteTunnel={resolved.remoteTunnel}
      requestedId={projectId}
    />
  );
};

export const LegacyProjectPage = () => {
  const { projectName } = useParams({ from: "/projects/$projectName" });
  const { data, isLoading, error } = useDashboardQuery();

  const resolved = useMemo(() => {
    if (!data) return null;
    const groups = buildHostGroups(data);
    const dockerProject = data.projects.find((p) => p.project === projectName) ?? null;
    const device = findDeviceForProject(groups, projectName);
    return { device, dockerProject };
  }, [data, projectName]);

  if (isLoading) return <p className="text-muted-foreground">Loading project...</p>;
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
  if (!data || !resolved) return null;

  return (
    <ProjectDetailView
      data={data}
      device={resolved.device}
      dockerProject={resolved.dockerProject}
      remoteTunnel={null}
      requestedId={projectName}
    />
  );
};

export const LegacyTunnelPage = () => {
  const { tunnelId } = useParams({ from: "/tunnels/$tunnelId" });
  const { data, isLoading, error } = useDashboardQuery();

  const resolved = useMemo(() => {
    if (!data) return null;
    const groups = buildHostGroups(data);
    const linkedProject = data.projects.find((p) => p.tunnel?.tunnel_id === tunnelId) ?? null;
    const remoteTunnel = linkedProject
      ? null
      : (data.tunnels.find((t) => t.tunnel_id === tunnelId) ?? null);
    const device = findDeviceForTunnel(groups, tunnelId);
    return { device, dockerProject: linkedProject, remoteTunnel };
  }, [data, tunnelId]);

  if (isLoading) return <p className="text-muted-foreground">Loading project...</p>;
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
  if (!data || !resolved) return null;

  return (
    <ProjectDetailView
      data={data}
      device={resolved.device}
      dockerProject={resolved.dockerProject}
      remoteTunnel={resolved.remoteTunnel}
      requestedId={tunnelId}
    />
  );
};
