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
import type { ShiftRow } from "./shift-settings";
import { shiftTimeLabel } from "./shift-settings";

interface Member {
  id: string;
  full_name: string | null;
  email: string | null;
  currentShiftId: string | null;
  currentShiftName: string | null;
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
        .select("profile_id, shift_id, effective_from, effective_to, shifts(name)")
        .eq("account_id", accountId),
    ]);

    const today = todayKey();
    const current = new Map<string, { id: string; name: string | null }>();
    for (const a of (asg ?? []) as {
      profile_id: string;
      shift_id: string;
      effective_from: string;
      effective_to: string | null;
      // PostgREST types an embedded table as an ARRAY even for a to-one
      // relationship, so this is [{name}] and not {name}.
      shifts: { name: string }[] | null;
    }[]) {
      if (a.effective_from <= today && (a.effective_to === null || a.effective_to >= today)) {
        current.set(a.profile_id, { id: a.shift_id, name: a.shifts?.[0]?.name ?? null });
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
      toast.error(
        error.code === "23P01"
          ? "That overlaps a shift somebody is already on. Pick a later start date."
          : "Could not assign the shift",
      );
      return;
    }
    toast.success(`${ids.length} assigned to ${shift.name} from ${from}`);
    await onChanged();
    onClose();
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
              <label key={m.id} className="flex cursor-pointer items-center gap-3 p-2.5">
                <Checkbox
                  checked={picked.has(m.id)}
                  onCheckedChange={(c) => toggle(m.id, c === true)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {m.full_name ?? m.email ?? "Unnamed"}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {m.currentShiftId === shift.id
                      ? "Already on this shift"
                      : m.currentShiftName
                        ? `Currently on ${m.currentShiftName}`
                        : "On the company shift"}
                  </span>
                </span>
              </label>
            ))
          )}
        </div>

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
