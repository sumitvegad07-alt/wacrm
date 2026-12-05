#!/usr/bin/env bash
# Mutation-check the DELIVERY rules against a cluster that is ALREADY built.
#
# The working agreement's third rule: "a guard that has never failed is not a
# guard". Each rule below is removed from 20261205120000_dispatch_delivery.sql
# in turn and the scenario that is supposed to catch it is watched to FAIL. A
# rule whose removal changes nothing was never doing anything.
#
# Plan 6's D4 is why this exists: it passed for two reasons that had nothing to
# do with the rule it claimed to test, and only a mutation run found that out.
#
#   bash scripts/run-db-tests.sh                      # builds the cluster
#   pg_ctl -D <datadir> -o "-p 54399 ..." -w start    # bring it back up
#   bash scripts/mutation-check-dms-delivery.sh
#
# If the cluster is not up this exits saying so, rather than reporting that
# every mutation "passed" against a database that was not there.
set -uo pipefail

PORT="${PGPORT:-54399}"
WEB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_BIN="${PG_BIN:-$WEB_DIR/../tools/pgsql/bin}"
export PATH="$PG_BIN:$PATH"
PSQL=(psql -v ON_ERROR_STOP=0 -q -p "$PORT" -U postgres -d postgres)

MIG="$WEB_DIR/supabase/migrations/20261205120000_dispatch_delivery.sql"
# THE WHOLE SCENARIO LIST IS RE-RUN FOR EACH MUTATION, not just file 91.
#
# 91 cannot be run on its own repeatedly against a database the earlier files
# have moved: it reads ORD_S1's and ORD_P1's real statuses on the way in and
# hands them back on the way out, so it is safe to re-run — but 89 is what
# leaves DIST_A1 holding all eight DMS rights, and without 89 every portal
# scenario here is refused for the wrong reason. The full list costs seconds;
# the migrations are what cost twelve minutes, and they are not reapplied.
SCENARIOS="$WEB_DIR/scripts/run-db-scenarios-only.sh"
WORK="${TMPDIR:-/tmp}/ozzo-mutation-delivery"
mkdir -p "$WORK"

if ! "${PSQL[@]}" -tAc "SELECT 1" >/dev/null 2>&1; then
  echo "No cluster on port $PORT. Run scripts/run-db-tests.sh first." >&2
  exit 2
fi

asleep=0

# name, the scenario that must fail, the regex to replace, the replacement.
run_mutation() {
  local name="$1" scenario="$2" pattern="$3" replacement="${4:-}"

  python - "$MIG" "$WORK/mutated.sql" "$pattern" "$replacement" <<'PY'
import sys, re
src, dst, pattern, replacement = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
text = open(src, encoding="utf-8").read()
out, removed = re.subn(pattern, replacement.replace("\\", "\\\\"), text, flags=re.S)
if removed == 0:
    sys.exit("MUTATION DID NOT APPLY: " + pattern[:70])
open(dst, "w", encoding="utf-8").write(out)
PY
  if [ $? -ne 0 ]; then
    echo "  $name: COULD NOT MUTATE — the pattern no longer matches the migration." >&2
    asleep=1
    return 1
  fi

  "${PSQL[@]}" -f "$WORK/mutated.sql" >/dev/null 2>&1
  PGPORT="$PORT" bash "$SCENARIOS" >/dev/null 2>&1

  # SILENCE IS NOT SUCCESS. If file 91 did not run at all, "the guard still
  # passed" is a statement about nothing.
  local recorded failed others
  recorded=$("${PSQL[@]}" -tAc "SELECT count(*) FROM qa_results WHERE scenario LIKE 'V0%' OR scenario LIKE 'D1%' OR scenario LIKE 'R1%';")
  if [ "${recorded:-0}" -lt 15 ]; then
    echo "  $name: INCONCLUSIVE — file 91 recorded only ${recorded:-0} of its scenarios." >&2
    "${PSQL[@]}" -f "$MIG" >/dev/null 2>&1
    asleep=1
    return 1
  fi

  failed=$("${PSQL[@]}" -tAc \
    "SELECT count(*) FROM qa_results WHERE pass IS NOT TRUE AND scenario LIKE '${scenario}%';")
  others=$("${PSQL[@]}" -tAc \
    "SELECT count(*) FROM qa_results WHERE pass IS NOT TRUE AND scenario NOT LIKE '${scenario}%';")

  if [ "${failed:-0}" -gt 0 ]; then
    # Other failures are reported, not hidden: a mutation that breaks six
    # scenarios has not told you which one is the guard.
    echo "  $name: the guard BITES — $scenario failed. (${others:-0} other scenario(s) also failed.)"
  else
    echo "  $name: *** THE GUARD IS ASLEEP *** — $scenario still passed without the rule." >&2
    asleep=1
  fi

  "${PSQL[@]}" -f "$MIG" >/dev/null 2>&1
}

echo "Mutation checks for the delivery rules (migration 20261205120000)"

# 1. Forward only. Delivered is terminal.
run_mutation "forward-only transition" "D13" \
  '\n *-- RULE 1: Not sent -> In Transit.*?\n *END IF;'

# 2. Goods on a dead order are a return, not a delivery.
run_mutation "dead order" "R10" \
  '\n *-- RULE 2: goods on a dead order.*?\n *END IF;'

# 3. A delivery cannot precede the dispatch, in the ACCOUNT's day.
run_mutation "delivered before dispatched" "D16a" \
  '\n *IF p_status = .Delivered. AND v_local < v_d\.dispatched_at THEN.*?\n *END IF;'

# 4. A double tap on one bar of signal must change nothing.
run_mutation "idempotent replay" "D14" \
  '\n *IF v_d\.delivery_status = p_status THEN\n *RETURN jsonb_build_object.*?\n *END IF;'

# 5. The employee permission key for the TARGET status.
run_mutation "employee permission" "D17a" \
  '\n *IF NOT has_permission\(auth\.uid\(\), v_acct, v_key\) THEN.*?\n *END IF;'

# 6. A right checked in the browser is not a right.
run_mutation "portal right" "D20" \
  '\n *IF NOT portal_right\(v_key\) THEN.*?\n *END IF;'

# 7. THE LINE: their own inbound load from the company is the company's.
run_mutation "own inbound load" "D21" \
  '\n *AND o\.contact_id IS DISTINCT FROM v_caller'

# 8. The internal applier is not reachable by a signed-in caller.
#
# The REVOKE cannot simply be DELETED to test this: CREATE OR REPLACE FUNCTION
# keeps the existing ACL, so a file with the REVOKE line removed leaves the
# earlier revocation standing and the mutation would not apply at all. It is
# therefore replaced by the GRANT it is there to prevent.
run_mutation "internal applier is private" "D24" \
  'REVOKE ALL ON FUNCTION public\.apply_dispatch_delivery\(uuid, text, text, uuid, uuid\)\n *FROM public, anon, authenticated;' \
  'GRANT EXECUTE ON FUNCTION public.apply_dispatch_delivery(uuid, text, text, uuid, uuid) TO authenticated;'

# NOT MUTATED, and said out loud rather than quietly skipped:
#
#   the `AND p.account_id = v_acct` in gate 1 (scenario D19).
#
# Removing it changes nothing, and that is correct rather than a sleeping
# guard: has_permission(auth.uid(), v_acct, key) reads profiles keyed on BOTH
# user_id and account_id, so an employee of tenant A is refused a tenant-B load
# by the permission check even with the lookup's account filter gone. The
# lookup's unique job is getting `delivery_marked_by` right, not security.
# D19 still asserts the refusal; it just has two rules behind it.

echo
PGPORT="$PORT" bash "$SCENARIOS" >/dev/null 2>&1
echo "Restored; the whole suite re-run against the real migration."
"${PSQL[@]}" -c "SELECT count(*) FILTER (WHERE pass) AS passed,
                        count(*) FILTER (WHERE pass IS NOT TRUE) AS failed
                   FROM qa_results;"

[ "$asleep" = "0" ] || { echo "FAILED: at least one guard was asleep or could not be mutated." >&2; exit 1; }
echo "Every delivery rule bites."
