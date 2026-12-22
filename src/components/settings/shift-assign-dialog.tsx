"use client";
/**
 * Assign a shift to employees, from a date.
 *
 * WHY A DATE AND NOT JUST A SHIFT: the founder chose "freeze history"
 * (2026-12-18). Attendance is computed from the shift, never stamped on the
 * punch, so if an assignment had no dates then moving somebody to nights in
 * December would silently re-judge November as well. An absent day has no
 * punch to stamp either, which is why the dates live on the assignment rather
 * than on the attendance row.
 *
 * Moving somebody therefore CLOSES their current assignment the day before the
 * new one starts instead of editing it. The database refuses overlapping rows
 * outright (a GiST exclusion constraint), so a mistake here fails loudly rather
 * than producing two answers for one day.
 *
 * UNDO, added 2026-12-22. The founder: "There is no Undo button for shift
 * assignment if by mistake i did assign the shift and now i want to change it
 * or edit it there is no option." Changing somebody was in fact already
 * possible — assigning them to another shift moves them — but nothing SAID so,
 * and there was no way at all to take a shift away and put somebody back on the
 * company shift. Both now have a control of their own:
 *   - "Take off" removes a person's CURRENT assignment outright, which is the
 *     real undo for a mistake made a minute ago.
 *   - the start date can be corrected in place, because an assignment created
 *     with the wrong date is the other half of the same mistake.
 * Removing is a DELETE, not an end-date: a mistaken assignment should leave no
 * trace, and an end-dated row would keep judging the days it covered.
 */
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { embeddedShift } from "@/lib/location/shift-assignment-rows";
import type { ShiftRow } from "./shift-settings";
import { shiftTimeLabel } from "./shift-settings";

interface Member {
  id: string;
  full_name: string | null;
  email: string | null;
  currentShiftId: string | null;
  currentShiftName: string | null;
  /** The assignment row itself, so it can be removed or re-dated. */
  currentAssignmentId: string | null;
  currentFrom: string | null;
}

/** Today in the browser's own zone. Never toISOString(): that is UTC and files
 *  an Indian evening under the previous day. */
function todayKey(): string {
  const n = new Date();
  const p = (x: number) => String(x).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}

/** The day before `key`, for closing the assignment being replaced. */
function dayBefore(key: string): string {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() - 1);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function ShiftAssignDialog({
  shift,
  accountId,
  createdBy,
  onClose,
  onChanged,
}: {
  shift: ShiftRow;
  accountId: string | null;
  createdBy: string | null;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
}) {
  const supabase = createClient();
  const [members, setMembers] = useState<Member[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState<string>(todayKey());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** The person whose row is mid-change, so only their buttons go quiet. */
  const [busyId, setBusyId] = useState<string | null>(null);
  /** What the admin has typed into a row's date box but not yet finished. */
  const [draftDates, setDraftDates] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const [{ data: profiles }, { data: asg }] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, full_name, email, status")
        .eq("account_id", accountId)
        .order("full_name"),
      supabase
        .from("employee_shift_assignments")
        .select("id, profile_id, shift_id, effective_from, effective_to, shifts(name)")
        .eq("account_id", accountId),
    ]);

    const today = todayKey();
    const current = new Map<
      string,
      { id: string; name: string | null; rowId: string; from: string }
    >();
    for (const a of (asg ?? []) as {
      id: string;
      profile_id: string;
      shift_id: string;
      effective_from: string;
      effective_to: string | null;
      // PostgREST returns a to-ONE embed as an OBJECT and a to-many as an
      // array. This FK is to-one, so it arrives as {name}. The old code read
      // `shifts[0].name`, which on an object is undefined — so the name was
      // ALWAYS null and anybody on a different shift was described as "On the
      // company shift". Seen on production 2026-12-22: both test reps are on
      // Night Shift and the dialog said company shift for both.
      //
      // Both shapes are accepted rather than one being picked, because the
      // shape depends on how PostgREST reads the constraint and a silent
      // revert to a wrong label is exactly what went unnoticed here.
      shifts: { name: string } | { name: string }[] | null;
    }[]) {
      if (a.effective_from <= today && (a.effective_to === null || a.effective_to >= today)) {
        const embedded = embeddedShift(a.shifts as never);
        current.set(a.profile_id, {
          id: a.shift_id,
          name: embedded?.name ?? null,
          rowId: a.id,
          from: a.effective_from,
        });
      }
    }

    const rows = ((profiles ?? []) as { id: string; full_name: string | null; email: string | null; status: string | null }[])
      // An inactive user has no login and frees their billing seat, so there is
      // nothing to roster.
      //
      // Compared lower-cased: production stores "active"/"inactive" in lower
      // case, so a capitalised "Inactive" matched nothing and would have listed
      // all 27 inactive users as assignable. Checked against the live column
      // 2026-12-18 rather than assumed.
      .filter((p) => (p.status ?? "").toLowerCase() !== "inactive")
      .map((p) => ({
        id: p.id,
        full_name: p.full_name,
        email: p.email,
        currentShiftId: current.get(p.id)?.id ?? null,
        currentShiftName: current.get(p.id)?.name ?? null,
        currentAssignmentId: current.get(p.id)?.rowId ?? null,
        currentFrom: current.get(p.id)?.from ?? null,
      }));
    setMembers(rows);
    setPicked(new Set());
    setLoading(false);
  }, [accountId, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const assign = async () => {
    if (picked.size === 0) return toast.error("Pick at least one person");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return toast.error("Pick a start date");

    setSaving(true);
    const ids = [...picked];

    // Close any assignment that is open or runs past the new start date, so the
    // exclusion constraint has nothing to collide with. Done first and only for
    // the people being moved.
    const closeTo = dayBefore(from);
    const { error: closeErr } = await supabase
      .from("employee_shift_assignments")
      .update({ effective_to: closeTo })
      .eq("account_id", accountId)
      .in("profile_id", ids)
      .lte("effective_from", closeTo)
      .or(`effective_to.is.null,effective_to.gte.${from}`);

    if (closeErr) {
      setSaving(false);
      toast.error("Could not close the previous shift assignment");
      return;
    }

    // Anyone whose existing assignment STARTS on or after the new date would
    // still overlap, and closing it to a date before its own start is refused.
    // Those rows are replaced outright rather than patched.
    const { error: dropErr } = await supabase
      .from("employee_shift_assignments")
      .delete()
      .eq("account_id", accountId)
      .in("profile_id", ids)
      .gte("effective_from", from);
    if (dropErr) {
      setSaving(false);
      toast.error("Could not replace a future shift assignment");
      return;
    }

    // One row per person: PostgREST writes DEFAULTs as NULL on a multi-row
    // insert, so every column that matters is named explicitly.
    const { error } = await supabase.from("employee_shift_assignments").insert(
      ids.map((profile_id) => ({
        account_id: accountId,
        profile_id,
        shift_id: shift.id,
        effective_from: from,
        effective_to: null,
        created_by: createdBy,
      })),
    );
    setSaving(false);

    if (error) {
      // TWO codes, not one. The exclusion constraint raises 23P01, but there is
      // ALSO a unique index (employee_shift_current_idx) allowing one
      // open-ended assignment per person, and that raises 23505 — which is what
      // production actually returned when this was probed on 2026-12-22.
      // Catching only 23P01 meant the real refusal reached the admin as the
      // useless "Could not assign the shift".
      toast.error(
        error.code === "23P01" || error.code === "23505"
          ? "They are already on a shift covering that date. Use Take off first, or pick a later start date."
          : "Could not assign the shift",
      );
      return;
    }
    toast.success(`${ids.length} assigned to ${shift.name} from ${from}`);
    await onChanged();
    onClose();
  };

  /**
   * Take a person off their current shift entirely — the undo for a mistaken
   * assignment. They fall back to the single company shift, which is where
   * somebody with no assignment has always sat, so this is a true revert and
   * not a new state.
   */
  const takeOff = async (m: Member) => {
    if (!m.currentAssignmentId) return;
    setBusyId(m.id);
    const { error } = await supabase
      .from("employee_shift_assignments")
      .delete()
      .eq("id", m.currentAssignmentId)
      .eq("account_id", accountId);
    setBusyId(null);
    if (error) {
      toast.error("Could not take them off the shift");
      return;
    }
    toast.success(
      `${m.full_name ?? "They"} ${m.full_name ? "is" : "are"} back on the company shift`,
    );
    await load();
    await onChanged();
  };

  /**
   * Commit a typed start date, once the admin has finished typing it.
   *
   * Does nothing when the date is unchanged or incomplete, so tabbing through
   * the field is free and a half-typed date is simply ignored rather than
   * saved.
   */
  const commitDate = async (m: Member) => {
    const typed = draftDates[m.id];
    if (typed === undefined) return;
    if (typed === m.currentFrom) {
      setDraftDates((d) => {
        const next = { ...d };
        delete next[m.id];
        return next;
      });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(typed)) {
      // Put the real value back rather than leaving nonsense on screen.
      setDraftDates((d) => {
        const next = { ...d };
        delete next[m.id];
        return next;
      });
      return;
    }
    await redate(m, typed);
    setDraftDates((d) => {
      const next = { ...d };
      delete next[m.id];
      return next;
    });
  };

  /** Correct the start date of an assignment that is already there. */
  const redate = async (m: Member, date: string) => {
    if (!m.currentAssignmentId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    setBusyId(m.id);
    const { error } = await supabase
      .from("employee_shift_assignments")
      .update({ effective_from: date })
      .eq("id", m.currentAssignmentId)
      .eq("account_id", accountId);
    setBusyId(null);
    if (error) {
      toast.error(
        error.code === "23P01" || error.code === "23505"
          ? "That date overlaps another shift they are on. Pick a different date."
          : "Could not change the start date",
      );
      return;
    }
    toast.success("Start date changed");
    await load();
    await onChanged();
  };

  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      {/* Same sm: prefix rule as shift-form: a plain max-w-* never beats the
          default size="sm" above 640px. */}
      <DialogContent className="sm:max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Assign “{shift.name}”</DialogTitle>
        </DialogHeader>
        <p className="-mt-2 text-sm text-muted-foreground">{shiftTimeLabel(shift)}</p>

        <div className="grid gap-1.5">
          <Label htmlFor="assign-from">Effective from</Label>
          <Input
            id="assign-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Attendance before this date keeps being read against whatever shift the person was on
            then. Nothing already reported changes.
          </p>
        </div>

        <div className="max-h-72 divide-y overflow-y-auto rounded-md border">
          {loading ? (
            <p className="p-4 text-sm text-muted-foreground">Loading team…</p>
          ) : members.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No active employees.</p>
          ) : (
            members.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center gap-3 p-2.5">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <Checkbox
                    checked={picked.has(m.id)}
                    onCheckedChange={(c) => toggle(m.id, c === true)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {m.full_name ?? m.email ?? "Unnamed"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {/* "On the company shift" is only true when there is NO
                          assignment at all. With an assignment whose name we
                          could not read, say so plainly rather than asserting
                          something false — that wrong label is what made the
                          founder's own testing confusing. */}
                      {m.currentShiftId === shift.id
                        ? `On this shift${m.currentFrom ? ` from ${m.currentFrom}` : ""}`
                        : m.currentShiftId
                          ? `Currently on ${m.currentShiftName ?? "another shift"}`
                          : "On the company shift"}
                    </span>
                  </span>
                </label>

                {/* Undo, per person. Only shown for somebody who actually has an
                    assignment — there is nothing to undo for a person sitting on
                    the company shift, and a disabled button there would just be
                    noise. */}
                {m.currentAssignmentId && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    {/* The date box is committed on BLUR, never on change.
                        A native date input fires onChange for EVERY segment as
                        it is typed, so saving on change wrote a half-typed
                        date: typing 18-12-2026 saved 2026-12-01 on the way
                        past, and the reload after that save then fought the
                        rest of the typing. Seen happening on production
                        2026-12-22. Blur also covers the calendar picker, which
                        blurs when it closes. */}
                    {m.currentShiftId === shift.id && (
                      <Input
                        type="date"
                        aria-label={`Start date for ${m.full_name ?? "this employee"}`}
                        className="h-8 w-[9.5rem]"
                        value={draftDates[m.id] ?? m.currentFrom ?? ""}
                        disabled={busyId === m.id}
                        onChange={(e) =>
                          setDraftDates((d) => ({ ...d, [m.id]: e.target.value }))
                        }
                        onBlur={() => void commitDate(m)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 text-destructive hover:text-destructive"
                      disabled={busyId === m.id}
                      onClick={() => void takeOff(m)}
                    >
                      {busyId === m.id ? "…" : "Take off"}
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          To <strong>change</strong> somebody&rsquo;s shift, open the shift you want them on and
          assign them &mdash; they move, and their old shift closes the day before.
          To <strong>undo</strong> an assignment completely, use <strong>Take off</strong> above
          and they go back to the company shift.
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void assign()} disabled={saving || picked.size === 0}>
            {saving ? "Assigning…" : `Assign ${picked.size || ""}`.trim()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
