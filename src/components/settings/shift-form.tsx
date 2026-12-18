"use client";
/**
 * Create / edit one shift.
 *
 * THE INVERSION TRAP: holiday_lists.weekly_offs lists the days that are OFF,
 * while shifts.working_days lists the days that are WORKED. They are opposites
 * stored one field apart, so this form says "Working days" and ticks the days
 * worked, and resolve_shift_for inverts the holiday list when it falls back to
 * it. Getting this backwards would turn a six-day week into a one-day week and
 * mark the whole team absent.
 */
import { useEffect, useMemo, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { WEEKDAYS } from "@/lib/leave/api";
import { FormGrid } from "@/components/shared/form-grid";

export interface ShiftDraft {
  name: string;
  start_time: string;
  end_time: string;
  break_minutes: string;
  grace_minutes: string;
  working_days: number[] | null;
  holiday_list_id: string | null;
  max_extra_minutes_per_day: string;
}

/** A new shift mirrors the company default (10:00–19:00, 15 min grace). */
export const EMPTY_SHIFT: ShiftDraft = {
  name: "",
  start_time: "10:00",
  end_time: "19:00",
  break_minutes: "0",
  grace_minutes: "15",
  working_days: null,
  holiday_list_id: null,
  max_extra_minutes_per_day: "",
};

const INHERIT = "__inherit__";
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export function ShiftForm({
  open,
  onOpenChange,
  accountId,
  createdBy,
  shiftId,
  initial,
  assignedCount,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  accountId: string | null;
  createdBy: string | null;
  shiftId: string | null;
  initial: ShiftDraft;
  assignedCount: number;
  onSaved: () => void;
}) {
  const supabase = createClient();
  const [d, setD] = useState<ShiftDraft>(initial);
  const [saving, setSaving] = useState(false);
  const [lists, setLists] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    if (open) setD(initial);
  }, [open, initial]);

  useEffect(() => {
    if (!accountId || !open) return;
    void supabase
      .from("holiday_lists")
      .select("id, name")
      .eq("account_id", accountId)
      .order("name")
      .then(({ data }) => setLists((data ?? []) as { id: string; name: string }[]));
  }, [accountId, open, supabase]);

  // Base UI, NOT Radix. Its Select.Value renders the raw VALUE unless the root
  // is given an items map, which is why this showed "__inherit__" and then a
  // bare uuid instead of the list name. Reported from a screenshot 2026-12-18.
  const holidayItems = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = { [INHERIT]: "Use the employee's own list" };
    for (const l of lists) out[l.id] = l.name;
    return out;
  }, [lists]);

  // Worked hours, shown live so the admin sees the consequence of the break
  // rather than working it out. Midnight-aware: 22:00–06:00 is eight hours.
  const workedLabel = useMemo(() => {
    if (!HHMM.test(d.start_time) || !HHMM.test(d.end_time)) return null;
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const raw = (mins(d.end_time) - mins(d.start_time) + 1440) % 1440;
    const span = raw === 0 ? 1440 : raw;
    const net = Math.max(0, span - (Number(d.break_minutes) || 0));
    const h = Math.floor(net / 60);
    const m = net % 60;
    return {
      text: m === 0 ? `${h}h` : `${h}h ${m}m`,
      wraps: d.end_time <= d.start_time,
    };
  }, [d.start_time, d.end_time, d.break_minutes]);

  const save = async () => {
    if (!d.name.trim()) return toast.error("Give the shift a name");
    if (!HHMM.test(d.start_time) || !HHMM.test(d.end_time))
      return toast.error("Times must be in 24-hour HH:MM format");
    if (d.working_days !== null && d.working_days.length === 0)
      return toast.error(
        "Tick at least one working day, or leave every box unticked to follow the company week",
      );

    setSaving(true);
    const payload = {
      account_id: accountId,
      name: d.name.trim(),
      start_time: d.start_time,
      end_time: d.end_time,
      break_minutes: Number(d.break_minutes) || 0,
      grace_minutes: Number(d.grace_minutes) || 0,
      working_days: d.working_days,
      holiday_list_id: d.holiday_list_id,
      // Blank means INHERIT the account cap, not "no cap" and not zero.
      max_extra_minutes_per_day:
        d.max_extra_minutes_per_day.trim() === "" ? null : Number(d.max_extra_minutes_per_day),
      ...(shiftId ? {} : { created_by: createdBy }),
    };

    const { error } = shiftId
      ? await supabase.from("shifts").update(payload).eq("id", shiftId)
      : await supabase.from("shifts").insert(payload);
    setSaving(false);

    if (error) {
      // 42P01 is Postgres's "no such table"; PGRST205 is PostgREST failing to
      // find it in its schema cache. Both mean one thing here: the migration
      // has not been run on this database yet. A generic "could not save" sent
      // the founder hunting through the form instead.
      const missingTable = error.code === "42P01" || error.code === "PGRST205";
      toast.error(
        error.code === "23505"
          ? "A shift with that name already exists"
          : missingTable
            ? "Shift Management is not set up on this database yet — the shift tables still need to be created."
            : `Could not save the shift: ${error.message ?? "unknown error"}`,
      );
      return;
    }
    toast.success(shiftId ? "Shift updated" : "Shift added");
    onSaved();
  };

  const toggleDay = (day: number, on: boolean) => {
    setD((p) => {
      const base = p.working_days ?? [];
      return { ...p, working_days: on ? [...base, day].sort() : base.filter((x) => x !== day) };
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* sm:max-w-4xl, not max-w-2xl. DialogContent defaults to size="sm", which
          applies the BREAKPOINT-PREFIXED sm:max-w-sm (384px). A plain
          max-w-2xl is a different variant, so twMerge keeps both and the
          narrower one still wins above 640px -- which is why asking for a
          bigger box twice did not produce one. Matching the sm: prefix makes
          twMerge replace it.

          896px is also deliberate: FORM_GRID_DIALOG only splits into two
          columns at md (768px), so anything narrower leaves this a single
          long column however wide the box looks. */}
      <DialogContent className="sm:max-w-4xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{shiftId ? "Edit Shift" : "Add Shift"}</DialogTitle>
        </DialogHeader>

        {/* Attendance is COMPUTED from the shift, never stored per day, so
            changing the times re-judges every day already worked on it. The
            admin is told how many people that affects before they save. */}
        {shiftId && assignedCount > 0 && (
          <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p>
              <strong>
                {assignedCount} {assignedCount === 1 ? "person is" : "people are"} on this shift.
              </strong>{" "}
              Changing the times or break re-reads their past attendance too, so late marks and
              extra hours already reported for earlier months may change. To keep history as it is,
              archive this shift and add a new one instead.
            </p>
          </div>
        )}

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="shift-name">Shift name</Label>
            <Input
              id="shift-name"
              value={d.name}
              placeholder="Night Dispatch"
              onChange={(e) => setD((p) => ({ ...p, name: e.target.value }))}
            />
          </div>

          <FormGrid variant="dialog">
            <div className="grid gap-1.5">
              <Label htmlFor="shift-start">Starts</Label>
              <Input
                id="shift-start"
                type="time"
                value={d.start_time}
                onChange={(e) => setD((p) => ({ ...p, start_time: e.target.value }))}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="shift-end">Ends</Label>
              <Input
                id="shift-end"
                type="time"
                value={d.end_time}
                onChange={(e) => setD((p) => ({ ...p, end_time: e.target.value }))}
              />
            </div>
          </FormGrid>

          {workedLabel && (
            <p className="-mt-2 text-sm text-muted-foreground">
              {workedLabel.text} worked per day
              {workedLabel.wraps ? " · ends the next morning" : ""}
            </p>
          )}

          <FormGrid variant="dialog">
            <div className="grid gap-1.5">
              <Label htmlFor="shift-break">Unpaid break (minutes)</Label>
              <Input
                id="shift-break"
                type="number"
                min={0}
                max={480}
                value={d.break_minutes}
                onChange={(e) => setD((p) => ({ ...p, break_minutes: e.target.value }))}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="shift-grace">Late grace (minutes)</Label>
              <Input
                id="shift-grace"
                type="number"
                min={0}
                max={240}
                value={d.grace_minutes}
                onChange={(e) => setD((p) => ({ ...p, grace_minutes: e.target.value }))}
              />
            </div>
          </FormGrid>

          <div className="grid gap-1.5">
            <Label>Working days</Label>
            <p className="text-xs text-muted-foreground">
              Tick the days this shift works. Leave all unticked to follow the employee&apos;s own
              holiday list, or the company week.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              {WEEKDAYS.map((label, day) => (
                <label key={label} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <Checkbox
                    checked={d.working_days?.includes(day) ?? false}
                    onCheckedChange={(c) => toggleDay(day, c === true)}
                  />
                  {label.slice(0, 3)}
                </label>
              ))}
            </div>
          </div>

          <FormGrid variant="dialog">
          <div className="grid gap-1.5">
            <Label htmlFor="shift-holidays">Holiday list</Label>
            <Select
              items={holidayItems}
              value={d.holiday_list_id ?? INHERIT}
              onValueChange={(v) =>
                setD((p) => ({ ...p, holiday_list_id: v === INHERIT ? null : v }))
              }
            >
              <SelectTrigger id="shift-holidays">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={INHERIT}>Use the employee&apos;s own list</SelectItem>
                {lists.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="shift-cap">Daily extra-hours cap (minutes)</Label>
            <Input
              id="shift-cap"
              type="number"
              min={0}
              max={1440}
              placeholder="Company default"
              value={d.max_extra_minutes_per_day}
              onChange={(e) => setD((p) => ({ ...p, max_extra_minutes_per_day: e.target.value }))}
            />
            <p className="text-xs text-muted-foreground">
              The most early-in and late-out time creditable in one day. Guards the monthly total
              against a forgotten punch-out. Leave blank for the company default.
            </p>
          </div>
          </FormGrid>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : shiftId ? "Save changes" : "Add shift"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
