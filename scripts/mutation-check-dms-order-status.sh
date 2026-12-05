#!/usr/bin/env bash
# Mutation-check the PORTAL ORDER STATUS gates against a cluster that is
# ALREADY built.
#
# The working agreement's third rule: "a guard that has never failed is not a
# guard". Each rule below is removed from 20261205130000_portal_order_status.sql
# in turn and the scenario that is supposed to catch it is watched to FAIL.
#
# This file is why 92's S7 is on an APPROVED order and why S5 asserts a
# SENTENCE. Writing the mutations first showed that both scenarios, as the plan
# worded them, would have gone on passing with the rule deleted:
#
#   * S7 on a PENDING order -> ('Pending','Dispatched') is not a legal pair, so
#     order_status_transition_allowed refused it, not the whitelist.
#   * S5 on the refusal alone -> trg_enforce_order_status_transition validates
#     the same transition and is NOT skipped by app.order_status_system, so the
#     write stayed refused; only the wording the distributor reads changed.
#
#   bash scripts/run-db-tests.sh                      # builds the cluster
#   pg_ctl -D <datadir> -o "-p 54399 ..." -w start    # bring it back up
#   bash scripts/mutation-check-dms-order-status.sh
set -uo pipefail

PORT="${PGPORT:-54399}"
WEB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PG_BIN="${PG_BIN:-$WEB_DIR/../tools/pgsql/bin}"
export PATH="$PG_BIN:$PATH"
PSQL=(psql -v ON_ERROR_STOP=0 -q -p "$PORT" -U postgres -d postgres)

MIG="$WEB_DIR/supabase/migrations/20261205130000_portal_order_status.sql"
# THE WHOLE SCENARIO LIST IS RE-RUN FOR EACH MUTATION, not just file 92.
# 89 is what leaves DIST_A1 holding all eight DMS rights, and without it every
# scenario here is refused for the wrong reason (S0b asserts exactly that).
SCENARIOS="$WEB_DIR/scripts/run-db-scenarios-only.sh"
WORK="${TMPDIR:-/tmp}/ozzo-mutation-order-status"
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

  # SILENCE IS NOT SUCCESS. If file 92 aborted early, "the guard still passed"
  # is a statement about nothing.
  local recorded failed others
  recorded=$("${PSQL[@]}" -tAc "SELECT count(*) FROM qa_results WHERE scenario LIKE 'S%';")
  if [ "${recorded:-0}" -lt 30 ]; then
    echo "  $name: INCONCLUSIVE — file 92 recorded only ${recorded:-0} of its scenarios." >&2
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

echo "Mutation checks for the portal order-status gates (migration 20261205130000)"

# 1. The four-value whitelist. The ONLY thing refusing a manual 'Dispatched',
#    because the flag below skips the trigger's own system-only guard.
run_mutation "four-value whitelist" "S7" \
  '\n *-- RULE 3 FIRST.*?\n *END IF;'

# 2. A right checked in the browser is not a right.
run_mutation "approve_orders right" "S9" \
  '\n *-- RULE 2\..*?\n *END IF;'

# 3. THE LINE: their own purchase order is the company's to approve.
run_mutation "own purchase order" "S6" \
  '\n *AND o\.contact_id IS DISTINCT FROM v_caller'

# 4. The shared state machine. Watched through the SENTENCE (S5d), because the
#    trigger refuses the write either way; see the note at the top.
run_mutation "transition table" "S5d" \
  '\n *IF NOT order_status_transition_allowed\(v_order\.status, p_status\) THEN.*?\n *END IF;'

# 5. A double tap on one bar of signal must not read as a failure.
run_mutation "idempotent replay" "S12" \
  '\n *IF v_order\.status = p_status THEN\n *RETURN jsonb_build_object.*?\n *END IF;'

# 6. DECISION D6 ITSELF. Without the flag, trg_enforce_order_status_transition
#    asks has_permission(auth.uid(), ...) -> profiles -> a portal login has no
#    row -> a LEGITIMATE approval is refused. S1 failing here is what proves
#    the trap is real rather than imagined.
run_mutation "app.order_status_system flag" "S1" \
  "\n *PERFORM set_config\('app\.order_status_system', '1', true\);"

# NOT MUTATED, and said out loud rather than quietly skipped:
#
#   the `AND o.account_id = v_acct` in RULE 1 (scenario S11).
#
# Removing it changes nothing, and that is correct rather than a sleeping
# guard: portal_visible_contact_ids() builds its tree from portal_caller() and
# joins `c.account_id = t.account_id` at every level, so the array it returns
# can only hold contacts of the caller's own tenant. Tenant B's order is
# already excluded by `o.contact_id = any(...)`. The account filter is defence
# in depth against an order row whose account_id disagrees with its contact's -
# a state no code path can produce - and S11 still asserts the refusal and its
# wording; it just has two rules behind it.

echo
PGPORT="$PORT" bash "$SCENARIOS" >/dev/null 2>&1
echo "Restored; the whole suite re-run against the real migration."
"${PSQL[@]}" -c "SELECT count(*) FILTER (WHERE pass) AS passed,
                        count(*) FILTER (WHERE pass IS NOT TRUE) AS failed
                   FROM qa_results;"

[ "$asleep" = "0" ] || { echo "FAILED: at least one guard was asleep or could not be mutated." >&2; exit 1; }
echo "Every portal order-status rule bites."
