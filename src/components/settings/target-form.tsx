"use client";
/**
 * Create one target and assign it to one or many employees at once.
 *
 * The founder asked for "multiple targets creatable and assignable", so the
 * employee picker is a MULTI-select: an admin sets "Order value, 5 lakh,
 * December" once and ticks eight people, rather than filling this form eight
 * times. Each tick becomes its own target row, because a target belongs to one
 * person -- that is what lets one of the eight be edited later without
 * touching the other seven.
 *
 * PERIOD DATES ARE NEVER TYPED. target_period_bounds() computes them in the
 * ACCOUNT's timezone, and this form shows the admin exactly which window they
 * are about to set. A hand-typed "28 Feb" would be wrong one year in four.
 */
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FormGrid } from "@/components/shared/form-grid";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import {
  availableTargetTypes,
  buildTargetFilters,
  targetLabel,
  targetTypeById,
  targetTypeFor,
  type TargetType,
} from "@/lib/targets/catalog";
import { localDateKey, periodLabel } from "@/lib/targets/today";

export interface TargetFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId: string | null;
  createdBy: string | null;
  secondarySalesEnabled: boolean;
  employees: { id: string; name: string; roleId: string | null }[];
  roles: { id: string; name: string }[];
  /**
   * Prefill from an existing target, so an admin can set the same target for
   * somebody else without retyping it. Everything carries over EXCEPT who it
   * is for -- which is the one thing they are duplicating in order to change.
   */
  duplicateFrom?: {
    report_module: string;
    measure_key: string;
    filters: Record<string, unknown>;
    period_type: PeriodType;
    period_start: string;
    target_value: number;
    notes: string | null;
  } | null;
  /** Editing an existing target: only its value and notes may change. */
  editing: {
    id: string;
    label: string;
    target_value: number;
    notes: string | null;
    employeeName: string;
  } | null;
  onSaved: () => void;
}

type PeriodType = "month" | "quarter" | "year";

/** Narrowing options, loaded only for the type that needs them. */
interface NarrowOption {
  value: string;
  label: string;
}

export function TargetForm({
  open,
  onOpenChange,
  accountId,
  createdBy,
  secondarySalesEnabled,
  employees,
  roles,
  duplicateFrom,
  editing,
  onSaved,
}: TargetFormProps) {
  const supabase = createClient();
  const types = useMemo(
    () => availableTargetTypes({ secondarySalesEnabled }),
    [secondarySalesEnabled],
  );

  const [typeId, setTypeId] = useState<string>("order_amount");
  const [narrowValue, setNarrowValue] = useState<string>("");
  const [narrowOptions, setNarrowOptions] = useState<NarrowOption[]>([]);
  const [narrowLoading, setNarrowLoading] = useState(false);
  const [periodType, setPeriodType] = useState<PeriodType>("month");
  // The browser's own date, never toISOString(): that is UTC, so before 05:30
  // IST it seeds YESTERDAY and an admin setting a target just after midnight
  // on the 1st files it against the previous month. See lib/targets/today.ts.
  const [anchor, setAnchor] = useState<string>(() => localDateKey());
  const [bounds, setBounds] = useState<{ start: string; end: string } | null>(null);
  const [boundsFailed, setBoundsFailed] = useState(false);
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [assignBy, setAssignBy] = useState<"people" | "roles">("people");
  const [pickedRoles, setPickedRoles] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const type: TargetType | undefined = targetTypeById(typeId);

  // Reset to a clean draft each time the dialog opens, so yesterday's half
  // filled form is never silently re-submitted.
  useEffect(() => {
    if (!open) return;
    if (editing) {
      setValue(String(editing.target_value));
      setNotes(editing.notes ?? "");
      return;
    }
    // Who it is for is deliberately NOT carried over by a duplicate: changing
    // that is the whole reason for duplicating.
    setPicked([]);
    setPickedRoles([]);
    setAssignBy("people");
    if (duplicateFrom) {
      const t = targetTypeFor(
        duplicateFrom.report_module,
        duplicateFrom.measure_key,
        duplicateFrom.filters,
      );
      setTypeId(t?.id ?? "order_amount");
      setNarrowValue(
        t?.narrowBy ? String(duplicateFrom.filters[t.narrowBy] ?? "") : "",
      );
      setPeriodType(duplicateFrom.period_type);
      setAnchor(duplicateFrom.period_start);
      setValue(String(duplicateFrom.target_value));
      setNotes(duplicateFrom.notes ?? "");
      return;
    }
    setTypeId("order_amount");
    setNarrowValue("");
    setPeriodType("month");
    setAnchor(localDateKey());
    setValue("");
    setNotes("");
  }, [open, editing, duplicateFrom]);

  // The exact window, from the database, in the account's timezone.
  //
  // Save is disabled without a window, and rightly so: a target with no period
  // measures nothing. But waiting and failing must not read the same. With one
  // message for both, a failed RPC left "Working out the exact dates…" on
  // screen for ever while Save stayed greyed out and explained nothing — the
  // admin clicks, nothing happens, and there is no way to find out why.
  useEffect(() => {
    if (!open || !accountId || editing) return;
    let cancelled = false;
    setBoundsFailed(false);
    setBounds(null);
    void (async () => {
      const { data, error } = await supabase.rpc("target_period_bounds", {
        p_account_id: accountId,
        p_period_type: periodType,
        p_anchor: anchor,
      });
      if (cancelled) return;
      const row = Array.isArray(data) ? data[0] : null;
      if (error || !row) {
        setBounds(null);
        setBoundsFailed(true);
        return;
      }
      setBounds({ start: row.period_start as string, end: row.period_end as string });
      setBoundsFailed(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, accountId, periodType, anchor, editing, supabase]);

  // Narrowing options: products by ID, categories by NAME. The kind comes from
  // the catalogue because the two filters genuinely differ -- storing a name
  // where an id belongs matches nothing and reads 0 for ever.
  useEffect(() => {
    if (!open || !accountId || !type?.narrowBy) {
      setNarrowOptions([]);
      return;
    }
    let cancelled = false;
    setNarrowLoading(true);
    void (async () => {
      let options: NarrowOption[] = [];
      if (type.narrowBy === "product") {
        const { data } = await supabase
          .from("products")
          .select("id, name")
          .eq("account_id", accountId)
          .order("name")
          .limit(500);
        options = ((data ?? []) as { id: string; name: string }[]).map((p) => ({
          value: p.id,
          label: p.name,
        }));
      } else {
        // A category has parent_id null; a sub-category does not. This is the
        // distinction the whole category reporting fix exists to restore.
        const { data } = await supabase
          .from("product_categories")
          .select("id, name, parent_id")
          .eq("account_id", accountId)
          .order("name")
          .limit(500);
        const rows = (data ?? []) as { id: string; name: string; parent_id: string | null }[];
        const wantParents = type.narrowBy === "product_category";
        options = rows
          .filter((c) => (wantParents ? c.parent_id === null : c.parent_id !== null))
          .map((c) => ({ value: c.name, label: c.name }));
      }
      if (cancelled) return;
      setNarrowOptions(options);
      setNarrowLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, accountId, type?.narrowBy, supabase]);

  const typeItems = useMemo(
    () => Object.fromEntries(types.map((t) => [t.id, t.label])),
    [types],
  );
  const narrowItems = useMemo(
    () => Object.fromEntries(narrowOptions.map((o) => [o.value, o.label])),
    [narrowOptions],
  );
  const periodItems = useMemo(
    () => ({ month: "Monthly", quarter: "Quarterly", year: "Yearly" }),
    [],
  );

  const grouped = useMemo(() => {
    const g = new Map<string, TargetType[]>();
    for (const t of types) {
      const list = g.get(t.group) ?? [];
      list.push(t);
      g.set(t.group, list);
    }
    return [...g.entries()];
  }, [types]);

  /**
   * The people this will be created for.
   *
   * A role expands to its members HERE, at save time, so each person still
   * gets their own row. That keeps one person's number editable without
   * touching anybody else's -- but it also means somebody who joins the role
   * LATER does not inherit the target, which the form says out loud.
   */
  const recipients = useMemo(() => {
    if (assignBy === "people") return picked;
    const want = new Set(pickedRoles);
    return employees.filter((e) => e.roleId && want.has(e.roleId)).map((e) => e.id);
  }, [assignBy, picked, pickedRoles, employees]);

  const numeric = Number(value);
  const valueOk = value.trim() !== "" && Number.isFinite(numeric) && numeric > 0;
  const narrowOk = !type?.narrowBy || narrowValue !== "";
  const canSave = editing
    ? valueOk
    : valueOk && narrowOk && recipients.length > 0 && bounds !== null && !!type;

  const save = async () => {
    if (!accountId || !canSave) return;
    setSaving(true);

    if (editing) {
      const { error } = await supabase
        .from("targets")
        .update({ target_value: numeric, notes: notes.trim() || null })
        .eq("id", editing.id);
      setSaving(false);
      if (error) {
        toast.error("Could not save the target");
        return;
      }
      toast.success("Target updated");
      onSaved();
      return;
    }

    if (!type || !bounds) {
      setSaving(false);
      return;
    }

    // EVERY ROW CARRIES EVERY KEY. A multi-row PostgREST insert takes its
    // column list from the UNION of the rows' keys and writes NULL -- not the
    // column DEFAULT -- wherever a row omits one.
    const filters = buildTargetFilters(type, narrowValue || null);
    const label = targetLabel(type, narrowValue ? (narrowItems[narrowValue] ?? narrowValue) : null);
    const rows = recipients.map((employeeId) => ({
      account_id: accountId,
      report_module: type.module,
      measure_key: type.measureKey,
      filters,
      label,
      employee_id: employeeId,
      period_type: periodType,
      period_start: bounds.start,
      period_end: bounds.end,
      target_value: numeric,
      notes: notes.trim() || null,
      created_by: createdBy,
    }));

    const { error } = await supabase.from("targets").insert(rows);
    setSaving(false);
    if (error) {
      // 23505 is the one-target-per-person-per-measure-per-period rule, which
      // an admin hits by re-assigning the same target to someone who already
      // has it. Saying so beats "could not save".
      const dup = error.code === "23505" || /duplicate key/i.test(error.message);
      toast.error(
        dup
          ? "Someone you picked already has this target for this period. Remove them, or edit their existing target."
          : "Could not save the target",
      );
      return;
    }
    toast.success(
      recipients.length === 1
        ? "Target assigned"
        : `Target assigned to ${recipients.length} people`,
    );
    onSaved();
  };

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* sm:max-w-4xl, matching shift-form: DialogContent defaults to size="sm"
          which applies a breakpoint-prefixed sm:max-w-sm, and a plain
          max-w-* is a DIFFERENT twMerge variant, so both would survive and the
          narrow one would win. */}
      <DialogContent className="sm:max-w-4xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Target" : "New Target"}</DialogTitle>
        </DialogHeader>

        {editing ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {editing.label} — {editing.employeeName}
            </p>
            <p className="text-xs text-muted-foreground">
              What is measured and which period it covers cannot be changed, because the progress
              already recorded against it was measured that way. Delete it and set a new one
              instead.
            </p>
            <FormGrid variant="dialog">
              <div className="grid gap-1.5">
                <Label htmlFor="target-value">Target</Label>
                <Input
                  id="target-value"
                  inputMode="decimal"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="target-notes">Note (optional)</Label>
                <Input
                  id="target-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </FormGrid>
          </div>
        ) : (
          <div className="space-y-4">
            <FormGrid variant="dialog">
              <div className="grid gap-1.5">
                <Label htmlFor="target-type">What to measure</Label>
                <Select items={typeItems} value={typeId} onValueChange={(v) => setTypeId(v ?? "order_amount")}>
                  <SelectTrigger id="target-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="min-w-[22rem]">
                    {grouped.map(([group, list]) => (
                      <div key={group}>
                        <p className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                          {group}
                        </p>
                        {list.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.label}
                          </SelectItem>
                        ))}
                      </div>
                    ))}
                  </SelectContent>
                </Select>
                {type?.hint && (
                  <p className="text-xs text-muted-foreground">{type.hint}</p>
                )}
              </div>

              {type?.narrowBy && (
                <div className="grid gap-1.5">
                  <Label htmlFor="target-narrow">
                    {type.narrowBy === "product"
                      ? "Which product"
                      : type.narrowBy === "product_category"
                        ? "Which category"
                        : "Which sub-category"}
                  </Label>
                  {/* Searchable: this account has 400+ products, and scrolling
                      an alphabetical list to find one is not a picker. */}
                  <SearchableSelect
                    options={narrowOptions}
                    value={narrowValue}
                    onChange={setNarrowValue}
                    placeholder={
                      narrowLoading
                        ? "Loading…"
                        : type.narrowBy === "product"
                          ? "Search products…"
                          : "Search…"
                    }
                  />
                  {!narrowLoading && narrowOptions.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      {type.narrowBy === "product_subcategory"
                        ? "No sub-categories exist yet. Add one under a category first."
                        : "Nothing to choose from yet."}
                    </p>
                  )}
                </div>
              )}
            </FormGrid>

            <FormGrid variant="dialog">
              <div className="grid gap-1.5">
                <Label htmlFor="target-period">Period</Label>
                <Select
                  items={periodItems}
                  value={periodType}
                  onValueChange={(v) => setPeriodType(v as PeriodType)}
                >
                  <SelectTrigger id="target-period">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="month">Monthly</SelectItem>
                    <SelectItem value="quarter">Quarterly</SelectItem>
                    <SelectItem value="year">Yearly</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="target-anchor">Any date inside the period</Label>
                <Input
                  id="target-anchor"
                  type="date"
                  value={anchor}
                  onChange={(e) => setAnchor(e.target.value)}
                />
                <p
                  className={
                    boundsFailed
                      ? "text-xs font-medium text-destructive"
                      : "text-xs text-muted-foreground"
                  }
                >
                  {bounds
                    ? `Covers ${periodLabel(bounds.start, bounds.end)}`
                    : boundsFailed
                      ? "Could not work out the exact dates. Check your connection and pick the date again \u2014 the target cannot be saved until this shows a period."
                      : "Working out the exact dates\u2026"}
                </p>
              </div>
            </FormGrid>

            <FormGrid variant="dialog">
              <div className="grid gap-1.5">
                <Label htmlFor="target-value">
                  Target {type?.unit === "currency" ? "amount" : "count"}
                </Label>
                <Input
                  id="target-value"
                  inputMode="decimal"
                  placeholder={type?.unit === "currency" ? "e.g. 500000" : "e.g. 50"}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="target-notes">Note (optional)</Label>
                <Input
                  id="target-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </FormGrid>

            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>
                  Assign to{" "}
                  {recipients.length > 0 && (
                    <span className="text-muted-foreground">
                      ({recipients.length} {recipients.length === 1 ? "person" : "people"})
                    </span>
                  )}
                </Label>
                <div className="flex items-center gap-1 rounded-lg border p-0.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={assignBy === "people" ? "secondary" : "ghost"}
                    onClick={() => setAssignBy("people")}
                  >
                    People
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={assignBy === "roles" ? "secondary" : "ghost"}
                    onClick={() => setAssignBy("roles")}
                  >
                    Roles
                  </Button>
                </div>
              </div>

              {assignBy === "roles" && (
                <>
                  {roles.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No roles to choose from.</p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto rounded-lg border">
                      {roles.map((r) => {
                        const count = employees.filter((e) => e.roleId === r.id).length;
                        return (
                          <label
                            key={r.id}
                            className="flex cursor-pointer items-center gap-2 border-b px-3 py-2 last:border-b-0 hover:bg-muted/50"
                          >
                            <Checkbox
                              checked={pickedRoles.includes(r.id)}
                              onCheckedChange={() =>
                                setPickedRoles((p) =>
                                  p.includes(r.id)
                                    ? p.filter((x) => x !== r.id)
                                    : [...p, r.id],
                                )
                              }
                            />
                            <span className="flex-1 text-sm">{r.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {count} {count === 1 ? "person" : "people"}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Everyone in the role gets their own copy of this target now. Someone who joins
                    the role later will not get it automatically — set it for them then.
                  </p>
                </>
              )}

              {assignBy === "roles" ? null : employees.length === 0 ? (
                <p className="text-sm text-muted-foreground">No active employees to assign to.</p>
              ) : (
                <div className="max-h-48 overflow-y-auto rounded-lg border">
                  {employees.map((e) => (
                    <label
                      key={e.id}
                      className="flex cursor-pointer items-center gap-2 border-b px-3 py-2 last:border-b-0 hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={picked.includes(e.id)}
                        onCheckedChange={() => toggle(e.id)}
                      />
                      <span className="text-sm">{e.name}</span>
                    </label>
                  ))}
                </div>
              )}
              {assignBy === "people" && (
                <p className="text-xs text-muted-foreground">
                  Everyone ticked gets their own copy of this target, so you can change one
                  person&apos;s number later without touching anybody else&apos;s.
                </p>
              )}
            </div>

            {type && !type.measureKey.startsWith("item_") && type.narrowBy && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span>This target type is misconfigured — tell your developer.</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={!canSave || saving}>
            {saving ? "Saving…" : editing ? "Save" : "Assign Target"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
