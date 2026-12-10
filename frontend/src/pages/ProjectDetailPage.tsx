import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { formatErrorMessage } from "@/api/client";
import { RouteCell } from "@/components/RouteCell";
import {
  CreateTunnelModal,
  DeleteTunnelModal,
  RecreateTunnelModal,
} from "@/components/TunnelModals";
import { ActionIcon, Btn, StatusDot, TunnelSummary } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import { buildDraftRoutes, defaultTarget, toApiRoute } from "@/lib/routes";
import type { DraftTunnel, EditableRoute, TunnelRoute } from "@/types/dockflare";

export const ProjectDetailPage = () => {
  const { projectName } = useParams({ from: "/projects/$projectName" });
  const { data, isLoading, error } = useDashboardQuery();
  const {
    deleteMut,
    recreateMut,
    refreshTunnelMut,
    saveIngressMut,
    handleExport,
  } = useTunnelMutations();

  const [showCreate, setShowCreate] = useState(false);
  const [draftTunnel, setDraftTunnel] = useState<DraftTunnel | null>(null);
  const [routeDrafts, setRouteDrafts] = useState<Record<string, EditableRoute>>({});
  const [editingRouteKey, setEditingRouteKey] = useState<string | null>(null);
  const [savingRouteKey, setSavingRouteKey] = useState<string | null>(null);
  const [addingRoute, setAddingRoute] = useState(false);
  const [newRoute, setNewRoute] = useState<EditableRoute>({
    hostname: "",
    service: "",
    path: "",
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRecreate, setConfirmRecreate] = useState(false);

  const project = useMemo(
    () => data?.projects.find((p) => p.project === projectName) ?? null,
    [data, projectName],
  );

  // Clear local optimistic draft tunnel once dashboard refetch returns the real tunnel.
  useEffect(() => {
    if (!draftTunnel || !project?.tunnel) return;
    if (project.tunnel.tunnel_id === draftTunnel.tunnel_id) {
      setDraftTunnel(null);
    }
  }, [project, draftTunnel]);

  const activeTunnel =
    project?.tunnel ?? (draftTunnel?.project === projectName ? draftTunnel : null);

  const fullTunnel = useMemo(() => {
    if (!activeTunnel || !data) return null;
    return data.tunnels.find((t) => t.tunnel_id === activeTunnel.tunnel_id) ?? null;
  }, [activeTunnel, data]);

  const tunnelRoutes: TunnelRoute[] = useMemo(() => {
    if (fullTunnel) return fullTunnel.routes;
    if (draftTunnel && activeTunnel?.tunnel_id === draftTunnel.tunnel_id) {
      return draftTunnel.routes;
    }
    return [];
  }, [fullTunnel, draftTunnel, activeTunnel]);

  const containers = useMemo(
    () =>
      project
        ? project.containers
            .filter((c) => !c.is_cloudflared)
            .sort((a, b) => (a.service ?? a.name).localeCompare(b.service ?? b.name))
        : [],
    [project],
  );

  const containerRouteMatches = useMemo(() => {
    const matchedIndices = new Set<number>();
    const pairs = containers.map((c) => {
      const target = c.target_service_url ?? defaultTarget(c);
      const matchIndex = tunnelRoutes.findIndex(
        (item, idx) =>
          !matchedIndices.has(idx) &&
          item.service === target &&
          (!c.hostname || item.hostname === c.hostname),
      );
      if (matchIndex >= 0) matchedIndices.add(matchIndex);
      const route = matchIndex >= 0 ? (tunnelRoutes[matchIndex] ?? null) : null;
      return { container: c, target, route };
    });
    const extraRoutes = tunnelRoutes
      .map((route, idx) => ({ route, idx }))
      .filter(({ idx }) => !matchedIndices.has(idx));
    return { pairs, extraRoutes };
  }, [containers, tunnelRoutes]);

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
    tunnelId: string,
    original: TunnelRoute | null,
    draft: EditableRoute | null,
  ) => {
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
          if (routeKey === "__new__") {
            setAddingRoute(false);
            setNewRoute({ hostname: "", service: "", path: "" });
          }
        },
        onSettled: () => {
          setSavingRouteKey((current) => (current === routeKey ? null : current));
        },
      },
    );
  };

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
  if (!data) return null;

  if (!project) {
    return (
      <div className="space-y-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Dashboard
        </Link>
        <div className="rounded-lg border p-6 text-sm text-muted-foreground">
          Project <span className="font-mono font-semibold text-foreground">{projectName}</span> was
          not found on this host.
        </div>
      </div>
    );
  }

  const hostIp = data.local_ip ?? "Local Host";
  const hostId = data.local_host_id ?? data.local_arch ?? "local";

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Link to="/" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Dashboard
        </Link>
        <span>/</span>
        <span className="font-mono">{hostIp}</span>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{hostId}</span>
        <span>/</span>
        <span className="font-semibold text-foreground">{project.project}</span>
      </div>

      {/* Project & Tunnel Header Card */}
      <div className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{project.project}</h2>
              <span className="rounded bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                This Host
              </span>
              {project.networks.map((net) => (
                <span
                  key={net}
                  className="rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                >
                  {net}
                </span>
              ))}
            </div>

            {activeTunnel ? (
              <div className="flex flex-wrap items-center gap-4">
                <TunnelSummary tunnel={activeTunnel} />
                {fullTunnel?.sidecar && (
                  <div className="text-xs text-muted-foreground">
                    Sidecar:{" "}
                    <span className="font-mono text-foreground">{fullTunnel.sidecar.name}</span> (
                    {fullTunnel.sidecar.status})
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                No Cloudflare Tunnel attached to this Compose project yet.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {activeTunnel ? (
              <>
                <ActionIcon
                  label="Export tunnel configuration"
                  icon={Download}
                  onClick={() => {
                    void handleExport(activeTunnel.tunnel_id);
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
                    refreshTunnelMut.mutate(activeTunnel.tunnel_id);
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
                Create New
              </Btn>
            )}
          </div>
        </div>
      </div>

      {saveIngressMut.error && (
        <p role="alert" className="text-xs text-destructive">
          {formatErrorMessage(saveIngressMut.error, "Failed to update route")}
        </p>
      )}

      {/* Containers & Routes Table */}
      <div className="rounded-lg border">
        <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Containers & Routes ({containers.length})
          </h3>
          {activeTunnel && !addingRoute && (
            <Btn
              variant="ghost"
              onClick={() => {
                setAddingRoute(true);
              }}
            >
              <span className="inline-flex items-center gap-1">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Route
              </span>
            </Btn>
          )}
        </div>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted text-left text-xs font-medium text-muted-foreground">
                <th className="px-3 py-2 whitespace-nowrap">Container</th>
                <th className="px-3 py-2 whitespace-nowrap">Service</th>
                <th className="px-3 py-2 whitespace-nowrap">Ports</th>
                <th className="px-3 py-2 whitespace-nowrap">Route</th>
                <th className="px-3 py-2 whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {containerRouteMatches.pairs.map(({ container: c, target, route }) => {
                const initial: EditableRoute = {
                  hostname: c.hostname ?? route?.hostname ?? "",
                  service: route?.service ?? target,
                  path: route?.path ?? "",
                };
                const draftKey = activeTunnel
                  ? `${activeTunnel.tunnel_id}:${c.container_id}`
                  : c.container_id;
                const draft = getDraft(draftKey, initial);
                const isEditing = editingRouteKey === draftKey;
                const isSaving = savingRouteKey === draftKey;

                return (
                  <tr
                    key={c.container_id}
                    className={`hover:bg-muted/30 ${c.status !== "running" ? "opacity-50" : ""}`}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <StatusDot status={c.status} />
                        <span className="font-mono text-xs">{c.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">{c.service ?? "-"}</td>
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {c.ports.length > 0 ? c.ports.join(", ") : "-"}
                    </td>
                    <RouteCell
                      route={draft}
                      editing={isEditing}
                      onChange={(patch) => {
                        updateDraft(draftKey, initial, patch);
                      }}
                    />
                    <td className="px-3 py-2 align-top whitespace-nowrap">
                      {activeTunnel ? (
                        <div className="flex items-center gap-0.5">
                          {isEditing ? (
                            <>
                              <ActionIcon
                                label={isSaving ? "Saving route" : "Save route"}
                                icon={Check}
                                busy={isSaving}
                                disabled={
                                  isSaving || !draft.hostname.trim() || !draft.service.trim()
                                }
                                onClick={() => {
                                  saveRoute(draftKey, activeTunnel.tunnel_id, route, draft);
                                }}
                              />
                              <ActionIcon
                                label="Cancel edit"
                                icon={X}
                                disabled={isSaving}
                                onClick={() => {
                                  cancelEdit(draftKey);
                                }}
                              />
                            </>
                          ) : (
                            <ActionIcon
                              label="Edit route"
                              icon={Pencil}
                              onClick={() => {
                                setEditingRouteKey(draftKey);
                              }}
                            />
                          )}
                          <ActionIcon
                            label="Delete route"
                            icon={Trash2}
                            tone="danger"
                            disabled={isSaving || !route}
                            onClick={() => {
                              saveRoute(draftKey, activeTunnel.tunnel_id, route, null);
                            }}
                          />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {containerRouteMatches.extraRoutes.map(({ route, idx }) => {
                const draftKey = `extra:${String(idx)}`;
                const initial: EditableRoute = {
                  hostname: route.hostname,
                  service: route.service,
                  path: route.path ?? "",
                };
                const draft = getDraft(draftKey, initial);
                const isEditing = editingRouteKey === draftKey;
                const isSaving = savingRouteKey === draftKey;

                return (
                  <tr key={draftKey} className="bg-muted/10 hover:bg-muted/30">
                    <td className="px-3 py-2 text-xs italic text-muted-foreground whitespace-nowrap">
                      Additional route
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">
                      {route.service.replace("http://", "").replace("https://", "").split(":")[0]}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {route.service.includes(":")
                        ? route.service.split(":").pop()?.split("/")[0]
                        : "-"}
                    </td>
                    <RouteCell
                      route={draft}
                      editing={isEditing}
                      onChange={(patch) => {
                        updateDraft(draftKey, initial, patch);
                      }}
                    />
                    <td className="px-3 py-2 align-top whitespace-nowrap">
                      {activeTunnel && (
                        <div className="flex items-center gap-0.5">
                          {isEditing ? (
                            <>
                              <ActionIcon
                                label={isSaving ? "Saving route" : "Save route"}
                                icon={Check}
                                busy={isSaving}
                                disabled={
                                  isSaving || !draft.hostname.trim() || !draft.service.trim()
                                }
                                onClick={() => {
                                  saveRoute(draftKey, activeTunnel.tunnel_id, route, draft);
                                }}
                              />
                              <ActionIcon
                                label="Cancel edit"
                                icon={X}
                                disabled={isSaving}
                                onClick={() => {
                                  cancelEdit(draftKey);
                                }}
                              />
                            </>
                          ) : (
                            <ActionIcon
                              label="Edit route"
                              icon={Pencil}
                              onClick={() => {
                                setEditingRouteKey(draftKey);
                              }}
                            />
                          )}
                          <ActionIcon
                            label="Delete route"
                            icon={Trash2}
                            tone="danger"
                            disabled={isSaving}
                            onClick={() => {
                              saveRoute(draftKey, activeTunnel.tunnel_id, route, null);
                            }}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}

              {addingRoute && activeTunnel && (
                <tr className="bg-primary/5">
                  <td className="px-3 py-2 text-xs font-medium text-primary whitespace-nowrap">
                    New route
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">-</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">-</td>
                  <RouteCell
                    route={newRoute}
                    editing={true}
                    onChange={(patch) => {
                      setNewRoute((current) => ({ ...current, ...patch }));
                    }}
                  />
                  <td className="px-3 py-2 align-top whitespace-nowrap">
                    <div className="flex items-center gap-0.5">
                      <ActionIcon
                        label={savingRouteKey === "__new__" ? "Saving route" : "Save route"}
                        icon={Check}
                        busy={savingRouteKey === "__new__"}
                        disabled={
                          savingRouteKey === "__new__" ||
                          !newRoute.hostname.trim() ||
                          !newRoute.service.trim()
                        }
                        onClick={() => {
                          saveRoute("__new__", activeTunnel.tunnel_id, null, newRoute);
                        }}
                      />
                      <ActionIcon
                        label="Cancel new route"
                        icon={X}
                        disabled={savingRouteKey === "__new__"}
                        onClick={() => {
                          setAddingRoute(false);
                          setNewRoute({ hostname: "", service: "", path: "" });
                        }}
                      />
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CreateTunnelModal
        open={showCreate}
        onClose={() => {
          setShowCreate(false);
        }}
        project={project.project}
        onCreated={(created) => {
          setDraftTunnel({
            tunnel_id: created.tunnel_id,
            name: created.name,
            project: project.project,
            status: "connected",
            connections: 0,
            machine: data.local_ip ? `${data.local_ip} (${data.local_arch ?? "local"})` : "local",
            routes: buildDraftRoutes(project),
          });
        }}
      />

      {confirmDelete && activeTunnel && (
        <DeleteTunnelModal
          tunnelId={activeTunnel.tunnel_id}
          tunnelName={activeTunnel.name}
          onClose={() => {
            setConfirmDelete(false);
          }}
          onConfirm={(id) => {
            deleteMut.mutate(id, {
              onSuccess: () => {
                setConfirmDelete(false);
                setDraftTunnel(null);
              },
            });
          }}
          isPending={deleteMut.isPending}
          error={deleteMut.error}
        />
      )}

      {confirmRecreate && activeTunnel && (
        <RecreateTunnelModal
          tunnelId={activeTunnel.tunnel_id}
          tunnelName={activeTunnel.name}
          onClose={() => {
            setConfirmRecreate(false);
          }}
          onConfirm={(id) => {
            recreateMut.mutate(id, {
              onSuccess: () => {
                setConfirmRecreate(false);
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
