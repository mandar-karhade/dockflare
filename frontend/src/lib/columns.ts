export const DASHBOARD_COLUMN_STORAGE_KEY = "dockflare-dashboard-columns";

export const DASHBOARD_COLUMNS = [
  { id: "tunnel", label: "Tunnel", canHide: true },
  { id: "network", label: "Network", canHide: true },
  { id: "container", label: "Container", canHide: true },
  { id: "service", label: "Service", canHide: true },
  { id: "ports", label: "Ports", canHide: true },
  { id: "route", label: "Route", canHide: true },
  { id: "actions", label: "Actions", canHide: false },
] as const;

export type DashboardColumnId = (typeof DASHBOARD_COLUMNS)[number]["id"];
export type DashboardColumnVisibility = Record<DashboardColumnId, boolean>;

export const defaultDashboardColumns = (): DashboardColumnVisibility =>
  Object.fromEntries(
    DASHBOARD_COLUMNS.map((column) => [column.id, true]),
  ) as DashboardColumnVisibility;

export const getInitialDashboardColumns = (): DashboardColumnVisibility => {
  const defaults = defaultDashboardColumns();
  if (typeof window === "undefined") return defaults;
  try {
    const stored = window.sessionStorage.getItem(DASHBOARD_COLUMN_STORAGE_KEY);
    if (!stored) return defaults;
    const parsed = JSON.parse(stored) as Partial<
      Record<DashboardColumnId | "project" | "status" | "hostname" | "target" | "path", unknown>
    >;
    if (typeof parsed.status === "boolean") {
      parsed.tunnel = parsed.tunnel !== false || parsed.status;
    }
    if (typeof parsed.project === "boolean") {
      parsed.tunnel = parsed.tunnel !== false || parsed.project;
    }
    // Preserve the old route fields' combined visibility for existing sessions.
    if (typeof parsed.route !== "boolean") {
      parsed.route = [parsed.target, parsed.hostname, parsed.path].some(
        (value) => value !== false,
      );
    }
    return DASHBOARD_COLUMNS.reduce<DashboardColumnVisibility>((columns, column) => {
      const storedValue = parsed[column.id];
      columns[column.id] =
        column.canHide && typeof storedValue === "boolean" ? storedValue : true;
      return columns;
    }, defaults);
  } catch {
    return defaults;
  }
};
