import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, formatErrorMessage } from "@/api/client";
import { useToast } from "@/hooks/useToast";
import { exportTunnelJson } from "@/lib/routes";
import type { DashboardResponse, TunnelRoute } from "@/types/dockflare";

export const useDashboardQuery = () =>
  useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch<DashboardResponse>("/dashboard"),
  });

export const useTunnelMutations = () => {
  const qc = useQueryClient();
  const { notify } = useToast();

  const deleteMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/tunnels/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      notify("success", "Tunnel deleted");
    },
    onError: (error) => {
      notify("error", formatErrorMessage(error, "Failed to delete tunnel"));
    },
  });

  const recreateMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/tunnels/${id}/recreate`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      notify("success", "Tunnel recreated with a fresh token");
    },
    onError: (error) => {
      notify("error", formatErrorMessage(error, "Failed to recreate tunnel"));
    },
  });

  const refreshAllMut = useMutation({
    mutationFn: () => apiFetch("/dashboard/refresh", { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      notify("info", "Dashboard refreshed");
    },
    onError: (error) => {
      notify("error", formatErrorMessage(error, "Failed to refresh dashboard"));
    },
  });

  const refreshTunnelMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/tunnels/${id}/refresh`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (error) => {
      notify("error", formatErrorMessage(error, "Failed to refresh tunnel"));
    },
  });

  const saveIngressMut = useMutation({
    mutationFn: ({
      tunnelId,
      ...edit
    }: {
      tunnelId: string;
      original: TunnelRoute | null;
      replacement: TunnelRoute | null;
    }) => apiFetch(`/tunnels/${tunnelId}/ingress`, { method: "PUT", body: JSON.stringify(edit) }),
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      notify("success", variables.replacement ? "Route saved" : "Route deleted");
    },
    onError: (error) => {
      notify("error", formatErrorMessage(error, "Failed to update route"));
    },
  });

  const handleExport = async (tunnelId: string) => {
    try {
      const name = await exportTunnelJson(tunnelId);
      notify("info", `Exported ${name}`);
    } catch (error) {
      notify("error", formatErrorMessage(error, "Failed to export tunnel config"));
    }
  };

  return {
    deleteMut,
    recreateMut,
    refreshAllMut,
    refreshTunnelMut,
    saveIngressMut,
    handleExport,
  };
};
