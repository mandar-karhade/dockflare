import { useState } from "react";
import { Settings2 } from "lucide-react";
import {
  DASHBOARD_COLUMNS,
  type DashboardColumnId,
  type DashboardColumnVisibility,
} from "@/lib/columns";

export const ColumnVisibilityMenu = ({
  columns,
  onToggle,
  onReset,
}: {
  columns: DashboardColumnVisibility;
  onToggle: (column: DashboardColumnId) => void;
  onReset: () => void;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
        }}
        className="inline-flex h-7 items-center gap-1.5 rounded border bg-background px-2.5 text-xs font-medium transition-colors hover:bg-muted"
      >
        <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
        Columns
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-44 rounded border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="space-y-1">
            {DASHBOARD_COLUMNS.map((column) => (
              <label
                key={column.id}
                className={`flex items-center gap-2 rounded px-1.5 py-1 text-xs ${column.canHide ? "hover:bg-muted" : "text-muted-foreground"}`}
              >
                <input
                  type="checkbox"
                  checked={columns[column.id]}
                  disabled={!column.canHide}
                  onChange={() => {
                    onToggle(column.id);
                  }}
                />
                <span>{column.label}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={onReset}
            className="mt-2 w-full rounded border px-2 py-1 text-xs font-medium hover:bg-muted"
          >
            Reset View
          </button>
        </div>
      )}
    </div>
  );
};
