"use client";

import { Link } from "@/components/ui/link";
import { useRouter } from "@/lib/navigation";
import { usePathname } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { graceState, isLockedOut } from "@/lib/billing/access";
import { LogOut, Menu, ArrowLeft, KeyRound, Keyboard, Search, PanelLeftOpen } from "lucide-react";
import { useAppShortcuts } from "@/components/layout/keyboard-shortcuts-provider";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { NotificationBell } from "@/components/layout/notification-bell";

const pageTitles: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/inbox": "Inbox",
  "/contacts": "Customers",
  "/deals": "Deals",
  "/pipelines": "Pipelines",
  "/tasks": "Tasks",
  "/broadcasts": "Broadcasts",
  "/automations": "Automations",
  "/settings": "Settings",
  "/quotations": "Quotations",
  "/leads": "Leads",
  "/expenses": "Expenses",
  "/products": "Products",
  "/orders": "Orders",
  "/dispatches": "Dispatches",
  "/pending-dispatch": "Pending Dispatch",
  "/stock": "Stock",
  "/reports/stock": "Stock Report",
  "/location-tracking": "Location Tracking",
  "/location-tracking/visits": "Visit Management",
  "/location-tracking/leaves": "Leaves",
  "/field-staff": "Field Staff",
  "/follow-ups": "Follow-ups",
  "/whatsapp": "WhatsApp",
  "/routes": "Routes",
  "/routes/planner": "Route Planner",
  "/routes/approvals": "Route Approvals",
  "/team/employees": "Employees",
  "/team/attendance": "Attendance",
  "/territories": "Territories",
  "/catalog": "Catalog",
  "/reports": "Reports",
  "/activities": "Activity Report",
  "/approval-queue": "Approval Queue",
  "/monthly-planner": "Monthly Planner",
  "/service/assets": "Assets",
};

function getPageTitle(pathname: string | null | undefined): string {
  if (!pathname) return "Dashboard";
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(`${path}/`) || pathname === path,
  );
  if (match) return match[1];

  const segment = pathname.split("/").filter(Boolean)[0];
  if (!segment) return "Dashboard";
  return segment
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

interface HeaderProps {
  /** Wired to the shell's drawer state. Used only on mobile — the
   *  hamburger button is hidden on lg+. */
  onOpenSidebar?: () => void;
  /** Desktop only: true while the main menu is put away. */
  sidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
}

export function Header({ onOpenSidebar, sidebarCollapsed = false, onExpandSidebar }: HeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { profile, signOut, account } = useAuth();
  const { openHelp, openPalette } = useAppShortcuts();
  const title = getPageTitle(pathname);

  const now = new Date();
  const expiryDate = account?.subscription_expires_at ? new Date(account.subscription_expires_at) : null;
  // One shared rule, in lib/billing/access.ts. This used to be the same
  // expression written out again here and in dashboard-shell.tsx; the day the
  // two drifted, a tenant would get a working header around a locked screen.
  const isExpired = isLockedOut(account, now);
  const grace = account ? graceState(account, now) : null;
  const daysUntilExpiry = expiryDate ? Math.ceil((expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)) : null;
  // Only warn in the final stretch before expiry — within 15 days, never earlier.
  const showExpiryWarning = !isExpired && daysUntilExpiry !== null && daysUntilExpiry <= 15 && daysUntilExpiry >= 0;
  // Past the date but still working, because this is a paying customer inside
  // their grace. Without this they would see NO warning at all during the one
  // week when they most need to be told — the old banner stopped at the date,
  // since back then the date was also the lockout.
  const showGraceWarning = !isExpired && !!grace?.inGrace;

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="safe-top sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4 lg:static lg:h-11 lg:gap-2 lg:px-4">
      <div className="flex min-w-0 items-center gap-2">
        {/* Hamburger — mobile only. 44×44 hit target per Apple HIG. */}
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Open menu"
          className="flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        {/* Desktop: the way back to a menu that has been put away. It only
            exists while the menu is away, so the header gains nothing in the
            normal case. */}
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={onExpandSidebar}
            aria-label="Show menu"
            title="Show menu"
            className="hidden h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:flex"
          >
            <PanelLeftOpen className="size-4" />
          </button>
        )}
        {/* Go back icon on every single page */}
        <button
          type="button"
          data-shortcut="back"
          onClick={() => router.back()}
          aria-label="Go back"
          className="flex h-11 w-11 md:h-8 md:w-8 lg:h-7 lg:w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title="Go back"
        >
          <ArrowLeft className="size-4" />
        </button>
        <h1 className="truncate text-base font-semibold text-foreground sm:text-lg lg:text-base">
          {title}
        </h1>
      </div>

      {showExpiryWarning && (
        <div className="hidden flex-1 items-center justify-center px-4 md:flex">
          <div className="rounded-full border border-destructive/30 bg-destructive/15 px-3 py-1 text-xs font-semibold text-destructive dark:text-red-400">
            Your subscription is expiring on {expiryDate?.toLocaleDateString('en-GB').replace(/\//g, '-')}. Reach us today !!!
          </div>
        </div>
      )}

      {showGraceWarning && (
        <div className="hidden flex-1 items-center justify-center px-4 md:flex">
          <div className="rounded-full border border-destructive/40 bg-destructive/20 px-3 py-1 text-xs font-semibold text-destructive dark:text-red-400">
            Your subscription has expired. You have {grace?.daysLeft} {grace?.daysLeft === 1 ? "day" : "days"} left to renew before access stops.
          </div>
        </div>
      )}

      <div className="flex items-center gap-1 sm:gap-2">
        {/* In-app navigator (Alt+F) — jump to a screen, setting or right.
            Ctrl+F is left to the browser's native find-in-page. */}
        <button
          type="button"
          onClick={openPalette}
          aria-label="Search the app"
          className="hidden h-7 w-48 items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted lg:flex xl:w-64"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="truncate">Search…</span>
          <kbd className="ml-auto shrink-0 rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium">
            Alt F
          </kbd>
        </button>
        {/* Compact search trigger on small screens. */}
        <button
          type="button"
          onClick={openPalette}
          aria-label="Search the app"
          className="flex h-11 w-11 md:h-8 md:w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
        >
          <Search className="size-4" />
        </button>

        <NotificationBell />

        <ModeToggle />

        <DropdownMenu>
        <DropdownMenuTrigger
          className="flex items-center gap-2 rounded-md px-1 py-1 transition-colors hover:bg-muted/70 focus:bg-muted/70 focus:outline-none data-popup-open:bg-muted/70 sm:gap-2 sm:pl-1 sm:pr-2.5"
          aria-label="Open account menu"
        >
          <Avatar className="size-8 lg:size-7">
            {profile?.avatar_url ? (
              <AvatarImage
                src={profile.avatar_url}
                alt={profile.full_name ?? "Avatar"}
              />
            ) : null}
            <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
              {initial}
            </AvatarFallback>
          </Avatar>
          <span className="hidden text-sm font-medium text-foreground sm:inline">
            {profile?.full_name ?? "User"}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={6}
          className="min-w-56 bg-popover text-popover-foreground ring-border"
        >
          <div className="px-2 py-1.5">
            <p className="truncate text-sm font-medium text-foreground">
              {profile?.full_name ?? "User"}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {profile?.email ?? ""}
            </p>
          </div>
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem
            render={
              <Link
                href="/settings?tab=password"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <KeyRound className="size-4" />
            Change password
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={openHelp}
            className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
          >
            <Keyboard className="size-4" />
            Keyboard shortcuts
          </DropdownMenuItem>
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem
            onClick={signOut}
            className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
          >
            <LogOut className="size-4" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
