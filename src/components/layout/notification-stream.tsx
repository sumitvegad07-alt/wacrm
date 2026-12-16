"use client";

// One live feed of `notifications` for the whole portal.
//
// The bell used to own its own Realtime channel. Adding the alert stack as a
// second independent subscriber would have opened a second channel on the same
// table, so every alert would arrive twice: two chimes, two popups, the badge
// jumping by two. Both surfaces now read from here instead.
//
// Two lists, deliberately different:
//   items — the last 30 rows, the bell's history. Survives a reload.
//   live  — what arrived while this tab has been open and has not been
//           dismissed yet. Starts EMPTY on every load: an alert box is for
//           something happening now. Yesterday's forty punch-ins reopening as
//           popups on Monday morning would be unusable.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createClient } from "@/lib/supabase/client";

export interface NotificationItem {
  id: string;
  category: string;
  title: string;
  body: string | null;
  data: { entity?: string; id?: string; stale?: boolean } | null;
  read_at: string | null;
  created_at: string;
}

interface StreamValue {
  items: NotificationItem[];
  unread: number;
  live: NotificationItem[];
  markRead: (ids: string[]) => Promise<void>;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}

const StreamContext = createContext<StreamValue | null>(null);

// ---------------------------------------------------------------------------
// The alert sound.
//
// Synthesised rather than loaded from a file: no asset to 404, no codec to
// disagree about, and the pattern is in code where it can be tuned. Three rapid
// rising pulses — an urgent shape, not the polite two-note chime this replaces,
// which an admin with a table of orders open could not hear.
//
// Browsers refuse audio until the page has been interacted with. By the time an
// alert arrives the admin has clicked through a login, so in practice it plays;
// where it does not, it fails silently and the popup still appears.
// ---------------------------------------------------------------------------
let _audioCtx: AudioContext | null = null;

function playAlertSound() {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    _audioCtx = _audioCtx || new Ctx();
    const ctx = _audioCtx;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    // 3 pulses, 160ms apart, each a two-tone blip. Peak gain 0.45 (the old
    // chime sat at 0.16 — four times quieter than this).
    [0, 0.16, 0.32].forEach((offset) => {
      [988, 1319].forEach((freq, j) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = freq;
        const t = now + offset + j * 0.055;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.45, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.14);
      });
    });
  } catch {
    /* audio unavailable — the popup is still there */
  }
}

/**
 * Show a Windows/macOS notification, but ONLY when the portal is not the tab in
 * front. A popup on screen and an OS banner for the same alert at the same
 * moment is noise, so the document.hidden check is load-bearing.
 *
 * Permission is never requested here — see desktop-alerts-toggle.tsx. Chrome
 * penalises a site that asks on load, and a denied permission can never be
 * asked for again.
 */
function showDesktopNotification(n: NotificationItem) {
  try {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    if (!document.hidden) return;
    const os = new Notification(n.title, {
      body: n.body ?? "",
      tag: n.id,
      icon: "/brand/icon.png",
    });
    os.onclick = () => {
      window.focus();
      os.close();
    };
  } catch {
    /* some browsers only allow this from a service worker */
  }
}

export function NotificationStreamProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [live, setLive] = useState<NotificationItem[]>([]);
  // Realtime can deliver the same INSERT twice on a reconnect; the bell's old
  // code refetched everything so it never noticed, but `live` appends.
  const seen = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from("notifications")
      .select("id, category, title, body, data, read_at, created_at")
      .order("created_at", { ascending: false })
      .limit(30);
    if (data) setItems(data as NotificationItem[]);
  }, []);

  useEffect(() => {
    load();
    const supabase = createClient();
    const channel = supabase
      .channel("notifications-stream")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications" },
        (payload) => {
          const row = payload.new as NotificationItem;
          if (!row?.id || seen.current.has(row.id)) return;
          seen.current.add(row.id);
          setLive((prev) => [...prev, row]);
          playAlertSound();
          showDesktopNotification(row);
          // Refetch rather than trusting the payload for the bell list: RLS has
          // already decided this row is ours, but the list is ordered and capped.
          load();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load]);

  const markRead = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    const at = new Date().toISOString();
    setItems((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read_at: at } : n)));
    const supabase = createClient();
    await supabase.from("notifications").update({ read_at: at }).in("id", ids);
  }, []);

  const dismiss = useCallback((id: string) => {
    setLive((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const dismissAll = useCallback(() => setLive([]), []);

  const unread = items.filter((n) => !n.read_at).length;

  return (
    <StreamContext.Provider value={{ items, unread, live, markRead, dismiss, dismissAll }}>
      {children}
    </StreamContext.Provider>
  );
}

/**
 * Null-safe on purpose: the bell is rendered by Header, which a few screens
 * mount outside the provider (the account-deactivated and web-access-disabled
 * states). Those must not crash into a white page over a notification feed.
 */
export function useNotificationStream(): StreamValue {
  return (
    useContext(StreamContext) ?? {
      items: [],
      unread: 0,
      live: [],
      markRead: async () => {},
      dismiss: () => {},
      dismissAll: () => {},
    }
  );
}
