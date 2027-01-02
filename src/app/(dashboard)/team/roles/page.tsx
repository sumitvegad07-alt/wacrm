"use client";

import { useState, useEffect, useMemo } from "react";
import { useAuth, type ModuleSettings } from "@/hooks/use-auth";
import { usePermissionGate } from "@/hooks/use-permission-gate";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Loader2, Shield, Plus, AlertCircle, Save, Trash2, Edit2, Users, Check, Minus, Copy } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from '@/components/ui/badge';
import { DataTable } from "@/components/ui/data-table/data-table";
import { useTableView } from "@/hooks/use-table-view";
import { RowActions } from "@/components/ui/data-table/row-actions";
import type { ColumnDef, FilterState } from "@/components/ui/data-table/data-table-types";
import { ConfirmDialog, PageLoader } from "@/components/shared";
import type { RolePermissions } from "@/lib/auth/rbac";
import {
  PERMISSION_GROUPS,
  DEFAULT_ON_PERMISSIONS,
  type PermGroup,
} from "@/lib/auth/permission-groups";
import {
  RIGHTS_GROUP_GATES,
  gatePasses,
  type GateContext,
} from "@/lib/plans/surface-gates";
import type { ProductLine } from "@/lib/plans/catalog";
import {
  canDeleteEmployeeRole,
  canGrantFullAccess,
  isFullAccessRole,
} from "@/lib/auth/full-access";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { REFERENCE_ROW_CAP } from "@/lib/table/reference-cap";
import { matchesColumnFilters } from "@/lib/table/match-filters";
import { extraColumns } from "@/lib/table/extra-columns";

interface EmployeeRole {
  id: string;
  name: string;
  description: string;
  status: "active" | "inactive";
  permissions: RolePermissions;
  created_at: string;
}


// Which plan line and module toggle each rights section needs now lives in
// RIGHTS_GROUP_GATES (lib/plans/surface-gates.ts), next to the route, import and
// custom-field gates, so this screen answers "is Expenses a WFA feature?" the
// same way the sidebar, the URL guard and the mobile app do. The two maps that
// used to live here had drifted apart from them — see rights-group-gates.test.ts.

export default function RolesPage() {
  const {
    accountId,
    accountRole,
    isSuperadmin,
    hasPermission,
    hasCRM,
    hasSFA,
    hasWFA,
    hasFSM,
    hasDMS,
    hasCustomFeature,
    isModuleEnabled,
    moduleSettingsLoaded,
  } = useAuth();

  // Rights sections visible for this account: (1) the plan line must be owned,
  // and (2) the module must be enabled in Organization Settings. Login Access is
  // pinned first.
  const visibleGroups = useMemo(() => {
    // One context for every gate below. Keyed by ProductLine, so adding a line
    // is a compile error here until it is given an entitlement — an unrecognised
    // line can no longer fall through to "shown to everyone".
    const owns: Record<ProductLine, boolean> = {
      crm: hasCRM,
      sfa: hasSFA,
      wfa: hasWFA,
      fsm: hasFSM,
      dms: hasDMS,
    };
    const ctx: GateContext = {
      owns,
      isModuleEnabled: (key) => isModuleEnabled(key as keyof ModuleSettings),
      hasCustomFeature,
    };
    // A section with no entry in the table is NOT a base feature — it is a
    // section somebody forgot, and rights-group-gates.test.ts fails on it. Show
    // it rather than hiding rights an admin may already depend on.
    const sectionOk = (cat: string) =>
      gatePasses(RIGHTS_GROUP_GATES[cat] ?? {}, ctx);
    const shown = PERMISSION_GROUPS
      .filter((g) => sectionOk(g.category))
      // Drop individual rights whose own gate the plan does not pass — the
      // Reports group is shown on every plan, but "Sales & Order Reports" is
      // SFA, "Expense Reports" is WFA with the Expense module on, and so on.
      // The same gatePasses as the section gate above: one vocabulary.
      .map((g) => ({ ...g, permissions: g.permissions.filter((p) => gatePasses(p.gate, ctx)) }))
      .filter((g) => g.permissions.length > 0);
    const top = shown.filter((g) => g.category === "Login Access");
    const rest = shown.filter((g) => g.category !== "Login Access");
    return [...top, ...rest];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasCRM, hasSFA, hasWFA, hasFSM, hasDMS, hasCustomFeature, isModuleEnabled, moduleSettingsLoaded]);
  // The permission list shows all groups (search removed — the module headers make
  // scanning easy, and the browser's own find works for a specific right).
  const rightsFilter = "";

  const displayGroups = useMemo(() => {
    const q = rightsFilter.trim().toLowerCase();
    if (!q) return visibleGroups;
    return visibleGroups
      .map((g) => {
        if (g.category.toLowerCase().includes(q)) return g;
        const perms = g.permissions.filter((p) => p.label.toLowerCase().includes(q));
        return perms.length > 0 ? { ...g, permissions: perms } : null;
      })
      .filter((g): g is (typeof visibleGroups)[number] => g !== null);
  }, [visibleGroups, rightsFilter]);

  const [roles, setRoles] = useState<EmployeeRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRole, setSelectedRole] = useState<EmployeeRole | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const tableView = useTableView("wacrm_employee_roles_table_columns", {});
  const { filterState } = tableView;
  const [deleteRoleTarget, setDeleteRoleTarget] = useState<EmployeeRole | null>(null);
  const [deletingRole, setDeletingRole] = useState(false);

  // Form State
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [permissions, setPermissions] = useState<RolePermissions>({});

  const supabase = createClient();

  useEffect(() => {
    if (accountId) {
      fetchRoles();
    }
  }, [accountId]);

  const fetchRoles = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("employee_roles")
      .select("*")
      .order("created_at", { ascending: true })
      .limit(REFERENCE_ROW_CAP);

    if (error) {
      console.error(error);
      toast.error("Failed to load roles");
    } else {
      setRoles(data || []);
      // Land on the roles table (list) rather than auto-opening the first role's
      // editor — the deep-link case (?find=) is handled by the search-params effect.
    }
    setLoading(false);
  };

  const handleSelectRole = (role: EmployeeRole) => {
    setSelectedRole(role);
    setName(role.name);
    setDescription(role.description || "");
    setPermissions(role.permissions || {});
    setIsEditing(false);
  };

  const handleNewRole = () => {
    setSelectedRole(null);
    setName("");
    setDescription("");
    // New roles get web + mobile login access by default (admin unticks to deny),
    // so the Login Access checkboxes read truthfully out of the box.
    //
    // The *_required field rules start ticked for the same reason: they are
    // compulsory-by-default checks, and a new role starting at {} would read
    // as "selfie not required", which is the opposite of the intended
    // default. Migration 20261105130000 does the same for roles that already
    // exist. DEFAULT_ON_PERMISSIONS keeps the two lists from drifting apart.
    setPermissions({ web_access: true, mobile_access: true, ...DEFAULT_ON_PERMISSIONS });
    setIsEditing(true);
  };

  // Clone the selected role: start a NEW role pre-filled with the same rights,
  // so an admin can duplicate a role and tweak a few checkboxes.
  const handleCloneRole = () => {
    if (!selectedRole) return;
    setSelectedRole(null); // null => Save inserts a new role
    setName(`Copy of ${selectedRole.name}`);
    setDescription(selectedRole.description || "");
    setPermissions({ ...(selectedRole.permissions || {}) });
    setIsEditing(true);
    toast.info("Cloned role — rename and adjust rights, then Save.");
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error("Role name is required");
      return;
    }

    const payload = {
      account_id: accountId,
      name,
      description,
      permissions,
      status: "active",
    };

    if (selectedRole) {
      // Update
      const { data: saved, error } = await supabase
        .from("employee_roles")
        .update(payload)
        .eq("id", selectedRole.id)
        .select("id");

      if (error) {
        toast.error(error.message);
      } else if (!saved?.length) {
        // No error and no row: the database refused the change quietly.
        toast.error("Not saved. You cannot change your own role or a Full Access role.");
      } else {
        toast.success("Role updated successfully");
        fetchRoles();
        setIsEditing(false);
      }
    } else {
      // Insert
      const { data, error } = await supabase
        .from("employee_roles")
        .insert(payload)
        .select()
        .single();

      if (error) {
        toast.error(error.message);
      } else {
        toast.success("Role created successfully");
        fetchRoles();
        if (data) handleSelectRole(data as EmployeeRole);
      }
    }
  };

  // Ask before opening the confirm dialog, so the admin is told WHY a role
  // cannot go instead of being refused after they confirm.
  const requestDelete = (role: EmployeeRole) => {
    const verdict = canDeleteEmployeeRole(role, roles);
    if (!verdict.ok) {
      toast.error(verdict.reason);
      return;
    }
    setDeleteRoleTarget(role);
  };

  const doDelete = async () => {
    const id = deleteRoleTarget?.id;
    if (!id) return;
    // The last Full Access role is not deletable: profiles.employee_role_id is
    // ON DELETE SET NULL, so it would quietly unhook whoever holds it and leave
    // the account with no way to appoint an admin ever again (tenant 001317).
    const verdict = canDeleteEmployeeRole(deleteRoleTarget, roles);
    if (!verdict.ok) {
      toast.error(verdict.reason);
      setDeleteRoleTarget(null);
      return;
    }
    setDeletingRole(true);
    const { error } = await supabase.from("employee_roles").delete().eq("id", id);
    setDeletingRole(false);
    setDeleteRoleTarget(null);
    if (error) {
      toast.error("Cannot delete role. It may be assigned to employees.");
    } else {
      toast.success("Role deleted");
      setSelectedRole(null);
      setIsEditing(false);
      fetchRoles();
    }
  };

  const togglePermission = (key: string, checked: boolean) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: checked
    }));
  };

  // Apply All / Clear All for a whole module group.
  const toggleGroupAll = (group: PermGroup, checked: boolean) => {
    setPermissions((prev) => {
      const next = { ...prev };
      for (const p of group.permissions) next[p.id] = checked;
      return next;
    });
  };

  // Global "Select all" across every visible (plan-allowed) rights section.
  const toggleAllVisible = (checked: boolean) => {
    setPermissions((prev) => {
      const next = { ...prev };
      for (const g of visibleGroups) for (const p of g.permissions) next[p.id] = checked;
      return next;
    });
  };
  const allVisibleOn = visibleGroups.length > 0 && visibleGroups.every((g) => g.permissions.every((p) => !!permissions[p.id]));

  // Permissions ride in on the profile row, which lands after the session, so
  // until it does `hasPermission` is false for everyone — the owner included.
  // Refusing on that gap is what rendered "Access Denied" here for ~700ms of
  // every cold load.
  const gate = usePermissionGate(hasPermission("view_team_management") || isSuperadmin);
  if (gate === "loading") return <PageLoader text="Checking your access…" />;
  if (gate === "denied") {
    return (
      <div className="p-8">
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Access Denied</AlertTitle>
          <AlertDescription>You do not have permission to view this page.</AlertDescription>
        </Alert>
      </div>
    );
  }

  // All employee roles are fully configurable (rename, edit rights, delete).
  // Security comes from account_role (derived from a role's Full Access flag),
  // not from a role's name, so nothing needs to be hard-locked.
  const isAdminRole = false;

  const roleColumns: ColumnDef<EmployeeRole>[] = [
    {
      id: "name",
      label: "Role Name",
      type: "text",
      render: (role) => (
        <span className="font-medium inline-flex items-center gap-2">
          {role.name}
          {isFullAccessRole(role) && (
            <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-600">Admin</span>
          )}
        </span>
      ),
    },
    {
      id: "description",
      label: "Description",
      type: "text",
      render: (role) => <span className="text-sm text-muted-foreground">{role.description || "—"}</span>,
    },
    {
      id: "count",
      label: "Permissions",
      render: (role) => (
        <Badge variant="outline" className="font-mono">
          {isFullAccessRole(role) ? "All (Admin)" : Object.keys(role.permissions || {}).length}
        </Badge>
      ),
    },
    {
      id: "created_at",
      label: "Created at",
      type: "date",
      render: (role) => <span className="text-muted-foreground text-sm">{new Date(role.created_at).toLocaleDateString()}</span>,
    },
    {
      id: "actions",
      label: "Action",
      render: (role) => (
        <RowActions
          editTitle="Edit rights"
          onEdit={() => { handleSelectRole(role); setIsEditing(true); }}
          onDelete={() => requestDelete(role)}
        />
      ),
    },
    // The rest of what a role stores, so Manage Column can offer it.
    ...extraColumns<EmployeeRole>([["status", "Status", "text"]]),
  ];

  // Driven by the column definitions, so Description and Created — which were
  // offered as filters and never applied — work like Name does, and a column
  // added later cannot be offered a filter nobody wired.
  const filteredRoles = roles.filter((r) => matchesColumnFilters(r, filterState, roleColumns));

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col bg-background lg:h-auto lg:min-h-0 lg:flex-1">
      {/* Top bar: horizontal role selector (replaces the old left column, so the
          rights screen below gets the full width). */}
      <div className="border-b bg-card px-4 py-2.5 flex items-center gap-3 flex-wrap shrink-0">
        <h2 className="font-semibold flex items-center gap-2 text-foreground shrink-0">
          <Shield className="w-4 h-4 text-muted-foreground" />
          Employee Roles
        </h2>
        {/* Quick role switcher — only while viewing/editing a role; the list view
            is the table below, so the pills would just duplicate it there. */}
        {(selectedRole || isEditing) && (
          <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
            {roles.map((role) => (
              <button
                key={role.id}
                type="button"
                onClick={() => handleSelectRole(role)}
                className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                  selectedRole?.id === role.id && !isEditing
                    ? "border-primary bg-primary/10 text-primary font-medium"
                    : "border-border hover:bg-muted text-foreground"
                }`}
              >
                {role.name}
                {isFullAccessRole(role) && (
                  <span className="ml-1.5 text-[9px] font-bold uppercase tracking-wider text-emerald-600">Admin</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Content — full width */}
      <div className="flex-1 flex flex-col bg-background overflow-hidden">
          {(!selectedRole && !isEditing) ? (
            <div className="flex-1 flex flex-col p-6 overflow-y-auto bg-muted/10">
              <DataTable
                columns={roleColumns}
                data={filteredRoles}
        tableView={tableView}
                isLoading={loading}
                rowKey={(role) => role.id}
                onRowClick={(role) => handleSelectRole(role)}
                emptyMessage="No roles found."
                actions={
                  <Button data-tour="role-add" size="sm" onClick={handleNewRole} className="h-7 text-xs px-2.5 bg-primary hover:bg-primary/90 text-primary-foreground">
                    <Plus className="size-3 mr-1" /> New Role
                  </Button>
                }
              />
            </div>
          ) : (
            <>
              {/* Header — compact: Role Name + Description sit on ONE row so the
                  rights matrix below gets the vertical space (was two stacked
                  full-width blocks). */}
              <div className="px-6 py-3 border-b flex items-center justify-between gap-4 bg-card z-10 shadow-sm">
                <div className="flex-1 min-w-0 max-w-4xl">
                  {isEditing ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
                      <div>
                        <Label className="text-xs text-muted-foreground">Role Name</Label>
                        <Input
                          data-tour="role-name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Sales Manager"
                          className="mt-1 h-9 font-medium"
                        />
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground">Description</Label>
                        <Input
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Brief description of this role's purpose"
                          className="mt-1 h-9"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-baseline gap-3 min-w-0">
                      <h1 className="text-xl font-bold text-foreground flex items-center gap-2 shrink-0">
                        {selectedRole?.name}
                        {isAdminRole && <Shield className="w-4 h-4 text-destructive" />}
                      </h1>
                      {selectedRole?.description && (
                        <p className="text-sm text-muted-foreground truncate">{selectedRole.description}</p>
                      )}
                      {isAdminRole && (
                        <span className="text-xs text-destructive font-medium shrink-0">
                          System role · locked
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex gap-2 shrink-0">
                  {!isEditing ? (
                    <>
                      <Button variant="outline" onClick={() => setIsEditing(true)} disabled={isAdminRole}>
                        <Edit2 className="w-4 h-4 mr-2" />
                        Edit Role
                      </Button>
                      <Button variant="outline" onClick={handleCloneRole} disabled={!selectedRole} title="Duplicate this role with the same rights">
                        <Copy className="w-4 h-4 mr-2" />
                        Clone
                      </Button>
                      <Button variant="destructive" size="icon" onClick={() => selectedRole && requestDelete(selectedRole)} disabled={isAdminRole}>
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="ghost" onClick={() => selectedRole ? handleSelectRole(selectedRole) : setSelectedRole(null)}>
                        Cancel
                      </Button>
                      <Button data-tour="role-save" onClick={handleSave}>
                        <Save className="w-4 h-4 mr-2" />
                        Save Role
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {/* Boxy Permissions Matrix */}
              <div className="flex-1 overflow-y-auto p-6 bg-muted/20">
                <div className="w-full max-w-none space-y-8">
                  

                  {/* A role carrying the `all` wildcard grants every permission in the
                      product. Without this banner the matrix below simply renders empty,
                      which reads as "no access" when it actually means "unrestricted". */}
                  {permissions.all && (
                    <Card className="p-4 border-destructive/50 bg-destructive/5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <Shield className="w-5 h-5 text-destructive mt-0.5 shrink-0" />
                          <div>
                            <h3 className="font-semibold text-foreground">Full Access (unrestricted)</h3>
                            <p className="text-sm text-muted-foreground mt-1">
                              This role bypasses every permission check, including payment approval,
                              credit limits and billing. The checklist below is hidden because nothing
                              in it applies.
                            </p>
                          </div>
                        </div>
                        {isEditing && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="shrink-0"
                            onClick={() => {
                              const { all, ...rest } = permissions;
                              setPermissions(rest);
                            }}
                          >
                            Switch to granular
                          </Button>
                        )}
                      </div>
                    </Card>
                  )}

                  {/* The old own/team "Global Data Visibility Scope" selector was replaced by the
                      directional "Data Visibility" rights (view_child_data / view_parent_data) in
                      the permission list above — enforced app-level (Phase 9). */}

                  {/* Rights heading + global Select all */}
                  {!permissions.all && (
                    <div className="flex items-center justify-between border-b pb-2">
                      <h3 className="text-lg font-semibold text-foreground">Rights</h3>
                      <div className="flex items-center gap-4">
                        {/* The way BACK to Full Access. "Switch to granular" could
                            always strip the wildcard; without this an account that
                            deleted or converted its last admin role could never
                            appoint another one (tenant 001317). Owner / existing
                            admin / superadmin only — a granular role holding
                            manage_roles must not mint itself a wildcard. */}
                        {isEditing && canGrantFullAccess(accountRole, isSuperadmin) && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="shrink-0"
                            onClick={() =>
                              setPermissions((prev) => ({ ...prev, all: true }))
                            }
                          >
                            <Shield className="w-4 h-4 mr-2" />
                            Give Full Access
                          </Button>
                        )}
                        {isEditing && !isAdminRole && (
                          <button
                            type="button"
                            onClick={() => toggleAllVisible(!allVisibleOn)}
                            className="flex items-center gap-2 text-sm text-foreground"
                          >
                            <span className={`flex w-5 h-5 items-center justify-center rounded border ${allVisibleOn ? "bg-primary border-primary text-primary-foreground" : "border-input bg-background"}`}>
                              {allVisibleOn && <Check className="w-3.5 h-3.5" />}
                            </span>
                            Select all
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Module-wise permission sections (reference layout: a grey header
                      bar with a select-all checkbox + the module name, then a
                      multi-column grid of that module's rights). */}
                  {!permissions.all && (
                    <div className="space-y-4 pb-20">
                      {displayGroups.map((group, i) => {
                        const onCount = group.permissions.filter((p) => !!permissions[p.id]).length;
                        const total = group.permissions.length;
                        const allOn = onCount === total;
                        const someOn = onCount > 0 && !allOn;
                        const canToggle = isEditing && !isAdminRole;
                        return (
                          <div
                            key={i}
                            className={`rounded-lg border overflow-hidden ${group.danger ? "border-red-500/60 shadow-[0_0_0_1px_rgba(239,68,68,0.30)]" : "border-border"}`}
                          >
                            {/* Header bar — checkbox selects/clears the whole module */}
                            <button
                              type="button"
                              disabled={!canToggle}
                              onClick={() => toggleGroupAll(group, !allOn)}
                              className={`w-full flex items-center gap-3 px-4 py-3 text-left ${group.danger ? "bg-red-500/10" : "bg-muted/60"} ${canToggle ? "cursor-pointer hover:bg-muted" : "cursor-default"}`}
                            >
                              <span
                                className={`flex w-5 h-5 shrink-0 items-center justify-center rounded border ${
                                  allOn || someOn ? "bg-primary border-primary text-primary-foreground" : "border-input bg-background"
                                } ${!canToggle ? "opacity-60" : ""}`}
                              >
                                {allOn && <Check className="w-3.5 h-3.5" />}
                                {someOn && <Minus className="w-3.5 h-3.5" />}
                              </span>
                              <span className={`font-semibold text-sm flex items-center gap-2 ${group.danger ? "text-red-600" : "text-foreground"}`}>
                                {group.danger && <AlertCircle className="w-4 h-4" />}
                                {group.category}
                                {group.danger && (
                                  <span className="text-[10px] font-extrabold tracking-wider uppercase px-1.5 py-0.5 rounded bg-red-600 text-white">Danger</span>
                                )}
                                <span className="text-[11px] font-normal text-muted-foreground">({onCount}/{total})</span>
                              </span>
                            </button>

                            {group.note && (
                              <div className={`px-4 py-2 text-[11px] leading-snug border-b ${group.danger ? "bg-red-500/5 text-red-600/90" : "bg-amber-500/5 text-amber-700 dark:text-amber-400"}`}>
                                {group.note}
                              </div>
                            )}

                            {/* Rights grid */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-6 gap-y-3 p-4 bg-card">
                              {group.permissions.map((perm) => {
                                const isChecked = !!permissions[perm.id];
                                return (
                                  <button
                                    key={perm.id}
                                    type="button"
                                    disabled={!canToggle}
                                    onClick={() => togglePermission(perm.id, !isChecked)}
                                    className={`flex items-start gap-2.5 text-left ${canToggle ? "cursor-pointer" : "cursor-default"}`}
                                  >
                                    <span
                                      className={`mt-0.5 flex w-5 h-5 shrink-0 items-center justify-center rounded border ${
                                        isChecked ? "bg-primary border-primary text-primary-foreground" : "border-input bg-background"
                                      } ${!canToggle ? "opacity-60" : ""}`}
                                    >
                                      {isChecked && <Check className="w-3.5 h-3.5" />}
                                    </span>
                                    <span className="min-w-0">
                                      <span className="block text-sm text-foreground leading-tight">{perm.label}</span>
                                      {/* One line of plain English for rights whose reach is
                                          wider than the label — "Edit routes" also covering the
                                          customers on the route, for instance. */}
                                      {perm.hint && (
                                        <span className="mt-0.5 block text-xs text-muted-foreground leading-snug">
                                          {perm.hint}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                </div>
              </div>
            </>
          )}
        </div>

      <ConfirmDialog
        open={!!deleteRoleTarget}
        onOpenChange={(o) => { if (!o) setDeleteRoleTarget(null); }}
        title="Delete role"
        /* The old wording — "A role assigned to employees can't be deleted" —
           was not true: profiles.employee_role_id is ON DELETE SET NULL, so the
           delete goes through and every employee holding the role is left with
           no rights at all until they are given another one. */
        description={
          <>
            Delete <span className="font-medium text-foreground">{deleteRoleTarget?.name}</span>? This
            can&apos;t be undone. Any employee holding this role is left with{" "}
            <span className="font-medium text-foreground">no rights at all</span> until you give
            them another one.
          </>
        }
        variant="danger"
        confirmLabel="Delete"
        loading={deletingRole}
        onConfirm={doDelete}
      />
    </div>
  );
}
