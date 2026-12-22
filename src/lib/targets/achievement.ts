/**
 * Target vs Achievement — the read path.
 *
 * THE ARCHITECTURAL DECISION (spec §4.2): achievement is NEVER its own query.
 * Every target names a measure and filters that already exist in the report
 * registry, so progress is read by running the SAME report the admin would run
 * by hand. A bespoke "sum the orders" query would be a second definition of
 * the same number, and the two would drift the first time anybody changed what
 * counts as a sale -- which is precisely the complaint this product already
 * has a history of.
 *
 * The pure parts live here and are unit-tested. Only `fetchAchievements` talks
 * to the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { runReport } from "@/lib/dashboard/report-rpc";

export interface TargetRow {
  id: string;
  report_module: string;
  measure_key: string;
  filters: Record<string, unknown>;
  label: string;
  employee_id: string;
  period_type: "month" | "quarter" | "year";
  period_start: string;
  period_end: string;
  target_value: number;
}

export interface Achievement {
  targetId: string;
  achieved: number;
  /**
   * The read FAILED -- this is not a real zero.
   *
   * Without this the two are indistinguishable on screen, and "nobody sold
   * anything" is the reading an admin will reach for. That is precisely how
   * the 22P02 above stayed hidden.
   */
  failed?: boolean;
  /** 0–100 and CLIPPED for the bar's width. `rawPct` is the honest number. */
  pct: number;
  rawPct: number;
  /** Past 100%: worth showing differently, never worth hiding. */
  exceeded: boolean;
}

/**
 * The filter payload a target is read with.
 *
 * `user` and `date_range` are added HERE and are refused by the database if
 * anybody tries to store them on the target itself. That is the rule that
 * stops a target contradicting its own period: the period on the row is the
 * single source of the date window, every time it is read.
 */
export function targetFilterPayload(
  t: Pick<TargetRow, "filters" | "period_start" | "period_end">,
  userId: string,
): Record<string, unknown> {
  return {
    ...t.filters,
    // A PLAIN STRING, never an array. The order module's user filter is
    //   base.user_id IN (SELECT user_id FROM profiles
    //                     WHERE ... OR id = ($2::jsonb->>'user')::uuid)
    // so an array arrives as the text ["abc-..."] and the ::uuid cast throws
    // 22P02. Shipped as an array first time round: every target read 0 while
    // the query was in fact returning HTTP 400 on every call.
    user: userId,
    date_range: { start_date: t.period_start, end_date: t.period_end },
  };
}

/**
 * Percent complete.
 *
 * Clipped at 100 for the BAR only, because a bar that renders 340% either
 * overflows its container or silently rescales every other bar beside it.
 * `rawPct` carries the true figure so the label can say 340% while the bar
 * stays full — hiding over-achievement would be the worse bug of the two.
 */
export function achievementPct(achieved: number, target: number): { pct: number; rawPct: number } {
  // A target of zero cannot exist (the table refuses it), but a corrupt or
  // hand-edited row must not divide by zero and render NaN% to a rep.
  if (!Number.isFinite(target) || target <= 0) return { pct: 0, rawPct: 0 };
  const raw = (achieved / target) * 100;
  const rounded = Math.round(raw * 10) / 10;
  return { pct: Math.max(0, Math.min(100, rounded)), rawPct: rounded };
}

/** The first numeric value in a report row — the measure the target named. */
export function firstNumeric(row: Record<string, unknown> | undefined, measureKey: string): number {
  if (!row) return 0;
  const direct = row[measureKey];
  if (typeof direct === "number") return direct;
  if (typeof direct === "string" && direct.trim() !== "" && Number.isFinite(Number(direct))) {
    return Number(direct);
  }
  // execute_report may alias a measure, so fall back to the first numeric
  // column rather than reporting 0 and looking like a missed target.
  for (const v of Object.values(row)) {
    if (typeof v === "number") return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return 0;
}

/**
 * Read progress for a set of targets.
 *
 * One report call per target. That is deliberate: targets differ in module,
 * measure AND filters, so there is no single query that answers them all, and
 * a rep's home screen has a handful of targets rather than hundreds. If that
 * ever stops being true, batch by (module, filters) — not by inventing a
 * second way to compute the number.
 */
export async function fetchAchievements(
  supabase: SupabaseClient,
  accountId: string,
  targets: TargetRow[],
  userIdFor: (employeeId: string) => string | null,
): Promise<Map<string, Achievement>> {
  const out = new Map<string, Achievement>();
  for (const t of targets) {
    const userId = userIdFor(t.employee_id);
    // No auth user behind the profile means nothing can have been recorded
    // against them. Report 0 rather than letting the filter fall through and
    // sum the WHOLE ACCOUNT into one person's target.
    if (!userId) {
      out.set(t.id, { targetId: t.id, achieved: 0, pct: 0, rawPct: 0, exceeded: false, failed: true });
      continue;
    }
    let achieved = 0;
    let failed = false;
    try {
      const rows = await runReport(
        supabase,
        accountId,
        t.report_module,
        [],
        [t.measure_key],
        targetFilterPayload(t, userId),
      );
      achieved = firstNumeric(rows[0] as Record<string, unknown> | undefined, t.measure_key);
    } catch {
      // Report it as a FAILURE, not as zero. A swallowed error here reads as a
      // missed target and nobody ever investigates.
      achieved = 0;
      failed = true;
    }
    const { pct, rawPct } = achievementPct(achieved, t.target_value);
    out.set(t.id, { targetId: t.id, achieved, pct, rawPct, exceeded: rawPct > 100, failed });
  }
  return out;
}
