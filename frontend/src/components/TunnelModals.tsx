import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { apiFetch, formatErrorMessage } from "@/api/client";
import { Btn, Modal } from "@/components/ui";
import { useToast } from "@/hooks/useToast";
import type { HostOption } from "@/lib/grouping";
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
        Type{" "}
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold">{tunnelName}</span>{" "}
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
      The sidecar will be respawned on the same host and network. This is effectively a token
      rotation — there will be a brief downtime during the switch.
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

export const ImportTunnelModal = ({
  open,
  onClose,
  defaultHostId,
  hostOptions = [],
}: {
  open: boolean;
  onClose: () => void;
  defaultHostId?: string | null;
  hostOptions?: HostOption[];
}) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const [json, setJson] = useState("");
  const [sidecar, setSidecar] = useState(false);
  const [project, setProject] = useState("");
  const [service, setService] = useState("");
  const [selectedHostId, setSelectedHostId] = useState(defaultHostId ?? "");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setSelectedHostId(defaultHostId ?? hostOptions[0]?.hostId ?? "");
    }
  }, [open, defaultHostId, hostOptions]);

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
        ...(sidecar && selectedHostId ? { host_id: selectedHostId } : {}),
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
        <div className="mb-3 space-y-2">
          {hostOptions.length > 1 && (
            <div>
              <label htmlFor="imp-host" className="text-xs">
                Target Host
              </label>
              <select
                id="imp-host"
                value={selectedHostId}
                onChange={(e) => {
                  setSelectedHostId(e.target.value);
                }}
                className="w-full rounded border bg-background px-2 py-1.5 text-sm"
              >
                {hostOptions.map((opt) => (
                  <option key={opt.hostId} value={opt.hostId}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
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
  hostId,
  hostOptions = [],
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  project?: string;
  service?: string;
  hostId?: string | null;
  hostOptions?: HostOption[];
  onCreated?: (tunnel: CreatedTunnel) => void;
}) => {
  const qc = useQueryClient();
  const { notify } = useToast();
  const [name, setName] = useState("");
  const [manualProject, setManualProject] = useState("");
  const [manualService, setManualService] = useState("");
  const [selectedHostId, setSelectedHostId] = useState(hostId ?? "");
  const isProjectScoped = Boolean(project);

  useEffect(() => {
    if (open) {
      setSelectedHostId(hostId ?? hostOptions[0]?.hostId ?? "");
    }
  }, [open, hostId, hostOptions]);

  const mut = useMutation({
    mutationFn: (body: {
      name: string;
      primary_compose_project?: string;
      primary_compose_service?: string;
      host_id?: string;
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

  const resolvedHostId = isProjectScoped ? (hostId ?? "") : selectedHostId;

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
      ...(resolvedHostId ? { host_id: resolvedHostId } : {}),
    });
  };

  return (
    <Modal open={open} onClose={onClose} title="Create New Tunnel">
      <div className="space-y-3">
        {isProjectScoped && resolvedHostId && (
          <p className="text-xs text-muted-foreground">
            Target host: <span className="font-mono font-semibold text-foreground">{resolvedHostId}</span>
          </p>
        )}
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
            {hostOptions.length > 1 && (
              <div>
                <label htmlFor="tunnel-host" className="mb-1 block text-sm font-medium">
                  Target Host
                </label>
                <select
                  id="tunnel-host"
                  value={selectedHostId}
                  onChange={(e) => {
                    setSelectedHostId(e.target.value);
                  }}
                  className="w-full rounded border bg-background px-3 py-2 text-sm"
                >
                  {hostOptions.map((opt) => (
                    <option key={opt.hostId} value={opt.hostId}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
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

export const AddDeviceModal = ({
  open,
  onClose,
  agentAuthEnabled,
  suggestedHostId,
}: {
  open: boolean;
  onClose: () => void;
  agentAuthEnabled: boolean;
  suggestedHostId?: string;
}) => {
  const { notify } = useToast();
  const [hostId, setHostId] = useState(suggestedHostId || "161H");
  const [hubUrl, setHubUrl] = useState(() =>
    typeof window !== "undefined" ? window.location.origin : "https://dockflare.example.com",
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && suggestedHostId) {
      setHostId(suggestedHostId);
    }
  }, [open, suggestedHostId]);

  const cleanHost = hostId.trim() || "161H";
  const cleanHub = hubUrl.trim() || "https://dockflare.example.com";

  const envSnippet = [
    `DOCKFLARE_HUB_URL=${cleanHub}`,
    `DOCKFLARE_AGENT_TOKEN=<token-for-${cleanHost}>`,
    `DOCKFLARE_HOST_ID=${cleanHost}`,
  ].join("\n");

  const runCommand = `docker compose -f docker/compose.agent.yml --env-file .env.agent up -d`;

  const copySnippet = () => {
    const fullText = `# 1. Save as .env.agent on ${cleanHost}\n${envSnippet}\n\n# 2. Start the lightweight outbound agent (zero open ports, zero CF_TOKEN)\n${runCommand}\n`;
    void navigator.clipboard
      .writeText(fullText)
      .then(() => {
        setCopied(true);
        notify("success", "Copied agent setup commands");
        window.setTimeout(() => {
          setCopied(false);
        }, 2000);
      })
      .catch(() => {
        notify("error", "Could not access clipboard");
      });
  };

  return (
    <Modal open={open} onClose={onClose} title="Connect a Device Agent">
      <div className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">
          Run the tiny outbound Dockflare agent on any Linux or macOS Docker host to view all
          projects and unexposed services here — no open ports and no <span className="font-mono">CF_TOKEN</span> on worker hosts.
        </p>

        {!agentAuthEnabled && (
          <div
            role="status"
            className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300"
          >
            Agent connections are currently disabled on this Hub. Set{" "}
            <span className="font-mono font-semibold">DOCKFLARE_AGENT_TOKENS</span> (for example{" "}
            <span className="font-mono">{cleanHost}=&lt;secret&gt;</span>) or{" "}
            <span className="font-mono font-semibold">DOCKFLARE_AGENT_TOKEN</span> in the Hub{" "}
            <span className="font-mono">.env</span> and restart the Hub backend.
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor="agent-host-id" className="mb-1 block text-xs font-medium">
              Device Host ID
            </label>
            <input
              id="agent-host-id"
              value={hostId}
              onChange={(e) => {
                setHostId(e.target.value);
              }}
              placeholder="161H"
              className="w-full rounded border bg-background px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
          <div>
            <label htmlFor="agent-hub-url" className="mb-1 block text-xs font-medium">
              Hub URL
            </label>
            <input
              id="agent-hub-url"
              value={hubUrl}
              onChange={(e) => {
                setHubUrl(e.target.value);
              }}
              placeholder="https://dockflare.example.com"
              className="w-full rounded border bg-background px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">1. Create .env.agent on {cleanHost}</div>
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed">
            {envSnippet}
          </pre>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">2. Start the agent</div>
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2.5 font-mono text-[11px]">
            {runCommand}
          </pre>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Btn onClick={copySnippet}>
            <span className="inline-flex items-center gap-1.5">
              {copied ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy setup"}
            </span>
          </Btn>
          <Btn variant="primary" onClick={onClose}>
            Done
          </Btn>
        </div>
      </div>
    </Modal>
  );
};
