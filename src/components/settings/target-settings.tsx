"use client";
/**
 * Target Management — the admin screen.
 *
 * This is also the target REPORT: every row shows the number set beside the
 * number achieved, read by running the same report an admin would run by hand
 * (see src/lib/targets/achievement.ts for why it must never be its own query).
 * A separate "target report" screen would be a second place for the same two
 * figures to disagree.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { SettingsPanel } from "@/components/settings/settings-layout";
import { useConfirm } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Copy, Edit2, Plus, Target as TargetIcon, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { TargetForm } from "./target-form";
import {
  fetchAchievements,
  type Achievement,
  type TargetRow,
} from "@/lib/targets/achievement";
import { targetTypeById } from "@/lib/targets/catalog";
import { periodLabel } from "@/lib/targets/today";

interface Row extends TargetRow {
  notes: string | null;
}

type PeriodType = "month" | "quarter" | "year";

export function TargetSettings() {
  const supabase = createClient();
  const confirm = useConfirm();
  // profile.id, not user.id: targets.created_by references profiles(id). The
  // same trap that made every shift save fail with a bare "could not save".
  const { accountId, profile, isModuleEnabled } = useAuth();

  const [rows, setRows] = useState<Row[]>([]);
  const [employees, setEmployees] = useState<
    { id: string; name: string; userId: string | null; roleId: string | null }[]
  >([]);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [duplicateFrom, setDuplicateFrom] = useState<Row | null>(null);
  const [progress, setProgress] = useState<Map<string, Achievement>>(new Map());
  const [loading, setLoading] = useState(true);
  const [progressLoading, setProgressLoading] = useState(false);
  const [periodType, setPeriodType] = useState<PeriodType>("month");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TargetForm0 | null>(null);

  // There is NO secondary_sales module key -- checked. The primary/secondary
  // split is produced by customer channel mapping (who supplies whom), and the
  // mapping screen itself is gated on reporting_hierarchy, so that is the real
  // prerequisite: without it every order is 'direct' and a secondary target
  // would read 0 for ever.
  const secondarySalesEnabled = isModuleEnabled("reporting_hierarchy");

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);

    // Profiles first, because every target needs a name beside it and the
    // achievement read needs the auth user id -- profiles.id and user_id are
    // different id spaces.
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, full_name, user_id, status, employee_role_id")
      .eq("account_id", accountId)
      .order("full_name");
    // Production stores status lowercase; a capitalised comparison silently
    // hid every active employee from the assign list once before.
    const active = ((profs ?? []) as {
      id: string;
      full_name: string | null;
      user_id: string | null;
      status: string | null;
      employee_role_id: string | null;
    }[]).filter((p) => (p.status ?? "").toLowerCase() !== "inactive");
    setEmployees(
      active.map((p) => ({
        id: p.id,
        name: p.full_name ?? "Unnamed",
        userId: p.user_id,
        roleId: p.employee_role_id,
      })),
    );

    const { data: roleRows } = await supabase
      .from("employee_roles")
      .select("id, name")
      .eq("account_id", accountId)
      .order("name");
    setRoles((roleRows ?? []) as { id: string; name: string }[]);

    const { data, error } = await supabase
      .from("targets")
      .select(
        "id, report_module, measure_key, filters, label, employee_id, period_type, period_start, period_end, target_value, notes",
      )
      .eq("account_id", accountId)
      .eq("period_type", periodType)
      // ORDER BY is load-bearing: without it a newly created target can surface
      // anywhere in the list and reads as "nothing happened".
      .order("period_start", { ascending: false })
      .order("label", { ascending: true });

    if (error) {
      toast.error("Could not load targets");
      setLoading(false);
      return;
    }
    setRows((data ?? []) as Row[]);
    setLoading(false);
  }, [accountId, periodType, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  // Progress is read separately and AFTER the list, so a slow report never
  // stops the admin seeing the targets they set.
  useEffect(() => {
    if (!accountId || rows.length === 0) {
      setProgress(new Map());
      return;
    }
    let cancelled = false;
    setProgressLoading(true);
    void (async () => {
      const byProfile = new Map(employees.map((e) => [e.id, e.userId]));
      const result = await fetchAchievements(
        supabase,
        accountId,
        rows,
        (employeeId) => byProfile.get(employeeId) ?? null,
      );
      if (cancelled) return;
      setProgress(result);
      setProgressLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, rows, employees, supabase]);

  const nameFor = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );

  const periodItems = useMemo(
    () => ({ month: "Monthly", quarter: "Quarterly", year: "Yearly" }),
    [],
  );

  const remove = async (r: Row) => {
    const ok = await confirm({
      title: "Delete this target?",
      description: `${r.label} for ${nameFor.get(r.employee_id) ?? "this employee"}, ${periodLabel(r.period_start, r.period_end)}. The progress recorded against it goes too. Orders and visits are untouched.`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const { error } = await supabase.from("targets").delete().eq("id", r.id);
    if (error) {
      toast.error("Could not delete the target");
      return;
    }
    toast.success("Target deleted");
    void load();
  };

  const fmt = (n: number, unit: "number" | "currency" | undefined) =>
    unit === "currency"
      ? n.toLocaleString("en-IN", { maximumFractionDigits: 0 })
      : n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

  return (
    <SettingsPanel
      description="Targets you set for individual employees, with what they have achieved so far. Employees see their own targets on the app's home screen."
      className="animate-in fade-in-50 duration-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-2">
          <Select
            items={periodItems}
            value={periodType}
            onValueChange={(v) => setPeriodType((v ?? "month") as PeriodType)}
          >
            <SelectTrigger className="w-40" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="month">Monthly</SelectItem>
              <SelectItem value="quarter">Quarterly</SelectItem>
              <SelectItem value="year">Yearly</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">
            {loading ? "Loading…" : `${rows.length} ${rows.length === 1 ? "target" : "targets"}`}
            {/* Not with nothing to read: "0 targets · reading progress…" says
                work is being done on an empty list. */}
            {progressLoading && !loading && rows.length > 0 ? " · reading progress…" : ""}
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setDuplicateFrom(null);
            setFormOpen(true);
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          New Target
        </Button>
      </div>

      {!loading && rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <TargetIcon className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="font-medium">No targets set</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Set a target once and assign it to as many people as you like. Each person sees their
            own target and progress on the app&apos;s home screen.
          </p>
        </div>
      ) : (
        <div className="divide-y rounded-lg border">
          {rows.map((r) => {
            const a = progress.get(r.id);
            const unit = targetTypeById(
              // The catalogue is keyed by type id, not measure; match on what
              // was stored so an older target still formats correctly.
              r.measure_key.includes("amount") || r.measure_key.includes("value")
                ? "order_amount"
                : "order_count",
            )?.unit;
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">
                      {nameFor.get(r.employee_id) ?? "Unknown employee"}
                    </span>
                    <Badge variant="outline" className="shrink-0">
                      {r.label}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {periodLabel(r.period_start, r.period_end)}
                    {r.notes ? ` · ${r.notes}` : ""}
                  </p>
                  {a?.failed ? (
                    // NEVER render a failed read as 0%. An admin reads 0% as
                    // "they sold nothing" and never investigates -- which is
                    // exactly how a query failing with HTTP 400 on every call
                    // stayed invisible for four days.
                    // The bar and the figures are deliberately NOT drawn, so
                    // this must not point at "the figure below" — there is
                    // none. It must also still say what the target was: with
                    // both gone the row showed a name, a date and an apology,
                    // and the admin could not even see the number they set.
                    <div className="mt-1.5">
                      <p className="text-xs text-amber-600">
                        Could not read what has been done against this target. That is not zero
                        sales — it could not be measured. Reload the page to try again.
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Not measured of {fmt(r.target_value, unit)}
                      </p>
                    </div>
                  ) : a ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 w-32 overflow-hidden rounded-full bg-muted">
                        <div
                          className={
                            a.exceeded
                              ? "h-full rounded-full bg-emerald-500"
                              : "h-full rounded-full bg-primary"
                          }
                          style={{ width: `${a.pct}%` }}
                        />
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {fmt(a.achieved, unit)} of {fmt(r.target_value, unit)} ({a.rawPct}%)
                      </span>
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Duplicate target: ${r.label}`}
                    title="Set the same target for someone else"
                    onClick={() => {
                      setEditing(null);
                      setDuplicateFrom(r);
                      setFormOpen(true);
                    }}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit target for ${nameFor.get(r.employee_id) ?? "employee"}`}
                    onClick={() => {
                      setEditing({
                        id: r.id,
                        label: r.label,
                        target_value: r.target_value,
                        notes: r.notes,
                        employeeName: nameFor.get(r.employee_id) ?? "this employee",
                      });
                      setFormOpen(true);
                    }}
                  >
                    <Edit2 className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete target for ${nameFor.get(r.employee_id) ?? "employee"}`}
                    onClick={() => void remove(r)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <TargetForm
        open={formOpen}
        onOpenChange={setFormOpen}
        accountId={accountId ?? null}
        createdBy={profile?.id ?? null}
        secondarySalesEnabled={secondarySalesEnabled}
        employees={employees.map((e) => ({ id: e.id, name: e.name, roleId: e.roleId }))}
        roles={roles}
        duplicateFrom={
          duplicateFrom
            ? {
                report_module: duplicateFrom.report_module,
                measure_key: duplicateFrom.measure_key,
                filters: duplicateFrom.filters,
                period_type: duplicateFrom.period_type,
                period_start: duplicateFrom.period_start,
                target_value: duplicateFrom.target_value,
                notes: duplicateFrom.notes,
              }
            : null
        }
        editing={editing}
        onSaved={() => {
          setFormOpen(false);
          setEditing(null);
          setDuplicateFrom(null);
          void load();
        }}
      />
    </SettingsPanel>
  );
}

/** The editing shape the form accepts. */
type TargetForm0 = {
  id: string;
  label: string;
  target_value: number;
  notes: string | null;
  employeeName: string;
};
