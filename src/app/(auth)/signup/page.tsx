"use client";

import { Suspense, useState } from "react";
import { Link } from "@/components/ui/link";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Check, MessageSquare, UsersRound } from "lucide-react";
import { parsePlanParam, PLAN_LABEL, planHighlights } from "@/lib/plans/catalog";

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupPageInner />
    </Suspense>
  );
}

function SignupPageInner() {
  const searchParams = useSearchParams();
  const inviteToken = searchParams.get("invite");

  // Plan the signup link is selling (?plan=CRM|WFA|CRM_WFA|SFA|CRM_SFA).
  // "CRM+WFA" and the like are understood too — see parsePlanParam. Anything
  // unknown falls back to null, and the DB trigger then defaults the account to CRM. This is the only thing that decides which
  // product lines the new account unlocks. Ignored on invite signups — an
  // invitee joins an existing account and inherits that account's plan.
  const plan = inviteToken ? null : parsePlanParam(searchParams.get("plan"));

  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [salesUsers, setSalesUsers] = useState<string>("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const supabase = createClient();

  // ============================================================
  // Create the account, then walk straight in. No confirmation mail, no
  // "check your email" screen, no link to click — the user who just filled
  // this form is signed in by the time it finishes.
  //
  // The account is created by `/api/auth/signup` rather than by
  // `supabase.auth.signUp()` here, because signUp obeys the project's
  // "Confirm email" switch: with it on, the browser got back a user with no
  // session and the new customer was locked out until they found the mail.
  // The route uses the admin API with `email_confirm: true`, so the address is
  // confirmed at birth and the password below is enough to sign in.
  // ============================================================
  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }

    setLoading(true);

    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        full_name: fullName,
        company_name: companyName,
        sales_users: salesUsers || null,
        phone,
        // Read by the handle_new_user trigger, which sets the account's
        // subscription_plan + default module_settings. Omitted → CRM.
        ...(plan ? { plan } : {}),
      }),
    });

    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      setError(payload?.error ?? "Could not create the account. Please try again.");
      setLoading(false);
      return;
    }

    // The address is already confirmed, so this cannot fail for that reason.
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      // The account exists either way — send them to sign in rather than
      // leaving them on a form that would now say "already registered".
      setError(
        `Your account is ready, but signing in failed: ${signInError.message}. Please sign in.`,
      );
      setLoading(false);
      return;
    }

    // A full page load, not router.push: the browser has to send the auth
    // cookie that was just set with the next request, or middleware bounces it
    // back here and the button sticks on "Creating account...".
    //
    // "/" is the public marketing landing page — the dashboard shell is what
    // fires first-load provisioning (territory seed, default roles), so a new
    // account must land on /dashboard.
    window.location.href = inviteToken
      ? `/join/${encodeURIComponent(inviteToken)}`
      : "/dashboard";
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            {inviteToken ? (
              <UsersRound className="h-6 w-6 text-primary" />
            ) : (
              <MessageSquare className="h-6 w-6 text-primary" />
            )}
          </div>
          <CardTitle className="text-xl text-foreground">
            {inviteToken ? "Create account & join" : "Create account"}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {inviteToken
              ? "Create your account and we'll take you to the invitation."
              : plan
                ? `Get started on the ${PLAN_LABEL[plan]} plan`
                : "Get started with OZZO"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {plan && (
            <ul
              aria-label={`Included in ${PLAN_LABEL[plan]}`}
              className="mb-5 flex flex-col gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-foreground"
            >
              {planHighlights(plan).map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                  {line}
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={handleSignup} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName" className="text-muted-foreground">
                Your Name
              </Label>
              <Input
                id="fullName"
                type="text"
                placeholder="John Doe"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="companyName" className="text-muted-foreground">
                Company name
              </Label>
              <Input
                id="companyName"
                type="text"
                placeholder="Acme Corp"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="salesUsers" className="text-muted-foreground">
                No. of sales user
              </Label>
              <Input
                id="salesUsers"
                type="number"
                min="1"
                placeholder="e.g. 5"
                value={salesUsers}
                onChange={(e) => setSalesUsers(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-muted-foreground">
                Email
              </Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>
            
            <div className="flex flex-col gap-2">
              <Label htmlFor="phone" className="text-muted-foreground">
                Contact number
              </Label>
              <Input
                id="phone"
                type="tel"
                placeholder="+1 (555) 000-0000"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-muted-foreground">
                Password
              </Label>
              <Input
                id="password"
                type="password"
                placeholder="At least 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="mt-2 h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {loading ? "Creating account..." : "Create account"}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link
              href={
                inviteToken
                  ? `/login?invite=${encodeURIComponent(inviteToken)}`
                  : "/login"
              }
              className="text-primary hover:text-primary/80"
            >
              Sign in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
