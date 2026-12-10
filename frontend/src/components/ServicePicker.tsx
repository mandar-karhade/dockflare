import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/api/client";
import type { ContainersResponse } from "@/types/dockflare";

export interface ServiceOption {
  label: string;
  value: string;
  project: string;
  service: string;
}

const useServiceOptions = (): ServiceOption[] => {
  const { data } = useQuery({
    queryKey: ["containers"],
    queryFn: () => apiFetch<ContainersResponse>("/containers"),
    staleTime: 60_000,
  });

  return useMemo(() => {
    if (!data) return [];
    const opts: ServiceOption[] = [];
    for (const [project, containers] of Object.entries(data.projects)) {
      for (const c of containers) {
        if (c.is_cloudflared || c.status !== "running") continue;
        const svc = c.compose_service ?? c.name;
        for (const port of c.exposed_ports.length > 0 ? c.exposed_ports : [0]) {
          opts.push({
            label: port ? `${project}/${svc}:${String(port)}` : `${project}/${svc}`,
            value: port ? `http://${svc}:${String(port)}` : `http://${svc}`,
            project,
            service: svc,
          });
        }
      }
    }
    return opts;
  }, [data]);
};

export const ServicePicker = ({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) => {
  const options = useServiceOptions();
  const [open, setOpen] = useState(false);

  const grouped = useMemo(() => {
    const map: Record<string, ServiceOption[]> = {};
    for (const option of options) {
      (map[option.project] ??= []).push(option);
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
  }, [options]);

  return (
    <div className="relative">
      <input
        aria-label={label}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        placeholder="http://service:port"
        className="w-full rounded border bg-background px-2 py-1 font-mono text-xs"
      />
      {open && options.length > 0 && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-48 w-72 overflow-y-auto rounded border bg-background shadow-lg">
          {grouped.map(([proj, items]) => (
            <div key={proj}>
              <div className="sticky top-0 bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                {proj}
              </div>
              {items.map((option, i) => (
                <button
                  type="button"
                  key={`${option.value}-${String(i)}`}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className="flex w-full gap-2 px-2 py-1 text-left text-xs hover:bg-muted/50"
                >
                  <span className="font-medium">{option.service}</span>
                  <span className="ml-auto font-mono text-muted-foreground/60">
                    {option.value}
                  </span>
                </button>
              ))}
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
            }}
            className="w-full border-t px-2 py-1 text-[10px] text-muted-foreground"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
};
