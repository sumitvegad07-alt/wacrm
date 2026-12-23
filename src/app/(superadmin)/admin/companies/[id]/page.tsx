"use client";

import { useEffect, useState } from "react";
import { useRouter } from "@/lib/navigation";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ChevronLeft, UserCircle2, AlertTriangle, Save, Trash2, ToggleLeft, Wrench, History, Phone, Mail, ShieldCheck } from "lucide-react";
import { revokeLoginsConfirmText } from "@/lib/admin/portal-login-text";
import { CompanyContactCard } from "@/components/admin/company-contact-card";
import { displayRoleName, hasFullAccess } from "@/lib/auth/display-role";
import { occupiesSeat } from "@/lib/billing/seats";
import {
  MODULE_KEYS,
  SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_STATUS_LABEL,
  locksTenantOut,
  type ModuleKey,
} from "@/lib/admin/billing";
import {
  DEFAULT_PAID_GRACE_DAYS,
  graceDaysFor,
  lockoutAt,
  type AccountAccessState,
} from "@/lib/billing/access";
import { formatDay } from "@/lib/admin/subscription-period";
import {
  CUSTOM_FEATURES,
  type CustomFeature,
} from "@/lib/plans/custom-features";
import {
  ADDON_LABEL,
  PLAN_IDS,
  PLAN_LABEL,
  allowedModules,
  defaultModuleSettings,
  isNewPlan,
} from "@/lib/plans/catalog";
import { Link } from "@/components/ui/link";
const TIMELINE_DOT: Record<string, string> = {
  account: "bg-primary",
  admin: "bg-amber-500",
  user: "bg-sky-500",
  orders: "bg-emerald-500",
  payments: "bg-emerald-600",
  announcement: "bg-violet-500",
};

interface Member {
  id: string;
  /** Matches `accounts.owner_user_id`, so the person who signed up is known. */
  user_id: string | null;
  full_name: string | null;
  email: string;
  /** Sign-up phone. `mobile` is the separate HR column on the employee record. */
  phone: string | null;
  mobile: string | null;
  designation: string | null;
  /** `active` / `inactive` / `suspended`. Shown so a dead contact is obvious. */
  status: string | null;
  /** The admin-created role — this is the only one we ever show. */
  role_name: string | null;
  /** Internal full-access flag. Used for sorting only, never printed. */
  account_role: string;
}

export default function CompanyDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const supabase = createClient();

  const [company, setCompany] = useState<any>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [showDelete, setShowDelete] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  // Form states
  const [status, setStatus] = useState("");
  const [plan, setPlan] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [userCount, setUserCount] = useState<number | "">("");
  const [notes, setNotes] = useState("");
  const [dmsEnabled, setDmsEnabled] = useState(false);
  const [portalSeats, setPortalSeats] = useState<string>("0");
  const [customFeatures, setCustomFeatures] = useState<string[]>([]);
  /**
   * Grace period. Blank means "the standard 7 days" — the policy lives in
   * code (DEFAULT_PAID_GRACE_DAYS), not per account, so most accounts are left
   * blank and follow whatever the policy is at the time.
   */
  const [graceDays, setGraceDays] = useState<string>("");
  const [graceReason, setGraceReason] = useState("");
  const [modules, setModules] = useState<Record<string, boolean>>({});
  const [timeline, setTimeline] = useState<
    { occurred_at: string; category: string; summary: string }[]
  >([]);

  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/admin/accounts/${id}/timeline`);
      if (res.ok) setTimeline((await res.json()).events || []);
    })();
  }, [id]);

  // Single place that copies a server account row into the form, so the first
  // load and the post-save refresh cannot disagree.
  const applyAccount = (c: any) => {
    setModules((c.module_settings as Record<string, boolean>) ?? {});
    setCompany(c);
    setStatus(c.subscription_status || "active");
    setPlan(c.subscription_plan || "Free");
    setExpiresAt(c.subscription_expires_at ? c.subscription_expires_at.substring(0, 10) : "");
    setUserCount(c.user_count || "");
    setNotes(c.notes || "");
    setDmsEnabled(Array.isArray(c.addon_lines) && c.addon_lines.includes("dms"));
    setPortalSeats(String(c.portal_seats_limit ?? 0));
    setCustomFeatures(Array.isArray(c.custom_features) ? [...c.custom_features] : []);
    setGraceDays(c.grace_days === null || c.grace_days === undefined ? "" : String(c.grace_days));
    setGraceReason(c.grace_reason ?? "");
  };

  useEffect(() => {
    async function load() {
      // Members come from the server route, not from the browser: the browser
      // can only read its own company's profiles now (see migration
      // 20261016120000, which took the superadmin branch back out of
      // `profiles_select` because it was also leaking other tenants' staff
      // into the ordinary admin area).
      const [companyRes, membersRes] = await Promise.all([
        fetch(`/api/admin/accounts/${id}`)
          .then((r) => (r.ok ? r.json() : { account: null }))
          .catch(() => ({ account: null })),
        fetch(`/api/admin/users?accountId=${id}`)
          .then((r) => (r.ok ? r.json() : { users: [] }))
          .catch(() => ({ users: [] })),
      ]);

      const company = (companyRes as { account?: Record<string, unknown> | null }).account;
      if (company) applyAccount(company as any);
      // The route orders by email; this screen lists the full-access
      // people first, then everyone else alphabetically by role name.
      const memberRows = ((membersRes as { users?: Member[] }).users ?? []).slice();
      memberRows.sort((a, b) => {
        const byAccess = Number(hasFullAccess(b.account_role)) - Number(hasFullAccess(a.account_role));
        if (byAccess !== 0) return byAccess;
        return displayRoleName(a.role_name, a.account_role).localeCompare(
          displayRoleName(b.role_name, b.account_role),
        );
      });
      setMembers(memberRows);
      setLoading(false);
    }
    load();
  }, [id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMsg(null);

    // Goes through /api/admin/accounts/[id] rather than updating `accounts`
    // directly. That route validates the change (a seat count below the
    // tenant's real user total would silently lock them out of managing their
    // own team), applies module toggles, and records before/after in the audit
    // log. It also removes the silent-no-op failure mode this screen used to
    // have: an RLS-blocked UPDATE succeeded with no error and changed nothing,
    // while the page reported "Saved successfully!".
    // A blank or non-numeric allowance must never be coerced to 0 and sent: with
    // no logins in use that would silently zero a paid allowance.
    const seatsText = portalSeats.trim();
    const seatsNumber = Number(seatsText);
    const seatsValid =
      seatsText !== "" && Number.isInteger(seatsNumber) && seatsNumber >= 0;
    if (dmsEnabled && !seatsValid) {
      setSaveMsg("Error: Portal logins must be a whole number, zero or more. Nothing was saved.");
      setTimeout(() => setSaveMsg(null), 10000);
      setSaving(false);
      return;
    }

    // A grace override has to say why. The founder asked for a reason to be
    // recorded, and an allowance that differs from the policy with nothing
    // written beside it is unreadable six months later — including to him.
    // The standard (blank) needs no reason: that IS the policy.
    const graceText = graceDays.trim();
    const graceNumber = Number(graceText);
    const graceOverridden = graceText !== "";
    if (graceOverridden && (!Number.isInteger(graceNumber) || graceNumber < 0 || graceNumber > 90)) {
      setSaveMsg("Error: Grace days must be a whole number between 0 and 90, or blank for the standard. Nothing was saved.");
      setTimeout(() => setSaveMsg(null), 10000);
      setSaving(false);
      return;
    }
    if (graceOverridden && graceReason.trim().length < 5) {
      setSaveMsg("Error: Please write a reason for the grace period. Nothing was saved.");
      setTimeout(() => setSaveMsg(null), 10000);
      setSaving(false);
      return;
    }

    try {
      const send = (confirmRevokeLogins: boolean) =>
        fetch(`/api/admin/accounts/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status,
            plan,
            expiresAt: expiresAt || null,
            userCount: userCount === "" ? undefined : Number(userCount),
            modules,
            addonLines: dmsEnabled ? ["dms"] : [],
            portalSeatsLimit: seatsValid ? seatsNumber : undefined,
            customFeatures,
            // Blank clears the override and puts the account back on the
            // standard policy, so null is sent deliberately, not skipped.
            graceDays: graceOverridden ? graceNumber : null,
            graceReason: graceOverridden ? graceReason.trim() : null,
            ...(confirmRevokeLogins ? { confirmRevokeLogins: true } : {}),
          }),
        });
      let res = await send(false);
      let payload = await res.json();

      // Removing the DMS stops every portal login at once. The server refuses
      // until the person has been told how many, then we retry with consent.
      if (res.status === 409 && payload.code === "confirm_revoke_logins") {
        const ok = window.confirm(
          revokeLoginsConfirmText(Number(payload.seatsUsed)),
        );
        // The 409 can only come from a removal, so the database still has the
        // DMS ON. Put the control back so it never reads the opposite of reality.
        if (!ok) {
          setDmsEnabled(true);
          setSaveMsg(
            "Nothing was saved. Your other changes were not saved either, because the DMS removal was cancelled.",
          );
          setTimeout(() => setSaveMsg(null), 10000);
          return;
        }
        res = await send(true);
        payload = await res.json();
        if (!res.ok || payload.error) setDmsEnabled(true);
      }

      if (!res.ok || payload.error) {
        setSaveMsg(`Error: ${payload.error || "Save failed"}`);
      } else if (Object.keys(payload.changed || {}).length === 0) {
        setSaveMsg("No changes to save.");
      } else {
        setSaveMsg("Saved successfully!");
      }
      // Make the screen honest after a save: the server may have changed more
      // than was typed (removing the DMS zeroes the logins allowance). Reset the
      // form from what the database now holds. Failed or cancelled saves
      // returned earlier or restore their own controls above.
      if (res.ok && !payload.error) {
        try {
          const fresh = await fetch(`/api/admin/accounts/${id}`);
          if (fresh.ok) {
            const body = await fresh.json();
            if (body.account) applyAccount(body.account);
          }
        } catch {
          /* keep the form as is; the save itself succeeded */
        }
      }
      setTimeout(() => setSaveMsg(null), res.ok && !payload.error ? 3000 : 10000);
    } catch (e: any) {
      setSaveMsg(`Error: ${e.message}`);
      setTimeout(() => setSaveMsg(null), 10000);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (deleteConfirm !== company?.name) return;
    setDeleting(true);

    // Soft delete, not a row delete. Every foreign key referencing `accounts`
    // is ON DELETE CASCADE, so the old code here would have destroyed the
    // tenant across 80 tables with no undo — it only ever appeared safe because
    // it silently affected zero rows (no DELETE policy existed).
    //
    // The tenant becomes invisible to its own users immediately, because
    // is_account_member() now excludes deleted accounts. Permanent destruction
    // lives in the Recovery Center, behind a 90-day window.
    try {
      const res = await fetch(`/api/admin/accounts/${id}/lifecycle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete" }),
      });
      const payload = await res.json();
      if (!res.ok || payload.error) throw new Error(payload.error || "Delete failed");
      router.push("/admin/recovery");
    } catch (e: any) {
      alert("Error deleting: " + e.message);
      setDeleting(false);
    }
  };

  // Deactivated people still appear in this list — it is the record of who is
  // on the account, not a live view — but they are labelled, and counted apart
  // so the number beside "Members" matches the seats being billed.
  const deactivatedCount = members.filter((m) => !occupiesSeat(m.status)).length;

  // The chip shows the admin-created role name. Colour is driven by the
  // internal full-access flag, never by a role name — a tenant can call a
  // role anything, so there is no fixed list to key a palette off.
  const roleBadge = (m: Member) => (
    <span
      className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
        hasFullAccess(m.account_role)
          ? "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400"
          : "bg-muted text-muted-foreground"
      }`}
    >
      {displayRoleName(m.role_name, m.account_role)}
    </span>
  );

  if (loading) return <p className="text-muted-foreground p-6">Loading...</p>;
  if (!company) return <p className="text-muted-foreground p-6">Company not found.</p>;

  return (
    <div className="max-w-3xl space-y-8">
      <Link
        href="/admin/companies"
        className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" />
        Back to Companies
      </Link>

      <div>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">{company.name}</h1>
          {company.customer_id && (
            <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-primary/10 text-primary border border-primary/20">
              ID: {company.customer_id}
            </span>
          )}
        </div>
        <p className="text-sm text-muted-foreground mt-1">
          Industry: {company.industry || "Not specified"} · Joined:{" "}
          {new Date(company.created_at).toLocaleDateString("en-IN")}
        </p>
      </div>

      {/* How to reach them. First thing on the page, because the commonest
          reason to open a company is a new sign-up nobody has rung yet. */}
      <CompanyContactCard account={company} members={members} />

      {/* Subscription Settings */}
      <form
        onSubmit={handleSave}
        className="bg-card border border-border rounded-xl p-6 space-y-5"
      >
        <h2 className="text-base font-semibold">Subscription</h2>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Plan</Label>
            <Select
              value={plan}
              onValueChange={(v) => {
                const next = v || "";
                setPlan(next);
                // Re-seed the module grid to the plan's defaults so the toggles
                // immediately reflect what the plan includes. The server clamps
                // to the plan on save regardless, but this keeps the UI honest.
                if (isNewPlan(next)) setModules(defaultModuleSettings(next));
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* A tenant still on a legacy plan keeps its value selectable so
                    the dropdown shows it until a new plan is picked. */}
                {plan && !isNewPlan(plan) && (
                  <SelectItem value={plan}>{plan} (legacy)</SelectItem>
                )}
                {PLAN_IDS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {PLAN_LABEL[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Status</Label>
            {/* Rendered FROM the shared list, not from four literals.
                Hand-written options are how this picker came to offer Expired
                and Deactivated while the save path refused them — see the note
                on SUBSCRIPTION_STATUSES. */}
            <Select value={status} onValueChange={(v) => setStatus(v || "")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUBSCRIPTION_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {SUBSCRIPTION_STATUS_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {/* Said HERE, beside the control that causes it. The same sentence
                used to sit under Subscription Expiry Date, two fields away
                from the thing it describes. */}
            {locksTenantOut(status) ? (
              <p className="flex items-start gap-1.5 text-xs text-red-600 dark:text-red-400">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                Saving this locks every user on this account out of the web app
                and the mobile app straight away.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Active and Trialing both let the account work normally.
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>DMS add-on</Label>
            {/* Granted here and nowhere else. A tenant admin must never be able
                to switch on something they have not bought, which is why there
                is no module_settings.dms toggle anywhere in the product. */}
            <Select
              value={dmsEnabled ? "on" : "off"}
              onValueChange={(v) => setDmsEnabled(v === "on")}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">Not sold</SelectItem>
                <SelectItem value="on">{ADDON_LABEL.dms}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Portal logins</Label>
            <Input
              type="number"
              min={0}
              value={portalSeats}
              onChange={(e) => setPortalSeats(e.target.value)}
              disabled={!dmsEnabled}
            />
            <p className="text-xs text-muted-foreground">
              How many customers this account may give a portal login to. Sold in hundreds.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Subscription Expiry Date</Label>
          <Input
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Leave blank for no expiry. Once this date passes the account is
            locked out, and the nightly job marks it Expired on its own.
          </p>
        </div>

        {/* ── Grace period ──
            The founder's rule, 2026-12-23: a PAYING customer (status Active)
            keeps working for 7 days after their date; a trial gets none. The
            7 is policy and lives in code, so this box is an OVERRIDE and blank
            means "the standard" — leaving every account on the policy, which is
            what makes changing the policy later a one-line edit.

            It is shown for every account, including trials, on purpose: he has
            to be able to see that a trial gets nothing without first having to
            make it Active to find out. */}
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" />
            <Label className="font-semibold">Grace period after expiry</Label>
          </div>

          {status === "active" ? (
            <p className="text-xs text-muted-foreground">
              This is a paid account, so it keeps working for a while after the
              expiry date above. Leave the box blank for the standard{" "}
              <span className="font-semibold text-foreground">
                {DEFAULT_PAID_GRACE_DAYS} days
              </span>
              .
            </p>
          ) : (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {status === "trialing"
                ? "This account is on a trial, so it gets NO grace period. Access stops on the expiry date. Set the status to Active first if this customer has paid."
                : "A grace period only applies while the status is Active. This account is locked out by its status right now, whatever is set here."}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1 sm:col-span-1">
              <Label className="text-xs">Days</Label>
              <Input
                type="number"
                min="0"
                max="90"
                value={graceDays}
                onChange={(e) => setGraceDays(e.target.value)}
                placeholder={`${DEFAULT_PAID_GRACE_DAYS} (standard)`}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">
                Reason {graceDays.trim() !== "" && <span className="text-destructive">*</span>}
              </Label>
              <Input
                value={graceReason}
                onChange={(e) => setGraceReason(e.target.value)}
                placeholder="Why this account gets a different allowance"
                disabled={graceDays.trim() === ""}
              />
            </div>
          </div>

          {/* What the settings above actually mean for this customer, in a
              sentence, computed by the SAME function the app locks on. A
              number of days on its own does not tell him when somebody stops
              being able to sign in. */}
          {expiresAt ? (
            <p className="text-xs text-muted-foreground">
              {(() => {
                const state: AccountAccessState = {
                  subscription_status: status,
                  subscription_expires_at: new Date(`${expiresAt}T00:00:00`).toISOString(),
                  grace_days: graceDays.trim() === "" ? null : Number(graceDays),
                };
                const days = graceDaysFor(state);
                const stops = lockoutAt(state);
                if (locksTenantOut(status)) {
                  return "Locked out now, by the status above.";
                }
                if (!stops) return null;
                return days > 0
                  ? `Expires ${formatDay(state.subscription_expires_at)}, then ${days} ${days === 1 ? "day" : "days"} of grace — access stops ${formatDay(stops.toISOString())}.`
                  : `No grace: access stops on ${formatDay(state.subscription_expires_at)}.`;
              })()}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              No expiry date is set, so nothing expires and the grace period never
              comes into play.
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            Set <span className="font-semibold text-foreground">0</span> to switch
            the grace period off for this customer. A reason is required whenever
            you change it from the standard.
          </p>
        </div>

        <div className="space-y-2">
          <Label>Max User Limit</Label>
          <Input
            type="number"
            min="1"
            value={userCount}
            onChange={(e) => setUserCount(e.target.value === "" ? "" : Number(e.target.value))}
            placeholder="e.g. 5"
          />
          <p className="text-xs text-muted-foreground">
            Maximum number of staff members this account can have. Leave blank for no limit.
          </p>
        </div>

        {/* Module flags */}
        <div className="space-y-3 pt-2 border-t border-border">
          <div className="flex items-center gap-2">
            <ToggleLeft className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold">Modules</h3>
            <span className="text-xs text-muted-foreground">
              Modules outside the selected plan are locked off
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            {MODULE_KEYS.map((key: ModuleKey) => {
              // A module the plan does not include is force-locked: the checkbox
              // is disabled and reads as off. `allowedModules` returns the full
              // set for legacy plans, so those tenants keep every toggle.
              const inPlan = allowedModules(plan).has(key);
              const enabled = inPlan && (modules[key] ?? true);
              return (
                <label
                  key={key}
                  title={inPlan ? undefined : "Not included in this plan"}
                  className={`flex items-center gap-2 text-sm rounded-md px-2 py-1.5 ${
                    inPlan
                      ? "cursor-pointer hover:bg-muted"
                      : "opacity-50 cursor-not-allowed"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={enabled}
                    disabled={!inPlan}
                    onChange={(e) =>
                      setModules((m) => ({ ...m, [key]: e.target.checked }))
                    }
                    className="accent-primary"
                  />
                  <span className={enabled ? "" : "text-muted-foreground line-through"}>
                    {key.replace(/_/g, " ")}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Per-client switches */}
        {/* The ONLY place a custom feature is granted. A tenant admin has no
            control for these anywhere in the product, and the database trigger
            refuses the column from a tenant session, so this screen and the
            SQL editor are the only two doors. */}
        <div className="space-y-3 pt-2 border-t border-border">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold">Custom features</h3>
            <Link
              href="/admin/custom-features"
              className="text-xs text-primary hover:underline"
            >
              Who has what
            </Link>
          </div>
          {CUSTOM_FEATURES.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Nothing built for one client yet. When OZZO builds something for a
              single client, it is listed here and you tick it for that company —
              the same app, the same Play Store and App Store link, the feature
              simply off for everyone else.
            </p>
          ) : (
            <div className="space-y-2">
              {CUSTOM_FEATURES.map((f: CustomFeature) => {
                const on = customFeatures.includes(f.key);
                // A retired key stays visible and can be removed, but cannot be
                // handed to an account that does not already hold it.
                const locked = f.retired === true && !on;
                return (
                  <label
                    key={f.key}
                    title={locked ? f.retiredNote ?? "Retired" : undefined}
                    className={`flex gap-2 rounded-md px-2 py-1.5 text-sm ${
                      locked ? "opacity-50 cursor-not-allowed" : "cursor-pointer hover:bg-muted"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={locked}
                      onChange={(e) =>
                        setCustomFeatures((keys) =>
                          e.target.checked
                            ? Array.from(new Set([...keys, f.key])).sort()
                            : keys.filter((k) => k !== f.key),
                        )
                      }
                      className="mt-0.5 accent-primary"
                    />
                    <span className="space-y-0.5">
                      <span className="block font-medium">
                        {f.label}
                        {f.retired && (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            retired
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {f.description}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        Asked by {f.requestedBy} · since {f.since} ·{" "}
                        {f.surfaces.join(", ")}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={saving} className="gap-2">
            <Save className="h-4 w-4" />
            {saving ? "Saving…" : "Save Changes"}
          </Button>
          {saveMsg && (
            <span
              className={`text-sm ${
                saveMsg.startsWith("Error")
                  ? "text-red-500"
                  : "text-green-600 dark:text-green-400"
              }`}
            >
              {saveMsg}
            </span>
          )}
        </div>
      </form>

      {/* Members */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <h2 className="text-base font-semibold">
          Members ({members.length})
          {deactivatedCount > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {members.length - deactivatedCount} active · {deactivatedCount} deactivated
            </span>
          )}
        </h2>
        {members.length === 0 ? (
          <p className="text-sm text-muted-foreground">No members found.</p>
        ) : (
          <div className="space-y-3">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex items-start justify-between gap-3 py-2 border-b border-border last:border-0"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <UserCircle2 className="h-7 w-7 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {m.full_name || "(no name)"}
                      {m.designation && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {m.designation}
                        </span>
                      )}
                    </p>
                    {/* Every member is reachable from here, not just the main
                        admin: support calls are as often to the person who
                        actually uses the app. */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <a
                        href={`mailto:${m.email}`}
                        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"
                      >
                        <Mail className="h-3 w-3" />
                        {m.email}
                      </a>
                      {(m.phone || m.mobile) && (
                        <a
                          href={`tel:${m.phone || m.mobile}`}
                          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"
                        >
                          <Phone className="h-3 w-3" />
                          {m.phone || m.mobile}
                        </a>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {/* A deactivated person has no login and does not hold a paid
                      seat, so ringing them about the account is a waste of a
                      call. Named here rather than silently hidden: this is the
                      records side of the screen. See lib/billing/seats.ts. */}
                  {!occupiesSeat(m.status) && (
                    <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                      {(m.status ?? "inactive").toLowerCase() === "terminated"
                        ? "Left"
                        : "Deactivated"}
                    </span>
                  )}
                  {roleBadge(m)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Activity timeline */}
      <div className="bg-card border border-border rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" />
          <h2 className="text-base font-semibold">Activity timeline</h2>
          <span className="text-xs text-muted-foreground">
            Assembled from existing records, so it is complete back to signup
          </span>
        </div>

        {timeline.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recorded activity.</p>
        ) : (
          <ol className="relative border-l border-border ml-2 space-y-3">
            {timeline.map((e, i) => (
              <li key={i} className="ml-4">
                <span
                  className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${TIMELINE_DOT[e.category] ?? "bg-muted-foreground"}`}
                />
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-sm">{e.summary}</span>
                  <span className="text-xs text-muted-foreground ml-auto whitespace-nowrap">
                    {new Date(e.occurred_at).toLocaleString()}
                  </span>
                </div>
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  {e.category}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Danger Zone */}
      <div className="bg-card border border-red-300 dark:border-red-500/30 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
          <AlertTriangle className="h-5 w-5" />
          <h2 className="text-base font-semibold">Danger Zone</h2>
        </div>

        {!showDelete ? (
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-foreground">
                Delete this company
              </p>
              <p className="text-xs text-muted-foreground">
                Hides the account from its users immediately. Fully recoverable
                for 90 days from the Recovery Center; nothing is destroyed now.
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setShowDelete(true)}
              className="gap-2"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-foreground">
              Type{" "}
              <strong className="font-mono text-red-500">{company.name}</strong>{" "}
              to confirm deletion:
            </p>
            <Input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder={company.name}
              className="border-red-300 dark:border-red-500/40"
            />
            <div className="flex gap-2">
              <Button
                variant="destructive"
                disabled={deleteConfirm !== company.name || deleting}
                onClick={handleDelete}
                className="gap-2"
              >
                <Trash2 className="h-4 w-4" />
                {deleting ? "Deleting…" : "Confirm Delete"}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setShowDelete(false);
                  setDeleteConfirm("");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
