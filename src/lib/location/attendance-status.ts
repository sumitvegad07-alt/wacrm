/**
 * Attendance classification — turns a day's punch sessions plus the company's configured shift
 * timings into the labels an admin actually cares about:
 *
 *   Absent · Short Present · Late Start · Early Leaving · Present ·
 *   On Leave · Holiday · Weekly Off · Worked on Leave
 *
 * …and, since Multiple Shifts (2026-12-18), the two numbers on the other side of the same
 * window: how early the rep punched in and how late they punched out, totalled per month as
 * Extra Hours. Those are reported ALONGSIDE late/short time and never netted against it — a
 * founder decision, on the grounds that one combined number hides both facts.
 *
 * Classification and extra hours are the only things the shift times are used for. They never
 * gate location tracking: a rep who is punched in is on duty and is tracked whatever the hour. A
 * night-shift visit still shows every track point; it just gets classified against the shift the
 * admin configured.
 *
 * The shift being classified against may be the account's single company shift (a bare
 * `TrackingSettings`, which is every tenant until they turn Multiple Shifts on) or that
 * employee's own assigned shift (a `ShiftRules` from `shift-rules.ts`). Both are accepted; which
 * one applies on a given date is resolved in exactly one place, `resolveShiftFor`.
 *
 * Pure functions only (no data fetching) so the same rules can be unit-tested and reused by the
 * daily view, the monthly summary, and anything added later.
 *
 * Leave, holidays and weekly offs are passed IN as context — this module never queries them.
 * Only APPROVED leave should ever be passed: a pending request must not change how a day reads.
 */

import { shiftBoundsFor, type TrackingSettings } from "./tracking-window";
import { expectedWorkMinutes, type ShiftRules } from "./shift-rules";

/**
 * A day worked below this fraction of the shift counts as Short Present. 0.75 of a 9-hour shift
 * is 6h45m — short enough to be worth an admin's attention without flagging every early finish.
 */
export const SHORT_PRESENT_RATIO = 0.75;

/** Mutually exclusive: what the day fundamentally was. */
export type AttendanceStatus =
  | "absent"
  | "short_present"
  | "present"
  | "on_leave"
  | "holiday"
  | "weekly_off";

/** Additive: what went wrong within a day that was otherwise worked. */
export type AttendanceFlag =
  | "late_start"
  | "early_leaving"
  | "missing_punch_out"
  | "worked_on_leave";

/** How much of a day a leave consumes. Mirrors `leave_days.weightage` in the database. */
export type LeaveWeightage = "full" | "first_half" | "second_half" | "quarter";

/** Fraction of a working day each weightage consumes. Mirrors `leave_day_value()` in SQL. */
export const LEAVE_DAY_VALUE: Record<LeaveWeightage, number> = {
  full: 1,
  first_half: 0.5,
  second_half: 0.5,
  quarter: 0.25,
};

/** An APPROVED leave covering the day being classified. */
export interface AttendanceLeave {
  weightage: LeaveWeightage;
  /** Leave type name, e.g. "Casual Leave". Shown as a second badge when present. */
  typeName?: string | null;
}

export interface AttendanceSession {
  started_at: string;
  ended_at: string | null;
  /**
   * 'auto_midnight' means the rep never punched out and the system closed the day at midnight.
   * The record has an end time, but nobody chose it — so it must not be presented as one.
   */
  end_reason?: string | null;
}

export interface AttendanceDay {
  status: AttendanceStatus;
  /** Can hold both late_start and early_leaving — a day can be both, and hiding one loses data. */
  flags: AttendanceFlag[];
  firstPunchIn: string | null;
  lastPunchOut: string | null;
  /** Total time punched in. An open session counts up to `nowMs`. */
  workedMinutes: number;
  shiftMinutes: number;
  /** True while a session is still running — the day isn't final yet. */
  stillOnDuty: boolean;
  /** How many minutes late the first punch-in was, past the grace period. 0 when not late. */
  lateByMinutes: number;
  /** How many minutes early the last punch-out was, past the grace period. 0 when not early. */
  leftEarlyByMinutes: number;
  /**
   * How many minutes BEFORE the expected start the first punch-in was. The mirror of
   * `lateByMinutes`, and deliberately not reduced by the grace period — see the comment at the
   * calculation.
   */
  earlyInMinutes: number;
  /** How many minutes AFTER the expected end the last punch-out was. Mirror of `leftEarlyByMinutes`. */
  lateOutMinutes: number;
  /** `earlyInMinutes + lateOutMinutes`, after the per-day cap. The figure a month totals. */
  extraMinutes: number;
  /** What `extraMinutes` would have been uncapped, so an admin can see what was clipped. */
  uncappedExtraMinutes: number;
  /** True when the cap clipped this day. Surfaced for review, never silently swallowed. */
  extraCapped: boolean;
  /** The approved leave covering this day, if any. Null on an ordinary day. */
  leave: AttendanceLeave | null;
  /** The company holiday falling on this day, if any. */
  holidayName: string | null;
}

export interface ComputeAttendanceInput {
  /** Sessions that STARTED on `day`. A night shift is grouped by its start date. */
  sessions: AttendanceSession[];
  /** The calendar day being classified. */
  day: Date;
  /**
   * The rules this day is judged against.
   *
   * A `ShiftRules` when the tenant has Multiple Shifts on, a bare `TrackingSettings` otherwise.
   * Both must keep working: a tenant with the feature off never produces a `ShiftRules`, and
   * demanding one here would have meant touching every existing caller.
   */
  settings: TrackingSettings | ShiftRules;
  /** "Now" — injected for testability. Defaults to Date.now(). */
  nowMs?: number;
  /**
   * APPROVED leave covering this day. Pending, rejected or cancelled leave must never be passed —
   * a request nobody has agreed to must not turn a red Absent into a green On Leave.
   */
  leave?: AttendanceLeave | null;
  /** Name of the company holiday on this date, if there is one. */
  holidayName?: string | null;
  /**
   * This employee's own working days, overriding `settings.working_days`.
   *
   * Weekly offs are per employee, not per company: they come from the holiday list assigned to
   * the person, because field staff and office staff routinely work different weeks. Omit it and
   * the account-level default in `settings` applies.
   */
  workingDays?: number[];
}

const ms = (iso: string) => new Date(iso).getTime();

/** The shift's own per-day extra cap, or no cap at all for a bare TrackingSettings. */
function capFor(settings: TrackingSettings | ShiftRules): number {
  return "maxExtraMinutesPerDay" in settings
    ? settings.maxExtraMinutesPerDay
    : Number.POSITIVE_INFINITY;
}

/**
 * Minutes the employee owes: the shift span, less any unpaid break.
 *
 * Only a `ShiftRules` knows about breaks. A bare `TrackingSettings` owes the whole span, which
 * is how every account behaved before Multiple Shifts and must keep behaving.
 */
function owedMinutes(settings: TrackingSettings | ShiftRules, spanMinutes: number): number {
  return "breakMinutes" in settings ? expectedWorkMinutes(settings) : spanMinutes;
}

/**
 * Apply the per-day cap on extra time.
 *
 * A forgotten punch-out, or a mistaken 04:00 punch-in, would otherwise add fifteen hours to
 * somebody's month — and that figure goes on to inform overtime and bonus decisions. Clipping
 * it while SAYING it was clipped is the only honest option: counting it silently is wrong, and
 * dropping it silently hides real work. The uncapped figure is kept so an admin reviewing the
 * flag can see what actually happened.
 */
function applyExtraCap(
  uncapped: number,
  cap: number,
): { extraMinutes: number; uncappedExtraMinutes: number; extraCapped: boolean } {
  return {
    extraMinutes: Math.min(uncapped, cap),
    uncappedExtraMinutes: uncapped,
    extraCapped: uncapped > cap,
  };
}

/** Zeroed extra-time fields, for the branches where no extra can have been earned. */
const NO_EXTRA = {
  earlyInMinutes: 0,
  lateOutMinutes: 0,
  extraMinutes: 0,
  uncappedExtraMinutes: 0,
  extraCapped: false,
} as const;

/** Classify one rep's one day. */
export function computeAttendanceDay(input: ComputeAttendanceInput): AttendanceDay {
  const nowMs = input.nowMs ?? Date.now();
  const { sessions, day, settings } = input;
  const leave = input.leave ?? null;
  const holidayName = input.holidayName ?? null;
  const { startMs, endMs, durationMinutes } = shiftBoundsFor(day, settings);

  const workingDays = input.workingDays ?? settings.working_days;
  const isWeeklyOff = !workingDays.includes(day.getDay());
  // A holiday or weekly off is checked BEFORE leave on purpose. A leave cannot normally be
  // booked on either (the database excludes them), but an admin can add a holiday over leave that
  // was already approved — in that case the day is a holiday for everyone, and the approved leave
  // record is deliberately left untouched rather than silently rewritten.
  const isNonWorkingDay = isWeeklyOff || holidayName !== null;

  const base = {
    firstPunchIn: null,
    lastPunchOut: null,
    workedMinutes: 0,
    shiftMinutes: durationMinutes,
    stillOnDuty: false,
    lateByMinutes: 0,
    leftEarlyByMinutes: 0,
    ...NO_EXTRA,
    leave,
    holidayName,
  };

  if (sessions.length === 0) {
    if (holidayName !== null) return { ...base, status: "holiday", flags: [] };
    if (isWeeklyOff) return { ...base, status: "weekly_off", flags: [] };
    // A full-day leave is the whole answer for the day. A PART-day leave is not: the employee was
    // still expected for the rest of it and did not come in, so the day stays Absent and the leave
    // rides along as a second badge. Calling that "On Leave" would hide a real no-show.
    if (leave?.weightage === "full") return { ...base, status: "on_leave", flags: [] };
    return { ...base, status: "absent", flags: [] };
  }

  const ordered = [...sessions].sort((a, b) => ms(a.started_at) - ms(b.started_at));
  const firstPunchIn = ordered[0].started_at;

  // Sum every session, not just the first — a rep who punches out for lunch and back in has
  // two sessions, and counting only one would wrongly read as Short Present.
  let workedMs = 0;
  let stillOnDuty = false;
  for (const s of ordered) {
    const end = s.ended_at ? ms(s.ended_at) : nowMs;
    if (!s.ended_at) stillOnDuty = true;
    workedMs += Math.max(0, end - ms(s.started_at));
  }
  const workedMinutes = Math.round(workedMs / 60000);

  // A shift the system closed at midnight has an end time nobody chose. Treat it as NO
  // punch-out: showing 00:00 would put a time in an attendance record that never happened,
  // and would make the rep look like a spectacular early-leaver every time.
  const missingPunchOut = ordered.some((s) => s.end_reason === "auto_midnight");
  const closed = ordered.filter((s) => s.ended_at && s.end_reason !== "auto_midnight");
  const lastPunchOut = closed.length
    ? closed.reduce((a, b) => (ms(a.ended_at!) > ms(b.ended_at!) ? a : b)).ended_at
    : null;

  const graceMs = Math.max(0, settings.grace_minutes) * 60000;
  const flags: AttendanceFlag[] = [];
  // Surfaced so nobody reads the day's duration as verified — it was capped at midnight, not
  // measured. Without this the hours look real and quietly feed Short Present.
  if (missingPunchOut) flags.push("missing_punch_out");

  // Someone who worked on a weekly off or a company holiday is judged against nothing: there is no
  // shift that day, so Late Start / Early Leaving / Short Present would all be noise measured
  // against a window that does not apply. They were present, and that is the whole story.
  if (isNonWorkingDay) {
    return {
      status: "present",
      flags,
      firstPunchIn,
      lastPunchOut,
      workedMinutes,
      shiftMinutes: 0,
      stillOnDuty,
      lateByMinutes: 0,
      leftEarlyByMinutes: 0,
      // There is no shift to be early or late against, so the whole thing is extra — which is
      // also the honest reading: every minute worked on a day off is time nobody owed. Still
      // skipped when the punch-out is missing, because that duration was capped at midnight
      // rather than measured.
      earlyInMinutes: 0,
      lateOutMinutes: 0,
      ...(missingPunchOut || stillOnDuty
        ? { extraMinutes: 0, uncappedExtraMinutes: workedMinutes, extraCapped: false }
        : applyExtraCap(workedMinutes, capFor(settings))),
      leave,
      holidayName,
    };
  }

  // Approved leave shrinks the day the employee actually owed. Without this, a rep on approved
  // first-half leave who arrives at 13:30 is flagged Late Start, and one on second-half leave who
  // leaves at 13:30 is flagged Early Leaving — punished for time off their manager granted.
  //
  // First half moves the expected start forward; second half and quarter move the expected end
  // back. A quarter day carries no position (there is no "which quarter"), so the end is pulled in
  // for the hours calculation but Early Leaving is not judged at all rather than guessed at.
  const leaveFraction = leave ? LEAVE_DAY_VALUE[leave.weightage] : 0;
  // `owedMinutes` takes the unpaid break off the span. Without it, a 10:00–19:00 shift with a
  // one-hour lunch would owe 9 hours, and everyone taking that lunch would drift towards Short
  // Present for doing exactly what the company asked.
  const owed = owedMinutes(settings, durationMinutes);
  const expectedMinutes = Math.max(0, Math.round(owed * (1 - leaveFraction)));
  const shiftMs = endMs - startMs;
  const effectiveStartMs = leave?.weightage === "first_half" ? startMs + shiftMs * 0.5 : startMs;
  const effectiveEndMs =
    leave?.weightage === "second_half"
      ? endMs - shiftMs * 0.5
      : leave?.weightage === "quarter"
        ? endMs - shiftMs * 0.25
        : endMs;
  const judgeEarlyLeaving = leave?.weightage !== "quarter";

  if (leave?.weightage === "full") {
    // They took the whole day off and worked anyway. Allowed — a rep on leave often still steps
    // out for one urgent customer — but the admin needs to see it, and the day is not judged
    // against a shift the employee did not owe.
    flags.push("worked_on_leave");
    return {
      status: "present",
      flags,
      firstPunchIn,
      lastPunchOut,
      workedMinutes,
      shiftMinutes: 0,
      stillOnDuty,
      lateByMinutes: 0,
      leftEarlyByMinutes: 0,
      // Same reasoning as a weekly off: the employee owed nothing today, so there is no window
      // to measure against and every minute worked is extra.
      earlyInMinutes: 0,
      lateOutMinutes: 0,
      ...(missingPunchOut || stillOnDuty
        ? { extraMinutes: 0, uncappedExtraMinutes: workedMinutes, extraCapped: false }
        : applyExtraCap(workedMinutes, capFor(settings))),
      leave,
      holidayName,
    };
  }

  // Late Start — first punch-in later than the expected start + grace.
  let lateByMinutes = 0;
  const lateMs = ms(firstPunchIn) - (effectiveStartMs + graceMs);
  if (lateMs > 0) {
    lateByMinutes = Math.round(lateMs / 60000);
    flags.push("late_start");
  }

  // Early Leaving — last punch-out earlier than the expected end - grace. Skipped while still on
  // duty: someone mid-shift hasn't left early, they simply haven't finished.
  let leftEarlyByMinutes = 0;
  if (lastPunchOut && !stillOnDuty && judgeEarlyLeaving) {
    const earlyMs = effectiveEndMs - graceMs - ms(lastPunchOut);
    if (earlyMs > 0) {
      leftEarlyByMinutes = Math.round(earlyMs / 60000);
      flags.push("early_leaving");
    }
  }

  // Early punch-in — the mirror of Late Start, and one of the two numbers this engine never had.
  //
  // Grace is deliberately NOT applied. Grace is leeway for arriving LATE; subtracting it here
  // would erase any early arrival smaller than the grace window, so a rep who punches in at
  // 23:58 for a 00:00 shift on a 15-minute grace would be credited nothing. Measured against the
  // leave-adjusted start, so first-half leave does not make a 13:25 arrival look hours early.
  const earlyInMs = effectiveStartMs - ms(firstPunchIn);
  const earlyInMinutes = earlyInMs > 0 ? Math.round(earlyInMs / 60000) : 0;

  // Late punch-out — the mirror of Early Leaving. Skipped while still on duty (the shift simply
  // is not over yet) and when the punch-out is missing (an auto-closed day has an end time
  // nobody chose, so there is nothing to measure from).
  let lateOutMinutes = 0;
  if (lastPunchOut && !stillOnDuty && !missingPunchOut) {
    const lateOutMs = ms(lastPunchOut) - effectiveEndMs;
    if (lateOutMs > 0) lateOutMinutes = Math.round(lateOutMs / 60000);
  }

  // A day whose punch-out the system invented contributes nothing, however early the rep came
  // in: crediting the early half of a day we could not measure the end of would put a number
  // into an overtime total that nobody can stand behind.
  const extra = missingPunchOut
    ? { extraMinutes: 0, uncappedExtraMinutes: earlyInMinutes + lateOutMinutes, extraCapped: false }
    : applyExtraCap(earlyInMinutes + lateOutMinutes, capFor(settings));

  // Short Present — worked well under the hours actually owed. Not judged mid-shift, for the same
  // reason: the hours aren't in yet. Also not judged when the punch-out is missing, because
  // the worked total is then an artefact of where midnight fell, not of what the rep did.
  const shortThreshold = expectedMinutes * SHORT_PRESENT_RATIO;
  const status: AttendanceStatus =
    !stillOnDuty && !missingPunchOut && expectedMinutes > 0 && workedMinutes < shortThreshold
      ? "short_present"
      : "present";

  return {
    status,
    flags,
    firstPunchIn,
    lastPunchOut,
    workedMinutes,
    shiftMinutes: expectedMinutes,
    stillOnDuty,
    lateByMinutes,
    leftEarlyByMinutes,
    earlyInMinutes,
    lateOutMinutes,
    ...extra,
    leave,
    holidayName,
  };
}

/**
 * "20 min" / "1h 30m" — how long a Late Start or an Early Leaving actually was.
 *
 * Separate from `formatWorkedMinutes`, which renders a whole day's work and
 * answers "-" for nothing: inside a badge that already says what happened, a
 * dash would read as missing data rather than as zero.
 */
export function formatFlagMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
}

/** Badge tone per status/flag, matching the Badge component's variants. */
export type AttendanceTone = "success" | "destructive" | "warning" | "info" | "neutral";

const STATUS_LABELS: Record<AttendanceStatus, { label: string; tone: AttendanceTone }> = {
  absent: { label: "Absent", tone: "destructive" },
  short_present: { label: "Short Present", tone: "warning" },
  present: { label: "Present", tone: "success" },
  on_leave: { label: "On Leave", tone: "info" },
  holiday: { label: "Holiday", tone: "neutral" },
  weekly_off: { label: "Weekly Off", tone: "neutral" },
};

const FLAG_LABELS: Record<AttendanceFlag, { label: string; tone: AttendanceTone }> = {
  late_start: { label: "Late Start", tone: "warning" },
  early_leaving: { label: "Early Leaving", tone: "warning" },
  missing_punch_out: { label: "No Punch Out", tone: "destructive" },
  worked_on_leave: { label: "Worked on Leave", tone: "warning" },
};

const WEIGHTAGE_LABELS: Record<LeaveWeightage, string> = {
  full: "Full Day Leave",
  first_half: "First Half Leave",
  second_half: "Second Half Leave",
  quarter: "Quarter Day Leave",
};

/**
 * Every badge to render for a day, primary status first. "On Duty" replaces the status while a
 * session is still running, so an admin doesn't read a half-finished shift as a verdict.
 *
 * A part-day leave gets its own badge alongside whatever the day was, so "Absent · First Half
 * Leave" and "Present · Second Half Leave" both read correctly. A full-day leave already says
 * everything in the primary badge, so it isn't repeated — unless the rep worked anyway, in which
 * case the leave badge is what explains the "Worked on Leave" flag next to it.
 */
export function attendanceBadges(
  day: AttendanceDay,
): { key: string; label: string; tone: AttendanceTone }[] {
  const primary = day.stillOnDuty
    ? { key: "on_duty", label: "On Duty", tone: "info" as AttendanceTone }
    : { key: day.status, ...STATUS_LABELS[day.status] };

  // Late Start and Early Leaving carry HOW LONG. Both numbers were already being
  // calculated for every day and dropped at render time, which left an admin
  // reading "Late Start" with no way to tell twenty minutes from two hours
  // except by opening the row. The duration is display only — see
  // `attendanceMatchLabels`, which the filter uses and which stays plain.
  const flagMinutes: Partial<Record<AttendanceFlag, number>> = {
    late_start: day.lateByMinutes,
    early_leaving: day.leftEarlyByMinutes,
  };
  const badges = [
    primary,
    ...day.flags.map((f) => {
      const base = FLAG_LABELS[f];
      const minutes = flagMinutes[f];
      return {
        key: f,
        ...base,
        label: minutes && minutes > 0 ? `${base.label} (${formatFlagMinutes(minutes)})` : base.label,
      };
    }),
  ];

  if (day.leave && day.status !== "on_leave") {
    badges.push({
      key: `leave_${day.leave.weightage}`,
      label: day.leave.typeName
        ? `${day.leave.typeName} · ${WEIGHTAGE_LABELS[day.leave.weightage]}`
        : WEIGHTAGE_LABELS[day.leave.weightage],
      tone: "info",
    });
  } else if (day.leave?.typeName && day.status === "on_leave") {
    badges.push({ key: "leave_type", label: day.leave.typeName, tone: "neutral" });
  }

  if (day.holidayName) {
    badges.push({ key: "holiday_name", label: day.holidayName, tone: "neutral" });
  }

  return badges;
}

/** Single-value label, for filtering and CSV-style views that can't show several badges. */
export function attendancePrimaryLabel(day: AttendanceDay): string {
  if (day.stillOnDuty) return "On Duty";
  return STATUS_LABELS[day.status].label;
}

/**
 * Filter options for the daily attendance table. Includes the flags, so an admin can pull up
 * "everyone who started late today" — the actual question they open this page to answer.
 */
export const ATTENDANCE_STATUS_OPTIONS = [
  { label: "Present", value: "Present" },
  { label: "Short Present", value: "Short Present" },
  { label: "Absent", value: "Absent" },
  { label: "On Duty", value: "On Duty" },
  { label: "On Leave", value: "On Leave" },
  { label: "Holiday", value: "Holiday" },
  { label: "Weekly Off", value: "Weekly Off" },
  { label: "Late Start", value: "Late Start" },
  { label: "Early Leaving", value: "Early Leaving" },
  { label: "No Punch Out", value: "No Punch Out" },
  { label: "Worked on Leave", value: "Worked on Leave" },
];

/**
 * Every label that applies to a day — primary status plus flags. Used for filtering.
 *
 * Built from the BARE labels, deliberately not from `attendanceBadges`: those now
 * read "Late Start (20 min)", and a filter comparing them to the dropdown's
 * "Late Start" would match nothing — every saved attendance filter would
 * quietly stop finding the days it was built for.
 */
export function attendanceMatchLabels(day: AttendanceDay): string[] {
  const primary = day.stillOnDuty ? "On Duty" : STATUS_LABELS[day.status].label;
  const rest = attendanceBadges(day)
    .slice(1)
    .map((b) => b.label);
  return [
    primary,
    ...day.flags.map((f) => FLAG_LABELS[f].label),
    // Leave and holiday badges carry no duration, so they are taken as rendered.
    ...rest.filter((label) => !day.flags.some((f) => label.startsWith(FLAG_LABELS[f].label))),
  ];
}

/** "6h 45m" / "45min" / "-" */
export function formatWorkedMinutes(minutes: number): string {
  if (!minutes || minutes <= 0) return "-";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}min`;
}
