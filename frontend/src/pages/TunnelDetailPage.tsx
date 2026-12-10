import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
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
import { DeleteTunnelModal, RecreateTunnelModal } from "@/components/TunnelModals";
import { ActionIcon, Btn, TunnelSummary } from "@/components/ui";
import { useDashboardQuery, useTunnelMutations } from "@/hooks/useDashboardData";
import { toApiRoute } from "@/lib/routes";
import type { EditableRoute, TunnelRoute } from "@/types/dockflare";

export const TunnelDetailPage = () => {
  const { tunnelId } = useParams({ from: "/tunnels/$tunnelId" });
  const navigate = useNavigate();
  const { data, isLoading, error } = useDashboardQuery();
  const {
    deleteMut,
    recreateMut,
    refreshTunnelMut,
    saveIngressMut,
    handleExport,
  } = useTunnelMutations();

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

  const tunnel = useMemo(
    () => data?.tunnels.find((t) => t.tunnel_id === tunnelId) ?? null,
    [data, tunnelId],
  );

  const linkedProject = useMemo(
    () => data?.projects.find((p) => p.tunnel?.tunnel_id === tunnelId) ?? null,
    [data, tunnelId],
  );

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

  if (isLoading) return <p className="text-muted-foreground">Loading tunnel...</p>;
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

  if (!tunnel) {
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
          Tunnel <span className="font-mono font-semibold text-foreground">{tunnelId}</span> was not
          found.
        </div>
      </div>
    );
  }

  const ipLabel = tunnel.origin_ip ?? "Offline / Unknown IP";
  const machineLabel = [tunnel.host_label, tunnel.arch].filter(Boolean).join(" · ") || tunnel.machine;

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Link to="/" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Dashboard
        </Link>
        <span>/</span>
        <span className="font-mono">{ipLabel}</span>
        {machineLabel !== "unknown" && (
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
            {machineLabel}
          </span>
        )}
        <span>/</span>
        <span className="font-semibold text-foreground">{tunnel.name}</span>
      </div>

      {/* Header Card */}
      <div className="rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{tunnel.name}</h2>
              {tunnel.host_label && (
                <span className="rounded bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                  {tunnel.host_label}
                </span>
              )}
              {linkedProject && (
                <Link
                  to="/projects/$projectName"
                  params={{ projectName: linkedProject.project }}
                  className="text-xs text-primary hover:underline"
                >
                  Open local project &ldquo;{linkedProject.project}&rdquo; →
                </Link>
              )}
            </div>
            <TunnelSummary tunnel={tunnel} />
            <div className="font-mono text-[11px] text-muted-foreground">
              ID: {tunnel.tunnel_id}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <ActionIcon
              label="Export tunnel configuration"
              icon={Download}
              onClick={() => {
                void handleExport(tunnel.tunnel_id);
              }}
            />
            <ActionIcon
              label={
                refreshTunnelMut.isPending ? "Refreshing tunnel status" : "Refresh tunnel status"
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
          </div>
        </div>
      </div>

      {saveIngressMut.error && (
        <p role="alert" className="text-xs text-destructive">
          {formatErrorMessage(saveIngressMut.error, "Failed to update route")}
        </p>
      )}

      {/* Ingress Routes Table */}
      <div className="rounded-lg border">
        <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Ingress Routes ({tunnel.routes.length})
          </h3>
          {!addingRoute && (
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
                <th className="px-3 py-2 whitespace-nowrap">Service</th>
                <th className="px-3 py-2 whitespace-nowrap">Port</th>
                <th className="px-3 py-2 whitespace-nowrap">Route</th>
                <th className="px-3 py-2 whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {tunnel.routes.length === 0 && !addingRoute && (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-xs text-muted-foreground">
                    No ingress routes configured for this tunnel yet.
                  </td>
                </tr>
              )}
              {tunnel.routes.map((route, idx) => {
                const draftKey = `${tunnel.tunnel_id}:route:${String(idx)}`;
                const initial: EditableRoute = {
                  hostname: route.hostname,
                  service: route.service,
                  path: route.path ?? "",
                };
                const draft = getDraft(draftKey, initial);
                const isEditing = editingRouteKey === draftKey;
                const isSaving = savingRouteKey === draftKey;
                const svcHost = route.service
                  .replace("http://", "")
                  .replace("https://", "")
                  .split(":")[0];
                const port = route.service.includes(":")
                  ? route.service.split(":").pop()?.split("/")[0]
                  : "-";

                return (
                  <tr key={`${tunnel.tunnel_id}-${String(idx)}`} className="hover:bg-muted/30">
                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">
                      {svcHost}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {port}
                    </td>
                    <RouteCell
                      route={draft}
                      editing={isEditing}
                      onChange={(patch) => {
                        updateDraft(draftKey, initial, patch);
                      }}
                    />
                    <td className="px-3 py-2 align-top whitespace-nowrap">
                      <div className="flex items-center gap-0.5">
                        {isEditing ? (
                          <>
                            <ActionIcon
                              label={isSaving ? "Saving route" : "Save route"}
                              icon={Check}
                              busy={isSaving}
                              disabled={isSaving || !draft.hostname.trim() || !draft.service.trim()}
                              onClick={() => {
                                saveRoute(draftKey, route, draft);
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
                            saveRoute(draftKey, route, null);
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}

              {addingRoute && (
                <tr className="bg-primary/5">
                  <td className="px-3 py-2 text-xs font-medium text-primary whitespace-nowrap">
                    New route
                  </td>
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
                          saveRoute("__new__", null, newRoute);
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

      {confirmDelete && (
        <DeleteTunnelModal
          tunnelId={tunnel.tunnel_id}
          tunnelName={tunnel.name}
          onClose={() => {
            setConfirmDelete(false);
          }}
          onConfirm={(id) => {
            deleteMut.mutate(id, {
              onSuccess: () => {
                setConfirmDelete(false);
                void navigate({ to: "/" });
              },
            });
          }}
          isPending={deleteMut.isPending}
          error={deleteMut.error}
        />
      )}

      {confirmRecreate && (
        <RecreateTunnelModal
          tunnelId={tunnel.tunnel_id}
          tunnelName={tunnel.name}
          onClose={() => {
            setConfirmRecreate(false);
          }}
          onConfirm={(id) => {
            recreateMut.mutate(id, {
              onSuccess: () => {
                setConfirmRecreate(false);
                void navigate({ to: "/" });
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
