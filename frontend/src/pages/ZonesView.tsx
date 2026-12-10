import { useQuery } from "@tanstack/react-query";
import { apiFetch, formatErrorMessage } from "@/api/client";
import { StatusDot } from "@/components/ui";
import type { ZonesResponse } from "@/types/dockflare";

export const ZonesView = () => {
  const { data, isLoading, error } = useQuery({
    queryKey: ["zones"],
    queryFn: () => apiFetch<ZonesResponse>("/zones"),
  });

  if (isLoading) return <p className="text-muted-foreground">Loading zones...</p>;
  if (error) {
    return (
      <div
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
      >
        Failed to load zones: {formatErrorMessage(error, "Unexpected error")}
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="overflow-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted text-left text-xs font-medium text-muted-foreground">
            <th className="px-3 py-2">Zone</th>
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">Plan</th>
            <th className="px-3 py-2">Zone ID</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {data.zones.map((z) => (
            <tr key={z.zone_id} className="hover:bg-muted/30">
              <td className="px-3 py-2 font-medium">{z.zone_name}</td>
              <td className="px-3 py-2">
                <div className="flex items-center gap-1.5">
                  <StatusDot status={z.status} />
                  <span className="text-xs">{z.status}</span>
                </div>
              </td>
              <td className="px-3 py-2 text-xs text-muted-foreground">{z.plan}</td>
              <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                {z.zone_id.slice(0, 16)}...
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
