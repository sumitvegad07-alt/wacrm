"use client";

// ============================================================
// The screen an expired account sees, and the EXTEND TEMPORARY button on it.
//
// The founder's design, 2026-12-23, in his words: "the screen shows your
// account is expired contact us / that screen will have one more button that
// says EXTEND TEMPRORAY. When admin clicks on it they will feed their details
// like company name, contact number, email address of the admin and hit submit
// and their account will be extend temporary for more 7 days."
//
// Pulled out of dashboard-shell.tsx, which had it inline, because it now holds
// a form and state and the shell is already long.
//
// ── Three things that look like details and are not ──
//
// 1. The button needs BOTH a paid account and an ADMIN. Paid, because the
//    founder's rule is "Paid accounts only" — a trial that has run out has run
//    out. Admin, because a salesman staring at a locked screen cannot commit
//    their company to anything, and the form asks for the company's own
//    contact details. Anybody else gets the "contact us" message alone, which
//    for a trial is exactly the conversation worth having.
//
// 2. SIGN OUT IS ALWAYS THERE. Without it an expired account is a dead end:
//    the sidebar and header never render, so there is no sign-out anywhere on
//    screen and no way to reach a second, perfectly valid workspace. The only
//    escape was clearing cookies by hand.
//
// 3. THE CONTACT DETAILS ARE OZZO'S PUBLISHED BUSINESS ONES, from
//    lib/support-contact.ts — the same phone and mailbox already on
//    ozzo.co.in, not the founder's personal address. This screen is read by
//    every locked-out customer, so it gets the number the business answers.
// ============================================================

import { useState } from "react";
import { AlertTriangle, Clock, Loader2, Lock, Mail, MessageCircle, Phone } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SELF_EXTEND_DAYS } from "@/lib/billing/access";
import {
  SUPPORT_EMAIL,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_E164,
  SUPPORT_WHATSAPP,
} from "@/lib/support-contact";

interface ExpiredScreenProps {
  accountName?: string | null;
  userEmail?: string | null;
  userPhone?: string | null;
  /** A paid account AND an account admin. Both, or no button. */
  canExtend: boolean;
  /** A trial that ran out, rather than a subscription that lapsed. */
  isTrial?: boolean;
  onSignOut: () => void;
}

export function ExpiredScreen({
  accountName,
  userEmail,
  userPhone,
  canExtend,
  isTrial = false,
  onSignOut,
}: ExpiredScreenProps) {
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Prefilled from what we already know, and editable. Prefilled because making
  // a locked-out customer retype their own company name is a way to lose them;
  // editable because the founder's reason for collecting it is to ring them
  // back, and the number on the account may be the one that no longer answers.
  const [companyName, setCompanyName] = useState(accountName ?? "");
  const [contactNumber, setContactNumber] = useState(userPhone ?? "");
  const [contactEmail, setContactEmail] = useState(userEmail ?? "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/account/extend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyName, contactNumber, contactEmail }),
      });
      const payload = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(payload.error || "Could not extend your account. Please contact us.");
        setSubmitting(false);
        return;
      }

      setDone(
        payload.alreadyActive
          ? "Your account is already active."
          : `Your access is restored for ${payload.days ?? SELF_EXTEND_DAYS} days.`,
      );
      // A full reload, not a state flip: every screen behind this one was
      // rendered against a locked account, and some read the account once at
      // mount. Re-fetching the world is the honest way back in.
      setTimeout(() => window.location.reload(), 1600);
    } catch {
      setError("Could not reach the server. Please check your connection and try again.");
      setSubmitting(false);
    }
  }

  return (
    <div className="app-shell flex items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10">
          <Lock className="size-6 text-red-500" />
        </div>

        {/* A trial is told it was a trial. Saying "your account is expired" to
            somebody who never subscribed reads like a fault on our side, and
            the reply we want from them is about buying, not about a bug. */}
        <h2 className="mb-2 text-xl font-semibold text-foreground">
          {isTrial ? "Your free trial has ended" : "Your account is expired"}
        </h2>
        <p className="mb-4 text-sm text-muted-foreground">
          {isTrial
            ? "Your trial period is over, so your workspace is locked. Talk to us about a plan and we will switch you back on — your data is safe and waiting."
            : "Your subscription has ended, so your workspace is locked. Please contact us to renew it and we will switch you back on."}
        </p>

        {/* Three ways to reach OZZO, as links rather than text: this screen is
            read on a phone as often as on a desktop, and a number you can tap
            is the difference between a call and a note to self. WhatsApp first
            because it is the channel this market actually answers on. */}
        <div className="mb-4 flex flex-col items-center gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <a
            href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(
              isTrial
              ? `Hello OZZO, my trial for ${accountName ?? ""} has ended. Please tell me about your plans.`
              : `Hello OZZO, my account ${accountName ?? ""} has expired. Please help me renew it.`,
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
          >
            <MessageCircle className="size-4" />
            WhatsApp {SUPPORT_PHONE_DISPLAY}
          </a>
          <a
            href={`tel:${SUPPORT_PHONE_E164}`}
            className="inline-flex items-center gap-2 text-foreground hover:text-primary hover:underline"
          >
            <Phone className="size-4" />
            Call {SUPPORT_PHONE_DISPLAY}
          </a>
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
              isTrial
                ? `OZZO plans — ${accountName ?? ""}`
                : `Renew my OZZO subscription — ${accountName ?? ""}`,
            )}`}
            className="inline-flex items-center gap-2 text-foreground hover:text-primary hover:underline"
          >
            <Mail className="size-4" />
            {SUPPORT_EMAIL}
          </a>
        </div>

        {accountName && (
          <p className="mb-6 text-xs text-muted-foreground">
            Signed in to <span className="font-medium text-foreground">{accountName}</span>
            {userEmail ? <> as {userEmail}</> : null}
          </p>
        )}

        {done ? (
          <div className="mb-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            {done}
            <span className="mt-1 block text-xs font-normal">Taking you back in…</span>
          </div>
        ) : (
          <>
            {canExtend && !showForm && (
              <Button type="button" onClick={() => setShowForm(true)} className="mb-3 w-full">
                <Clock className="mr-2 size-4" />
                EXTEND TEMPORARY
              </Button>
            )}

            {canExtend && showForm && (
              <form onSubmit={submit} className="mb-3 space-y-3 text-left">
                <p className="text-xs text-muted-foreground">
                  Confirm your details and we will restore your access for{" "}
                  <span className="font-semibold text-foreground">
                    {SELF_EXTEND_DAYS} days
                  </span>{" "}
                  so you can keep working while you renew.
                </p>

                <div className="space-y-1">
                  <Label className="text-xs" htmlFor="ext-company">Company name</Label>
                  <Input
                    id="ext-company"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    required
                    maxLength={200}
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs" htmlFor="ext-phone">Contact number</Label>
                  <Input
                    id="ext-phone"
                    type="tel"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    required
                    maxLength={40}
                    placeholder="Where we can reach you"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs" htmlFor="ext-email">Email address</Label>
                  <Input
                    id="ext-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    required
                    maxLength={200}
                  />
                </div>

                {error && (
                  <p className="flex items-start gap-1.5 text-xs font-medium text-destructive">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                    <span>{error}</span>
                  </p>
                )}

                <Button type="submit" disabled={submitting} className="w-full">
                  {submitting ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Submitting…
                    </>
                  ) : (
                    "Submit"
                  )}
                </Button>

                <p className="text-center text-xs text-muted-foreground">
                  This can be used once. After that your subscription has to be
                  renewed.
                </p>
              </form>
            )}
          </>
        )}

        <button
          type="button"
          onClick={onSignOut}
          className="w-full rounded-md border border-border bg-muted px-4 py-2 text-sm text-foreground transition-colors hover:bg-muted/70"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
