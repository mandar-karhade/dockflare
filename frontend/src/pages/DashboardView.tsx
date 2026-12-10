import { useEffect, useMemo, useState } from "react";
import { Check, Download, Pencil, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { formatErrorMessage } from "@/api/client";
import { ColumnVisibilityMenu } from "@/components/ColumnVisibilityMenu";
import { RouteCell } from "@/components/RouteCell";
import {
  CreateTunnelModal,
  DeleteTunnelModal,
  ImportTunnelModal,
  RecreateTunnelModal,
} from "@/components/TunnelModals";
import { ActionIcon, Btn, StatusDot, TunnelSummary } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_COLUMN_STORAGE_KEY,
  defaultDashboardColumns,
  getInitialDashboardColumns,
  type DashboardColumnId,
  type DashboardColumnVisibility,
} from "@/lib/columns";
import { buildDraftRoutes, defaultTarget, toApiRoute } from "@/lib/routes";
import type {
  DraftTunnel,
  EditableRoute,
  Project,
  TunnelInfo,
  TunnelRoute,
} from "@/types/dockflare";

export const DashboardView = () => {
  const { data, isLoading, error } = useDashboardQuery();
  const {
    deleteMut,
    recreateMut,
    refreshAllMut,
    refreshTunnelMut,
    saveIngressMut,
    handleExport,
  } = useTunnelMutations();

  const [filterMachine, setFilterMachine] = useState("all");
  const [showCreate, setShowCreate] = useState(false);
  const [projectCreate, setProjectCreate] = useState<{
    project: Project;
    routes: TunnelRoute[];
  } | null>(null);
  const [draftTunnel, setDraftTunnel] = useState<DraftTunnel | null>(null);
  const [routeDrafts, setRouteDrafts] = useState<Record<string, EditableRoute>>({});
  const [editingRouteKey, setEditingRouteKey] = useState<string | null>(null);
  const [savingRouteKey, setSavingRouteKey] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmRecreate, setConfirmRecreate] = useState<string | null>(null);
  const [visibleColumns, setVisibleColumns] =
    useState<DashboardColumnVisibility>(getInitialDashboardColumns);

  useEffect(() => {
    window.sessionStorage.setItem(DASHBOARD_COLUMN_STORAGE_KEY, JSON.stringify(visibleColumns));
  }, [visibleColumns]);

  // Clear local optimistic draft tunnel once the backend dashboard returns the real tunnel.
  useEffect(() => {
    if (!draftTunnel || !data) return;
    const matched = data.projects.some(
      (p) => p.project === draftTunnel.project && p.tunnel?.tunnel_id === draftTunnel.tunnel_id,
    );
    if (matched) {
      setDraftTunnel(null);
    }
  }, [data, draftTunnel]);

  const sortedProjects = useMemo(
    () => (data ? [...data.projects].sort((a, b) => a.project.localeCompare(b.project)) : []),
    [data],
  );

  const tunnelById = useMemo(() => {
    const map = new Map<string, TunnelInfo>();
    for (const t of data?.tunnels ?? []) {
      map.set(t.tunnel_id, t);
    }
    return map;
  }, [data]);

  const associatedTunnelIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of data?.projects ?? []) {
      if (p.tunnel) ids.add(p.tunnel.tunnel_id);
    }
    return ids;
  }, [data]);

  const unassociatedTunnels = useMemo(() => {
    if (!data) return [];
    const filtered =
      filterMachine === "all"
        ? data.tunnels
        : data.tunnels.filter((t) => t.machine === filterMachine);
    return filtered.filter((t) => !associatedTunnelIds.has(t.tunnel_id));
  }, [data, filterMachine, associatedTunnelIds]);

  const openProjectCreate = (project: Project) => {
    setProjectCreate({ project, routes: buildDraftRoutes(project) });
  };

  const getTunnelRoutes = (tunnelId: string): TunnelRoute[] =>
    tunnelById.get(tunnelId)?.routes ??
    (draftTunnel?.tunnel_id === tunnelId ? draftTunnel.routes : []);

  const getDraft = (key: string, initial: EditableRoute) => routeDrafts[key] ?? initial;

  const updateDraft = (key: string, initial: EditableRoute, patch: Partial<EditableRoute>) => {
    setRouteDrafts((current) => ({ ...current, [key]: { ...(current[key] ?? initial), ...patch } }));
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
          setEditingRouteKey((current) => (current === routeKey ? null : current));
        },
        onSettled: () => {
          setSavingRouteKey((current) => (current === routeKey ? null : current));
        },
      },
    );
  };

  const startEditing = (routeKey: string) => {
    setVisibleColumns((current) => ({ ...current, route: true }));
    setEditingRouteKey(routeKey);
  };

  const isColumnVisible = (column: DashboardColumnId) => visibleColumns[column];

  const toggleColumn = (column: DashboardColumnId) => {
    const columnConfig = DASHBOARD_COLUMNS.find((item) => item.id === column);
    if (!columnConfig?.canHide) return;
    setVisibleColumns((current) => ({ ...current, [column]: !current[column] }));
  };

  if (isLoading) return <p className="text-muted-foreground">Loading...</p>;
  if (error) {
    return (
      <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        Failed to load dashboard: {formatErrorMessage(error, "Unexpected error")}
      </div>
    );
  }
  if (!data) return null;

  return (
    <div>
      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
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
        <ColumnVisibilityMenu
          columns={visibleColumns}
          onToggle={toggleColumn}
          onReset={() => {
            setVisibleColumns(defaultDashboardColumns());
          }}
        />
        <div className="ml-auto flex gap-0.5 rounded-lg bg-muted p-0.5">
          <button
            type="button"
            onClick={() => {
              setFilterMachine("all");
            }}
            className={`rounded px-2 py-1 text-xs font-medium ${filterMachine === "all" ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            All ({data.total_tunnels})
          </button>
          {Object.entries(data.machines)
            .sort(([, a], [, b]) => b - a)
            .map(([m, c]) => (
              <button
                type="button"
                key={m}
                onClick={() => {
                  setFilterMachine(m);
                }}
                className={`rounded px-2 py-1 text-xs font-medium ${filterMachine === m ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                {m === "unknown" ? "offline" : m} ({c})
              </button>
            ))}
        </div>
      </div>

      {saveIngressMut.error && (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {formatErrorMessage(saveIngressMut.error, "Failed to save route")}
        </p>
      )}

      {/* Main table */}
      <div className="overflow-auto rounded-lg border" style={{ maxHeight: "calc(100vh - 120px)" }}>
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10">
            <tr className="border-b bg-muted text-left text-xs font-medium text-muted-foreground">
              {isColumnVisible("tunnel") && <th className="px-3 py-2 whitespace-nowrap">Tunnel</th>}
              {isColumnVisible("network") && <th className="px-3 py-2 whitespace-nowrap">Network</th>}
              {isColumnVisible("container") && (
                <th className="px-3 py-2 whitespace-nowrap">Container</th>
              )}
              {isColumnVisible("service") && <th className="px-3 py-2 whitespace-nowrap">Service</th>}
              {isColumnVisible("ports") && <th className="px-3 py-2 whitespace-nowrap">Ports</th>}
              {isColumnVisible("route") && <th className="px-3 py-2 whitespace-nowrap">Route</th>}
              {isColumnVisible("actions") && (
                <th className="sticky right-0 bg-muted px-3 py-2 whitespace-nowrap">Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y">
            {sortedProjects.map((p) => {
              const containers = p.containers
                .filter((c) => !c.is_cloudflared)
                .sort((a, b) => (a.service ?? a.name).localeCompare(b.service ?? b.name));
              const tunnel = p.tunnel ?? (draftTunnel?.project === p.project ? draftTunnel : null);
              const rowCount = containers.length || 1;
              const tunnelRoutes = tunnel ? getTunnelRoutes(tunnel.tunnel_id) : [];

              return containers.map((c, idx) => {
                const target = c.target_service_url ?? defaultTarget(c);
                const route =
                  tunnelRoutes.find(
                    (item) => item.service === target && (!c.hostname || item.hostname === c.hostname),
                  ) ?? null;
                const initial: EditableRoute = {
                  hostname: c.hostname ?? route?.hostname ?? "",
                  service: route?.service ?? target,
                  path: route?.path ?? "",
                };
                const draftKey = tunnel ? `${tunnel.tunnel_id}:${c.container_id}` : c.container_id;
                const draft = getDraft(draftKey, initial);
                const isEditing = editingRouteKey === draftKey;
                const isSaving = savingRouteKey === draftKey;

                return (
                  <tr
                    key={c.container_id}
                    className={`hover:bg-muted/30 ${c.status !== "running" ? "opacity-50" : ""}`}
                  >
                    {idx === 0 && (
                      <>
                        {isColumnVisible("tunnel") && (
                          <td
                            className="w-60 max-w-60 px-3 py-1.5 align-top [overflow-wrap:anywhere]"
                            rowSpan={rowCount}
                          >
                            <div className="mb-1 text-xs font-semibold">{p.project}</div>
                            {tunnel ? (
                              <div>
                                <TunnelSummary tunnel={tunnel} />
                                <div className="mt-1">
                                  <Btn
                                    onClick={() => {
                                      setConfirmDelete(tunnel.tunnel_id);
                                    }}
                                    variant="danger"
                                  >
                                    Delete Tunnel
                                  </Btn>
                                </div>
                              </div>
                            ) : (
                              <Btn
                                onClick={() => {
                                  openProjectCreate(p);
                                }}
                                variant="ghost"
                              >
                                Create New
                              </Btn>
                            )}
                          </td>
                        )}
                        {isColumnVisible("network") && (
                          <td
                            className="w-40 max-w-40 px-3 py-1.5 align-top font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]"
                            rowSpan={rowCount}
                          >
                            {p.networks.length
                              ? p.networks.map((network) => <div key={network}>{network}</div>)
                              : "default"}
                          </td>
                        )}
                      </>
                    )}
                    {isColumnVisible("container") && (
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <StatusDot status={c.status} />
                          <span className="font-mono text-xs">{c.name}</span>
                        </div>
                      </td>
                    )}
                    {isColumnVisible("service") && (
                      <td className="px-3 py-1.5 text-xs whitespace-nowrap">{c.service ?? "-"}</td>
                    )}
                    {isColumnVisible("ports") && (
                      <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {c.ports.length > 0 ? c.ports.join(", ") : "-"}
                      </td>
                    )}
                    {isColumnVisible("route") && (
                      <RouteCell
                        route={draft}
                        editing={isEditing}
                        onChange={(patch) => {
                          updateDraft(draftKey, initial, patch);
                        }}
                      />
                    )}
                    {isColumnVisible("actions") && (
                      <td className="sticky right-0 w-44 min-w-44 bg-background px-2 py-1.5 align-top">
                        {tunnel ? (
                          <div className="flex items-center gap-0.5">
                            {isEditing ? (
                              <ActionIcon
                                label={isSaving ? "Saving route" : "Save route"}
                                icon={Check}
                                busy={isSaving}
                                disabled={
                                  isSaving || !draft.hostname.trim() || !draft.service.trim()
                                }
                                onClick={() => {
                                  saveRoute(draftKey, tunnel.tunnel_id, route, draft);
                                }}
                              />
                            ) : (
                              <ActionIcon
                                label="Edit route"
                                icon={Pencil}
                                onClick={() => {
                                  startEditing(draftKey);
                                }}
                              />
                            )}
                            <ActionIcon
                              label="Delete route"
                              icon={Trash2}
                              tone="danger"
                              disabled={isSaving || !route}
                              onClick={() => {
                                saveRoute(draftKey, tunnel.tunnel_id, route, null);
                              }}
                            />
                            <span className="mx-0.5 h-4 border-l" aria-hidden="true" />
                            <ActionIcon
                              label="Export tunnel configuration"
                              icon={Download}
                              onClick={() => {
                                void handleExport(tunnel.tunnel_id);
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
                                refreshTunnelMut.mutate(tunnel.tunnel_id);
                              }}
                            />
                            <ActionIcon
                              label="Recreate tunnel"
                              icon={RotateCcw}
                              tone="warning"
                              onClick={() => {
                                setConfirmRecreate(tunnel.tunnel_id);
                              }}
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              });
            })}

            {unassociatedTunnels.map((t) => {
              const routes = t.routes;
              const rs = Math.max(routes.length, 1);
              if (routes.length === 0) {
                return (
                  <tr key={t.tunnel_id} className="bg-muted/10 hover:bg-muted/30">
                    {isColumnVisible("tunnel") && (
                      <td className="w-60 max-w-60 px-3 py-1.5 align-top [overflow-wrap:anywhere]">
                        <TunnelSummary tunnel={t} />
                      </td>
                    )}
                    {isColumnVisible("network") && (
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">-</td>
                    )}
                    {isColumnVisible("container") && (
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">-</td>
                    )}
                    {isColumnVisible("service") && (
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">-</td>
                    )}
                    {isColumnVisible("ports") && (
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">-</td>
                    )}
                    {isColumnVisible("route") && (
                      <td className="px-3 py-1.5 text-xs italic text-muted-foreground">no routes</td>
                    )}
                    {isColumnVisible("actions") && (
                      <td className="sticky right-0 w-44 min-w-44 bg-background px-2 py-1.5">
                        <span className="text-xs text-muted-foreground">-</span>
                      </td>
                    )}
                  </tr>
                );
              }
              return routes.map((r, idx) => {
                const draftKey = `${t.tunnel_id}:orphan:${String(idx)}`;
                const initial: EditableRoute = {
                  hostname: r.hostname,
                  service: r.service,
                  path: r.path ?? "",
                };
                const draft = getDraft(draftKey, initial);
                const isEditing = editingRouteKey === draftKey;
                const isSaving = savingRouteKey === draftKey;
                return (
                  <tr
                    key={`${t.tunnel_id}-${String(idx)}`}
                    className="bg-muted/10 hover:bg-muted/30"
                  >
                    {idx === 0 && (
                      <>
                        {isColumnVisible("tunnel") && (
                          <td
                            className="w-60 max-w-60 px-3 py-1.5 align-top [overflow-wrap:anywhere]"
                            rowSpan={rs}
                          >
                            <TunnelSummary tunnel={t} />
                          </td>
                        )}
                        {isColumnVisible("network") && (
                          <td
                            className="px-3 py-1.5 align-top text-xs text-muted-foreground"
                            rowSpan={rs}
                          >
                            -
                          </td>
                        )}
                      </>
                    )}
                    {isColumnVisible("container") && (
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">-</td>
                    )}
                    {isColumnVisible("service") && (
                      <td className="px-3 py-1.5 text-xs text-muted-foreground whitespace-nowrap">
                        {r.service.replace("http://", "").replace("https://", "").split(":")[0]}
                      </td>
                    )}
                    {isColumnVisible("ports") && (
                      <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">
                        {r.service.includes(":") ? r.service.split(":").pop()?.split("/")[0] : "-"}
                      </td>
                    )}
                    {isColumnVisible("route") && (
                      <RouteCell
                        route={draft}
                        editing={isEditing}
                        onChange={(patch) => {
                          updateDraft(draftKey, initial, patch);
                        }}
                      />
                    )}
                    {isColumnVisible("actions") && (
                      <td className="sticky right-0 w-44 min-w-44 bg-background px-2 py-1.5 align-top">
                        <div className="flex items-center gap-0.5">
                          {isEditing ? (
                            <ActionIcon
                              label={isSaving ? "Saving route" : "Save route"}
                              icon={Check}
                              busy={isSaving}
                              disabled={
                                isSaving || !draft.hostname.trim() || !draft.service.trim()
                              }
                              onClick={() => {
                                saveRoute(draftKey, t.tunnel_id, r, draft);
                              }}
                            />
                          ) : (
                            <ActionIcon
                              label="Edit route"
                              icon={Pencil}
                              onClick={() => {
                                startEditing(draftKey);
                              }}
                            />
                          )}
                          <ActionIcon
                            label="Delete route"
                            icon={Trash2}
                            tone="danger"
                            disabled={isSaving}
                            onClick={() => {
                              saveRoute(draftKey, t.tunnel_id, r, null);
                            }}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>

      <CreateTunnelModal
        open={showCreate}
        onClose={() => {
          setShowCreate(false);
        }}
      />
      <CreateTunnelModal
        open={projectCreate !== null}
        onClose={() => {
          setProjectCreate(null);
        }}
        project={projectCreate?.project.project}
        onCreated={(created) => {
          const routes = projectCreate?.routes ?? [];
          setDraftTunnel({
            tunnel_id: created.tunnel_id,
            name: created.name,
            project: projectCreate?.project.project ?? "",
            status: "connected",
            connections: 0,
            machine: "local",
            routes,
          });
        }}
      />
      <ImportTunnelModal
        open={showImport}
        onClose={() => {
          setShowImport(false);
        }}
      />
      {confirmDelete !== null && (
        <DeleteTunnelModal
          tunnelId={confirmDelete}
          tunnelName={tunnelById.get(confirmDelete)?.name ?? ""}
          onClose={() => {
            setConfirmDelete(null);
          }}
          onConfirm={(id) => {
            deleteMut.mutate(id, {
              onSuccess: () => {
                setConfirmDelete(null);
              },
            });
          }}
          isPending={deleteMut.isPending}
          error={deleteMut.error}
        />
      )}
      {confirmRecreate !== null && (
        <RecreateTunnelModal
          tunnelId={confirmRecreate}
          tunnelName={tunnelById.get(confirmRecreate)?.name ?? ""}
          onClose={() => {
            setConfirmRecreate(null);
          }}
          onConfirm={(id) => {
            recreateMut.mutate(id, {
              onSuccess: () => {
                setConfirmRecreate(null);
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
