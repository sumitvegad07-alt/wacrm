"use client";

// ============================================================
// AI Bundle: which companies have Snap & Speak, how much they used in a month,
// and what it is estimated to have cost OZZO.
//
// Everything goes through /api/admin/ai-bundle. The bundle's tables have no
// policy for anybody, so a browser read would see nothing.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Search, Sparkles } from "lucide-react";
import {
  EmptyState,
  LineItemsCell,
  LineItemsHead,
  LineItemsRow,
  LineItemsTable,
  TableSkeleton,
} from "@/components/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "@/components/ui/link";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AI_BUNDLE_MIGRATION,
  bundleState,
  currentMonth,
  monthLabel,
  monthOptions,
  type BundleCompany,
  type BundleOverview,
} from "@/lib/admin/ai-bundle";
import { formatDay } from "@/lib/admin/subscription-period";
import { ManageBundleDialog } from "./manage-bundle-dialog";

const count = new Intl.NumberFormat("en-IN");
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

const STATE_BADGE = {
  on: { label: "On", variant: "success" },
  ended: { label: "Ended", variant: "warning" },
  off: { label: "Off", variant: "neutral" },
} as const;

function usersCovered(c: BundleCompany): string {
  if (!c.settings) return "—";
  if (c.settings.seats !== null) return count.format(c.settings.seats);
  return c.usage ? `All paid users (${count.format(c.usage.seats)})` : "All paid users";
}

export default function AiBundlePage() {
  const [month, setMonth] = useState(() => currentMonth());
  const [data, setData] = useState<BundleOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [search, setSearch] = useState("");
  const [managingId, setManagingId] = useState<string | null>(null);

  const reload = useCallback(() => setReloads((n) => n + 1), []);

  useEffect(() => {
    // Months can be switched faster than they load; only the last one counts.
    let stale = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/ai-bundle?month=${month}`);
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload.error || "Could not load the AI Bundle page.");
        if (stale) return;
        setData(payload as BundleOverview);
        setError(null);
      } catch (e) {
        if (!stale) setError(e instanceof Error ? e.message : "Could not load the AI Bundle page.");
      }
    })();
    return () => {
      stale = true;
    };
  }, [month, reloads]);

  // Another month's numbers must never sit under this month's name.
  const shown = data?.month === month ? data : null;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = shown?.companies ?? [];
    if (!q) return all;
    return all.filter((c) => `${c.name ?? ""}\n${c.customer_id ?? ""}`.toLowerCase().includes(q));
  }, [shown, search]);

  const managing = shown?.companies.find((c) => c.id === managingId) ?? null;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-page-title font-bold">
          <Sparkles className="size-5 text-primary" />
          AI Bundle
        </h1>
        <p className="mt-1 max-w-3xl text-body text-muted-foreground">
          Snap &amp; Speak on the phone: a photo or a voice note fills the form. It works only for the
          companies you turn on here. The AI cost is an estimate, not the bill.
        </p>
      </div>

      {data && (
        <p className="text-body">
          Photo reading ready: <strong>{data.ready.photo ? "Yes" : "No"}</strong>. Voice reading
          ready: <strong>{data.ready.voice ? "Yes" : "No"}</strong>.
        </p>
      )}

      {data?.databaseMissing && (
        <Alert>
          <AlertTriangle className="text-warning" />
          <AlertTitle>The database part is not installed yet.</AlertTitle>
          <AlertDescription>
            Run {AI_BUNDLE_MIGRATION} in the Supabase SQL Editor. Until then the bundle cannot be
            turned on, and no company is affected.
          </AlertDescription>
        </Alert>
      )}

      {shown?.problems.map((problem) => (
        <Alert key={problem} variant="destructive">
          <AlertTriangle />
          <AlertTitle>{problem}</AlertTitle>
          <AlertDescription>
            The settings below did load, and a company can still be turned off.
          </AlertDescription>
        </Alert>
      ))}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>{error}</AlertTitle>
          <AlertDescription>
            <Button variant="outline" size="sm" className="mt-2" onClick={reload}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            className="pl-9"
            placeholder="Company name or customer id"
            aria-label="Search by company name or customer id"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select value={month} onValueChange={(v) => v && setMonth(v)}>
          <SelectTrigger aria-label="Month">
            <SelectValue>{(v: string) => monthLabel(v)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {monthOptions().map((m) => (
              <SelectItem key={m} value={m}>
                {monthLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {month !== currentMonth() && (
        <p className="text-caption text-muted-foreground">
          Entries and cost are for {monthLabel(month)}. On or off, users and limits are as they are
          set today.
        </p>
      )}

      {!shown && !error && <TableSkeleton columns={6} rows={8} />}

      {shown && rows.length === 0 && (
        <EmptyState
          title="No company found"
          description={search.trim() ? "Try another name or customer id." : undefined}
        />
      )}

      {shown && rows.length > 0 && (
        <LineItemsTable
          minWidth="76rem"
          head={
            <LineItemsRow>
              <LineItemsHead>Company</LineItemsHead>
              <LineItemsHead>Bundle</LineItemsHead>
              <LineItemsHead>Users covered</LineItemsHead>
              <LineItemsHead className="text-right">Entries used</LineItemsHead>
              <LineItemsHead className="text-right">Photos</LineItemsHead>
              <LineItemsHead className="text-right">Voices</LineItemsHead>
              <LineItemsHead className="text-right">Failed</LineItemsHead>
              <LineItemsHead className="text-right">Strong reads</LineItemsHead>
              <LineItemsHead className="text-right">AI cost (estimate)</LineItemsHead>
              <LineItemsHead>Last used</LineItemsHead>
              <LineItemsHead>Ends on</LineItemsHead>
            </LineItemsRow>
          }
        >
          {rows.map((c) => {
            const state = STATE_BADGE[bundleState(c.settings)];
            const u = c.usage;
            const number = (n: number | undefined) => (n === undefined ? "—" : count.format(n));
            return (
              <LineItemsRow key={c.id}>
                <LineItemsCell>
                  {/* The button is here, not in a last column: the table is
                      wider than a laptop, and a last column is off screen. */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="max-w-40 min-w-0 sm:max-w-60">
                      <Link
                        href={`/admin/companies/${c.id}`}
                        title={c.name ?? undefined}
                        className="block truncate font-medium hover:underline"
                      >
                        {c.name || "Unnamed"}
                      </Link>
                      {c.customer_id && (
                        <span className="block truncate text-caption text-muted-foreground">
                          {c.customer_id}
                        </span>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={shown.databaseMissing}
                      aria-label={`${c.settings ? "Manage" : "Set up"} ${c.name || "company"}`}
                      onClick={() => setManagingId(c.id)}
                    >
                      {c.settings ? "Manage" : "Set up"}
                    </Button>
                  </div>
                </LineItemsCell>
                <LineItemsCell>
                  <Badge variant={state.variant}>{state.label}</Badge>
                </LineItemsCell>
                <LineItemsCell>{usersCovered(c)}</LineItemsCell>
                <LineItemsCell className="text-right tabular-nums">
                  {u ? `${number(u.used)} of ${number(u.entry_limit)}` : "—"}
                </LineItemsCell>
                <LineItemsCell className="text-right tabular-nums">{number(u?.photo)}</LineItemsCell>
                <LineItemsCell className="text-right tabular-nums">{number(u?.voice)}</LineItemsCell>
                <LineItemsCell className="text-right tabular-nums">{number(u?.failed)}</LineItemsCell>
                <LineItemsCell className="text-right tabular-nums">{number(u?.strong)}</LineItemsCell>
                <LineItemsCell className="text-right tabular-nums">
                  {u ? rupees.format(u.cost_paise / 100) : "—"}
                </LineItemsCell>
                <LineItemsCell>{formatDay(u?.last_used_at)}</LineItemsCell>
                <LineItemsCell>
                  {c.settings && !c.settings.ends_on ? "No end" : formatDay(c.settings?.ends_on)}
                </LineItemsCell>
              </LineItemsRow>
            );
          })}
        </LineItemsTable>
      )}

      {managing && (
        <ManageBundleDialog
          key={managing.id}
          company={managing}
          month={month}
          onClose={() => setManagingId(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}
