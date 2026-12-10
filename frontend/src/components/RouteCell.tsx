import { ServicePicker } from "@/components/ServicePicker";
import { sanitizeHostname } from "@/lib/routes";
import type { EditableRoute } from "@/types/dockflare";

const routeInputClass = "w-full rounded border bg-background px-2 py-1 font-mono text-xs";

export const RouteCell = ({
  route,
  editing,
  onChange,
}: {
  route: EditableRoute;
  editing: boolean;
  onChange: (patch: Partial<EditableRoute>) => void;
}) => (
  <td className="w-64 min-w-44 max-w-64 px-3 py-1.5 align-top">
    <div className="space-y-1 text-xs [overflow-wrap:anywhere]">
      {editing ? (
        <>
          <ServicePicker
            label="Target"
            value={route.service}
            onChange={(service) => {
              onChange({ service });
            }}
          />
          <input
            aria-label="Hostname"
            value={route.hostname}
            onChange={(e) => {
              onChange({ hostname: e.target.value });
            }}
            placeholder="app.example.com"
            className={routeInputClass}
          />
          <input
            aria-label="Path"
            value={route.path}
            onChange={(e) => {
              onChange({ path: e.target.value });
            }}
            placeholder="Path (optional)"
            className={routeInputClass}
          />
        </>
      ) : (
        <>
          <div className="font-mono text-muted-foreground">{route.service}</div>
          {route.hostname && (
            <a
              href={`https://${sanitizeHostname(route.hostname)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block text-primary hover:underline"
            >
              {sanitizeHostname(route.hostname)}
            </a>
          )}
          {route.path && <div className="font-mono text-muted-foreground">{route.path}</div>}
        </>
      )}
    </div>
  </td>
);
