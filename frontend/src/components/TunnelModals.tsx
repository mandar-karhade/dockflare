import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, formatErrorMessage } from "@/api/client";
import { Btn, Modal } from "@/components/ui";
import { useToast } from "@/hooks/useToast";
import type { CreatedTunnel, ExportedConfig } from "@/types/dockflare";

export const DeleteTunnelModal = ({
  tunnelId,
  tunnelName,
  onClose,
  onConfirm,
  isPending,
  error,
}: {
  tunnelId: string;
  tunnelName: string;
  onClose: () => void;
  onConfirm: (id: string) => void;
  isPending: boolean;
  error?: unknown;
}) => {
  const [text, setText] = useState("");
  return (
    <Modal open={true} onClose={onClose} title="Delete Tunnel">
      <p className="mb-2 text-sm text-muted-foreground">
        This will permanently delete the tunnel, DNS records, and sidecar.
      </p>
      <p className="mb-3 text-sm">
        Type <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold">{tunnelName}</span>{" "}
        to confirm.
      </p>
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
        placeholder={tunnelName}
        className="mb-4 w-full rounded border bg-background px-3 py-2 font-mono text-sm"
        autoFocus
      />
      {Boolean(error) && (
        <p role="alert" className="mb-3 text-xs text-destructive">
          {formatErrorMessage(error, "Delete failed")}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn
          onClick={() => {
            onConfirm(tunnelId);
          }}
          disabled={text !== tunnelName || isPending}
          variant="primary"
        >
          {isPending ? "Deleting..." : "Delete"}
        </Btn>
      </div>
    </Modal>
  );
};

export const RecreateTunnelModal = ({
  tunnelId,
  tunnelName,
  onClose,
  onConfirm,
  isPending,
  error,
}: {
  tunnelId: string;
  tunnelName: string;
  onClose: () => void;
  onConfirm: (id: string) => void;
  isPending: boolean;
  error?: unknown;
}) => (
  <Modal open={true} onClose={onClose} title="Recreate Tunnel">
    <p className="mb-2 text-sm text-muted-foreground">
      This will delete <span className="font-semibold text-foreground">{tunnelName}</span> and create
      a fresh tunnel with the same name, routes, and DNS records.
    </p>
    <p className="mb-4 text-sm text-muted-foreground">
      The sidecar will be respawned on the same network. This is effectively a token rotation — there
      will be a brief downtime during the switch.
    </p>
    <div className="flex justify-end gap-2">
      <Btn onClick={onClose}>Cancel</Btn>
      <Btn
        onClick={() => {
          onConfirm(tunnelId);
        }}
        disabled={isPending}
        variant="primary"
      >
        {isPending ? "Recreating..." : "Recreate Tunnel"}
      </Btn>
    </div>
    {Boolean(error) && (
      <p role="alert" className="mt-2 text-xs text-destructive">
        {formatErrorMessage(error, "Recreate failed — check backend logs")}
      </p>
    )}
  </Modal>
);

export const ImportTunnelModal = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const [json, setJson] = useState("");
  const [sidecar, setSidecar] = useState(false);
  const [project, setProject] = useState("");
  const [service, setService] = useState("");
  const [err, setErr] = useState("");
  const mut = useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<CreatedTunnel>("/tunnels/import", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (imported) => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      notify("success", `Imported tunnel "${imported.name}"`);
      setJson("");
      setErr("");
      onClose();
    },
    onError: (error) => {
      const message = formatErrorMessage(error, "Import failed");
      setErr(message);
      notify("error", message);
    },
  });

  const handleImport = () => {
    try {
      const parsed = JSON.parse(json) as Partial<ExportedConfig>;
      if (!parsed.tunnel_name || !parsed.ingress) {
        setErr("Missing tunnel_name or ingress");
        return;
      }
      setErr("");
      mut.mutate({
        tunnel_name: parsed.tunnel_name,
        ingress: parsed.ingress,
        spawn_sidecar: sidecar,
        ...(project ? { target_compose_project: project } : {}),
        ...(service ? { target_compose_service: service } : {}),
      });
    } catch {
      setErr("Invalid JSON");
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Import Tunnel Config">
      <p className="mb-2 text-sm text-muted-foreground">
        Paste exported config to create a new tunnel with the same routes and a fresh token.
      </p>
      <textarea
        value={json}
        onChange={(e) => {
          setJson(e.target.value);
        }}
        rows={6}
        placeholder="Paste JSON..."
        className="mb-3 w-full rounded border bg-background px-3 py-2 font-mono text-xs"
      />
      <div className="mb-3 flex items-center gap-2">
        <input
          type="checkbox"
          id="imp-sc"
          checked={sidecar}
          onChange={(e) => {
            setSidecar(e.target.checked);
          }}
        />
        <label htmlFor="imp-sc" className="text-sm">
          Spawn sidecar
        </label>
      </div>
      {sidecar && (
        <div className="mb-3 grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs">Project</label>
            <input
              value={project}
              onChange={(e) => {
                setProject(e.target.value);
              }}
              className="w-full rounded border bg-background px-2 py-1 text-sm"
            />
          </div>
          <div>
            <label className="text-xs">Service</label>
            <input
              value={service}
              onChange={(e) => {
                setService(e.target.value);
              }}
              className="w-full rounded border bg-background px-2 py-1 text-sm"
            />
          </div>
        </div>
      )}
      {err && (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {err}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn onClick={handleImport} disabled={!json || mut.isPending} variant="primary">
          {mut.isPending ? "Importing..." : "Import & Create"}
        </Btn>
      </div>
    </Modal>
  );
};

export const CreateTunnelModal = ({
  open,
  onClose,
  project,
  service,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  project?: string;
  service?: string;
  onCreated?: (tunnel: CreatedTunnel) => void;
}) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const [name, setName] = useState("");
  const [manualProject, setManualProject] = useState("");
  const [manualService, setManualService] = useState("");
  const isProjectScoped = Boolean(project);
  const mut = useMutation({
    mutationFn: (body: {
      name: string;
      primary_compose_project?: string;
      primary_compose_service?: string;
    }) => apiFetch<CreatedTunnel>("/tunnels", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      notify("success", `Created tunnel "${created.name}"`);
      setName("");
      onCreated?.(created);
      onClose();
    },
    onError: (error) => {
      notify("error", formatErrorMessage(error, "Failed to create tunnel"));
    },
  });

  const create = () => {
    mut.mutate({
      name,
      ...(project
        ? { primary_compose_project: project }
        : manualProject
          ? { primary_compose_project: manualProject }
          : {}),
      ...(service
        ? { primary_compose_service: service }
        : manualService
          ? { primary_compose_service: manualService }
          : {}),
    });
  };

  return (
    <Modal open={open} onClose={onClose} title="Create New Tunnel">
      <div className="space-y-3">
        <div>
          <label htmlFor="tunnel-name" className="mb-1 block text-sm font-medium">
            Name
          </label>
          <input
            id="tunnel-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            placeholder="e.g. my-project"
            className="w-full rounded border bg-background px-3 py-2 text-sm"
          />
        </div>
        {!isProjectScoped && (
          <>
            <div>
              <label htmlFor="tunnel-project" className="mb-1 block text-sm font-medium">
                Compose Project
              </label>
              <input
                id="tunnel-project"
                value={manualProject}
                onChange={(e) => {
                  setManualProject(e.target.value);
                }}
                className="w-full rounded border bg-background px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="tunnel-service" className="mb-1 block text-sm font-medium">
                Service
              </label>
              <input
                id="tunnel-service"
                value={manualService}
                onChange={(e) => {
                  setManualService(e.target.value);
                }}
                className="w-full rounded border bg-background px-3 py-2 text-sm"
              />
            </div>
          </>
        )}
        {mut.isError && (
          <p role="alert" className="text-xs text-destructive">
            {formatErrorMessage(mut.error, "Failed to create tunnel")}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn onClick={create} disabled={!name || mut.isPending} variant="primary">
            {mut.isPending ? "Creating..." : "Create"}
          </Btn>
        </div>
      </div>
    </Modal>
  );
};
