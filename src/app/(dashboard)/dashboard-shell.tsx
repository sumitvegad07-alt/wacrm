"use client";

import { useCallback, useEffect, useRef, useState, Suspense } from "react";
import { useRouter } from "@/lib/navigation";
import { usePathname } from "next/navigation";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { isLockedOut } from "@/lib/billing/access";
import { AppQueryProvider } from "@/components/providers/query-provider";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { useImportNotifications } from "@/hooks/use-import-notifications";
import { Button } from "@/components/ui/button";
// Ask Ozzo (support/implementation copilot) is temporarily disabled in the live
// app until it's productised + billed. The component, API route and DB corpus are
// left intact so it can be switched back on by restoring this import + the <AskOzzo/>
// mount below (and the sm:pr-40 pagination gutter in report-viewer).
// import { AskOzzo } from "@/components/ozzo/ask-ozzo";
import { BrandSplash } from "@/components/shared/brand";
import { KeyboardShortcutsProvider } from "@/components/layout/keyboard-shortcuts-provider";
import { TableFilterNavReset } from "@/components/layout/table-filter-nav-reset";
import { TableToolbarSlotProvider } from "@/components/layout/table-toolbar-slot";
import { ConfirmProvider } from "@/components/shared/confirm-provider";
import { NotificationStreamProvider } from "@/components/layout/notification-stream";
import { AlertStack } from "@/components/layout/alert-stack";
import {
  NavigationProgressBar,
  NavigationProgressProvider,
} from "@/components/layout/navigation-progress";
import { BackToGettingStarted } from "@/components/getting-started/BackToGettingStarted";
import { TourRunner } from "@/components/tour/TourRunner";
import { isRouteRestricted } from "@/lib/plans/surface-gates";
import { useSidebarCollapse } from "@/lib/sidebar-collapse";
import type { ProductLine } from "@/lib/plans/catalog";
import { occupiesSeat } from "@/lib/billing/seats";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) —
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const {
    user,
    profile,
    loading,
    account,
    hasWhatsApp,
    hasAutomations,
    hasBroadcasts,
    hasCRM,
    hasWFA,
    hasSFA,
    hasFSM,
    hasDMS,
    isModuleEnabled,
    hasCustomFeature,
    moduleSettingsLoaded,
    hasPermission,
    signOut,
  } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  // Completion notifications for background imports (Universal Import Framework).
  useImportNotifications();

  // Sidebar drawer state — only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  // Desktop: whether the main menu is put away, remembered across visits.
  const { collapsed: sidebarCollapsed, setCollapsed: setSidebarCollapsed } =
    useSidebarCollapse();

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  // Route protection: restrict direct navigation to off-plan / disabled routes.
  //
  // The rules live in @/lib/plans/surface-gates, shared with the sidebar and the
  // command palette. They used to be a hand-written list here, which is how
  // /inbox, /flows, /price-lists, /stock and four of the per-module reports ended
  // up hidden in the menu but served in full to any plan that typed the URL.
  useEffect(() => {
    // Wait for the account's real module settings. Modules that ship OFF by default
    // would otherwise look disabled for the moment before they load, redirecting the
    // user away from a page they are entitled to — which is what made /payments
    // unreachable by direct URL, bookmark or refresh while the sidebar link worked.
    if (loading || !user || !pathname || !moduleSettingsLoaded) return;

    // Keyed by ProductLine: a new line is a compile error here until it is given
    // an entitlement, so an unrecognised line can never fall through to another.
    const owns: Record<ProductLine, boolean> = {
      crm: hasCRM,
      wfa: hasWFA,
      sfa: hasSFA,
      fsm: hasFSM,
      dms: hasDMS, // granted per account via accounts.addon_lines, never by a plan code
    };

    // WhatsApp's three sub-features ride extra flags on top of the CRM line.
    const featureRestricted =
      (pathname.startsWith("/automations") && !hasAutomations) ||
      (pathname.startsWith("/flows") && !hasAutomations) ||
      (pathname.startsWith("/broadcasts") && !hasBroadcasts) ||
      ((pathname.startsWith("/whatsapp") || pathname.startsWith("/inbox")) && !hasWhatsApp);

    if (
      featureRestricted ||
      isRouteRestricted(pathname, { owns, isModuleEnabled, hasCustomFeature })
    ) {
      router.replace("/dashboard");
    }
  }, [
    loading,
    user,
    pathname,
    hasAutomations,
    hasBroadcasts,
    hasWhatsApp,
    hasCRM,
    hasWFA,
    hasSFA,
    hasFSM,
    hasDMS,
    isModuleEnabled,
    hasCustomFeature,
    moduleSettingsLoaded,
    router,
  ]);

  const provisionHandled = useRef(false);
  useEffect(() => {
    // Fire first-load provisioning for a fresh account. New signups start on a
    // 'trialing' status (7-day trial), so 'active' alone would never provision
    // them — include 'trialing' too.
    if (
      account &&
      !account.is_provisioned &&
      !provisionHandled.current &&
      (account.subscription_status === 'active' ||
        account.subscription_status === 'trialing')
    ) {
      provisionHandled.current = true;
      fetch("/api/provision-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: account.id, industry: account.industry }),
      }).then((res) => {
        // Provisioning has now seeded default territories/roles/etc. A fresh signup
        // is led straight into the guided setup (focus mode) — and because this
        // happens AFTER provisioning, the Getting Started baseline snapshot correctly
        // includes those defaults. We DON'T gate on hasWFA here: that flag can resolve
        // a render later than `account`, and reading it in this closure raced to
        // false → the user fell through to the dashboard. Instead we always route to
        // the guide, which itself bounces non-WFA plans back to /dashboard.
        if (res.ok) {
          router.replace("/getting-started/welcome");
        } else {
          router.refresh();
        }
      });
    }
  }, [account, router]);

  if (loading) {
    return <BrandSplash />;
  }

  if (!user) return null;

  // Login-surface access (Module-wise RBAC): a member whose Web Portal Access is
  // switched OFF cannot use the web app. Two sources are honored — the per-employee
  // `profiles.web_access` toggle AND the role's `web_access` permission (set in the
  // roles editor "Login Access" section; hasPermission bypasses owner/admin/{all}).
  // Owners are never blocked so an account can't lock its own owner out. A member
  // with no business role assigned is not evaluated against the role permission.
  // Enforced here (client); a server-side check is a future hardening pass.
  const isOwnerAccount = profile?.account_role === "owner";

  // A deactivated person cannot use the workspace.
  //
  // Their seat is no longer billed (src/lib/billing/seats.ts), so it must not
  // still buy them access: until this gate existed, "Inactive" in Team →
  // Employees was only a label, and someone who had left the company kept
  // working logins on web and mobile. Owners are exempt so an account can
  // never lock its own owner out.
  const profileDeactivated =
    profile != null && !isOwnerAccount && !occupiesSeat((profile as { status?: string | null }).status);

  if (profileDeactivated) {
    return (
      <div className="app-shell flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-destructive"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          </div>
          <h2 className="mb-2 text-xl font-semibold text-foreground">Account deactivated</h2>
          <p className="mb-6 text-sm text-muted-foreground">
            Your user account has been deactivated. Please contact your administrator if you believe this is a mistake.
          </p>
          <Button
            variant="outline"
            className="w-full"
            onClick={async () => { await signOut(); router.replace("/login"); }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  const hasBusinessRole = !!(profile as { employee_role_id?: string } | null)?.employee_role_id;
  const webAccessDisabled =
    profile != null &&
    !isOwnerAccount &&
    (
      (profile as { web_access?: boolean }).web_access === false ||
      (hasBusinessRole && !hasPermission("web_access"))
    );

  if (webAccessDisabled) {
    return (
      <div className="app-shell flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-red-500"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          </div>
          <h2 className="mb-2 text-xl font-semibold text-foreground">Web access disabled</h2>
          <p className="mb-6 text-sm text-muted-foreground">
            Your account does not have access to the web portal. Please use the mobile app, or ask your administrator to enable Web Portal Access for your role.
          </p>
          <button
            type="button"
            onClick={async () => { await signOut(); router.replace("/login"); }}
            className="w-full rounded-md border border-border bg-muted px-4 py-2 text-sm text-foreground transition-colors hover:bg-muted/70"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  const now = new Date();
  // THE access rule, and the only copy of it: lib/billing/access.ts. It
  // also carries the grace period — a PAYING customer (status Active) keeps
  // working for 7 days past their date, a trial gets none. header.tsx asks
  // the same function, so the two can no longer disagree about who is in.
  const isExpired = isLockedOut(account, now);

  if (isExpired) {
    return (
      <div className="app-shell flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-red-500"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          </div>
          <h2 className="mb-2 text-xl font-semibold text-foreground">Subscription Expired</h2>
          <p className="mb-2 text-sm text-muted-foreground">
            Your subscription to the CRM has expired. Please renew it or contact support to restore access to your workspace.
          </p>
          {account?.name && (
            <p className="mb-6 text-xs text-muted-foreground">
              Signed in to <span className="text-foreground font-medium">{account.name}</span>
              {user?.email ? <> as {user.email}</> : null}
            </p>
          )}
          {/* Without this, an expired account is a dead end: the sidebar and
              header never render, so there is no sign-out anywhere on the
              screen and no way to switch to another account. A user with a
              second, perfectly valid workspace is locked out of it entirely and
              the only escape is clearing cookies by hand. */}
          <button
            type="button"
            onClick={async () => {
              await signOut();
              router.replace("/login");
            }}
            className="w-full rounded-md border border-border bg-muted px-4 py-2 text-sm text-foreground transition-colors hover:bg-muted/70"
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  // Days left in a trial, computed from the real expiry date. Trials are just a
  // normal plan with subscription_expires_at set, so there is no "Pro trial" —
  // the banner is plan-agnostic.
  const trialEndsAt = account?.subscription_expires_at
    ? new Date(account.subscription_expires_at)
    : null;
  const trialDaysLeft = trialEndsAt
    ? Math.max(0, Math.ceil((trialEndsAt.getTime() - Date.now()) / 86_400_000))
    : null;

  // Focus mode: the fresh-signup guided setup runs without the main menu, so the
  // customer isn't distracted by the whole app while being taught step by step.
  // Detected by path (usePathname is prerender-safe; useSearchParams is not).
  if (pathname === "/getting-started/welcome") {
    return (
      <KeyboardShortcutsProvider>
        <div className="app-shell app-main safe-bottom bg-background">
          <PresenceHeartbeat />
          <TourRunner />
          {children}
        </div>
      </KeyboardShortcutsProvider>
    );
  }

  return (
    <KeyboardShortcutsProvider>
    {/* `relative` so an absolutely-positioned descendant is contained by the
        shell and clipped by its overflow — without it the `sr-only` label
        inside a Switch anchors to the viewport at its scrolled-out position and
        drags the document's scroll height past the screen, which is what gave
        Settings a phantom 118px page scroll on top of its own one. */}
    <div className="app-shell relative flex flex-col bg-background lg:flex-row">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless — renders nothing. */}
      <PresenceHeartbeat />
      <TourRunner />
      <Sidebar
        open={sidebarOpen}
        onClose={closeSidebar}
        onCollapse={() => setSidebarCollapsed(true)}
      />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header
          onOpenSidebar={() => setSidebarOpen(true)}
          sidebarCollapsed={sidebarCollapsed}
          onExpandSidebar={() => setSidebarCollapsed(false)}
        />
        {/* Page gutters live HERE and nowhere else on desktop: PageLayout used
            to add its own px-4/sm:px-6 on top of this, so every data page was
            indented twice (40px a side at lg). Written as separate axis
            utilities rather than the `p-*` shorthand so a wider breakpoint can
            actually override a narrower one. */}
        <main className="app-main safe-bottom flex-1 px-3 py-3 pb-6 sm:px-4 sm:pb-6 lg:px-4 lg:py-2.5 lg:pb-2.5">
          {/* Only nudge in the final 15 days of the trial — not for the whole
              trial window. `trialDaysLeft === null` means no expiry date is set,
              so we still show the generic "trial is active" message then. */}
          {account?.subscription_status === 'trialing' &&
            (trialDaysLeft === null || trialDaysLeft <= 15) && (
            <div className="mb-3 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-foreground flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in slide-in-from-top-2">
              <div>
                <span className="font-bold text-destructive">
                  {trialDaysLeft === null
                    ? "Your trial is active."
                    : trialDaysLeft === 0
                      ? "Your trial ends today."
                      : `Your trial ends in ${trialDaysLeft} day${trialDaysLeft === 1 ? "" : "s"}.`}
                </span>
                <span className="ml-0 sm:ml-2 mt-1 sm:mt-0 block sm:inline">Contact us to move to a paid plan and keep your features.</span>
              </div>
              <Button size="sm" variant="destructive" className="shrink-0" onClick={() => router.push('/settings?tab=overview')}>
                View my plan
              </Button>
            </div>
          )}
          {/* Return chip for Getting Started deep-links — self-hides unless
              ?from=getting-started is present, so it covers every target page. */}
          <Suspense fallback={null}>
            <BackToGettingStarted />
          </Suspense>
          {children}
        </main>
      </div>
      {/* ASK OZZO — temporarily disabled (see import note above). Restore <AskOzzo/> here to re-enable. */}
    </div>
    </KeyboardShortcutsProvider>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AppQueryProvider>
      <AuthProvider>
        {/* Outermost of the lot, because EVERY navigation in the app reports into
            it — including the ones that happen while DashboardShellInner is in one
            of its early-return states. It is what makes a click on any control
            visibly do something before the next page has arrived; see
            components/layout/navigation-progress.tsx. */}
        <NavigationProgressProvider>
        <NavigationProgressBar />
        {/* Out here rather than inside DashboardShellInner: that component
            early-returns for its loading and error states, which would unmount
            the watcher and lose the pathname it is comparing against. */}
        <TableFilterNavReset />
        {/* Out here for the same reason: DashboardShellInner early-returns for
            its loading, error and getting-started branches, so a provider
            mounted inside would be torn down and remounted as the page
            settles — and the table's portal target with it. */}
        <TableToolbarSlotProvider>
          {/* Lets any screen `await confirm(...)` the shared dialog as cheaply
              as the browser's confirm(). Out here for the same reason as the
              slot provider: DashboardShellInner early-returns for its loading,
              error and getting-started branches, so a provider mounted inside
              would be torn down and remounted as the page settles. */}
          <ConfirmProvider>
            {/* One Realtime subscription on `notifications`, shared by the bell
                and the alert stack. Out here with the other providers because
                DashboardShellInner early-returns for its loading and error
                states, which would tear the subscription down and lose every
                alert that arrived while the page settled. */}
            <NotificationStreamProvider>
              <DashboardShellInner>{children}</DashboardShellInner>
              {/* Fixed-position, so where it sits in the tree is irrelevant to
                  the layout — but it must be inside the provider. */}
              <AlertStack />
            </NotificationStreamProvider>
          </ConfirmProvider>
        </TableToolbarSlotProvider>
        </NavigationProgressProvider>
      </AuthProvider>
    </AppQueryProvider>
  );
}
