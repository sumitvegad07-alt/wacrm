"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "@/lib/navigation";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { MetricCard } from "@/components/dashboard/metric-card";
import { DetailPageLayout } from "@/components/shared";
import {
    Activity,
  Gauge,
  Clock,
  BatteryMedium,
  Copy,
  Check,
  X,
  Smartphone,
} from "lucide-react";
import {
  computeAgentHealth,
  type AgentHealth,
  type HealthSnapshot,
} from "@/lib/location/tracking-health";
import { ISSUE_CATALOG, resolveIssueFix, isBatteryIssue, type Severity } from "@/lib/location/tracking-issues";
import { normalizeTrackingSettings } from "@/lib/location/tracking-window";
import { resolveGuide } from "@/lib/location/oem-battery-guides";
import { batteryOptimizationState } from "@/lib/location/battery-optimization-state";

function sevBadge(sev: Severity) {
  if (sev === "high") return <Badge variant="destructive">High</Badge>;
  if (sev === "medium") return <Badge variant="warning">Medium</Badge>;
  return <Badge variant="neutral">Info</Badge>;
}

function fmtDuration(seconds: number) {
  const m = Math.round(seconds / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

/** One label/value row in the device snapshot card. `ok` drives the check/cross tint. */
function SnapshotRow({
  label,
  value,
  ok,
  hint,
}: {
  label: string;
  value: string;
  ok?: boolean | null;
  /** One plain sentence saying what to do. Only set where there IS something to do. */
  hint?: string | null;
}) {
  return (
    <div className="border-b border-border/60 py-2 last:border-0">
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          {ok === true && <Check className="size-4 text-success" />}
          {ok === false && <X className="size-4 text-destructive" />}
          {value}
        </span>
      </div>
      {hint && <p className="mt-1 text-xs leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default function AgentHealthDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { accountId } = useAuth();
  const userId = params.userId as string;
  const supabase = createClient();

  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split("T")[0]);
  const [name, setName] = useState("Agent");
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [snapshot, setSnapshot] = useState<HealthSnapshot & { manufacturer?: string | null; model?: string | null; os_version?: string | null; android_api_level?: number | null; battery_pct?: number | null; is_charging?: boolean | null } | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Wait for the account: the shift-times lookup is filtered by it, and
    // running before it resolves would read no settings at all.
    if (!accountId) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, selectedDate, accountId]);

  const load = async () => {
    setIsLoading(true);
    const startOfDay = new Date(selectedDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(selectedDate);
    endOfDay.setHours(23, 59, 59, 999);
    const isoStart = startOfDay.toISOString();
    const isoEnd = endOfDay.toISOString();

    const [{ data: profile }, { data: sessions }, { data: pings }, { data: events }, { data: snaps }, { data: acct }] =
      await Promise.all([
        supabase.from("profiles").select("full_name").eq("user_id", userId).maybeSingle(),
        supabase
          .from("tracking_sessions")
          .select("user_id, started_at, ended_at, end_reason")
          .eq("user_id", userId)
          .gte("started_at", isoStart)
          .lte("started_at", isoEnd),
        supabase
          .from("location_pings")
          .select("user_id, recorded_at, battery_pct, is_mocked")
          .eq("user_id", userId)
          .gte("recorded_at", isoStart)
          .lte("recorded_at", isoEnd),
        supabase
          .from("tracking_events")
          .select("user_id, event_type, recorded_at")
          .eq("user_id", userId)
          .gte("recorded_at", isoStart)
          .lte("recorded_at", isoEnd),
        supabase
          .from("device_health_snapshots")
          .select("*")
          .eq("user_id", userId)
          .gte("recorded_at", isoStart)
          .lte("recorded_at", isoEnd)
          // All of the day's heartbeats, not just the newest: their ABSENCE inside a gap is
          // what proves the app wasn't running. [0] is still the latest for the device card.
          .order("recorded_at", { ascending: false }),
        // Working window — decides whether a missing punch-in counts as "late".
        //
        // Filtered by id on purpose. The comment here used to say RLS scoped
        // this to the viewer's own account so no filter was needed, and that
        // was not true for a platform superadmin: `accounts_select` carried an
        // `OR is_superadmin()` branch, so this took whichever account came
        // first and could apply another tenant's shift times to this agent.
        supabase.from("accounts").select("settings").eq("id", accountId).maybeSingle(),
      ]);

    setName((profile as any)?.full_name || "Agent");
    const latest = (snaps || [])[0] || null;
    setSnapshot(latest as any);
    setHealth(
      computeAgentHealth({
        sessions: (sessions as any) || [],
        pings: (pings as any) || [],
        events: (events as any) || [],
        latestSnapshot: latest as any,
        snapshotTimes: ((snaps as any[]) || []).map((s) => s.recorded_at),
        trackingSettings: normalizeTrackingSettings((acct as any)?.settings?.tracking_settings),
      }),
    );
    setIsLoading(false);
  };

  const copyFix = useCallback((text: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast.success("Fix copied — paste it to the agent"),
      () => toast.error("Could not copy"),
    );
  }, []);

  const coverageColor =
    !health || !health.punchedIn
      ? "bg-muted"
      : health.coveragePct >= 80
        ? "bg-success"
        : health.coveragePct >= 50
          ? "bg-warning"
          : "bg-destructive";

  return (
    <DetailPageLayout
      title={name}
      onBack={() => router.push("/location-tracking/health")}
      meta={<span>Tracking diagnostics for the selected day</span>}
      actions={
        <Input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="w-auto"
        />
      }
    >

      {isLoading ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-muted-foreground">
          Loading diagnostics…
        </div>
      ) : !health?.punchedIn ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <p className="text-lg font-semibold text-foreground">No shift on this day</p>
          <p className="mt-1 text-sm text-muted-foreground">
            This agent didn&apos;t punch in, so no location was expected.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard title="Coverage" value={`${health.coveragePct}%`} icon={Gauge} subtitle="of expected location updates" />
            <MetricCard title="Updates" value={`${health.receivedPings} / ${health.expectedPings}`} icon={Activity} subtitle="received / expected" />
            <MetricCard title="On Duty" value={fmtDuration(health.activeSeconds)} icon={Clock} subtitle="tracked time today" />
            <MetricCard
              title="Device Battery"
              value={snapshot?.battery_pct != null ? `${snapshot.battery_pct}%` : "—"}
              icon={BatteryMedium}
              subtitle={snapshot?.is_charging ? "charging" : "last reported"}
            />
          </div>

          {/* Coverage bar */}
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">Location coverage</h3>
              <span className="text-sm text-muted-foreground">
                {health.receivedPings} of {health.expectedPings} expected updates
              </span>
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-muted">
              <div className={`h-full ${coverageColor}`} style={{ width: `${health.coveragePct}%` }} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Issues & fixes */}
            <div className="rounded-xl border border-border bg-card p-5">
              <h3 className="mb-4 text-sm font-semibold text-foreground">Issues &amp; fixes</h3>
              {health.issueCodes.length === 0 ? (
                <div className="flex items-center gap-2 rounded-lg bg-success/10 p-3 text-sm text-success">
                  <Check className="size-4" /> Tracking looks healthy for this day.
                </div>
              ) : (
                <div className="space-y-4">
                  {health.issueCodes.map((code) => {
                    const meta = ISSUE_CATALOG[code];
                    // Battery/power issues get steps for the agent's ACTUAL phone brand —
                    // every Android vendor buries this setting somewhere different, so a
                    // generic instruction is unfollowable in the field.
                    const fix = resolveIssueFix(code, { manufacturer: snapshot?.manufacturer });
                    const guide = isBatteryIssue(code)
                      ? resolveGuide(snapshot?.manufacturer)
                      : null;
                    return (
                      <div key={code} className="rounded-lg border border-border p-3">
                        <div className="mb-1 flex items-center gap-2">
                          {sevBadge(meta.severity)}
                          <span className="text-sm font-semibold text-foreground">{meta.title}</span>
                        </div>
                        <p className="text-sm text-muted-foreground">{meta.cause}</p>

                        <div className="mt-2 rounded-md bg-muted/50 p-2.5">
                          <div className="flex items-start justify-between gap-2">
                            {guide ? (
                              <div className="min-w-0 flex-1">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                  {guide.brand} — do this
                                </p>
                                <ol className="mt-1 list-decimal space-y-1 pl-4 text-xs text-foreground">
                                  {guide.required.map((s, i) => (
                                    <li key={i}>{s}</li>
                                  ))}
                                </ol>
                              </div>
                            ) : (
                              <p className="min-w-0 flex-1 whitespace-pre-line text-xs text-foreground">{fix}</p>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 shrink-0 px-2 text-xs"
                              onClick={() => copyFix(fix)}
                            >
                              <Copy className="mr-1 size-3" /> Copy
                            </Button>
                          </div>

                          {/* Kept visually secondary so a rep isn't handed five equal-looking
                              instructions and left guessing which ones actually matter. */}
                          {guide && guide.ifStillStopping.length > 0 && (
                            <details className="mt-2 border-t border-border/60 pt-2">
                              <summary className="cursor-pointer text-[11px] text-muted-foreground">
                                Only if it still stops after that ({guide.ifStillStopping.length})
                              </summary>
                              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                                {guide.ifStillStopping.map((s, i) => (
                                  <li key={i}>{s}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Device snapshot + gaps */}
            <div className="space-y-6">
              <div className="rounded-xl border border-border bg-card p-5">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Smartphone className="size-4" /> Device snapshot
                </h3>
                {snapshot ? (
                  <div>
                    <SnapshotRow label="Model" value={[snapshot.manufacturer, snapshot.model].filter(Boolean).join(" ") || "—"} />
                    <SnapshotRow label="Android" value={snapshot.os_version || "—"} />
                    <SnapshotRow label="App version" value={snapshot.app_version || "—"} />
                    <SnapshotRow label="Location services" value={snapshot.location_services_on ? "On" : "Off"} ok={snapshot.location_services_on} />
                    <SnapshotRow label="Background location" value={snapshot.bg_location_permission || "—"} ok={snapshot.bg_location_permission == null ? null : snapshot.bg_location_permission === "granted"} />
                    {/* Never the bare word "Unknown" — see lib/location/battery-optimization-state.ts. */}
                    {(() => {
                      const b = batteryOptimizationState({
                        on: snapshot.battery_optimization_on,
                        androidApiLevel: (snapshot as any).android_api_level,
                        manufacturer: snapshot.manufacturer,
                      });
                      return (
                        <SnapshotRow
                          label="Battery optimization"
                          value={b.label}
                          ok={b.ok}
                          hint={b.hint}
                        />
                      );
                    })()}
                    <SnapshotRow label="Battery saver" value={snapshot.low_power_mode == null ? "—" : snapshot.low_power_mode ? "On" : "Off"} ok={snapshot.low_power_mode == null ? null : !snapshot.low_power_mode} />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No device-health report yet — this usually means the agent is on an older app build.
                    Ask them to update the app for full diagnostics.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-border bg-card p-5">
                <h3 className="mb-3 text-sm font-semibold text-foreground">Tracking gaps</h3>
                {health.gaps.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No significant gaps — updates arrived steadily.</p>
                ) : (
                  <div className="space-y-2">
                    {health.gaps.map((g, i) => (
                      <div key={i} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                        <span className="text-sm text-foreground">
                          {fmtTime(g.fromIso)} → {fmtTime(g.toIso)}
                          <span className="ml-2 text-xs text-muted-foreground">({g.minutes} min)</span>
                        </span>
                        <Badge variant="outline">{ISSUE_CATALOG[g.issueCode].title}</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </DetailPageLayout>
  );
}
