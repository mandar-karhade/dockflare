import { apiFetch } from "@/api/client";
import type {
  ContainerEntry,
  EditableRoute,
  ExportedConfig,
  Project,
  TunnelRoute,
} from "@/types/dockflare";

export const sanitizeHostname = (value: string): string => {
  const raw = value.trim();
  if (!raw) return "";
  try {
    return new URL(raw.includes("://") ? raw : `http://${raw}`).hostname.replace(/\.$/, "");
  } catch {
    return ((raw.replace(/^https?:\/\//, "").split("/")[0] ?? "").split(":")[0] ?? "").replace(
      /\.$/,
      "",
    );
  }
};

export const toApiRoute = (route: EditableRoute): TunnelRoute => ({
  hostname: sanitizeHostname(route.hostname),
  service: route.service.trim(),
  path: route.path.trim() || null,
});

export const defaultTarget = (container: ContainerEntry): string => {
  const target = container.service ?? container.name;
  const port = container.ports[0];
  return port ? `http://${target}:${String(port)}` : `http://${target}`;
};

export const buildDraftRoutes = (project: Project): TunnelRoute[] =>
  project.containers
    .filter((c) => !c.is_cloudflared && c.status === "running")
    .flatMap((c) => {
      const target = c.service ?? c.name;
      const ports = c.ports.length > 0 ? c.ports : [0];
      return ports.map((port) => ({
        hostname: "",
        service: port ? `http://${target}:${String(port)}` : `http://${target}`,
        path: null,
      }));
    });

export const exportTunnelJson = async (tunnelId: string): Promise<string> => {
  const config = await apiFetch<ExportedConfig>(`/tunnels/${tunnelId}/export`);
  const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `tunnel-${config.tunnel_name}.json`;
  a.click();
  URL.revokeObjectURL(url);
  return config.tunnel_name;
};
