"use client";

import { useState, useEffect, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { LEAD_UNIQUE_KEYS, readLeadUniqueKeys, type LeadUniqueKey } from "@/lib/dedupe/unique-keys";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TerritoryPicker } from "@/components/territories/territory-picker";
import { getTerritoryRows, getAccountTerritorySettings } from "@/lib/territories/api";
import { DEFAULT_TERRITORY_SETTINGS, enabledLevels } from "@/lib/territories/settings";
import type { Territory, TerritorySettings } from "@/lib/territories/types";
import { UserPlus } from "lucide-react";
import {
  FormPageShell,
  FormActions,
  FormSection,
  FormGrid,
  FormField,
  FORM_GRID_PAGE,
} from "@/components/shared";
import { logModuleActivity } from "@/lib/activities";
import { CustomFieldsSectionRenderer } from "@/components/custom-fields/custom-fields-section-renderer";
import { validateRequiredCustomFields, ensureDefaultSectionsAndFields } from "@/lib/custom-fields";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { Tag, CustomField } from "@/types";

interface LeadFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead: any | null; // null for creation, populated for editing
  onSaved: (savedId?: string) => void;
  asPage?: boolean;
}

export function LeadForm({ open, onOpenChange, lead, onSaved, asPage = false }: LeadFormProps) {
  const { accountId, user, isModuleEnabled } = useAuth();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Holds the whole form body until the custom-field definitions are loaded, so
  // the async CustomFieldsSectionRenderer (Primary Details / Status / Address)
  // and the hardcoded Territory / GPS sections paint together in the right order
  // instead of Territory flashing first and Primary Details popping in above it.
  const [fieldsLoaded, setFieldsLoaded] = useState(false);
  const [territorySettings, setTerritorySettings] = useState<TerritorySettings>(DEFAULT_TERRITORY_SETTINGS);
  const [territoryRows, setTerritoryRows] = useState<Territory[]>([]);
  const [territoryId, setTerritoryId] = useState<string | null>(null);
  // Which fields block a duplicate lead (Extra Settings → Prevent duplicate
  // records). Empty until an admin opts in — leads had no checking before today.
  const [uniqueKeys, setUniqueKeys] = useState<LeadUniqueKey[]>([]);
  // Geography cascade shows on every plan once the hierarchy has levels + rows,
  // not only when the WFA Territory module is on — see contact-form for rationale.
  const showTerritoryCascade = enabledLevels(territorySettings).length > 0 && territoryRows.length > 0;

  const [formData, setFormData] = useState({
    name: "", contact_person: "", phone: "", whatsapp: "", email: "", source: "", industry: "", status: "",
    address: "", area: "", city: "", state: "", country: "", pincode: "", latitude: "", longitude: ""
  });
  const [sameAsPhone, setSameAsPhone] = useState(false);
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>([]);

  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  const [statuses, setStatuses] = useState<{id: string, name: string}[]>([]);
  const [sources, setSources] = useState<{id: string, name: string}[]>([]);
  const [industries, setIndustries] = useState<{id: string, name: string}[]>([]);

  useEffect(() => {
    if (open && accountId) {
      if (lead) {
        setFormData({
          name: lead.name || "", contact_person: lead.contact_person || "", phone: (lead as any).phone || "", whatsapp: lead.whatsapp || "", email: lead.email || "",
          source: lead.source || "", industry: lead.industry || "", status: lead.status || "", address: lead.address || "",
          area: (lead as any).area || "", city: lead.city || "", state: lead.state || "", country: lead.country || "", pincode: (lead as any).pincode || "",
          latitude: lead.latitude || "", longitude: lead.longitude || ""
        });
      } else {
        setFormData({
          name: "", contact_person: "", phone: "", whatsapp: "+91", email: "", source: "", industry: "", status: "",
          address: "", area: "", city: "", state: "", country: "", pincode: "", latitude: "", longitude: ""
        });
      }
      setTerritoryId((lead as (typeof lead) & { territory_id?: string | null })?.territory_id ?? null);
      setFieldsLoaded(false);
      fetchLookups().finally(() => setFieldsLoaded(true));
      fetchTerritoryData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lead, accountId]);

  async function fetchTerritoryData() {
    if (!accountId) return;
    try {
      const [s, rows, acct] = await Promise.all([
        getAccountTerritorySettings(accountId),
        getTerritoryRows(accountId),
        createClient().from("accounts").select("settings").eq("id", accountId).single(),
      ]);
      setTerritorySettings(s);
      setTerritoryRows(rows);
      setUniqueKeys(readLeadUniqueKeys(acct.data?.settings));
    } catch {
      /* optional enrichment */
    }
  }

  async function fetchLookups() {
    if (!accountId) return;
    const supabase = createClient();
    if (user?.id) {
      await ensureDefaultSectionsAndFields(accountId, 'lead', user.id, supabase);
    }
    const [statusRes, sourceRes, industryRes, tagsRes, cfRes] = await Promise.all([
      supabase.from("lead_statuses").select("id, name").eq("account_id", accountId).order("position"),
      supabase.from("lead_sources").select("id, name").eq("account_id", accountId).order("position"),
      supabase.from("lead_industries").select("id, name").eq("account_id", accountId).order("position"),
      supabase.from("tags").select("*").eq("account_id", accountId).order("name"),
      supabase.from("custom_fields").select("*").eq("account_id", accountId).eq("module_name", "lead").order("position", { ascending: true }).order("created_at", { ascending: true })
    ]);

    if (statusRes.data) {
      setStatuses(statusRes.data);
      // New leads default to the "New" status (or the first configured status).
      if (!lead) {
        const def =
          statusRes.data.find((s) => s.name.toLowerCase() === "new")?.name ||
          statusRes.data[0]?.name ||
          "";
        if (def) setFormData((prev) => (prev.status ? prev : { ...prev, status: def }));
      }
    }
    if (sourceRes.data) setSources(sourceRes.data);
    if (industryRes.data) setIndustries(industryRes.data);
    if (tagsRes.data) setTags(tagsRes.data);

    if (cfRes.data) {
      setCustomFields(cfRes.data as CustomField[]);
      if (lead?.id) {
        const { data: values } = await supabase
          .from("lead_custom_values")
          .select("custom_field_id, value")
          .eq("lead_id", lead.id);

        if (values) {
          const map: Record<string, string> = {};
          values.forEach((v) => {
            if (v.value !== null) {
              map[v.custom_field_id] = String(v.value);
            }
          });
          setCustomValues(map);
        }
      } else {
        setCustomValues({});
      }
    }
  }

  // Inline "Create new" for the Source / Industry lookups — insert the value and
  // return it so SearchableSelect can select it immediately, no trip to Settings.
  async function createLeadLookup(
    table: 'lead_sources' | 'lead_industries',
    name: string,
  ): Promise<{ value: string; label: string } | null> {
    if (!accountId) return null;
    const supabase = createClient();
    const { data, error } = await supabase
      .from(table)
      .insert({ account_id: accountId, name })
      .select('id, name')
      .single();
    if (error || !data) {
      toast.error(error?.message || 'Could not create');
      return null;
    }
    if (table === 'lead_sources') setSources((prev) => [...prev, data]);
    else setIndustries((prev) => [...prev, data]);
    return { value: data.name, label: data.name };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId || !user?.id) {
      toast.error("You must be logged in to an account to save a lead");
      return;
    }
    // Honour the Required toggle on the predefined Name field.
    const nameRequired = customFields.find((f) => f.system_key === 'name')?.is_required ?? true;
    if (nameRequired && !formData.name.trim()) {
      toast.error("Business / Lead Name is required");
      return;
    }
    if (isModuleEnabled('whatsapp') && !formData.whatsapp.trim()) {
      toast.error("WhatsApp Number is required");
      return;
    }

    const errorMsg = validateRequiredCustomFields(customFields, customValues, formData);
    if (errorMsg) {
      toast.error(errorMsg);
      return;
    }

    setIsSubmitting(true);
    const supabase = createClient();

    const defaultStatusName =
      statuses.find((s) => s.name.toLowerCase() === "new")?.name || statuses[0]?.name || "New";

    // Core fields common to create + edit. Owner, collaborators and status are
    // deliberately NOT here: they are set at creation (defaults) or edited on the
    // lead's detail page — never reassigned by a plain edit of the core details.
    const basePayload = {
      account_id: accountId,
      name: formData.name.trim(),
      contact_person: formData.contact_person.trim() || null,
      phone: formData.phone.trim() || null,
      whatsapp: formData.whatsapp.trim() || null,
      email: formData.email.trim() || null,
      source: formData.source.trim() || null,
      industry: formData.industry.trim() || null,
      address: formData.address.trim() || null,
      area: formData.area.trim() || null,
      city: formData.city.trim() || null,
      state: formData.state.trim() || null,
      country: formData.country.trim() || null,
      pincode: formData.pincode.trim() || null,
      latitude: formData.latitude.trim() || null,
      longitude: formData.longitude.trim() || null,
      ...(showTerritoryCascade ? { territory_id: territoryId } : {}),
    };

    // Duplicate guard — block a save when ANY ticked field already exists on
    // another lead in this account. Nothing is ticked by default: leads had no
    // duplicate checking at all before 2026-10-05, so an account only starts
    // rejecting saves once an admin opts in. Phone is not checked here — a
    // unique index enforces it unconditionally, and 23505 is handled below.
    for (const field of LEAD_UNIQUE_KEYS) {
      if (!uniqueKeys.includes(field.key)) continue;
      const keyVal = (field.key === "email" ? formData.email : formData.name).trim();
      if (!keyVal) continue;

      const escaped = keyVal.replace(/[%_\\]/g, "\\$&");
      let q = supabase
        .from("leads")
        .select("id")
        .eq("account_id", accountId)
        .ilike(field.column, escaped);
      if (lead?.id) q = q.neq("id", lead.id);
      const { data: dup } = await q.limit(1);
      if (dup && dup.length > 0) {
        toast.error(`A lead with this ${field.label} already exists.`);
        setIsSubmitting(false);
        return;
      }
    }

    let savedId = lead?.id;
    let saveError = null;

    if (lead?.id) {
      // Edit: never touch owner_id / collaborator_ids / status here.
      const { error } = await supabase.from("leads").update(basePayload).eq("id", lead.id);
      saveError = error;
    } else {
      // Create: owner defaults to the creator, no collaborators, status = New.
      const { data, error } = await supabase
        .from("leads")
        .insert({
          ...basePayload,
          owner_id: user.id,
          user_id: user.id,
          collaborator_ids: [],
          status: formData.status.trim() || defaultStatusName || null,
        })
        .select("id")
        .single();
      saveError = error;
      if (data) savedId = data.id;
    }

    if (saveError) {
      // 23505 is the unique index on (account_id, phone_normalized), or the
      // database backstop for a ticked field. Raw Postgres text helps nobody.
      if ((saveError as { code?: string }).code === "23505") {
        toast.error(
          saveError.message.includes("phone_normalized")
            ? "A lead with this contact number already exists."
            : saveError.message,
        );
      } else {
        toast.error("Failed to save lead: " + saveError.message);
      }
    } else if (savedId) {
      const lid = savedId;
      // Custom values + activity log are independent → run them together (was:
      // delete, insert, then log = 3 sequential trips). Builders are thenable.
      const post: PromiseLike<unknown>[] = [];
      const cfUpserts = Object.entries(customValues)
        .filter(([_, val]) => val !== undefined && val !== null && String(val).trim() !== "")
        .map(([fieldId, val]) => ({ lead_id: lid, custom_field_id: fieldId, value: String(val) }));
      if (cfUpserts.length > 0) {
        // Upsert current + delete cleared (disjoint rows, run together).
        // UNIQUE(lead_id, custom_field_id) backs the upsert.
        const keepIds = cfUpserts.map(c => c.custom_field_id);
        post.push((async () => {
          let del = supabase.from("lead_custom_values").delete().eq("lead_id", lid);
          if (keepIds.length > 0) del = del.not('custom_field_id', 'in', `(${keepIds.join(',')})`);
          await Promise.all([
            del,
            supabase.from("lead_custom_values").upsert(cfUpserts, { onConflict: 'lead_id,custom_field_id' }),
          ]);
        })());
      }
      // Activity log — bookkeeping; never fail the save on it.
      post.push(
        logModuleActivity(supabase, {
          moduleName: "lead",
          recordId: lid,
          action: lead ? "updated" : "created",
          message: lead ? `Lead details updated` : `Lead created`,
        }).catch(() => {}),
      );
      await Promise.all(post);

      toast.success(lead ? "Lead updated successfully!" : "Lead added successfully!");
      onOpenChange(false);
      onSaved(savedId);
    }
    setIsSubmitting(false);
  }

  const GEO_SYSTEM_KEYS = ['country', 'state', 'city', 'area'];
  const renderedCustomFields = useMemo(() => {
    // Business / Lead Name IS the company for a lead, so the separate "Company" field is
    // dropped from the form (a DB trigger keeps leads.company mirrored to leads.name).
    const base = customFields.filter((f) => f.system_key !== 'company');
    return showTerritoryCascade
      ? base.filter((f) => !(f.system_key && GEO_SYSTEM_KEYS.includes(f.system_key)))
      : base;
  }, [customFields, showTerritoryCascade]);

  // Imported, not copy-pasted. The same literal used to appear in six form
  // files; the renderer falls back to the 2-column dialog grid when undefined.
  const fieldGrid = asPage ? FORM_GRID_PAGE : undefined;

  const formContent = (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="grid gap-4 py-2">
        {!fieldsLoaded ? (
          <div className="space-y-6" aria-hidden="true">
            <div className="h-4 w-32 rounded bg-muted animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="space-y-2">
                  <div className="h-3 w-24 rounded bg-muted animate-pulse" />
                  <div className="h-9 w-full rounded bg-muted animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ) : (
        <>
        <CustomFieldsSectionRenderer
          accountId={accountId}
          moduleName="lead"
          fieldGridClassName={fieldGrid}
          customFields={renderedCustomFields}
          customValues={customValues}
          onChange={(fieldId, val) =>
            setCustomValues((prev) => ({ ...prev, [fieldId]: val }))
          }
          formData={{
            name: formData.name,
            contact_person: formData.contact_person,
            whatsapp: formData.whatsapp,
            email: formData.email,
            status: formData.status,
            source: formData.source,
            industry: formData.industry,
            address: formData.address,
            city: formData.city,
            state: formData.state,
            country: formData.country,
            pincode: formData.pincode,
          }}
          onFormDataChange={(key, val) => {
            setFormData((prev) => ({ ...prev, [key]: val }));
          }}
          renderCustomSystemField={(fld) => {
            const k = (fld.system_key || '').toLowerCase();
            const nameLower = (fld.field_name || '').toLowerCase();
            if (k === 'status' || k === 'lead_status' || nameLower === 'lead status' || nameLower === 'status') {
              // Status is not chosen on the form. New leads default to "New"; the
              // status is changed afterwards on the lead's detail page.
              return null;
            }
            if (k === 'source' || k === 'lead_source' || nameLower === 'lead source' || nameLower === 'source') {
              return (
                <SearchableSelect
                  value={formData.source}
                  onChange={(val) => setFormData((prev) => ({ ...prev, source: val }))}
                  options={sources.map((s) => ({ value: s.name, label: s.name }))}
                  placeholder="Select source..."
                  onCreateOption={(name) => createLeadLookup('lead_sources', name)}
                  createLabel="source"
                />
              );
            }
            if (k === 'industry' || k === 'lead_industry' || nameLower === 'industry' || nameLower === 'lead industry') {
              return (
                <SearchableSelect
                  value={formData.industry}
                  onChange={(val) => setFormData((prev) => ({ ...prev, industry: val }))}
                  options={industries.map((i) => ({ value: i.name, label: i.name }))}
                  placeholder="Select industry..."
                  onCreateOption={(name) => createLeadLookup('lead_industries', name)}
                  createLabel="industry"
                />
              );
            }
            if (k === 'city' || nameLower === 'city') {
              return (
                <Input
                  value={formData.city}
                  onChange={(e) => setFormData((prev) => ({ ...prev, city: e.target.value }))}
                  onBlur={(e) => {
                    const val = e.target.value.toLowerCase().trim();
                    if (!val) return;
                    const cityLookup: Record<string, { state: string; country: string }> = {
                      mumbai: { state: 'Maharashtra', country: 'India' },
                      delhi: { state: 'Delhi', country: 'India' },
                      bangalore: { state: 'Karnataka', country: 'India' },
                      pune: { state: 'Maharashtra', country: 'India' },
                      ahmedabad: { state: 'Gujarat', country: 'India' },
                      chennai: { state: 'Tamil Nadu', country: 'India' },
                      'new york': { state: 'New York', country: 'United States' },
                      london: { state: 'England', country: 'United Kingdom' },
                      dubai: { state: 'Dubai', country: 'United Arab Emirates' },
                    };
                    if (cityLookup[val]) {
                      setFormData((prev) => ({
                        ...prev,
                        state: prev.state || cityLookup[val].state,
                        country: prev.country || cityLookup[val].country,
                      }));
                    }
                  }}
                />
              );
            }
            if (k === 'phone') {
              return (
                <Input
                  value={formData.phone}
                  onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                  placeholder="+1 234 567 8900"
                />
              );
            }
            if (k === 'whatsapp') {
              if (!isModuleEnabled('whatsapp')) return null;
              fld.is_required = true;
              return (
                <div className="space-y-1">
                  <Input
                    value={formData.whatsapp}
                    onChange={(e) => {
                      setFormData((prev) => ({ ...prev, whatsapp: e.target.value }));
                      setSameAsPhone(false);
                    }}
                    placeholder="+91..."
                  />
                  <div className="flex items-center gap-2 mt-2">
                    <label
                      htmlFor="lead-sameAsPhone"
                      data-touch-target
                      className="inline-flex h-11 w-11 md:h-auto md:w-auto cursor-pointer items-center justify-center"
                    >
                      <input
                        type="checkbox"
                        id="lead-sameAsPhone"
                        checked={sameAsPhone}
                        onChange={(e) => {
                          setSameAsPhone(e.target.checked);
                          if (e.target.checked) setFormData((prev) => ({ ...prev, whatsapp: prev.phone }));
                        }}
                      />
                    </label>
                    <Label htmlFor="lead-sameAsPhone" className="text-xs text-muted-foreground">Same as Phone Number</Label>
                  </div>
                </div>
              );
            }
            return undefined;
          }}
        />

        {showTerritoryCascade && (
          <FormSection title="Territory (Geography)">
              <TerritoryPicker
                rows={territoryRows}
                settings={territorySettings}
                value={territoryId}
                onChange={setTerritoryId}
                onPathResolve={(pathTerritories) => {
                  let c = '', s = '', t = '', a = '';
                  pathTerritories.forEach(terr => {
                    if (terr.level === 1) c = terr.name;
                    else if (terr.level === 2) s = terr.name;
                    else if (terr.level === 3) t = terr.name;
                    else if (terr.level === 4) a = terr.name;
                  });
                  // Moved to a different territory: a level the new one does not
                  // reach must not keep the old name, or a lead moved from an
                  // area to its city still reads (and filters) as in that area.
                  const moved = pathTerritories.length > 0
                    && pathTerritories[pathTerritories.length - 1].id !== (lead?.territory_id ?? null);
                  const on = (level: number) =>
                    territorySettings.levels.some((l) => l.position === level && l.enabled);
                  const next = (level: number, name: string, old: string) =>
                    name || (moved && on(level) ? '' : old);
                  setFormData((prev) => ({
                    ...prev,
                    country: next(1, c, prev.country),
                    state: next(2, s, prev.state),
                    city: next(3, t, prev.city),
                    area: next(4, a, prev.area)
                  }));
                }}
              />
            </FormSection>
        )}

        <FormSection title="GPS Coordinates (Optional)">
          {/* Reference migration for FormField. What this replaced: two
              hand-written label blocks on `space-y-2` (the renderer above uses
              1.5, FormActions uses 4), and `h-8 text-xs` on both inputs — so
              these two fields were visibly smaller than every other field on
              the same form. */}
          <FormGrid variant="dialog">
            <FormField label="Latitude" hint="Decimal degrees, e.g. 19.0760">
              <Input
                value={formData.latitude}
                onChange={(e) => setFormData((prev) => ({ ...prev, latitude: e.target.value }))}
                placeholder="e.g. 19.0760"
                inputMode="decimal"
              />
            </FormField>
            <FormField label="Longitude" hint="Decimal degrees, e.g. 72.8777">
              <Input
                value={formData.longitude}
                onChange={(e) => setFormData((prev) => ({ ...prev, longitude: e.target.value }))}
                placeholder="e.g. 72.8777"
                inputMode="decimal"
              />
            </FormField>
          </FormGrid>
        </FormSection>
        </>
        )}
      </div>
      <FormActions
        submit
        onCancel={() => onOpenChange(false)}
        saving={isSubmitting}
        saveLabel={lead ? 'Save Changes' : 'Create Lead'}
      />
    </form>
  );

  if (asPage) {
    return (
      <FormPageShell
        icon={UserPlus}
        title={lead ? 'Edit Lead' : 'Add New Lead'}
        subtitle={lead ? 'Update lead details below.' : 'Create a new lead in your CRM.'}
        onBack={() => onOpenChange(false)}
        width="none"
      >
        {formContent}
      </FormPageShell>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{lead ? "Edit Lead" : "Add New Lead"}</DialogTitle>
        </DialogHeader>
        {formContent}
      </DialogContent>
    </Dialog>
  );
}
