"use client";

import { useEffect } from "react";
import { useRouter } from "@/lib/navigation";
import { usePathname } from "next/navigation";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { Link } from "@/components/ui/link";
import {
  Settings,
  LogOut,
  Users,
  LayoutDashboard,
  Building2,
  CreditCard,
  Megaphone,
  UserCircle2,
  Database,
  ScrollText,
  Activity,
  ArchiveRestore,
  Eye,
  Waypoints,
  Wrench,
  Mail,
  FileText,
  BarChart3,
  Calculator,
  Trash2,
  Radar,
  Send,
  Receipt,
  CalendarClock,
  Sparkles,
} from "lucide-react";
import { isFounderEmail } from "@/lib/auth/founder";

const NAV_ITEMS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/health", label: "Tenant Health", icon: Activity },
  { href: "/admin/companies", label: "Companies", icon: Building2 },
  { href: "/admin/billing", label: "Billing & Plans", icon: CreditCard },
  // The per-client feature register: which company was given what one-off.
  { href: "/admin/custom-features", label: "Custom Features", icon: Wrench },
  { href: "/admin/ai-bundle", label: "AI Bundle", icon: Sparkles },
  { href: "/admin/users", label: "All Users", icon: Users },
  { href: "/admin/data", label: "Data Browser", icon: Database },
  { href: "/admin/view-as", label: "View As", icon: Eye },
  { href: "/admin/announcements", label: "Announcements", icon: Megaphone },
  { href: "/admin/sync", label: "Sync & Errors", icon: Waypoints },
  { href: "/admin/audit", label: "Audit Log", icon: ScrollText },
  { href: "/admin/digest", label: "Ops Digest", icon: Mail },
  { href: "/admin/recovery", label: "Recovery Center", icon: ArchiveRestore },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];

// OZZO's own sales proposals: platform-owner business data, not tenant
// operations, so the link is hidden from every other superadmin. The pages and
// the API 404 non-founders regardless — this only keeps the link out of sight.
const FOUNDER_NAV_ITEMS = [
  { href: "/admin/calculator", label: "Price Calculator", icon: Calculator },
  { href: "/admin/invoices", label: "Invoices", icon: Receipt },
  { href: "/admin/renewals", label: "Renewals", icon: CalendarClock },
  { href: "/admin/retention", label: "Data Retention", icon: Trash2 },
  { href: "/admin/proposals", label: "Sales Proposals", icon: FileText },
  { href: "/admin/forecast", label: "Business Forecast", icon: BarChart3 },
  { href: "/admin/revenue/discover", label: "Lead Discovery", icon: Radar },
  { href: "/admin/revenue/outreach", label: "WhatsApp Sender", icon: Send },
];

function SuperAdminShellInner({ children }: { children: React.ReactNode }) {
  const { user, profile, loading, profileLoading, isSuperadmin, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !profileLoading) {
      if (!user) {
        router.replace("/login?redirect=/admin");
      } else if (!isSuperadmin) {
        router.replace("/dashboard");
      }
    }
  }, [user, loading, profileLoading, isSuperadmin, router]);

  if (loading || profileLoading) {
    return (
      <div className="app-shell flex items-center justify-center bg-background">
        <div className="text-center space-y-2">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-muted-foreground">Verifying Super Admin Access…</p>
        </div>
      </div>
    );
  }

  if (!user || !isSuperadmin) {
    return null;
  }

  return (
    <div className="app-shell flex flex-col bg-background lg:flex-row">
      {/* Super Admin Sidebar */}
      <div className="w-full border-b border-border bg-card flex flex-col shrink-0 lg:w-60 lg:border-b-0 lg:border-r">
        {/* Header */}
        <div className="p-4 border-b border-border">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-md bg-primary flex items-center justify-center">
              <LayoutDashboard className="h-4 w-4 text-primary-foreground" />
            </div>
            <div>
              <p className="text-sm font-bold text-foreground leading-tight">Super Admin</p>
              <p className="text-xs text-muted-foreground leading-tight">OZZO Platform</p>
            </div>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
          {[
            ...NAV_ITEMS,
            ...(isFounderEmail(user?.email) ? FOUNDER_NAV_ITEMS : []),
          ].map(({ href, label, icon: Icon }) => {
            const isActive =
              href === "/admin"
                ? pathname === "/admin"
                : pathname?.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors ${
                  isActive
                    ? "bg-primary/10 text-primary font-medium"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </Link>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-border space-y-1">
          <div className="flex items-center gap-2 px-3 py-2">
            <div className="w-7 h-7 rounded-full bg-primary/20 flex items-center justify-center text-primary text-xs font-bold uppercase">
              {(profile?.full_name || user?.email || "S")[0]}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground truncate">
                {profile?.full_name || "Superadmin"}
              </p>
              <p className="text-xs text-muted-foreground truncate">
                {user?.email}
              </p>
            </div>
          </div>
          <button
            onClick={signOut}
            className="flex items-center gap-3 px-3 py-2 w-full text-left rounded-md hover:bg-red-500/10 text-red-500 text-sm transition-colors"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main className="app-main safe-bottom flex-1 p-4 sm:p-6">
        {children}
      </main>
    </div>
  );
}

export default function SuperAdminShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <SuperAdminShellInner>{children}</SuperAdminShellInner>
    </AuthProvider>
  );
}
