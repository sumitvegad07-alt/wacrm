"use client";

import { useState, useEffect, useCallback } from "react";
import { useMarkRecordSeen } from "@/hooks/use-record-views";
import { useRouter } from "@/lib/navigation";
import { useParams } from "next/navigation";
import { Link } from "@/components/ui/link";
import { createClient } from "@/lib/supabase/client";
import type { Deal, CustomField, Task, Contact, Conversation, PipelineStage, Profile } from "@/types";
import { Button } from "@/components/ui/button";
import { NavButton } from "@/components/ui/nav-button";
import { Badge } from "@/components/ui/badge";
import { Calendar, CheckSquare, MessageSquare, Briefcase, FileText, Loader2, Pencil, Check, X, Users, ShoppingBag, ArrowRight, ExternalLink, CheckCircle2, XCircle } from "lucide-react";
import { CustomFieldLink } from '@/components/shared/custom-field-link';
import { toast } from "sonner";
import { formatCurrency } from "@/lib/currency";
import { useAuth } from "@/hooks/use-auth";
import { DealForm } from "@/components/pipelines/deal-form";
import { Timeline } from "@/components/shared/timeline";
import {
  DetailPageLayout,
  DetailSection,
  DetailGrid,
  DetailItem,
  StatusBadge,
  ConfirmDialog,
  LineItemsTable,
  LineItemsHead,
  LineItemsRow,
  LineItemsCell,
} from "@/components/shared";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { CollaboratorsSelect } from "@/components/ui/collaborators-select";
import { isWonLostName } from "@/lib/pipelines/default-stages";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { customerName, leadName } from "@/lib/names/party-name";
const LOST_REASONS = [
  "Budget constraints",
  "Chose competitor",
  "No budget allocated",
  "Requirements not met",
  "Lost contact / no response",
  "Project postponed / cancelled",
  "Price too high",
  "Other",
];

export default function DealDetailsPage() {
  const { id } = useParams() as { id: string };

  // Opening the record is what clears its highlight on the list.
  useMarkRecordSeen("deal", id);
  const router = useRouter();
  const supabase = createClient();
  const { user } = useAuth();

  const [deal, setDeal] = useState<Deal | null>(null);
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [dealItems, setDealItems] = useState<any[]>([]);
  const [collaboratorProfiles, setCollaboratorProfiles] = useState<Profile[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);
  const [lead, setLead] = useState<any | null>(null);
  
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  // Mark as Lost dialog
  const [lostDialogOpen, setLostDialogOpen] = useState(false);
  const [lostReason, setLostReason] = useState("");
  const [lostReasonText, setLostReasonText] = useState("");
  const [markingLost, setMarkingLost] = useState(false);

  // Won/Lost resolution dialog — shown when a deal is moved to the terminal
  // "Won/Lost" stage. The user picks Won (deal is won) or Lost (asks for a reason).
  const [resolveOpen, setResolveOpen] = useState(false);
  const [convertConfirmOpen, setConvertConfirmOpen] = useState(false);
  const [marking, setMarking] = useState(false);

  const fetchAllData = useCallback(async () => {
    setLoading(true);
    
    // 1. Fetch Deal
    const { data: dealData, error: dealError } = await supabase
      .from("deals")
      .select("*, contact:contacts(*), stage:pipeline_stages(*)")
      .eq("id", id)
      .maybeSingle();

    if (dealError || !dealData) {
      toast.error("Deal not found");
      router.push("/pipelines");
      return;
    }
    setDeal(dealData as Deal);

    // 2. Fetch dependencies & items in parallel
    const [
      stagesRes,
      fieldsRes,
      valuesRes,
      tasksRes,
      activitiesRes,
      convRes,
      itemsRes,
      profilesRes,
      leadRes
    ] = await Promise.all([
      supabase.from('pipeline_stages').select('*').eq('pipeline_id', dealData.pipeline_id).order('position'),
      supabase
        .from('custom_fields')
        .select('*')
        .eq('account_id', dealData.account_id)
        .eq('module_name', 'deal')
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
      supabase.from('deal_custom_values').select('*').eq('deal_id', id),
      supabase.from('tasks').select('*').eq('deal_id', id).order('created_at', { ascending: false }),
      supabase.from('module_activities').select('*').eq('module_name', 'deal').eq('record_id', id).order('created_at', { ascending: false }),
      dealData.contact_id 
        ? supabase.from('conversations').select('*, contact:contacts(name, phone)').eq('contact_id', dealData.contact_id).order('last_message_at', { ascending: false }).limit(5)
        : Promise.resolve({ data: [] }),
      supabase.from('deal_items').select('*').eq('deal_id', id).order('position', { ascending: true }),
      supabase.from('profiles').select('*'),
      dealData.lead_id 
        ? supabase.from('leads').select('*').eq('id', dealData.lead_id).maybeSingle()
        : Promise.resolve({ data: null })
    ]);

    if (stagesRes.data) setStages(stagesRes.data);
    if (itemsRes.data) setDealItems(itemsRes.data);
    if (leadRes.data) setLead(leadRes.data);

    if (profilesRes.data) {
      const allProfiles = profilesRes.data as Profile[];
      setAllProfiles(allProfiles);
      if (dealData.collaborator_ids && Array.isArray(dealData.collaborator_ids)) {
        const collabProfs = allProfiles.filter(p => 
          dealData.collaborator_ids.includes(p.id) || dealData.collaborator_ids.includes(p.user_id)
        );
        setCollaboratorProfiles(collabProfs);
      } else {
        setCollaboratorProfiles([]);
      }
    }

    // Custom Fields
    if (fieldsRes.data) setCustomFields(fieldsRes.data);
    if (valuesRes.data) {
      const map: Record<string, string> = {};
      valuesRes.data.forEach((v: any) => {
        map[v.custom_field_id] = v.value ?? '';
      });
      setCustomValues(map);
    }
    
    // Tasks
    if (tasksRes.data) setTasks(tasksRes.data as Task[]);
    
    const activitiesData = activitiesRes.data;
    if (activitiesData && activitiesData.length > 0) {
      const userIds = Array.from(new Set(activitiesData.map((a: any) => a.user_id).filter(Boolean)));
      if (userIds.length > 0) {
        const { data: profiles } = await supabase.from('profiles').select('user_id, full_name, email').in('user_id', userIds);
        const profileMap = (profiles || []).reduce((acc: any, p: any) => {
          acc[p.user_id] = p;
          return acc;
        }, {});
        
        const enrichedActivities = activitiesData.map((a: any) => ({
          ...a,
          user: profileMap[a.user_id] || null
        }));
        setActivities(enrichedActivities);
      } else {
        setActivities(activitiesData);
      }
    } else {
      setActivities([]);
    }

    // Conversations
    if (convRes.data) setConversations(convRes.data as Conversation[]);

    setLoading(false);
  }, [id, supabase, router]);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  // The terminal "Won/Lost" stage is the last stage of the pipeline whose name
  // reads as Won/Lost. Moving a deal there opens the resolve dialog instead of a
  // plain stage change. Legacy pipelines (separate Won/Lost stages) are unaffected.
  const terminalStage = stages.length > 0 ? stages[stages.length - 1] : null;
  const terminalIsWonLost = !!terminalStage && isWonLostName(terminalStage.name);

  const handleStageChange = async (newStageId: string) => {
    if (!deal || deal.stage_id === newStageId) return;

    // Moving into the terminal Won/Lost stage → ask the user to resolve it.
    if (terminalIsWonLost && terminalStage && newStageId === terminalStage.id) {
      setResolveOpen(true);
      return;
    }

    const { error } = await supabase
      .from("deals")
      .update({ stage_id: newStageId })
      .eq("id", id);

    if (error) {
      toast.error("Failed to update deal stage");
      return;
    }

    // Log stage change
    const stageName = stages.find(s => s.id === newStageId)?.name || "New Stage";
    await supabase.from("module_activities").insert({
      account_id: (deal as any).account_id,
      user_id: user?.id,
      module_name: "deal",
      record_id: id,
      action: "stage_changed",
      message: `Stage moved to ${stageName}`,
    });

    toast.success("Stage updated");
    fetchAllData();
  };

  const handleConvertToQuotation = async () => {
    if (!deal) return;
    // Was a native browser confirm(), which cannot be styled, cannot be
    // dismissed with the app's own keyboard handling, and looks like a
    // different product. 33 call sites across the app still do this; the
    // shared ConfirmDialog has existed all along.
    setConvertConfirmOpen(true);
  };

  const doConvertToQuotation = async () => {
    if (!deal) return;
    setConvertConfirmOpen(false);
    setConverting(true);
    try {
      const { data: newQuotationId, error } = await supabase.rpc("convert_deal_to_quotation", {
        p_deal_id: deal.id
      });

      if (error || !newQuotationId) throw error || new Error("Failed to convert deal to quotation");

      toast.success("Deal converted to Quotation!");
      router.push(`/quotations/${newQuotationId}/edit`);
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Failed to convert deal to quotation");
    } finally {
      setConverting(false);
    }
  };

  const handleMarkWon = async () => {
    if (!deal) return;
    setMarking(true);
    try {
      const patch: Record<string, unknown> = { status: "won" };
      if (terminalStage) patch.stage_id = terminalStage.id;
      const { error } = await supabase.from("deals").update(patch).eq("id", id);
      if (error) throw error;

      await supabase.from("module_activities").insert({
        account_id: (deal as any).account_id,
        user_id: user?.id,
        module_name: "deal",
        record_id: id,
        action: "won",
        message: "Deal marked as Won",
      });

      toast.success("Deal marked as Won");
      setResolveOpen(false);
      fetchAllData();
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Failed to mark deal as won");
    } finally {
      setMarking(false);
    }
  };

  const handleMarkLost = async () => {
    if (!deal) return;
    const finalReason = lostReasonText.trim() || lostReason;
    if (!finalReason) {
      toast.error("Please select or enter a reason for losing this deal");
      return;
    }

    setMarkingLost(true);
    try {
      // Lost is a business outcome, not a deleted record. This used to also set
      // `is_active: false`, which buried every lost deal in the Inactive list and
      // made the loss invisible on the board an admin actually looks at. Inactive
      // now means one thing only: an admin pressed the dustbin icon.
      const patch: Record<string, unknown> = { status: "lost" };
      if (terminalStage) patch.stage_id = terminalStage.id;
      const { error } = await supabase
        .from("deals")
        .update(patch)
        .eq("id", id);

      if (error) throw error;

      // Log lost activity
      await supabase.from("module_activities").insert({
        account_id: (deal as any).account_id,
        user_id: user?.id,
        module_name: "deal",
        record_id: id,
        action: "lost",
        message: `Deal marked as Lost. Reason: ${finalReason}`,
        details: { reason: finalReason },
      });

      toast.success("Deal marked as Lost");
      setLostDialogOpen(false);
      setResolveOpen(false);
      setLostReason("");
      setLostReasonText("");
      fetchAllData();
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || "Failed to mark deal as lost");
    } finally {
      setMarkingLost(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full min-h-[50vh]">
        <Loader2 className="size-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!deal) return null;

  // Auto-save owner / collaborators from the assignment band (parity with leads).
  const persistDeal = async (patch: Record<string, unknown>) => {
    const { error } = await supabase.from("deals").update(patch).eq("id", deal.id);
    if (error) {
      toast.error(`Could not update: ${error.message}`);
      return;
    }
    toast.success("Updated");
    fetchAllData();
  };
  // deals.assigned_to is a FK to profiles.id, so the owner picker keys on profile id.
  // (The read still tolerates a legacy user_id value for safety.)
  const ownerOptions = allProfiles.map((p) => ({ value: p.id, label: p.full_name || p.email || "User" }));
  const ownerValue = allProfiles.find((p) => p.id === deal.assigned_to || p.user_id === deal.assigned_to)?.id ?? "";
  const dealCollaboratorIds: string[] = Array.isArray(deal.collaborator_ids) ? deal.collaborator_ids : [];

  // The deal's field setup drives this page the same way it drives the form: a
  // deactivated field disappears, a renamed field re-labels, and a predefined
  // (system_key) field reads its value from the deal row — never from
  // deal_custom_values, which only ever holds true custom fields.
  const activeFields = customFields.filter((f) => f.is_active !== false);
  // Predefined keys already drawn higher up this page (title in the heading,
  // value and expected_close_date in the header line and the details grid), so
  // "Custom Fields" must not repeat them. Anything predefined and NOT listed
  // here falls through to systemRows below and shows its real column value.
  const NATIVE_SYSTEM_KEYS = new Set([
    "title",
    "value",
    "currency",
    "expected_close_date",
    "notes",
    "status",
    "deal_number",
    "stage_id",
    "contact_id",
    "lead_id",
    "assigned_to",
  ]);
  const dealRowValue = (key: string): string => {
    const raw = (deal as any)[key];
    if (raw == null || raw === "") return "";
    return String(raw);
  };
  const systemRows = activeFields
    .filter((f) => f.system_key && !NATIVE_SYSTEM_KEYS.has(f.system_key))
    .map((f) => ({ field: f, value: dealRowValue(f.system_key as string) }))
    .filter((r) => r.value !== "");
  const extraFields = activeFields.filter((f) => !f.system_key);

  const isLost = deal.status === "lost";
  const isWon = deal.status === "won" || deal.is_converted;
  const currentStageIndex = stages.findIndex(s => s.id === deal.stage_id);
  const currentStage = (deal as any).stage || stages.find(s => s.id === deal.stage_id);

  return (
    <DetailPageLayout
      title={deal.title}
      onBack={() => router.back()}
      // Four different status treatments used to sit in the h1: a Badge, two
      // hand-rolled emerald/red <span> pills, and a stage Badge. The two pills
      // are now StatusBadges; the stage keeps its own Badge because its colour
      // is the tenant's own pipeline colour, not a semantic state.
      badges={
        <>
          {deal.is_converted && (
            <Badge className="bg-emerald-600 text-white border-transparent shadow-sm gap-1 font-semibold">
              <CheckCircle2 className="h-3 w-3" /> Converted to Quotation
            </Badge>
          )}
          {!deal.is_converted && isWon && <StatusBadge status="won" />}
          {isLost && <StatusBadge status="lost" />}
          {!deal.is_converted && !isWon && !isLost && currentStage && (
            <Badge style={{ backgroundColor: currentStage.color }} className="text-white border-transparent shadow-sm font-semibold">
              {currentStage.name}
            </Badge>
          )}
        </>
      }
      meta={
        <>
          {(deal as any).deal_number && (
            <span className="font-mono">{(deal as any).deal_number}</span>
          )}
              <span className="font-semibold text-primary">{formatCurrency(deal.value, deal.currency)}</span>
              {deal.expected_close_date && (
                <span className="flex items-center gap-1">
                  <Calendar className="size-3.5" /> Close: {new Date(deal.expected_close_date).toLocaleDateString()}
                </span>
              )}
              {deal.contact && (
                <Link href={`/contacts/${deal.contact_id}`} className="flex items-center gap-1 hover:underline text-foreground">
                  <Briefcase className="size-3.5" /> {customerName(deal.contact as any, (deal.contact as any).phone || "Customer")}
                </Link>
              )}
              {lead && (
                <Link href={`/leads`} className="flex items-center gap-1 hover:underline text-foreground">
                  <Briefcase className="size-3.5" /> Lead: {leadName(lead, "Lead")}
                </Link>
              )}
        </>
      }
      actions={
        <>
          {deal.is_converted && (deal as any).converted_quotation_id ? (
            <Link href={`/quotations/${(deal as any).converted_quotation_id}/edit`}>
              <Button className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm">
                <ExternalLink className="size-4" />
                View Quotation
              </Button>
            </Link>
          ) : !isLost && !isWon ? (
            <>
              <Button
                onClick={handleConvertToQuotation}
                disabled={converting}
                variant="default"
                className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
              >
                {converting ? <Loader2 className="size-4 animate-spin" /> : <FileText className="size-4" />}
                Convert to Quotation
              </Button>
              <Button
                onClick={() => setLostDialogOpen(true)}
                className="gap-2 bg-red-600 hover:bg-red-700 text-white shadow-sm"
              >
                <XCircle className="size-4" />
                Mark as Lost
              </Button>
            </>
          ) : null}

          {deal.contact && (
            <NavButton href={`/inbox?phone=${(deal.contact as any)?.phone}`} variant="outline" className="gap-2">
              <MessageSquare className="size-4" />
              Message Customer
            </NavButton>
          )}
          <NavButton href={`/deals/${deal.id}/edit`} className="gap-2 bg-blue-600 hover:bg-blue-700 text-white shadow-sm">
            <Pencil className="size-4" />
            Edit Deal
          </NavButton>
        </>
      }
    >

      {/* Owner / Collaborators band — assigned here, not at creation (parity with leads). */}
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-muted/30 px-4 py-3 sm:flex-row sm:items-start sm:gap-10">
        <div className="min-w-[200px]">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Owner</p>
          <SearchableSelect
            value={ownerValue}
            onChange={(val) => persistDeal({ assigned_to: val || null })}
            options={ownerOptions}
            placeholder="Unassigned"
            className="bg-background"
          />
        </div>
        <div className="flex-1">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Collaborators</p>
          <CollaboratorsSelect
            profiles={allProfiles}
            selectedIds={dealCollaboratorIds}
            onChange={(ids) => persistDeal({ collaborator_ids: ids })}
          />
        </div>
      </div>

      {/* Visual Pipeline Stage Stepper Bar */}
      {stages.length > 0 && (
        <div className={`border rounded-lg p-4 shadow-sm ${
          isLost ? "bg-red-950/30 border-red-500/20" : isWon ? "bg-emerald-950/30 border-emerald-500/20" : "bg-card border-border"
        }`}>
          <div className="flex items-center justify-between overflow-x-auto gap-2 py-1">
            {stages.map((stage, idx) => {
              const isActive = stage.id === deal.stage_id;
              const isPast = idx < currentStageIndex;

              // Colour scheme by deal status
              let btnClass = "";
              let circleClass = "";
              if (isLost) {
                btnClass = isActive
                  ? "bg-red-600 text-white font-medium shadow-sm"
                  : isPast
                  ? "bg-red-500/20 text-red-400 hover:bg-red-500/30"
                  : "bg-red-900/20 text-red-600/50";
                circleClass = isActive
                  ? "bg-white text-red-600"
                  : isPast
                  ? "bg-red-500/30 text-red-400"
                  : "bg-red-900/30 text-red-700/50";
              } else if (isWon) {
                btnClass = isActive
                  ? "bg-emerald-600 text-white font-medium shadow-sm"
                  : isPast
                  ? "bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30"
                  : "bg-emerald-900/20 text-emerald-600/50";
                circleClass = isActive
                  ? "bg-white text-emerald-600"
                  : isPast
                  ? "bg-emerald-500/30 text-emerald-400"
                  : "bg-emerald-900/30 text-emerald-700/50";
              } else {
                // Normal open deal → green theme
                btnClass = isActive
                  ? "bg-emerald-600 text-white font-medium shadow-sm"
                  : isPast
                  ? "bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30"
                  : "bg-muted/50 text-muted-foreground hover:bg-muted";
                circleClass = isActive
                  ? "bg-white text-emerald-600"
                  : isPast
                  ? "bg-emerald-500/30 text-emerald-400"
                  : "bg-muted text-muted-foreground";
              }

              return (
                <div key={stage.id} className="flex items-center flex-1 min-w-[140px]">
                  <button
                    type="button"
                    onClick={() => !isLost && !isWon && handleStageChange(stage.id)}
                    disabled={isActive || isLost || isWon}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-md w-full transition-all text-left ${btnClass}`}
                  >
                    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${circleClass}`}>
                      {isPast ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                    </span>
                    <span className="truncate text-xs sm:text-sm">{stage.name}</span>
                  </button>
                  {idx < stages.length - 1 && (
                    <ArrowRight className={`h-4 w-4 mx-1.5 shrink-0 ${isLost ? "text-red-500/30" : isWon ? "text-emerald-500/30" : "text-muted-foreground/50"}`} />
                  )}
                </div>
              );
            })}

            {/* Won indicator at end (legacy pipelines only — the Won/Lost terminal stage already shows this) */}
            {isWon && !terminalIsWonLost && (
              <div className="flex items-center min-w-[120px]">
                <ArrowRight className="h-4 w-4 mx-1.5 shrink-0 text-emerald-500/50" />
                <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-emerald-600 text-white font-medium w-full">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-emerald-600 text-xs font-bold">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-xs sm:text-sm truncate">Won</span>
                </div>
              </div>
            )}

            {/* Lost indicator at end (legacy pipelines only — the Won/Lost terminal stage already shows this) */}
            {isLost && !terminalIsWonLost && (
              <div className="flex items-center min-w-[120px]">
                <ArrowRight className="h-4 w-4 mx-1.5 shrink-0 text-red-500/30" />
                <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-red-600 text-white font-medium w-full">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-red-600 text-xs font-bold">
                    <X className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-xs sm:text-sm truncate">Lost</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Left Column: Details, Line Items, & Custom Fields */}
        <div className="lg:col-span-2 space-y-6">
          <DetailSection title="Deal Details & Collaboration" className="space-y-6">
            
            <DetailGrid cols={3}>
              <DetailItem label="Deal For">
                {(deal as any).deal_for === "lead" ? (
                  <Badge variant="outline" className="bg-blue-500/10 text-blue-600 border-blue-500/20">
                    Lead: {leadName(lead, "Selected Lead")}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-purple-500/10 text-purple-600 border-purple-500/20">
                    Customer: {customerName(deal.contact as any, (deal.contact as any)?.phone || "Customer")}
                  </Badge>
                )}
              </DetailItem>
              <DetailItem label="Value">
                <span className="text-primary">{formatCurrency(deal.value, deal.currency)}</span>
              </DetailItem>
              <DetailItem label="Deal Number">
                <span className="font-mono">{(deal as any).deal_number || deal.id.slice(0, 8)}</span>
              </DetailItem>
              <DetailItem label="Current Stage">
                {isLost ? (
                  <StatusBadge status="lost" />
                ) : isWon ? (
                  <StatusBadge status="won" label={deal.is_converted ? "Won (Converted)" : "Won"} />
                ) : (
                  <Badge variant="secondary" className="px-2.5 py-0.5 font-medium">
                    {currentStage?.name || "—"}
                  </Badge>
                )}
              </DetailItem>
              {deal.expected_close_date && (
                <DetailItem
                  label="Expected Close"
                  value={new Date(deal.expected_close_date).toLocaleDateString()}
                />
              )}
            </DetailGrid>

            {deal.notes && (
              <div className="border-t border-border/50 pt-4">
                <p className="mb-2 text-label text-muted-foreground">Deal Notes</p>
                <p className="whitespace-pre-wrap rounded-md border border-border/50 bg-muted/30 p-3 text-body">{deal.notes}</p>
              </div>
            )}
          </DetailSection>

          {/* Product Line Items Read-only Card */}
          <DetailSection
            title={
              <span className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-primary" />
                Product Line Items ({dealItems.length})
              </span>
            }
            className="space-y-4"
          >
            
            {dealItems.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No products added to this deal yet.</p>
            ) : (
              <div className="space-y-4">
                <LineItemsTable
                  minWidth="42rem"
                  head={
                    <tr>
                      <LineItemsHead>Product</LineItemsHead>
                      <LineItemsHead>Unit</LineItemsHead>
                      <LineItemsHead className="text-right">Qty</LineItemsHead>
                      <LineItemsHead className="text-right">Price (₹)</LineItemsHead>
                      <LineItemsHead className="text-right">Tax %</LineItemsHead>
                      <LineItemsHead className="text-right">Total (₹)</LineItemsHead>
                    </tr>
                  }
                >
                  {dealItems.map((item, idx) => (
                    <LineItemsRow key={idx}>
                      <LineItemsCell className="font-medium">{item.product_name}</LineItemsCell>
                      <LineItemsCell className="text-muted-foreground">{item.unit || "Nos"}</LineItemsCell>
                      <LineItemsCell className="text-right">{item.quantity}</LineItemsCell>
                      <LineItemsCell className="text-right">
                        ₹{Number(item.price).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </LineItemsCell>
                      <LineItemsCell className="text-right">{item.tax_rate}%</LineItemsCell>
                      <LineItemsCell className="text-right font-semibold">
                        ₹{Number(item.total).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </LineItemsCell>
                    </LineItemsRow>
                  ))}
                </LineItemsTable>

                <div className="flex justify-end">
                  <div className="min-w-[15rem] space-y-1 rounded-lg border border-border bg-muted/50 p-4 text-right text-body">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Subtotal:</span>
                      <span>₹{dealItems.reduce((sum, item) => sum + (Number(item.sub_total) || 0), 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Tax:</span>
                      <span>₹{dealItems.reduce((sum, item) => sum + (Number(item.tax_amount) || 0), 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between font-semibold text-foreground border-t border-border pt-1 mt-1">
                      <span>Total Value:</span>
                      <span className="text-primary">
                        ₹{dealItems.reduce((sum, item) => sum + (Number(item.total) || 0), 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </DetailSection>

          {(systemRows.length > 0 || extraFields.length > 0) && (
            <DetailSection title="Custom Fields" className="space-y-4">
              <DetailGrid>
                {systemRows.map(({ field, value }) => (
                  <DetailItem
                    key={field.id}
                    label={field.field_name}
                    className="[&>p:first-child]:capitalize"
                    value={value}
                  />
                ))}
                {extraFields.map((field) => {
                  const val = customValues[field.id];
                  return (
                    <DetailItem
                      key={field.id}
                      label={field.field_name}
                      className="[&>p:first-child]:capitalize"
                      value={field.field_type === 'attachment' || field.field_type === 'link' ? undefined : val}
                    >
                      {field.field_type === 'link' ? (
                        <CustomFieldLink value={val} />
                      ) : field.field_type === 'attachment' && val ? (
                        <a href={val} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-medium text-primary hover:underline">
                          <FileText className="size-4" /> View Attachment
                        </a>
                      ) : undefined}
                    </DetailItem>
                  );
                })}
              </DetailGrid>
            </DetailSection>
          )}
        </div>

        {/* Right Column: Timeline */}
        <div className="w-full">
          <Timeline 
            moduleName="deal" 
            recordId={id} 
            tasks={tasks} 
            activities={activities} 
            onRefresh={fetchAllData} 
          />
        </div>
      </div>

      <DealForm
        open={editOpen}
        onOpenChange={setEditOpen}
        deal={deal}
        pipelineId={deal.pipeline_id}
        stages={stages}
        onSaved={fetchAllData}
      />

      {/* Resolve (Won / Lost) Dialog — shown when moving a deal to the terminal stage */}
      <Dialog open={resolveOpen} onOpenChange={setResolveOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Resolve this deal</DialogTitle>
          </DialogHeader>
          <div className="py-2 space-y-4">
            <p className="text-sm text-muted-foreground">
              Was this deal won or lost? Choosing Lost will ask you for a reason.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleMarkWon}
                disabled={marking}
                className="flex flex-col items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-5 text-emerald-500 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
              >
                {marking ? <Loader2 className="h-6 w-6 animate-spin" /> : <CheckCircle2 className="h-6 w-6" />}
                <span className="text-sm font-semibold">Won</span>
              </button>
              <button
                type="button"
                onClick={() => { setResolveOpen(false); setLostDialogOpen(true); }}
                disabled={marking}
                className="flex flex-col items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-5 text-red-500 transition-colors hover:bg-red-500/20 disabled:opacity-50"
              >
                <XCircle className="h-6 w-6" />
                <span className="text-sm font-semibold">Lost</span>
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResolveOpen(false)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mark as Lost Dialog */}
      <Dialog open={lostDialogOpen} onOpenChange={setLostDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-500">
              <XCircle className="h-5 w-5" />
              Mark Deal as Lost
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Select a reason</Label>
              <div className="grid grid-cols-2 gap-2">
                {LOST_REASONS.map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => { setLostReason(reason); setLostReasonText(""); }}
                    className={`text-left px-3 py-2 rounded-md text-sm border transition-colors ${
                      lostReason === reason && !lostReasonText
                        ? "border-red-500 bg-red-500/10 text-red-400"
                        : "border-border bg-muted/30 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="lost-reason-text">Or describe in detail (optional)</Label>
              <Textarea
                id="lost-reason-text"
                placeholder="Add more context about why this deal was lost..."
                value={lostReasonText}
                onChange={(e) => { setLostReasonText(e.target.value); if (e.target.value) setLostReason(""); }}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLostDialogOpen(false)}>Cancel</Button>
            <Button
              onClick={handleMarkLost}
              disabled={markingLost || (!lostReason && !lostReasonText.trim())}
              className="bg-red-600 hover:bg-red-700 text-white gap-2"
            >
              {markingLost ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
              Confirm Lost
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={convertConfirmOpen}
        onOpenChange={setConvertConfirmOpen}
        title="Convert this deal to a quotation?"
        description="All items and logs are copied to the new quotation, and this deal is moved to Won."
        confirmLabel="Convert"
        variant="warning"
        loading={converting}
        onConfirm={doConvertToQuotation}
      />
    </DetailPageLayout>
  );
}
