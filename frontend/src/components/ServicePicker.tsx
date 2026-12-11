import { useState } from "react";
import type { ServiceOption } from "@/lib/services";

export const ServicePicker = ({
  value,
  onChange,
  options,
  projectName,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: ServiceOption[];
  projectName?: string;
  label?: string;
}) => {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <input
        aria-label={label}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder="http://service:port"
        className="w-full rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs"
      />
      {open && options.length > 0 && (
        <div className="absolute left-0 top-full z-20 mt-1 max-h-48 w-full min-w-60 overflow-y-auto rounded-md border bg-popover shadow-lg">
          {projectName && (
            <div className="sticky top-0 border-b bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {projectName} services
            </div>
          )}
          {options.map((option) => (
            <button
              type="button"
              key={option.value}
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-muted/60"
            >
              <span className="font-medium text-foreground">{option.service}</span>
              <span className="ml-auto truncate font-mono text-muted-foreground">
                {option.value}
              </span>
            </button>
          ))}
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => {
              setOpen(false);
            }}
            className="w-full border-t px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
};
