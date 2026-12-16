"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRouter } from "@/lib/navigation";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { Pipeline, PipelineStage, Deal, CustomField } from "@/types";
import { PipelineSettings } from "@/components/pipelines/pipeline-settings";
import { DealForm } from "@/components/pipelines/deal-form";
import { PipelineAnalytics } from "@/components/pipelines/pipeline-analytics";
import { ImportDealsModal } from "@/components/pipelines/import-deals-modal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { GitBranch, Plus, ChevronDown, Settings, Upload, CheckCircle, XCircle, RotateCcw, MoreHorizontal, Eye, EyeOff } from "lucide-react";
import {
  inactiveSelection,
  reactivateDisabledReason,
  bulkReactivate,
  reactivatedMessage,
} from "@/lib/table/bulk-activation";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { useAuth } from "@/hooks/use-auth";
import { useDataScope } from "@/hooks/use-data-scope";
import { GatedButton } from "@/components/ui/gated-button";

import { DataTable } from "@/components/ui/data-table/data-table";
import { useTableView } from "@/hooks/use-table-view";
import { RowActions } from "@/components/ui/data-table/row-actions";
import { ColumnDef, FilterState } from "@/components/ui/data-table/data-table-types";
import { appendCustomFieldColumns, matchesSearchableCustomFields, getVisibleTableColumns } from "@/lib/custom-fields";
import { PageLayout, PageHeader, PageToolbar, BulkActionBar, EmptyState, StatusBadge, ConfirmDialog } from "@/components/shared";
import { DEFAULT_PIPELINE_STAGES } from "@/lib/pipelines/default-stages";
import { DEAL_BOARD_CAP } from "@/lib/table/reference-cap";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { customerName } from "@/lib/names/party-name";

const SPEC_DEFAULT_STAGES = DEFAULT_PIPELINE_STAGES;

export default function PipelinesPage() {
  const supabase = createClient();
  const canEditSettings = useCan("edit-settings");
  const canCreateDeals = useCan("send-messages");
  const { accountId } = useAuth();
  const scope = useDataScope();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("");
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // DataTable state — default filter shows Active deals (Inactive/all via Status column filter).
  // Keyed by pipeline: each pipeline has its own stages, so its filters and its
  // saved views are its own. The hook re-reads when the key changes.
  const tableView = useTableView(`wacrm_deals_table_${selectedPipelineId}`, { record_status: ['active'] });
  const { filterState } = tableView;
  const [customFields, setCustomFields] = useState<CustomField[]>([]);

  // Dialog / sheet state
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [bulkDeactivateOpen, setBulkDeactivateOpen] = useState(false);
  const [dealToDeactivate, setDealToDeactivate] = useState<any | null>(null);
  const [newPipelineName, setNewPipelineName] = useState("");
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);
  const [defaultStageId, setDefaultStageId] = useState<string>("");

  const [importDealsOpen, setImportDealsOpen] = useState(false);
  
  const [selectedDealIds, setSelectedDealIds] = useState<Set<string>>(new Set());

  const handleBulkDelete = () => {
    if (!canCreateDeals) return;
    if (selectedDealIds.size === 0) return;
    setBulkDeactivateOpen(true);
  };

  const doBulkDeactivate = async () => {
    setBulkDeactivateOpen(false);
    setLoading(true);
    let successCount = 0;
    for (const id of Array.from(selectedDealIds)) {
      // Soft delete — mark Inactive rather than hard-delete.
      const { error } = await supabase.from("deals").update({ is_active: false }).eq("id", id);
      if (!error) successCount++;
    }
    if (successCount > 0) {
      toast.success(`${successCount} deal(s) moved to Inactive`);
      setSelectedDealIds(new Set());
      refreshDeals();
    } else {
      toast.error("Failed to update deals");
      setLoading(false);
    }
  };

  const handleDeleteDeal = (deal: any) => setDealToDeactivate(deal);

  const doDeactivateDeal = async () => {
    const deal = dealToDeactivate;
    if (!deal) return;
    setDealToDeactivate(null);
    const { error } = await supabase.from("deals").update({ is_active: false }).eq("id", deal.id);
    if (error) toast.error("Failed to deactivate deal");
    else { toast.success("Deal moved to Inactive"); refreshDeals(); }
  };

  /**
   * Restore every selected deal that is currently Inactive. One statement for
   * the whole batch, unlike the per-row loop the deactivate path still uses.
   */
  const handleBulkReactivate = async () => {
    if (!canCreateDeals) return;
    const ids = inactiveSelection(deals, selectedDealIds);
    if (ids.length === 0) return;
    setLoading(true);
    const { error } = await bulkReactivate(supabase, "deals", ids);
    if (error) {
      toast.error("Failed to re-activate deals");
      setLoading(false);
      return;
    }
    toast.success(reactivatedMessage(ids.length, "deal"));
    setSelectedDealIds(new Set());
    refreshDeals();
  };

  const handleReactivateDeal = async (deal: any) => {
    const { error } = await supabase.from("deals").update({ is_active: true }).eq("id", deal.id);
    if (error) toast.error("Failed to re-activate deal");
    else { toast.success("Deal re-activated"); refreshDeals(); }
  };

  const handleBulkStatus = async (status: string) => {
    if (!canCreateDeals) return;
    if (selectedDealIds.size === 0) return;
    
    setLoading(true);
    let successCount = 0;
    for (const id of Array.from(selectedDealIds)) {
      const { error } = await supabase.from("deals").update({ status }).eq("id", id);
      if (!error) successCount++;
    }
    if (successCount > 0) {
      toast.success(`Successfully updated ${successCount} deal(s)`);
      setSelectedDealIds(new Set());
      refreshDeals();
    } else {
      toast.error("Failed to update deals");
      setLoading(false);
    }
  };

  const handleBulkStage = async (stageId: string) => {
    if (!canCreateDeals) return;
    if (selectedDealIds.size === 0) return;
    
    setLoading(true);
    let successCount = 0;
    for (const id of Array.from(selectedDealIds)) {
      const { error } = await supabase.from("deals").update({ stage_id: stageId }).eq("id", id);
      if (!error) successCount++;
    }
    if (successCount > 0) {
      toast.success(`Successfully moved ${successCount} deal(s)`);
      setSelectedDealIds(new Set());
      refreshDeals();
    } else {
      toast.error("Failed to move deals");
      setLoading(false);
    }
  };

  const seedAttempted = useRef(false);

  const loadPipelines = useCallback(async () => {
    const { data, error } = await supabase
      .from("pipelines")
      .select("*")
      .order("created_at");
    if (error) {
      console.error("Failed to load pipelines:", error.message);
      return [];
    }
    return data ?? [];
  }, [supabase]);

  const loadStages = useCallback(
    async (pipelineId: string) => {
      const { data } = await supabase
        .from("pipeline_stages")
        .select("*")
        .eq("pipeline_id", pipelineId)
        .order("position");
      return data ?? [];
    },
    [supabase],
  );

  const loadDeals = useCallback(
    async (pipelineId: string) => {
      // Directional data-scoping (app-level; RLS is the real boundary). No-op unless the account
      // has Reporting Hierarchy on and the role isn't a bypass — see useDataScope.
      const dealsBase = supabase
        .from("deals")
        // NAMED COLUMNS, NOT `contacts(*)`. The board reads six fields off the
        // customer and one off the assignee; `*` fetched every column of both,
        // including `search_text`, the notes and the whole financial block, a
        // thousand times over. Founder, 2026-12-16: "many options in admin
        // portal are still taking too much loads like deal".
        .select(
          "*, contact:contacts(id, company, name, phone, whatsapp, employee_id)," +
          " assignee:profiles!deals_assigned_to_fkey(id, full_name)",
        )
        .eq("pipeline_id", pipelineId)
        .order("created_at", { ascending: false })
        // A board must show every deal in every stage, so it cannot page. The
        // cap stops it becoming an unbounded download; see DEAL_BOARD_CAP.
        .limit(DEAL_BOARD_CAP);
      // All three at once. The deals used to be awaited on their own and the
      // field definitions and profiles only afterwards, so the board paid two
      // round trips end to end where one would do.
      // Fetch all deals; the Record Status column filter (default Active) decides what shows.
      const [{ data: dealsData }, { data: fieldsData }, { data: profilesData }] = await Promise.all([
        scope.apply(dealsBase, "user_id"),
        supabase.from("custom_fields").select("*").eq("module_name", "deal"),
        supabase.from("profiles").select("id, user_id, full_name"),
      ]);

      setCustomFields(fieldsData || []);

      // Collaborator ids may be a profiles.id OR an auth user id — resolve
      // either. Both ids go in one map, so a lookup is a hash hit instead of a
      // walk through every profile in the account.
      const nameById = new Map<string, string | null>();
      for (const pr of (profilesData || []) as Array<{ id: string; user_id: string; full_name: string | null }>) {
        if (pr.id) nameById.set(pr.id, pr.full_name ?? null);
        if (pr.user_id) nameById.set(pr.user_id, pr.full_name ?? null);
      }
      const nameOf = (id: string | null | undefined): string | null =>
        (id ? nameById.get(id) : null) ?? null;

      // ──────────────────────────────────────────────────────────────────
      // Stitching, without a scan per deal.
      //
      // This used to be three nested linear searches over a board that can
      // hold a thousand deals: `.find()` through every profile for the owner,
      // `.find()` again for each collaborator, and `.filter()` through every
      // custom value for each deal. A thousand deals against two hundred
      // profiles and five thousand values is millions of comparisons on the
      // main thread, which is a frozen tab, not a slow one.
      //
      // Founder, 2026-12-16: "many options in admin portal are still taking
      // too much loads like deal, leads, customers, customer visits."
      //
      // The same work with lookup maps is one pass.
      // ──────────────────────────────────────────────────────────────────
      const valuesByDeal = new Map<string, Record<string, unknown>>();
      // The custom values are only worth a round trip when this account has
      // deal custom fields at all. Many do not, and this query ran on every
      // board load regardless, sending a thousand ids to fetch nothing back.
      if ((dealsData || []).length > 0 && (fieldsData || []).length > 0) {
        const dealIds = (dealsData || []).map((d: any) => d.id);
        // A thousand deals with several custom fields each is more than a
        // thousand value rows, and PostgREST stops at a thousand without
        // saying so — the board then showed blank custom columns for the
        // oldest deals. See fetchAllRows.
        const { rows: valuesData } = await fetchAllRows<any>((from_, to_) =>
          supabase
            .from("deal_custom_values")
            .select("deal_id, custom_field_id, value")
            .in("deal_id", dealIds)
            .order("deal_id", { ascending: true })
            .range(from_, to_),
        );
        for (const v of valuesData) {
          const bucket = valuesByDeal.get(v.deal_id) ?? {};
          bucket[`cf_${v.custom_field_id}`] = v.value;
          valuesByDeal.set(v.deal_id, bucket);
        }
      }

      const enhancedDeals = (dealsData || []).map((deal: any) => ({
        ...deal,
        ...(valuesByDeal.get(deal.id) ?? {}),
        // Owner = the deal's assigned employee; falls back to the linked
        // customer's assigned employee when the deal itself has none.
        _dealOwner: deal.assignee?.full_name ?? nameOf(deal.contact?.employee_id),
        _dealCollaborators: (Array.isArray(deal.collaborator_ids) ? deal.collaborator_ids : [])
          .map((id: string) => nameOf(id))
          .filter(Boolean)
          .join(", "),
      }));
      return enhancedDeals as Deal[];
    },
    [supabase, scope.apply, scope.key],
  );

  const seedDefaultPipeline = useCallback(async (): Promise<Pipeline | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return null;
    if (!accountId) return null;

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name: "Sales Pipeline" })
      .select()
      .single();

    if (error || !pipeline) {
      console.error("Failed to seed pipeline:", error?.message);
      return null;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: s.name,
      color: s.color,
      position: s.position,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    return pipeline as Pipeline;
  }, [supabase, accountId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let list = await loadPipelines();

      if (list.length === 0 && !seedAttempted.current) {
        seedAttempted.current = true;
        const seeded = await seedDefaultPipeline();
        if (seeded) list = await loadPipelines();
      }

      if (cancelled) return;
      setPipelines(list);
      if (list.length > 0) {
        setSelectedPipelineId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0].id,
        );
      } else {
        setSelectedPipelineId("");
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadPipelines, seedDefaultPipeline]);

  useEffect(() => {
    if (!selectedPipelineId) {
      setStages([]);
      setDeals([]);
      return;
    }
    if (!scope.ready) return; // wait for the scoped id set before fetching deals
    let cancelled = false;
    (async () => {
      const [s, d] = await Promise.all([
        loadStages(selectedPipelineId),
        loadDeals(selectedPipelineId),
      ]);
      if (cancelled) return;
      setStages(s);
      setDeals(d);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPipelineId, loadStages, loadDeals, scope.ready]);

  const refreshPipelines = useCallback(async () => {
    const list = await loadPipelines();
    setPipelines(list);
    if (list.length === 0) setSelectedPipelineId("");
    else if (!list.some((p) => p.id === selectedPipelineId))
      setSelectedPipelineId(list[0].id);
  }, [loadPipelines, selectedPipelineId]);

  const refreshStages = useCallback(async () => {
    if (!selectedPipelineId) return;
    setStages(await loadStages(selectedPipelineId));
  }, [loadStages, selectedPipelineId]);

  const refreshDeals = useCallback(async () => {
    if (!selectedPipelineId) return;
    setDeals(await loadDeals(selectedPipelineId));
  }, [loadDeals, selectedPipelineId]);

  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string) => {
      setDeals((prev) =>
        prev.map((d) => (d.id === dealId ? { ...d, stage_id: newStageId } : d)),
      );
      const { error } = await supabase
        .from("deals")
        .update({ stage_id: newStageId })
        .eq("id", dealId);
      if (error) {
        toast.error("Failed to move deal");
        refreshDeals();
      }
    },
    [supabase, refreshDeals],
  );

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      router.push("/deals/new");
    },
    [router],
  );

  useEffect(() => {
    if (searchParams.get("new") === "true" && !loading && stages.length > 0 && selectedPipelineId && !dealFormOpen) {
      handleAddDeal();
      router.replace('/pipelines');
    }
  }, [searchParams, loading, stages, selectedPipelineId, router, handleAddDeal, dealFormOpen]);

  const handleEditDeal = useCallback((deal: Deal) => {
    router.push(`/deals/${deal.id}/edit`);
  }, [router]);

  async function handleCreatePipeline() {
    const name = newPipelineName.trim();
    if (!name) return;
    setCreating(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      setCreating(false);
      return;
    }
    if (!accountId) {
      toast.error("Your profile is not linked to an account.");
      setCreating(false);
      return;
    }

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name })
      .select()
      .single();

    if (error || !pipeline) {
      toast.error("Failed to create pipeline");
      setCreating(false);
      return;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: s.name,
      color: s.color,
      position: s.position,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    setNewPipelineName("");
    setNewPipelineOpen(false);
    setSelectedPipelineId(pipeline.id);
    await refreshPipelines();
    setCreating(false);
    toast.success("Pipeline created");
  }

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId);

  // Table logic
  const columns: ColumnDef<any>[] = [
    {
      id: "deal_number",
      label: "Deal #",
      type: "text",
      render: (deal) => <span className="text-muted-foreground font-mono text-sm">{deal.deal_number || "-"}</span>
    },
    {
      id: "title",
      label: "Deal Title",
      type: "text",
      render: (deal) => <span className="font-medium text-foreground">{deal.title}</span>
    },
    {
      id: "value",
      label: "Value",
      type: "text",
      render: (deal) => <span className="text-muted-foreground">{new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(deal.value || 0)}</span>
    },
    {
      id: "stage_id",
      label: "Stage",
      type: "select",
      options: stages.map(s => ({ label: s.name, value: s.id })),
      render: (deal) => {
        const stage = stages.find(s => s.id === deal.stage_id);
        // The same Badge and classes the deal detail header uses, so a stage
        // reads identically in the table and on the record itself. This was a
        // hand-rolled span: `rounded-md` against the badge's pill radius, and
        // a taller box, so "Won" changed shape when you opened the deal. The
        // colour stays the tenant's own stage colour.
        return (
          <Badge
            style={{ backgroundColor: stage?.color || '#64748b' }}
            className="border-transparent font-semibold text-white shadow-sm"
          >
            {stage?.name || '-'}
          </Badge>
        );
      }
    },
    {
      id: "contact",
      label: "Customer",
      type: "text",
      // The business, not the person who answers its phone: the column says
      // Customer. `deals.contact_name` (migration 20261129120000) now stores
      // the same thing, so the filter below matches what is on screen.
      render: (deal) => <span>{customerName(deal.contact, "-")}</span>
    },
    {
      id: "contact_phone",
      label: "Contact No",
      type: "text",
      render: (deal) => <span className="font-mono text-xs">{deal.contact?.phone || deal.contact?.whatsapp || "-"}</span>
    },
    {
      id: "assignee",
      label: "Deal Owner",
      type: "text",
      // Visible by default; admins can hide it via Manage Columns.
      visibleByDefault: true,
      render: (deal) => {
        const owner = (deal as any)._dealOwner || deal.assignee?.full_name;
        return owner ? <span>{owner}</span> : <span className="text-muted-foreground">Unassigned</span>;
      }
    },
    {
      id: "deal_collaborator",
      label: "Deal Collaborator",
      type: "text",
      visibleByDefault: true,
      render: (deal) => {
        const c = (deal as any)._dealCollaborators;
        return c ? <span>{c}</span> : <span className="text-muted-foreground">-</span>;
      }
    },
    {
      id: "created_at",
      label: "Created at",
      type: "date",
      render: (deal) => (
        <span className="text-muted-foreground text-sm">
          {new Date(deal.created_at).toLocaleDateString()}
        </span>
      )
    },
    // Remaining deal fields — available from Manage Columns (hidden by default).
    {
      id: "deal_status",
      label: "Deal Status",
      type: "select",
      visibleByDefault: false,
      options: [
        { label: "Open", value: "open" },
        { label: "Won", value: "won" },
        { label: "Lost", value: "lost" },
      ],
      render: (deal) => <span className="capitalize">{deal.status || "open"}</span>,
    },
    { id: "expected_close_date", label: "Expected Close", type: "date", visibleByDefault: false, render: (d) => <span className="text-sm text-muted-foreground">{d.expected_close_date ? new Date(d.expected_close_date).toLocaleDateString() : "-"}</span> },
    { id: "deal_for", label: "Deal For", type: "text", visibleByDefault: false, render: (d) => <span className="text-sm">{d.deal_for || "-"}</span> },
    { id: "currency", label: "Currency", type: "text", visibleByDefault: false, render: (d) => <span className="text-sm">{d.currency || "-"}</span> },
    { id: "notes", label: "Notes", type: "text", visibleByDefault: false, render: (d) => <span className="max-w-[180px] truncate block text-sm">{d.notes || "-"}</span> },
    {
      // Soft-delete status (Active / Inactive), distinct from the won/lost Deal Status.
      id: "record_status",
      label: "Record Status",
      type: "select",
      visibleByDefault: true,
      options: [ { label: "Active", value: "active" }, { label: "Inactive", value: "inactive" } ],
      render: (deal) => {
        const active = deal.is_active !== false;
        return (
          <Badge className={active
            ? 'bg-emerald-600 text-white shadow-sm border-transparent text-[10px] px-1.5 font-semibold'
            : 'bg-muted text-muted-foreground border-border text-[10px] px-1.5 font-semibold'}>
            {active ? 'Active' : 'Inactive'}
          </Badge>
        );
      }
    },
    {
      id: "actions",
      label: "Action",
      visibleByDefault: true,
      render: (deal) => {
        const inactive = deal.is_active === false;
        return (
          <RowActions
            isInactive={inactive}
            onEdit={() => handleEditDeal(deal)}
            onDelete={() => handleDeleteDeal(deal)}
            onReactivate={() => handleReactivateDeal(deal)}
            deleteTitle="Move to Inactive"
          />
        );
      }
    },
  ];

  // Transform base columns and append custom fields (controlled by admin show_in_table, sortable, filterable flags)
  const visibleColumns = useMemo(() => {
    return getVisibleTableColumns([...columns], customFields, deals);
  }, [columns, customFields, deals]);

  // Selected deals that are actually Inactive — derived so it cannot drift.
  const inactiveSelectedDealIds = useMemo(
    () => inactiveSelection(deals, selectedDealIds),
    [deals, selectedDealIds],
  );

  const filteredDeals = useMemo(() => {
    return deals.filter(deal => {
      for (const [colId, val] of Object.entries(filterState)) {
        if (val === null || val === undefined || val === "" || (Array.isArray(val) && val.length === 0)) continue;

        if (colId === "title") {
          if (!deal.title?.toLowerCase().includes((val as string).toLowerCase())) return false;
        } else if (colId === "contact") {
          if (!customerName(deal.contact, "").toLowerCase().includes((val as string).toLowerCase())) return false;
        } else if (colId === "contact_phone") {
          const ph = deal.contact?.phone || deal.contact?.whatsapp || "";
          if (!ph.toLowerCase().includes((val as string).toLowerCase())) return false;
        } else if (colId === "assignee") {
          if (!deal.assignee?.full_name?.toLowerCase().includes((val as string).toLowerCase())) return false;
        } else if (colId === "stage_id") {
          if (!(val as string[]).includes(deal.stage_id)) return false;
        } else if (colId === "deal_status") {
          if (!(val as string[]).includes(deal.status || "open")) return false;
        } else if (colId === "record_status") {
          const want = val as string[];
          if (Array.isArray(want) && want.length) {
            const state = deal.is_active !== false ? "active" : "inactive";
            if (!want.includes(state)) return false;
          }
        } else if (["deal_for", "currency", "notes"].includes(colId)) {
          const f = (deal as any)[colId];
          if (f == null || !String(f).toLowerCase().includes((val as string).toLowerCase())) return false;
        } else if (colId === "created_at" || colId === "expected_close_date") {
          const rawDate = colId === "expected_close_date" ? deal.expected_close_date : deal.created_at;
          if (!rawDate) return false;
          const leadDate = new Date(rawDate);
          const now = new Date();
          
          if (Array.isArray(val)) {
            const start = val[0] ? new Date(val[0]) : null;
            const end = val[1] ? new Date(val[1]) : null;
            if (end) end.setHours(23, 59, 59, 999);
            if (start && leadDate < start) return false;
            if (end && leadDate > end) return false;
          } else if (val === "today") {
            if (leadDate.toDateString() !== now.toDateString()) return false;
          } else if (val === "yesterday") {
            const yesterday = new Date(now);
            yesterday.setDate(yesterday.getDate() - 1);
            if (leadDate.toDateString() !== yesterday.toDateString()) return false;
          } else if (val === "current_month") {
            if (leadDate.getMonth() !== now.getMonth() || leadDate.getFullYear() !== now.getFullYear()) return false;
          } else if (val === "current_year") {
            if (leadDate.getFullYear() !== now.getFullYear()) return false;
          }
        } else if (colId.startsWith("cf_")) {
          const cfVal = deal[colId];
          const typeOfCf = customFields.find(f => `cf_${f.id}` === colId)?.field_type;
          if (typeOfCf === 'dropdown' || typeOfCf === 'radio' || typeOfCf === 'multi-select') {
             if (!(val as string[]).includes(cfVal)) return false;
          } else {
             if (!cfVal?.toLowerCase().includes((val as string).toLowerCase())) return false;
          }
        }
      }
      return true;
    });
  }, [deals, filterState, customFields]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="h-8 w-48 animate-pulse rounded bg-muted" />
          <div className="h-9 w-28 animate-pulse rounded-lg bg-muted" />
        </div>
        <div className="flex gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-96 w-72 animate-pulse rounded-xl bg-muted/50" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <PageLayout fill>
      <PageHeader
        title={
          <DropdownMenu>
            <DropdownMenuTrigger
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted transition-colors data-[popup-open]:bg-muted"
            >
              <GitBranch className="h-4 w-4 text-primary" />
              <span className="font-semibold">
                {selectedPipeline?.name ?? "Select Pipeline"}
              </span>
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-64 border-border bg-popover text-popover-foreground"
            >
              {pipelines.length === 0 && (
                <DropdownMenuItem disabled className="text-muted-foreground">
                  No pipelines yet
                </DropdownMenuItem>
              )}
              {pipelines.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => setSelectedPipelineId(p.id)}
                  className={
                    p.id === selectedPipelineId
                      ? "text-primary"
                      : "text-popover-foreground"
                  }
                >
                  <GitBranch className="mr-2 h-3.5 w-3.5" />
                  {p.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator className="bg-border" />
              {selectedPipeline && (
                <DropdownMenuItem
                  onClick={() => router.push('/settings?tab=deal_pipelines')}
                  className="text-popover-foreground cursor-pointer"
                >
                  <Settings className="mr-2 h-3.5 w-3.5" />
                  Manage Pipelines
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        }
        subtitle="Manage deals and sales pipelines."
        actions={
          <>
            <GatedButton
              variant="outline"
              canAct={canEditSettings}
              gateReason="manage pipelines"
              onClick={() => router.push('/settings?tab=deal_pipelines')}
              className="border-border bg-card text-foreground hover:bg-muted"
            >
              <Settings className="mr-1.5 h-4 w-4" />
              Deal Pipelines
            </GatedButton>
            <GatedButton
              data-tour="deal-add"
              canAct={canCreateDeals}
              gateReason="create deals"
              disabled={!selectedPipelineId || stages.length === 0}
              onClick={() => handleAddDeal()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="mr-1 h-4 w-4" />
              Add Deal
            </GatedButton>
            <GatedButton
              variant="outline"
              canAct={canCreateDeals}
              gateReason="import deals"
              disabled={!selectedPipelineId}
              onClick={() => setImportDealsOpen(true)}
              className="border-border bg-card text-foreground hover:bg-muted"
            >
              <Upload className="mr-1 h-4 w-4" />
              Import
            </GatedButton>
          </>
        }
      />

      {pipelines.length === 0 ? (
        <EmptyState
          icon={<GitBranch className="h-10 w-10 text-muted-foreground" />}
          title="No pipelines yet"
          description="Create a pipeline to start tracking deals"
          action={
            <GatedButton
              canAct={canEditSettings}
              gateReason="create pipelines"
              onClick={() => setNewPipelineOpen(true)}
              className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90"
            >
              <Plus className="mr-1 h-4 w-4" />
              Create Pipeline
            </GatedButton>
          }
        />
      ) : (
        <>
          <PipelineAnalytics stages={stages} deals={deals} />
          
          <div className="mt-2 space-y-2 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
            {canCreateDeals && (
              <BulkActionBar
                selectedCount={selectedDealIds.size}
                onClear={() => setSelectedDealIds(new Set())}
                actions={[
                  {
                    label: "Re-activate",
                    icon: <RotateCcw className="size-4" />,
                    variant: "outline",
                    onClick: handleBulkReactivate,
                    disabled: inactiveSelectedDealIds.length === 0,
                    title: reactivateDisabledReason(selectedDealIds.size, inactiveSelectedDealIds.length),
                  },
                  {
                    label: "Move to Inactive",
                    icon: <XCircle className="size-4" />,
                    variant: "destructive",
                    onClick: handleBulkDelete,
                  },
                  {
                    label: "Mark Lost",
                    icon: <XCircle className="size-4" />,
                    variant: "outline",
                    onClick: () => handleBulkStatus("lost"),
                  },
                  {
                    label: "Mark Won",
                    icon: <CheckCircle className="size-4" />,
                    variant: "default",
                    onClick: () => handleBulkStatus("won"),
                  },
                ]}
                extraActions={
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button size="sm" variant="outline" className="gap-2 h-7 text-xs" />}>
                      <MoreHorizontal className="h-3.5 w-3.5" /> Move Stage
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48 bg-popover border-border">
                      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">Select Stage</div>
                      <DropdownMenuSeparator className="bg-border" />
                      {stages.map(stage => (
                        <DropdownMenuItem key={stage.id} onClick={() => handleBulkStage(stage.id)} className="cursor-pointer">
                          <span className="w-2 h-2 rounded-full mr-2" style={{ backgroundColor: stage.color }} />
                          {stage.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
              />
            )}
            
            <DataTable
              fill
              columns={visibleColumns}
              data={filteredDeals}
              // The only DataTable in the app that was never told it was loading, so its
              // list view showed an empty table rather than a skeleton while the deals
              // were on their way.
              isLoading={loading}
        unseenModule="deal"
        createdAtOf={(deal) => deal.created_at as string | undefined}
              tableView={tableView}
              rowHref={(deal) => `/deals/${deal.id}`}
              rowKey={(deal) => deal.id}
              selection={{
                selectedIds: selectedDealIds,
                onSelectAll: (checked) => {
                  if (checked) {
                    setSelectedDealIds(new Set(filteredDeals.map(d => d.id)));
                  } else {
                    setSelectedDealIds(new Set());
                  }
                },
                onSelect: (id, checked) => {
                  setSelectedDealIds(prev => {
                    const next = new Set(prev);
                    if (checked) next.add(id);
                    else next.delete(id);
                    return next;
                  });
                }
              }}
            />
          </div>
        </>
      )}

      <Dialog open={newPipelineOpen} onOpenChange={setNewPipelineOpen}>
        <DialogContent className="sm:max-w-sm bg-popover border-border">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">New Pipeline</DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Label className="text-muted-foreground">Pipeline Name</Label>
            <Input
              value={newPipelineName}
              onChange={(e) => setNewPipelineName(e.target.value)}
              placeholder="e.g., Enterprise Sales"
              className="mt-2 bg-muted border-border text-foreground"
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreatePipeline();
              }}
            />
            <p className="mt-2 text-xs text-muted-foreground">
              Default stages (New → Contacted → Follow-up → Quotation Sent → Won/Lost) will be created automatically.
            </p>
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => setNewPipelineOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreatePipeline}
              disabled={creating || !newPipelineName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {creating ? "Creating..." : "Create Pipeline"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {selectedPipeline && (
        <PipelineSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={selectedPipeline}
          stages={stages}
          onPipelinesChanged={refreshPipelines}
          onStagesChanged={refreshStages}
          onCreateNewPipeline={() => {
            setSettingsOpen(false);
            setNewPipelineOpen(true);
          }}
        />
      )}

      <DealForm
        open={dealFormOpen}
        onOpenChange={setDealFormOpen}
        deal={editingDeal}
        pipelineId={selectedPipelineId}
        stages={stages}
        defaultStageId={defaultStageId}
        onSaved={refreshDeals}
      />
      
      <ImportDealsModal
        open={importDealsOpen}
        onOpenChange={setImportDealsOpen}
        pipelineId={selectedPipelineId}
        onImported={() => {
          if (selectedPipelineId) refreshDeals();
        }}
      />

      <ConfirmDialog
        open={bulkDeactivateOpen}
        onOpenChange={setBulkDeactivateOpen}
        title={`Move ${selectedDealIds.size} deal(s) to Inactive?`}
        description="They stay in the system and can be re-activated later."
        confirmLabel="Move to Inactive"
        variant="warning"
        loading={loading}
        onConfirm={doBulkDeactivate}
      />

      <ConfirmDialog
        open={dealToDeactivate != null}
        onOpenChange={(open) => { if (!open) setDealToDeactivate(null); }}
        title="Move this deal to Inactive?"
        description={`"${dealToDeactivate?.title ?? ''}" stays in the system and can be re-activated later.`}
        confirmLabel="Move to Inactive"
        variant="warning"
        onConfirm={doDeactivateDeal}
      />
    </PageLayout>
  );
}
