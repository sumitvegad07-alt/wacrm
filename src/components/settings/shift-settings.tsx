"use client";
/**
 * Shift Management — the admin screen for Multiple Shifts.
 *
 * ONE screen for a whole work pattern, which was the founder's explicit design
 * (2026-12-18): "when ever admin reaches to shift management he will decides
 * user's working hours … than decides his shift timings than decides his shift
 * name than decides his weekly-off day than decides his holiday list
 * everything in this one single module … and than simply assign that one shift
 * to the employee." So name, timings, break, grace, weekly offs and holiday
 * list all live in one form rather than being scattered over four masters.
 *
 * Every field except the name and the two times is OPTIONAL and blank means
 * INHERIT — never zero. A shift with no weekly offs set follows the employee's
 * own holiday list, then the company week; a shift with no cap follows the
 * account default. That is what lets an admin create a shift that differs from
 * the company shift in its hours alone.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { SettingsPanel } from "@/components/settings/settings-layout";
import { useConfirm } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Clock, Edit2, Eye, EyeOff, Plus, Power, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { ShiftForm, type ShiftDraft, EMPTY_SHIFT } from "./shift-form";
import { ShiftAssignDialog } from "./shift-assign-dialog";

export interface ShiftRow {
  id: string;
  account_id: string;
  name: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  grace_minutes: number;
  working_days: number[] | null;
  holiday_list_id: string | null;
  max_extra_minutes_per_day: number | null;
  is_active: boolean;
}

/** "22:00 – 06:00 (next day)" — the wrap is stated, never left for the reader to spot. */
export function shiftTimeLabel(s: { start_time: string; end_time: string }): string {
  const wraps = s.end_time <= s.start_time;
  return `${s.start_time} – ${s.end_time}${wraps ? " (next day)" : ""}`;
}

/** Worked hours after the unpaid break, as "8h 30m". */
export function shiftHoursLabel(s: {
  start_time: string;
  end_time: string;
  break_minutes: number;
}): string {
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const span = (mins(s.end_time) - mins(s.start_time) + 1440) % 1440;
  const net = Math.max(0, (span === 0 ? 1440 : span) - s.break_minutes);
  const h = Math.floor(net / 60);
  const m = net % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function ShiftSettings() {
  const supabase = createClient();
  const confirm = useConfirm();
  // profile.id, NOT user.id. shifts.created_by and
  // employee_shift_assignments.created_by both reference profiles(id), and
  // user.id is the AUTH id -- a different id space entirely. Passing it made
  // every save fail on a foreign-key violation, which the form reported only
  // as "Could not save the shift". Same trap as route assignee_id.
  const { accountId, profile } = useAuth();

  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  /** Every assignment ever written for a shift, current or finished. Only used
   *  to warn before a delete: `counts` is "on it today", which is 0 for a shift
   *  somebody worked all of last month, and deleting that one DOES change what
   *  last month says. */
  const [everCounts, setEverCounts] = useState<Record<string, number>>({});
  /** Archived shifts are hidden by default. They used to be listed below the
   *  active ones, which read to the founder as "it says archived and it is
   *  still here". */
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ShiftRow | null>(null);
  const [assigning, setAssigning] = useState<ShiftRow | null>(null);

  const fetchShifts = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    // ORDER BY is load-bearing: without it PostgREST returns rows in physical
    // order, so a newly created shift can surface anywhere in the list and
    // reads as "nothing happened" to the admin who just saved it.
    const { data, error } = await supabase
      .from("shifts")
      .select("*")
      .eq("account_id", accountId)
      .order("is_active", { ascending: false })
      .order("name", { ascending: true });
    if (error) {
      toast.error("Could not load shifts");
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as ShiftRow[];
    setShifts(rows);

    // How many people are on each shift RIGHT NOW — an open-ended assignment,
    // or one whose window covers today. A shift showing 0 is safe to archive.
    const today = new Date().toISOString().slice(0, 10);
    const { data: asg } = await supabase
      .from("employee_shift_assignments")
      .select("shift_id, effective_from, effective_to")
      .eq("account_id", accountId)
      .lte("effective_from", today);
    const tally: Record<string, number> = {};
    for (const a of (asg ?? []) as { shift_id: string; effective_to: string | null }[]) {
      if (a.effective_to === null || a.effective_to >= today) {
        tally[a.shift_id] = (tally[a.shift_id] ?? 0) + 1;
      }
    }
    setCounts(tally);

    // All-time, including assignments that have already ended. Deliberately a
    // SECOND query with no date filter, because the one above is restricted to
    // `effective_from <= today` and therefore cannot see a FUTURE assignment
    // either — and a shift somebody is due to start on Monday must not be
    // deleted as though nobody had ever touched it.
    const { data: everAsg } = await supabase
      .from("employee_shift_assignments")
      .select("shift_id")
      .eq("account_id", accountId);
    const everTally: Record<string, number> = {};
    for (const a of (everAsg ?? []) as { shift_id: string }[]) {
      everTally[a.shift_id] = (everTally[a.shift_id] ?? 0) + 1;
    }
    setEverCounts(everTally);
    setLoading(false);
  }, [accountId, supabase]);

  useEffect(() => {
    void fetchShifts();
  }, [fetchShifts]);

  const draftFor = useMemo<ShiftDraft>(() => {
    if (!editing) return EMPTY_SHIFT;
    return {
      name: editing.name,
      start_time: editing.start_time,
      end_time: editing.end_time,
      break_minutes: String(editing.break_minutes),
      grace_minutes: String(editing.grace_minutes),
      working_days: editing.working_days,
      holiday_list_id: editing.holiday_list_id,
      max_extra_minutes_per_day:
        editing.max_extra_minutes_per_day === null ? "" : String(editing.max_extra_minutes_per_day),
    };
  }, [editing]);

  const archivedCount = useMemo(() => shifts.filter((s) => !s.is_active).length, [shifts]);
  /** What the table actually shows. Archived shifts are out of the way unless
   *  the admin asks for them. */
  const visible = useMemo(
    () => (showArchived ? shifts : shifts.filter((s) => s.is_active)),
    [shifts, showArchived],
  );

  const handleSaved = () => {
    setFormOpen(false);
    setEditing(null);
    void fetchShifts();
  };

  // Archive, never delete, once anybody has been on it: an archived shift must
  // keep judging the past days it already judged. A shift nobody was ever
  // assigned is a genuine mistake and can go.
  const toggleActive = async (s: ShiftRow) => {
    const next = !s.is_active;
    if (!next) {
      const on = counts[s.id] ?? 0;
      const ok = await confirm({
        title: `Archive "${s.name}"?`,
        description:
          on > 0
            ? `${on} ${on === 1 ? "person is" : "people are"} on this shift. Archiving stops it being assigned to anyone new. Everyone already on it stays on it, and past attendance is unchanged.`
            : "Archiving stops this shift being assigned to anyone new. Past attendance is unchanged.",
        confirmLabel: "Archive",
      });
      if (!ok) return;
    }
    const { error } = await supabase.from("shifts").update({ is_active: next }).eq("id", s.id);
    if (error) {
      toast.error("Could not change the shift");
      return;
    }
    toast.success(next ? `${s.name} is active again` : `${s.name} archived`);
    void fetchShifts();
  };

  /**
   * Delete a shift outright.
   *
   * The founder asked for this on 2026-12-22: "i want delete button for shift
   * deleting not switch off button". Archive was the only option, and a shift
   * created by mistake stayed on the screen for ever.
   *
   * `employee_shift_assignments.shift_id` is ON DELETE CASCADE, so deleting a
   * shift silently takes its whole roster with it. That is exactly why the
   * confirmation below spells out the consequence instead of asking "are you
   * sure": everybody on it falls back to the single company shift, and their
   * PAST attendance is then re-judged against the company shift, which is the
   * one thing the date-effective design exists to prevent. An admin may still
   * want it — it is their data — but never without being told.
   */
  const remove = async (s: ShiftRow) => {
    const ever = everCounts[s.id] ?? 0;
    const now = counts[s.id] ?? 0;
    const ok = await confirm({
      title: `Delete "${s.name}"?`,
      description:
        ever === 0
          ? "Nobody has ever been on this shift, so deleting it changes nothing else. This cannot be undone."
          : now > 0
            ? `${now} ${now === 1 ? "person is" : "people are"} on this shift right now. Deleting it puts ${now === 1 ? "them" : "them all"} back on the single company shift, and their PAST attendance will then be read against the company shift too — days that read Present today may change. To keep the past as it is, use Archive instead. This cannot be undone.`
            : `Nobody is on this shift today, but ${ever} past ${ever === 1 ? "assignment uses" : "assignments use"} it. Deleting it means those days will be read against the single company shift instead — days that read Present today may change. To keep the past as it is, use Archive instead. This cannot be undone.`,
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!ok) return;
    const { error } = await supabase.from("shifts").delete().eq("id", s.id);
    if (error) {
      toast.error("Could not delete the shift");
      return;
    }
    toast.success(`${s.name} deleted`);
    void fetchShifts();
  };

  return (
    <SettingsPanel
      description="Named shifts with their own hours, weekly offs and holiday list, assigned to individual employees. Anyone with no shift assigned stays on the single company shift."
      className="animate-in fade-in-50 duration-200"
    >
      <div className="flex items-center justify-between gap-3 pb-3">
        <p className="text-sm text-muted-foreground">
          {loading
            ? "Loading…"
            : `${visible.length} ${visible.length === 1 ? "shift" : "shifts"}`}
        </p>
        {archivedCount > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? (
              <EyeOff className="mr-1.5 h-4 w-4" />
            ) : (
              <Eye className="mr-1.5 h-4 w-4" />
            )}
            {showArchived
              ? "Hide archived"
              : `Show ${archivedCount} archived`}
          </Button>
        )}
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Add Shift
        </Button>
      </div>

      {!loading && visible.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <Clock className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="font-medium">No shifts yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Everyone is on the single company shift from Location &amp; Tracking settings. Add a
            shift here and assign it to the people who work different hours — everyone else carries
            on unchanged.
          </p>
        </div>
      ) : (
        <div className="divide-y rounded-lg border">
          {visible.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{s.name}</span>
                  {!s.is_active && <Badge variant="secondary">Archived</Badge>}
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {shiftTimeLabel(s)} · {shiftHoursLabel(s)} worked
                  {s.break_minutes > 0 ? ` · ${s.break_minutes}m break` : ""}
                </p>
              </div>
              <Badge variant="outline" className="shrink-0">
                <Users className="mr-1 h-3 w-3" />
                {counts[s.id] ?? 0}
              </Badge>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="ghost" size="sm" onClick={() => setAssigning(s)}>
                  Assign
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Edit ${s.name}`}
                  onClick={() => {
                    setEditing(s);
                    setFormOpen(true);
                  }}
                >
                  <Edit2 className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title={s.is_active ? "Archive — keeps past attendance exactly as it reads now" : "Make this shift usable again"}
                  aria-label={s.is_active ? `Archive ${s.name}` : `Restore ${s.name}`}
                  onClick={() => void toggleActive(s)}
                >
                  <Power className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-destructive hover:text-destructive"
                  title="Delete this shift completely"
                  aria-label={`Delete ${s.name}`}
                  onClick={() => void remove(s)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ShiftForm
        open={formOpen}
        onOpenChange={setFormOpen}
        accountId={accountId ?? null}
        createdBy={profile?.id ?? null}
        shiftId={editing?.id ?? null}
        initial={draftFor}
        assignedCount={editing ? (counts[editing.id] ?? 0) : 0}
        onSaved={handleSaved}
      />

      {assigning && (
        <ShiftAssignDialog
          shift={assigning}
          accountId={accountId ?? null}
          createdBy={profile?.id ?? null}
          onClose={() => setAssigning(null)}
          onChanged={fetchShifts}
        />
      )}
    </SettingsPanel>
  );
}
