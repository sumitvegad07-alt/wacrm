"use client";

// The portal's loud alert surface: a stack of boxes bottom-right that STAY
// until closed.
//
// Nothing auto-closes. That is the whole point of the cross — an admin who
// stepped away must still find the alert waiting. But forty reps punch in
// between 9 and 10, so an unbounded stack would bury the screen: only the three
// newest are shown and the rest collapse into one counter bar.

import { useState } from "react";
import { X, Bell } from "lucide-react";
import { useRouter } from "@/lib/navigation";
import {
  useNotificationStream,
  type NotificationItem,
} from "@/components/layout/notification-stream";

const ENTITY_ROUTE: Record<string, string> = {
  lead: "/leads",
  deal: "/deals",
  order: "/orders",
  contact: "/contacts",
  task: "/tasks",
  expense: "/expenses",
  payment: "/payments",
  announcement: "/announcements",
  attendance: "/location-tracking/attendance",
};

/**
 * Three newest visible, the remainder counted.
 *
 * `items` is oldest-first (the stream appends), so the newest three are the
 * LAST three — a `slice(0, 3)` here would pin the screen to the three oldest
 * alerts and silently hide everything that arrived after them.
 */
export function visibleAndCollapsed(items: NotificationItem[]): {
  visible: NotificationItem[];
  hiddenCount: number;
} {
  const visible = items.slice(-3);
  return { visible, hiddenCount: Math.max(0, items.length - visible.length) };
}

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

export function AlertStack() {
  const router = useRouter();
  const { live, markRead, dismiss, dismissAll } = useNotificationStream();
  const [expanded, setExpanded] = useState(false);

  if (live.length === 0) return null;

  const { visible, hiddenCount } = visibleAndCollapsed(live);
  const shown = expanded ? live : visible;

  const open = (n: NotificationItem) => {
    if (!n.read_at) markRead([n.id]);
    dismiss(n.id);
    const base = n.data?.entity ? ENTITY_ROUTE[n.data.entity] : undefined;
    if (base) router.push(base);
  };

  return (
    <div
      className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
      role="region"
      aria-label="New alerts"
    >
      {hiddenCount > 0 && (
        <div className="pointer-events-auto flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-lg">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex min-w-0 items-center gap-2 text-left text-sm font-medium text-foreground"
          >
            <Bell className="size-4 shrink-0 text-primary" />
            <span className="truncate">
              {expanded ? "Show fewer" : `+${hiddenCount} more alert${hiddenCount === 1 ? "" : "s"}`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              dismissAll();
            }}
            className="shrink-0 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Clear all
          </button>
        </div>
      )}

      {shown.map((n) => (
        <div
          key={n.id}
          className="pointer-events-auto flex items-start gap-2 rounded-lg border border-border bg-card p-3 shadow-lg animate-in slide-in-from-right-4"
          role="alert"
        >
          <button
            type="button"
            onClick={() => open(n)}
            className="min-w-0 flex-1 text-left"
          >
            <span className="block text-sm font-semibold text-foreground">{n.title}</span>
            {n.body && (
              <span className="mt-0.5 block text-xs text-muted-foreground">{n.body}</span>
            )}
            <span className="mt-1 block text-[11px] text-muted-foreground/70">
              {timeAgo(n.created_at)}
              {n.data?.stale ? " · synced late" : ""}
            </span>
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismiss(n.id)}
            className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
