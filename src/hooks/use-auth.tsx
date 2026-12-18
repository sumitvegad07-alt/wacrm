"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { createClient } from "@/lib/supabase/client";
import type { User } from "@supabase/supabase-js";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import {
  canEditSettings as canEditSettingsFor,
  canManageMembers as canManageMembersFor,
  canSendMessages as canSendMessagesFor,
  isAccountRole,
  type AccountRole,
} from "@/lib/auth/roles";
import { type RolePermissions, hasPermission, getDataScope } from "@/lib/auth/rbac";
import { selectAccountRow } from "@/lib/auth/account-select";
import { accountLines, clampModuleSettings } from "@/lib/plans/catalog";
import {
  accountHasCustomFeature,
  normalizeCustomFeatures,
} from "@/lib/plans/custom-features";

interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  role: string | null;
  /**
   * Opted-in beta feature keys for this account. No current feature
   * reads this — Flows was the last user and went to soft-GA in PR
   * #134 — but the column survives for future beta gates.
   */
  beta_features: string[];
  account_id: string | null;
  account_role: AccountRole | null; // System Role
  is_superadmin: boolean;
  // Business Role / Employee Fields
  employee_code?: string;
  mobile?: string;
  department?: string;
  designation?: string;
  branch?: string;
  status?: string;
  web_access?: boolean;
  mobile_access?: boolean;
  employee_role_id?: string | null;
  employee_role?: {
    id: string;
    name: string;
    permissions: RolePermissions;
  } | null;
}

interface AccountSummary {
  id: string;
  customer_id?: string | null;
  name: string;
  /** Default deal currency (ISO-4217). NOT NULL DEFAULT 'USD' in the
   *  DB (migration 021); narrowed to DEFAULT_CURRENCY when absent. */
  default_currency: string;
  subscription_status: 'active' | 'expired' | 'deactivated' | 'trialing';
  subscription_plan: string;
  /** Add-on product lines granted to this account (accounts.addon_lines).
   *  Absent until the column exists and the select list reads it. */
  addon_lines?: string[] | null;
  /** accounts.portal_seats_limit: how many customers may hold a DMS login. */
  portal_seats_limit?: number | null;
  /** accounts.custom_features: per-client switches OZZO granted this account
   *  (see @/lib/plans/custom-features). Absent until the column exists. */
  custom_features?: string[] | null;
  industry: string;
  is_provisioned: boolean;
  subscription_expires_at: string | null;
  /** The account-wide `settings` JSONB. Read on the same row as module_settings
   *  (no extra round-trip) because the chrome needs one flag out of it: whether
   *  attendance geo-fencing is on, which decides whether the Attendance
   *  Locations master is offered in the nav at all. */
  settings: Record<string, unknown> | null;
}

/** Mirrors MODULE_KEYS in @/lib/plans/catalog and the CONFIGURABLE_MODULES list
 *  in /api/account/module-settings. All three have to carry the same keys: the
 *  API clamps over MODULE_KEYS, so a key missing from one of the others is a
 *  module that can never read as enabled. */
export interface ModuleSettings {
  whatsapp: boolean;
  quotation: boolean;
  expense: boolean;
  dispatch: boolean;
  pending_dispatch: boolean;
  territory: boolean;
  reporting_hierarchy: boolean;
  route: boolean;
  payment: boolean;
  scheme: boolean;
  stock: boolean;
  service: boolean;
  multi_shift: boolean;
  target: boolean;
}

const DEFAULT_MODULE_SETTINGS: ModuleSettings = {
  whatsapp: true,
  quotation: true,
  expense: true,
  dispatch: true,
  pending_dispatch: true,
  territory: true,
  // Reporting Hierarchy ships OFF by default (founder decision).
  reporting_hierarchy: false,
  // Route Management ships OFF by default (route is optional; free-visit mode intact).
  route: false,
  // Payment module defaults OFF
  payment: false,
  // Scheme Management ships OFF: enabled per-account from Catalogue Settings.
  scheme: false,
  // Stock Management ships OFF: enabled per-account from Catalogue Settings.
  stock: false,
  // Service (FSM) ships OFF - the FSM line is still being built out.
  service: false,
  // Multiple Shifts ships OFF: one company-wide shift stays the default, which
  // is what lets this deploy without re-judging anybody's attendance history.
  multi_shift: false,
  // Targets ship OFF: no half-empty Target vs Achievement card on a rep's home
  // screen for an account that has not set any.
  target: false,
};

function normalizeModuleSettings(raw: unknown): ModuleSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_MODULE_SETTINGS };
  }
  const src = raw as Record<string, unknown>;
  return {
    whatsapp: typeof src.whatsapp === 'boolean' ? src.whatsapp : true,
    quotation: typeof src.quotation === 'boolean' ? src.quotation : true,
    expense: typeof src.expense === 'boolean' ? src.expense : true,
    dispatch: typeof src.dispatch === 'boolean' ? src.dispatch : true,
    pending_dispatch: typeof src.pending_dispatch === 'boolean' ? src.pending_dispatch : true,
    territory: typeof src.territory === 'boolean' ? src.territory : true,
    // defaults OFF when the key is absent (unlike the others)
    reporting_hierarchy: typeof src.reporting_hierarchy === 'boolean' ? src.reporting_hierarchy : false,
    // Route Management also defaults OFF when absent.
    route: typeof src.route === 'boolean' ? src.route : false,
    payment: typeof src.payment === 'boolean' ? src.payment : false,
    // Scheme Management defaults OFF when absent.
    scheme: typeof src.scheme === 'boolean' ? src.scheme : false,
    // Stock Management defaults OFF when absent.
    stock: typeof src.stock === 'boolean' ? src.stock : false,
    // Service (FSM) defaults OFF when absent.
    service: typeof src.service === 'boolean' ? src.service : false,
    // Multiple Shifts defaults OFF when absent, which is every existing
    // account: that absence is exactly what keeps their attendance unchanged.
    multi_shift: typeof src.multi_shift === 'boolean' ? src.multi_shift : false,
    target: typeof src.target === 'boolean' ? src.target : false,
  };
}

interface AuthContextValue {
  user: User | null;
  profile: Profile | null;
  /**
   * Session-level loading. Flips to false as soon as we know whether
   * a user is signed in, *without* waiting for the profile row. Use
   * this for chrome (sidebar / header) that can render with just the
   * user object.
   */
  loading: boolean;
  /**
   * Profile-row loading. Stays true until `fetchProfile` settles
   * (success, missing row, or error). Code that branches on
   * `profile.beta_features` MUST gate on this — otherwise it sees the
   * `{ loading: false, profile: null }` window during initial load
   * and may take the "not opted in" branch incorrectly.
   */
  profileLoading: boolean;
  signOut: () => Promise<void>;
  /** Re-fetch the current user's profile row — call after a save from
   *  the settings form so header/sidebar reflect the change without a
   *  full page reload. */
  refreshProfile: () => Promise<void>;

  // ----------------------------------------------------------
  // Account-scoped context (added by the account-sharing series)
  //
  // All of these are nullable until `profileLoading` is false.
  // After the profile resolves they're guaranteed to be set,
  // because migration 017 made `account_id` / `account_role`
  // NOT NULL on `profiles`.
  // ----------------------------------------------------------

  /** Account id the current user belongs to. Null while loading. */
  accountId: string | null;
  /** Role within that account. Null while loading. */
  accountRole: AccountRole | null;
  /** Lightweight account meta — id + name + default_currency. Null while loading. */
  account: AccountSummary | null;
  /** Account default deal currency. Falls back to DEFAULT_CURRENCY
   *  while loading or when no account is resolved, so callers can use
   *  it unconditionally. */
  defaultCurrency: string;
  /** True if `accountRole === 'owner'`. */
  isOwner: boolean;
  /** True if `accountRole === 'admin'` (does NOT include owner — use canManageMembers for "admin or above"). */
  isAdmin: boolean;
  /** True if `accountRole === 'agent'`. */
  isAgent: boolean;
  /** True if `accountRole === 'viewer'`. */
  isViewer: boolean;
  /** True if the caller can manage members (admin+). */
  canManageMembers: boolean;
  /** True if the caller can edit account-wide settings (admin+). */
  canEditSettings: boolean;
  /** True if the caller can send messages and edit operational data (agent+). */
  canSendMessages: boolean;
  isSuperadmin: boolean;
  hasWhatsApp: boolean;
  hasAutomations: boolean;
  hasBroadcasts: boolean;
  hasAdvancedAI: boolean;
  hasLocationTracking: boolean;
  /**
   * Product-line entitlements derived from the account's subscription_plan
   * (see @/lib/plans/catalog). CRM unlocks Leads/Deals/WhatsApp/Quotation;
   * WFA unlocks field tracking, visits, expense, beat, territory; SFA unlocks
   * orders, payments, financials, distribution. Legacy plans read all-true.
   */
  hasCRM: boolean;
  hasWFA: boolean;
  hasSFA: boolean;
  /** FSM (field service) line. Legacy plans read false — see planLines(). */
  hasFSM: boolean;
  /** True when the account holds the DMS add-on line (accounts.addon_lines). */
  hasDMS: boolean;

  /**
   * Per-client switches granted to this account (accounts.custom_features),
   * already cleaned against the catalogue in @/lib/plans/custom-features.
   * Normally read through `hasCustomFeature`; the array itself is here for the
   * rare screen that has to list them.
   */
  customFeatures: string[];
  /**
   * True only when OZZO granted this account that exact per-client switch.
   * False while the profile is still loading and false for every other tenant,
   * so a one-client screen or rule stays invisible by default. A tenant admin
   * cannot turn one of these on from their own Settings — there is no control
   * for it anywhere in the product.
   */
  hasCustomFeature: (key: string) => boolean;

  /** Admin-configurable module toggles. All true while loading. */
  moduleSettings: ModuleSettings;
  /** Returns true if the given module key is enabled for this account. */
  isModuleEnabled: (key: keyof ModuleSettings) => boolean;
  /** False until the account's real module settings have been read. Route guards
   *  must wait for this, or they will act on the all-defaults snapshot. */
  moduleSettingsLoaded: boolean;
  /** Re-fetches module settings (call after admin saves changes). */
  refreshModuleSettings: () => Promise<void>;

  // RBAC Evaluators
  permissions: RolePermissions | null;
  hasPermission: (key: string) => boolean;
  getDataScope: (module: string) => string;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * AuthProvider — wrap this around the dashboard layout.
 * Makes ONE getSession() call for the whole tree instead of one per
 * component, avoiding internal lock contention in the Supabase client.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [moduleSettings, setModuleSettings] = useState<ModuleSettings>({ ...DEFAULT_MODULE_SETTINGS });
  // Route guards must not act on the defaults. Several modules (payment, route,
  // reporting_hierarchy) default to OFF, so a guard that runs before the real settings
  // arrive will bounce a user off a perfectly valid page on any cold load or refresh.
  const [moduleSettingsLoaded, setModuleSettingsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  // Tracked separately from `loading`. The session settles fast (one
  // local cookie read); the profile fetch crosses the network and
  // settles later. Callers that gate on `profile.*` need to know which
  // window they're in — see the type doc above.
  const [profileLoading, setProfileLoading] = useState(true);

  /**
   * Which user id the profile+account rows have already been loaded for.
   *
   * supabase-js always emits `INITIAL_SESSION` the moment you subscribe, and
   * then `TOKEN_REFRESHED` / `SIGNED_IN` for the SAME user whenever the access
   * token rotates or the tab regains focus. Every one of those used to re-run
   * the full profile + account fetch and push brand-new object identities into
   * this root context, so the entire app re-rendered and every data effect
   * keyed on `profile`/`account` re-ran. That showed up as two to three
   * identical `/rest/v1/profiles` and `/rest/v1/accounts` requests on every
   * page load and as clicks that felt dead mid-session.
   *
   * A ref, not state: it must be readable by the listener without re-creating
   * the subscription, and changing it must not itself cause a render.
   */
  const loadedForUserId = useRef<string | null>(null);

  // Shared across init, auth-state-change listener, and the exposed
  // refreshProfile() callback. Reads the current session's user id and
  // pulls the matching profile row along with its account summary.
  const fetchProfile = useCallback(async (userId: string) => {
    const supabase = createClient();
    loadedForUserId.current = userId;
    setProfileLoading(true);
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select(
          "id, full_name, email, avatar_url, role, beta_features, account_id, account_role, is_superadmin, employee_code, mobile, department, designation, branch, status, web_access, mobile_access, employee_role_id, employee_roles(id, name, permissions)",
        )
        .eq("user_id", userId)
        .maybeSingle();

      if (error) {
        console.error("[AuthProvider] fetchProfile error:", {
          message: error.message,
          details: error.details,
          hint: error.hint,
          code: error.code,
        });
        return;
      }

      if (data) {
        // Load the account with a plain lookup by id instead of an
        // embedded FK join. The embed (`account:accounts!inner(...)`)
        // forces PostgREST to resolve the profiles.account_id →
        // accounts.id relationship from its schema cache; a stale cache
        // (common right after a migration adds the FK) makes it fail
        // hard with PGRST200 and blanks the whole profile — the user
        // then loses account context everywhere (issue #294). A point
        // lookup by id needs no relationship inference, so the profile
        // (with account_id / account_role) still resolves even if the
        // account name lookup itself can't.
        let accountRow: AccountSummary | null = null;
        if (data.account_id) {
          // DMS columns (addon_lines, portal_seats_limit) are tolerated as
          // missing: selectAccountRow retries once without them on 42703.
          const { data: account, error: accountErr } = await selectAccountRow((cols) =>
            supabase.from("accounts").select(cols).eq("id", data.account_id).maybeSingle(),
          );
          if (accountErr) {
            console.error("[AuthProvider] fetchAccount error:", {
              message: accountErr.message,
              details: accountErr.details,
              hint: accountErr.hint,
              code: accountErr.code,
            });
          } else if (account) {
            accountRow = {
              id: account.id,
              customer_id: (account as any).customer_id ?? null,
              name: account.name,
              default_currency: account.default_currency ?? DEFAULT_CURRENCY,
              subscription_status: account.subscription_status ?? 'active',
              subscription_plan: account.subscription_plan ?? 'Basic',
              addon_lines: (account as { addon_lines?: string[] | null }).addon_lines ?? [],
              portal_seats_limit:
                (account as { portal_seats_limit?: number | null }).portal_seats_limit ?? 0,
              // Cleaned against the catalogue here, once, so no screen ever
              // compares against a key this build does not know.
              custom_features: normalizeCustomFeatures(
                (account as { custom_features?: unknown }).custom_features,
              ),
              industry: account.industry ?? 'Other',
              is_provisioned: account.is_provisioned ?? false,
              subscription_expires_at: (account as any).subscription_expires_at ?? null,
              settings:
                (account as { settings?: Record<string, unknown> | null }).settings ?? null,
            };

            // module_settings came back on the same accounts row above, so no
            // second round-trip is needed. Clamp to the plan so a stale
            // off-plan `true` (e.g. left in the JSONB after a downgrade) can
            // never light a module up client-side.
            setModuleSettings(
              clampModuleSettings(
                account.subscription_plan,
                normalizeModuleSettings((account as any).module_settings),
              ) as ModuleSettings,
            );
            setModuleSettingsLoaded(true);
          }
        }

        // Narrow the DB enum into our AccountRole union. The DB
        // constraint should make this unconditional, but a future
        // migration that broadens the enum without updating TS would
        // otherwise crash here — fall back to null and let UI gates
        // treat the caller as least-privileged.
        const accountRole = isAccountRole(data.account_role)
          ? data.account_role
          : null;

        setProfile({
          id: data.id,
          full_name: data.full_name,
          email: data.email,
          avatar_url: data.avatar_url,
          role: data.role,
          // `beta_features` is `NOT NULL DEFAULT ARRAY[]` in the DB, but
          // narrow defensively in case the column hasn't been migrated yet
          // (older deployments running 011 lazily) — `null` reads as no
          // opt-ins, which is the safe default for any future beta gate.
          beta_features: data.beta_features ?? [],
          account_id: data.account_id ?? null,
          account_role: accountRole,
          is_superadmin: data.is_superadmin ?? false,
          employee_code: data.employee_code,
          mobile: data.mobile,
          department: data.department,
          designation: data.designation,
          branch: data.branch,
          status: data.status ?? 'active',
          web_access: data.web_access ?? true,
          mobile_access: data.mobile_access ?? true,
          employee_role_id: data.employee_role_id,
          employee_role: data.employee_roles ? {
            id: (data.employee_roles as any).id,
            name: (data.employee_roles as any).name,
            permissions: (data.employee_roles as any).permissions as RolePermissions
          } : null,
        });
        setAccount(accountRow);
      }
    } catch (err) {
      console.error("[AuthProvider] fetchProfile threw:", err);
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    const safetyTimer = setTimeout(() => {
      if (mounted) {
        console.warn("[AuthProvider] getSession() timed out after 3s");
        setLoading(false);
        setProfileLoading(false);
      }
    }, 3000);

    const init = async () => {
      try {
        const {
          data: { session },
          error,
        } = await supabase.auth.getSession();

        if (error) console.error("[AuthProvider] getSession error:", error.message);

        if (!mounted) return;
        const currentUser = session?.user ?? null;
        setUser(currentUser);

        if (currentUser) {
          // Don't block session loading on profile fetch — chrome
          // (header, sidebar) can render from the user object alone,
          // profile enriches async. Callers that need to branch on
          // profile data gate on `profileLoading` instead.
          //
          // Guarded on the same ref as the listener below: `getSession()` is
          // async, so INITIAL_SESSION often lands BEFORE this resolves and has
          // already started the fetch. Without the check both paths fire and
          // we pay for the profile and account rows twice on every load.
          if (currentUser.id !== loadedForUserId.current) {
            fetchProfile(currentUser.id);
          }
        } else {
          // No user → no profile to load. Flip profileLoading off so
          // pages that gate on it don't wait forever on the logged-out
          // path (the route guard or redirect should fire instead).
          setProfileLoading(false);
        }
      } catch (err) {
        console.error("[AuthProvider] init threw:", err);
      } finally {
        if (mounted) setLoading(false);
        clearTimeout(safetyTimer);
      }
    };

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      const currentUser = session?.user ?? null;
      // Keep the previous object when it is the same user, unchanged. Supabase
      // hands back a freshly built user on every event, and a new identity here
      // re-renders every consumer of this root context for nothing.
      setUser((prev) =>
        prev && currentUser && prev.id === currentUser.id && prev.updated_at === currentUser.updated_at
          ? prev
          : currentUser,
      );

      if (currentUser) {
        // Only when the signed-in identity actually changed. INITIAL_SESSION
        // duplicates what init() just did, and TOKEN_REFRESHED / SIGNED_IN
        // carry the same user — re-fetching on those bought nothing and cost
        // a full re-render of the app. refreshProfile() stays the way callers
        // force a reload after editing the profile.
        if (currentUser.id !== loadedForUserId.current) {
          fetchProfile(currentUser.id);
        }
      } else {
        loadedForUserId.current = null;
        setModuleSettings({ ...DEFAULT_MODULE_SETTINGS });
        setModuleSettingsLoaded(false);
        setProfile(null);
        setAccount(null);
        setProfileLoading(false);
      }

      setLoading(false);
    });

    return () => {
      mounted = false;
      clearTimeout(safetyTimer);
      subscription.unsubscribe();
    };
  }, [fetchProfile]);

  const signOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    setUser(null);
    setProfile(null);
    setAccount(null);
    window.location.href = "/login";
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user?.id) return;
    await fetchProfile(user.id);
  }, [user?.id, fetchProfile]);

  const refreshModuleSettings = useCallback(async () => {
    if (!profile?.account_id) return;
    try {
      const res = await fetch('/api/account/module-settings');
      if (res.ok) {
        const json = await res.json();
        setModuleSettings(normalizeModuleSettings(json.module_settings));
        setModuleSettingsLoaded(true);
      }
    } catch (err) {
      console.error('[AuthProvider] refreshModuleSettings error:', err);
    }
  }, [profile?.account_id]);

  // Derive the role booleans once per profile change rather than on
  // every consumer render. Cheap regardless, but the memo also gives
  // each derived value a stable identity for React.memo / useEffect
  // dependencies downstream.
  // A stable array identity, so `derived` is not rebuilt on every render by a
  // fresh [] from the account row. Already catalogue-cleaned at fetch time.
  const customFeatures = useMemo(
    () => account?.custom_features ?? [],
    [account?.custom_features],
  );

  const derived = useMemo(() => {
    const role = profile?.account_role ?? null;
    // Product-line entitlements come from the plan catalog now, not from the
    // old Basic/Pro/Enterprise tiers. WhatsApp + AI ride the CRM line; field
    // tracking rides the WFA line. Legacy plan values resolve to full access.
    const lines = accountLines(account?.subscription_plan, account?.addon_lines);

    return {
      accountRole: role,
      accountId: profile?.account_id ?? null,
      isOwner: role === "owner",
      isAdmin: role === "admin",
      isAgent: role === "agent",
      isViewer: role === "viewer",
      canManageMembers: role ? canManageMembersFor(role) : false,
      canEditSettings: role ? canEditSettingsFor(role) : false,
      canSendMessages: role ? canSendMessagesFor(role) : false,
      isSuperadmin: profile?.is_superadmin ?? false,
      hasWhatsApp: lines.crm,
      hasAutomations: lines.crm,
      hasBroadcasts: lines.crm,
      hasAdvancedAI: lines.crm,
      hasLocationTracking: lines.wfa,
      hasCRM: lines.crm,
      hasWFA: lines.wfa,
      hasSFA: lines.sfa,
      hasFSM: lines.fsm,
      hasDMS: lines.dms,
      customFeatures,
      permissions: profile?.employee_role?.permissions ?? null,
    };
  }, [profile, account?.subscription_plan, account?.addon_lines, customFeatures]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        profileLoading,
        signOut,
        refreshProfile,
        account,
        defaultCurrency: account?.default_currency ?? DEFAULT_CURRENCY,
        ...derived,
        moduleSettings,
        moduleSettingsLoaded,
        isModuleEnabled: (key: keyof ModuleSettings) => moduleSettings[key] ?? true,
        // No owner/admin bypass and no "default true while loading": unlike a
        // module toggle, a switch nobody bought must read false.
        hasCustomFeature: (key: string) =>
          accountHasCustomFeature(derived.customFeatures, key),
        refreshModuleSettings,
        hasPermission: (key: string) => {
          if (derived.isOwner || derived.isAdmin) return true;
          return hasPermission(derived.permissions, key);
        },
        getDataScope: (module: string) => {
          if (derived.isOwner || derived.isAdmin) return "all";
          return getDataScope(derived.permissions, module);
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * useAuth — read the shared auth state from context.
 * Must be used inside an <AuthProvider>.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    // Fallback for components rendered outside the provider (shouldn't
    // happen in normal flow, but don't crash the page). Account state
    // collapses to least-privileged null — every `canX` boolean is
    // false so UI gates fail closed.
    return {
      user: null,
      profile: null,
      loading: false,
      profileLoading: false,
      signOut: async () => {
        window.location.href = "/login";
      },
      refreshProfile: async () => {},
      account: null,
      defaultCurrency: DEFAULT_CURRENCY,
      accountId: null,
      accountRole: null,
      isOwner: false,
      isAdmin: false,
      isAgent: false,
      isViewer: false,
      canManageMembers: false,
      canEditSettings: false,
      canSendMessages: false,
      isSuperadmin: false,
      hasWhatsApp: false,
      hasAutomations: false,
      hasBroadcasts: false,
      hasAdvancedAI: false,
      hasLocationTracking: false,
      hasCRM: false,
      hasWFA: false,
      hasSFA: false,
      hasFSM: false,
      hasDMS: false,
      customFeatures: [],
      hasCustomFeature: () => false,
      moduleSettings: { ...DEFAULT_MODULE_SETTINGS },
      moduleSettingsLoaded: false,
      isModuleEnabled: () => true,
      refreshModuleSettings: async () => {},
      permissions: null,
      hasPermission: () => false,
      getDataScope: () => "own",
    };
  }
  return ctx;
}
