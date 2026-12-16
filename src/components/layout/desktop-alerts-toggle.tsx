"use client";

// Asks the browser, once, for permission to show OZZO alerts over other
// windows.
//
// Deliberately a button the admin presses, not a prompt on page load. Chrome
// degrades sites that ask unprompted, and a "Block" answer is permanent —
// requestPermission() never prompts again, so a single badly-timed popup costs
// that browser its desktop alerts for good. Here the admin asks for it.

import { useEffect, useState } from "react";
import { BellRing, Check, BellOff } from "lucide-react";

type Perm = "unsupported" | "default" | "granted" | "denied";

function current(): Perm {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  return Notification.permission as Perm;
}

export function DesktopAlertsToggle() {
  // Resolved after mount: Notification.permission does not exist on the server
  // and reading it during render would differ between the two passes.
  const [perm, setPerm] = useState<Perm>("unsupported");
  useEffect(() => setPerm(current()), []);

  const ask = async () => {
    try {
      const result = await Notification.requestPermission();
      setPerm(result as Perm);
    } catch {
      setPerm(current());
    }
  };

  if (perm === "unsupported") return null;

  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">Desktop alerts</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {perm === "granted"
            ? "On. Alerts appear over your other windows while the portal is open in a tab."
            : perm === "denied"
              ? "Blocked by this browser. Click the padlock in the address bar and allow notifications for this site — we can no longer ask on your behalf."
              : "Show alerts over your other windows while the portal is open in a tab, even in the background."}
        </p>
      </div>
      {perm === "granted" ? (
        <span className="flex shrink-0 items-center gap-1 rounded-md bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary">
          <Check className="size-3.5" /> On
        </span>
      ) : perm === "denied" ? (
        <span className="flex shrink-0 items-center gap-1 rounded-md bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
          <BellOff className="size-3.5" /> Blocked
        </span>
      ) : (
        <button
          type="button"
          onClick={ask}
          className="flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <BellRing className="size-3.5" /> Turn on
        </button>
      )}
    </div>
  );
}
