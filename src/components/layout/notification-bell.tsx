"use client";

// In-app notification centre for the web portal: the history list behind the
// bell icon.
//
// It no longer owns a Realtime subscription or a sound. Both now live in
// notification-stream.tsx, shared with the alert stack — two independent
// subscribers to the same table meant every alert arriving twice. This file is
// the dropdown and the unread badge, nothing more.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/navigation";
import { Bell, CheckCheck } from "lucide-react";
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

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function NotificationBell() {
  const router = useRouter();
  const { items, unread, markRead } = useNotificationStream();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const onItemClick = useCallback(
    (n: NotificationItem) => {
      if (!n.read_at) markRead([n.id]);
      setOpen(false);
      // Land on the list/table for the entity (e.g. a "Lead assigned" alert opens
      // the Leads table) so the user sees the record in context, not a detail page.
      const base = n.data?.entity ? ENTITY_ROUTE[n.data.entity] : undefined;
      if (base) router.push(base);
    },
    [markRead, router],
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-11 w-11 md:h-8 md:w-8 lg:h-7 lg:w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-4 text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => markRead(items.filter((n) => !n.read_at).map((n) => n.id))}
                className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                You&apos;re all caught up.
              </p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onItemClick(n)}
                  className={`flex w-full items-start gap-2 border-b border-border/60 px-3 py-2.5 text-left transition-colors hover:bg-muted/60 ${
                    n.read_at ? "" : "bg-primary/5"
                  }`}
                >
                  <span
                    className={`mt-1.5 size-2 shrink-0 rounded-full ${
                      n.read_at ? "bg-transparent" : "bg-primary"
                    }`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {n.title}
                    </span>
                    {n.body && (
                      <span className="block truncate text-xs text-muted-foreground">{n.body}</span>
                    )}
                    <span className="mt-0.5 block text-[11px] text-muted-foreground/70">
                      {timeAgo(n.created_at)}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
