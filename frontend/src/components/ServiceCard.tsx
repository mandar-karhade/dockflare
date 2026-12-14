import { Check, ExternalLink, Globe, Pencil, Plus, Trash2, X } from "lucide-react";
import { ServicePicker } from "@/components/ServicePicker";
import { ActionIcon, Btn, StatusDot } from "@/components/ui";
import { sanitizeHostname } from "@/lib/routes";
import type { ProjectServiceItem, ServiceOption } from "@/lib/services";
import type { EditableRoute, TunnelRoute } from "@/types/dockflare";

const routeInputClass = "w-full rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs";

const RouteEditorFields = ({
  route,
  serviceOptions,
  projectName,
  onChange,
}: {
  route: EditableRoute;
  serviceOptions: ServiceOption[];
  projectName: string;
  onChange: (patch: Partial<EditableRoute>) => void;
}) => (
  <div className="space-y-2">
    <div>
      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Target</label>
      <ServicePicker
        label="Target"
        value={route.service}
        options={serviceOptions}
        projectName={projectName}
        onChange={(service) => {
          onChange({ service });
        }}
      />
    </div>
    <div>
      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Hostname</label>
      <input
        aria-label="Hostname"
        value={route.hostname}
        onChange={(e) => {
          onChange({ hostname: e.target.value });
        }}
        placeholder="app.example.com"
        className={routeInputClass}
      />
    </div>
    <div>
      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Path</label>
      <input
        aria-label="Path"
        value={route.path}
        onChange={(e) => {
          onChange({ path: e.target.value });
        }}
        placeholder="Optional path (e.g. /api)"
        className={routeInputClass}
      />
    </div>
  </div>
);

const statusLabelForService = (service: ProjectServiceItem): string => {
  if (service.source === "container") return service.status;
  if (service.status === "external") return "external";
  return service.status === "connected" ? "routed" : "offline";
};

export interface ServiceCardProps {
  service: ProjectServiceItem;
  projectName: string;
  serviceOptions: ServiceOption[];
  hasTunnel: boolean;
  editingRouteKey: string | null;
  savingRouteKey: string | null;
  addingForServiceId: string | null;
  newServiceRoute: EditableRoute;
  getDraft: (key: string, initial: EditableRoute) => EditableRoute;
  onUpdateDraft: (key: string, initial: EditableRoute, patch: Partial<EditableRoute>) => void;
  onStartEdit: (key: string) => void;
  onCancelEdit: (key: string) => void;
  onSaveRoute: (
    routeKey: string,
    original: TunnelRoute | null,
    draft: EditableRoute | null,
  ) => void;
  onStartAddForService: (serviceId: string, defaultTarget: string) => void;
  onUpdateNewServiceRoute: (patch: Partial<EditableRoute>) => void;
  onCancelAddForService: () => void;
  onCreateTunnel?: () => void;
}

export const ServiceCard = ({
  service,
  projectName,
  serviceOptions,
  hasTunnel,
  editingRouteKey,
  savingRouteKey,
  addingForServiceId,
  newServiceRoute,
  getDraft,
  onUpdateDraft,
  onStartEdit,
  onCancelEdit,
  onSaveRoute,
  onStartAddForService,
  onUpdateNewServiceRoute,
  onCancelAddForService,
  onCreateTunnel,
}: ServiceCardProps) => {
  const isAddingHere = addingForServiceId === service.id;
  const addKey = `add:${service.id}`;
  const isSavingAdd = savingRouteKey === addKey;
  const isStopped = service.source === "container" && service.status !== "running";
  const statusLabel = statusLabelForService(service);

  return (
    <article
      aria-label={`Service ${service.name}`}
      className={`flex flex-col justify-between rounded-xl border bg-card p-4 transition-colors ${isStopped ? "opacity-75" : ""}`}
    >
      <div className="space-y-3">
        {/* Card header */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <StatusDot status={service.status} />
              <h4 className="truncate text-sm font-semibold text-foreground">{service.name}</h4>
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {statusLabel}
              </span>
            </div>
            {(service.containerName || service.image) && (
              <div className="space-y-0.5 text-xs text-muted-foreground">
                {service.containerName && (
                  <div className="truncate font-mono" title={service.containerName}>
                    {service.containerName}
                  </div>
                )}
                {service.image && (
                  <div
                    className="truncate font-mono text-[11px] text-muted-foreground/80"
                    title={service.image}
                  >
                    {service.image}
                  </div>
                )}
              </div>
            )}
          </div>

          {service.ports.length > 0 && (
            <div className="flex shrink-0 flex-wrap justify-end gap-1">
              {service.ports.map((port) => (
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

        {/* Routes section */}
        <div className="space-y-2">
          {service.routes.map(({ key, route }) => {
            const initial: EditableRoute = {
              hostname: route.hostname,
              service: route.service,
              path: route.path ?? "",
            };
            const draft = getDraft(key, initial);
            const isEditing = editingRouteKey === key;
            const isSaving = savingRouteKey === key;
            const cleanHost = sanitizeHostname(route.hostname);

            return (
              <div key={key} className="rounded-lg border bg-muted/25 p-2.5">
                {isEditing ? (
                  <div className="space-y-2.5">
                    <RouteEditorFields
                      route={draft}
                      serviceOptions={serviceOptions}
                      projectName={projectName}
                      onChange={(patch) => {
                        onUpdateDraft(key, initial, patch);
                      }}
                    />
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <ActionIcon
                        label={isSaving ? "Saving route" : "Save route"}
                        icon={Check}
                        busy={isSaving}
                        disabled={isSaving || !draft.hostname.trim() || !draft.service.trim()}
                        onClick={() => {
                          onSaveRoute(key, route, draft);
                        }}
                      />
                      <ActionIcon
                        label="Cancel edit"
                        icon={X}
                        disabled={isSaving}
                        onClick={() => {
                          onCancelEdit(key);
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={`https://${cleanHost}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex max-w-full items-center gap-1 break-all text-xs font-medium text-primary hover:underline"
                        >
                          <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{cleanHost}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                        </a>
                        {route.path && (
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {route.path}
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {route.service}
                      </div>
                    </div>

                    {hasTunnel && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <ActionIcon
                          label="Edit route"
                          icon={Pencil}
                          onClick={() => {
                            onStartEdit(key);
                          }}
                        />
                        <ActionIcon
                          label="Delete route"
                          icon={Trash2}
                          tone="danger"
                          disabled={isSaving}
                          onClick={() => {
                            onSaveRoute(key, route, null);
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {service.routes.length === 0 && !isAddingHere && (
            <div className="rounded-lg border border-dashed bg-muted/15 p-3 text-xs">
              <div className="font-mono text-[11px] text-muted-foreground">
                {service.defaultTarget}
              </div>
              <div className="mt-1 text-muted-foreground">
                {hasTunnel ? "Not exposed publicly yet" : "Attach a tunnel to expose this service"}
              </div>
            </div>
          )}

          {isAddingHere && hasTunnel && (
            <div className="rounded-lg border border-primary/40 bg-primary/5 p-2.5">
              <div className="mb-2 text-xs font-medium text-primary">
                {service.routes.length === 0 ? "Expose service" : "Add route"}
              </div>
              <RouteEditorFields
                route={newServiceRoute}
                serviceOptions={serviceOptions}
                projectName={projectName}
                onChange={onUpdateNewServiceRoute}
              />
              <div className="mt-2.5 flex items-center justify-end gap-1.5">
                <ActionIcon
                  label={isSavingAdd ? "Saving route" : "Save route"}
                  icon={Check}
                  busy={isSavingAdd}
                  disabled={
                    isSavingAdd ||
                    !newServiceRoute.hostname.trim() ||
                    !newServiceRoute.service.trim()
                  }
                  onClick={() => {
                    onSaveRoute(addKey, null, newServiceRoute);
                  }}
                />
                <ActionIcon
                  label="Cancel new route"
                  icon={X}
                  disabled={isSavingAdd}
                  onClick={onCancelAddForService}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Card footer actions */}
      <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3">
        {hasTunnel ? (
          <>
            {!isAddingHere ? (
              <Btn
                variant="ghost"
                onClick={() => {
                  onStartAddForService(service.id, service.defaultTarget);
                }}
              >
                <span className="inline-flex items-center gap-1">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {service.routes.length === 0 ? "Expose service" : "Add route"}
                </span>
              </Btn>
            ) : (
              <span className="text-xs text-muted-foreground">Configuring route</span>
            )}
            <span className="text-xs tabular-nums text-muted-foreground">
              {service.routes.length === 0
                ? "Internal"
                : `${String(service.routes.length)} ${service.routes.length === 1 ? "route" : "routes"}`}
            </span>
          </>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">Internal only</span>
            {onCreateTunnel && (
              <Btn variant="ghost" onClick={onCreateTunnel}>
                Create Tunnel
              </Btn>
            )}
          </>
        )}
      </div>
    </article>
  );
};

export const NewServiceRouteCard = ({
  route,
  projectName,
  serviceOptions,
  isSaving,
  onChange,
  onSave,
  onCancel,
}: {
  route: EditableRoute;
  projectName: string;
  serviceOptions: ServiceOption[];
  isSaving: boolean;
  onChange: (patch: Partial<EditableRoute>) => void;
  onSave: () => void;
  onCancel: () => void;
}) => (
  <article
    aria-label="New service route"
    className="flex flex-col justify-between rounded-xl border border-primary/40 bg-primary/5 p-4"
  >
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-primary">New service route</h4>
      </div>
      <RouteEditorFields
        route={route}
        serviceOptions={serviceOptions}
        projectName={projectName}
        onChange={onChange}
      />
    </div>
    <div className="mt-4 flex items-center justify-end gap-1.5 border-t border-primary/20 pt-3">
      <ActionIcon
        label={isSaving ? "Saving route" : "Save route"}
        icon={Check}
        busy={isSaving}
        disabled={isSaving || !route.hostname.trim() || !route.service.trim()}
        onClick={onSave}
      />
      <ActionIcon
        label="Cancel new route"
        icon={X}
        disabled={isSaving}
        onClick={onCancel}
      />
    </div>
  </article>
);
