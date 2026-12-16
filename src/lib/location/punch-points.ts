/**
 * Which recorded position is the punch-in, and which is the punch-out.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * Founder, 2026-12-15:
 *
 *   "When a mobile user punches in, admin can see the punch-in latitude and
 *    admin can also see the punch-out latitude/longitude as well — but
 *    actually the mobile user has only punched in, they have not punched out
 *    yet."
 *
 * Punch coordinates are not columns on `tracking_sessions`: the app records
 * them as `location_pings` tagged `punch_in` / `punch_out` against the
 * session. Sessions from before that tagging existed still carry the points,
 * labelled `auto`, so the attendance screen fell back to "first point of the
 * session is the punch-in, LAST point is the punch-out".
 *
 * On a shift that is still open, the last point of the session is simply where
 * the rep is standing right now, re-recorded every fifteen seconds. The screen
 * printed that as "where they clocked off", beside a Punch Out time of "--".
 *
 * The rule here: a punch-out position exists only when a punch-out happened,
 * and whether it happened is decided ONCE, by `computeAttendanceDay`, which is
 * also what prints the time. One answer, two columns.
 * ────────────────────────────────────────────────────────────────────────────
 */

/** The fields of a location_ping this needs. */
export interface PunchPing {
  source?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export interface SessionPunchPoints {
  /** A ping explicitly tagged `punch_in`, else the first point of the session. */
  inPt: PunchPing | null;
  /** A ping explicitly tagged `punch_out`. Null on an open shift. */
  outPt: PunchPing | null;
  /** The last untagged point seen. Only a punch-out if the shift actually closed. */
  lastPt: PunchPing | null;
}

/**
 * Fold one session's pings, in `recorded_at` order, into its punch points.
 */
export function collectPunchPoints(pings: readonly PunchPing[]): SessionPunchPoints {
  const slot: SessionPunchPoints = { inPt: null, outPt: null, lastPt: null };
  for (const p of pings) {
    if (p.source === "punch_in") slot.inPt ||= p;
    else if (p.source === "punch_out") slot.outPt = p;
    else {
      slot.inPt ||= p;
      slot.lastPt = p;
    }
  }
  return slot;
}

/**
 * The position to show in the Punch Out column.
 *
 * @param slot      that session's points, from `collectPunchPoints`
 * @param punchedOut whether the day has a real punch-out — pass
 *                   `attendance.lastPunchOut != null`, the same value the time
 *                   column prints, so the two columns cannot disagree. It is
 *                   already false for a shift the system closed at midnight.
 */
export function punchOutPoint(
  slot: SessionPunchPoints | null | undefined,
  punchedOut: boolean,
): PunchPing | null {
  if (!punchedOut) return null;
  return slot?.outPt ?? slot?.lastPt ?? null;
}
