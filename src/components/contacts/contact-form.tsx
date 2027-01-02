'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { codePlaceholder } from '@/lib/codes/auto-codes';
import {
  canEditParentByHand,
  eligibleParents,
  effectiveMappingMode,
  areaAndAbove,
  suppliesOthers,
  supplyAreasAfterSave,
  type AreaHolder,
  type MappingMode,
} from '@/lib/customers/mapping';

/** Just enough of a customer to offer them as a supplier. */
type ParentCandidate = { id: string; company: string | null; name: string | null; hierarchy_level: number | null };
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows';
import { getCurrencySymbol } from '@/lib/currency';
import { PERMISSIONS } from '@/lib/auth/permissions-registry';
import { toast } from 'sonner';
import { CollaboratorsSelect } from '@/components/ui/collaborators-select';
import {
  CUSTOMER_UNIQUE_KEYS,
  readCustomerUniqueKeys,
  type CustomerUniqueKey,
} from '@/lib/dedupe/unique-keys';
import type { Contact, Tag, ContactTag, CustomField, Profile } from '@/types';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { TerritoryPicker } from '@/components/territories/territory-picker';
import { getTerritoryRows, getAccountTerritorySettings } from '@/lib/territories/api';
import { enabledLevels } from '@/lib/territories/settings';
import { DEFAULT_TERRITORY_SETTINGS } from '@/lib/territories/settings';
import type { Territory, TerritorySettings } from '@/lib/territories/types';
import { CustomFieldInput } from '@/components/ui/custom-field-input';
import { CustomFieldsSectionRenderer } from '@/components/custom-fields/custom-fields-section-renderer';
import { validateRequiredCustomFields, ensureDefaultSectionsAndFields } from '@/lib/custom-fields';
import {
  BUYING_STATUS_OPTIONS,
  hasValidReason,
  isBuyingStatusEnabled,
  normalizeBuyingStatus,
  requiresReason,
  type BuyingStatus,
} from '@/lib/customers/buying-status';
import {
  findExistingContact,
  isExactMatch,
  isUniqueViolation,
  type ExistingContact,
} from '@/lib/contacts/dedupe';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PortalAccessBlock } from '@/components/contacts/portal-access-block';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, Users } from 'lucide-react';
import { errorMessage } from '@/lib/errors/message';
import {
  FormPageShell,
  FormActions,
  FormSection,
  FormGrid,
  FormField,
  FORM_GRID_PAGE,
  FORM_GRID_DIALOG,
} from '@/components/shared';
import {
  controlHeightClassName,
  controlSurfaceClassName,
  controlTextClassName,
} from '@/components/ui/control-base';

interface ContactFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asPage?: boolean;
  contact?: Contact | null;
  contactTags?: ContactTag[];
  onSaved: () => void;
  /** Open an existing contact's detail view — used by the duplicate
   *  notice to jump to the contact that already owns this number. */
  onViewExisting?: (contactId: string) => void;
}

export function ContactForm({
  open,
  onOpenChange: onOpenChangeProp,
  asPage = false,
  contact,
  contactTags = [],
  onSaved,
  onViewExisting,
}: ContactFormProps) {
  const supabase = createClient();
  // A DMS-access write happens while this form is open. The page's reload must
  // not run then (the effect below resets every field when `contact` changes
  // and would wipe unsaved edits), so it is deferred to when the form closes.
  const portalChangedRef = useRef(false);
  const onOpenChange = (o: boolean) => {
    onOpenChangeProp(o);
    if (!o && portalChangedRef.current) {
      portalChangedRef.current = false;
      onSaved();
    }
  };
  const { accountId, user, isModuleEnabled, hasPermission, defaultCurrency, hasSFA, account, canEditSettings } = useAuth();
  // These three fields decide what a customer owes, so the database refuses to change
  // them without the matching permission. Mirror that here rather than letting someone
  // fill in a value that will be rejected on save.
  const currencySymbol = getCurrencySymbol(defaultCurrency);
  const isEditingExisting = Boolean(contact?.id);
  const canEditCreditTerms = !isEditingExisting || hasPermission(PERMISSIONS.CUSTOMERS.MANAGE_CREDIT);
  const canEditOpeningBalance = !isEditingExisting || hasPermission(PERMISSIONS.CUSTOMERS.EDIT_OPENING_BALANCE);
  const isEdit = !!contact;
  // The geography cascade (Country → State → City) is shown on EVERY plan, not
  // just when the WFA "Territory Master" module is on — the hierarchy is seeded
  // for every account, so customers/leads get the same dropdowns instead of
  // plain placeholder text (see `showTerritoryCascade` below).

  const [name, setName] = useState('');          // contact person
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('+91');
  const [sameAsPhone, setSameAsPhone] = useState(false);
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');    // company / firm name (primary)
  const [address, setAddress] = useState('');
  const [area, setArea] = useState('');
  const [city, setCity] = useState('');
  const [stateField, setStateField] = useState('');
  const [country, setCountry] = useState('');
  const [pincode, setPincode] = useState('');
  const [gstNumber, setGstNumber] = useState('');   // customer GSTIN (party_gstin source for orders)
  const [customerCode, setCustomerCode] = useState('');
  // Extra employees who may work this customer, as AUTH user ids (what RLS
  // compares against). The single main owner stays employee_id, so reports,
  // targets and sales credit are untouched.
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>([]);
  // Which fields must be unique (Extra Settings → Prevent duplicate records).
  // Several can be ticked; ANY match blocks the save.
  const [uniqueKeys, setUniqueKeys] = useState<CustomerUniqueKey[]>(['name']);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  
  // Payment Module Financials
  const [creditLimit, setCreditLimit] = useState('');
  const [creditDays, setCreditDays] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  // Price Lists (v5): the customer's assigned list (SFA line only). null = catalogue price.
  const [priceListId, setPriceListId] = useState<string | null>(null);
  const [priceLists, setPriceLists] = useState<{ id: string; name: string }[]>([]);
  
  const [saving, setSaving] = useState(false);

  // Duplicate-phone detection for NEW contacts. `exact` (same digits)
  // hard-blocks the save; a fuzzy trunk-variant match only warns. The
  // DB unique index (migration 022) is the real backstop — this is the
  // friendly heads-up before we get there.
  const [dupMatch, setDupMatch] = useState<
    { contact: ExistingContact; exact: boolean } | null
  >(null);
  const [checkingDup, setCheckingDup] = useState(false);

  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  // Hold the whole form body until custom-field defs load, so the async section
  // renderer and the hardcoded GPS/Financial sections paint together (no flash
  // of the lower sections before Primary Details).
  const [fieldsLoaded, setFieldsLoaded] = useState(false);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  // Order-hierarchy config drives the Customer Level field's visibility.
  const [hierarchy, setHierarchy] = useState<{ enabled: boolean; levels: { position: number; name: string }[] }>({ enabled: false, levels: [] });
  const [hierarchyLevel, setHierarchyLevel] = useState<number | null>(null);
  // Customer mapping: who supplies this customer. In manual mode a human picks
  // it here; in beat mode the database owns it and this box is read-only.
  const [mappingMode, setMappingMode] = useState<MappingMode>('off');
  const [parentId, setParentId] = useState<string | null>(null);
  // Buying Status. `originalBuyingStatus` is kept so the save only calls
  // set_buying_status when a human actually changed it — writing it on every
  // save would LOCK the row, and the lock stops order history from ever
  // updating the status again.
  const [buyingStatus, setBuyingStatus] = useState<BuyingStatus>('yet_to_buy');
  const [buyingStatusReason, setBuyingStatusReason] = useState('');
  const [originalBuyingStatus, setOriginalBuyingStatus] = useState<BuyingStatus>('yet_to_buy');
  const [parentCandidates, setParentCandidates] = useState<ParentCandidate[]>([]);
  // By-area mapping: who supplies which area. null = not loaded (or not an
  // admin, who alone may change it), and then the form leaves it alone.
  const [areaHolders, setAreaHolders] = useState<AreaHolder[] | null>(null);
  const [supplyChoice, setSupplyChoice] = useState<string | null | undefined>(undefined);

  // Assignment Mode config
  const [assignmentMode, setAssignmentMode] = useState<'area' | 'direct'>('area');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [employeeId, setEmployeeId] = useState<string>('');

  // Territory Master — the configured geography hierarchy that replaces the flat
  // country/state/city/area text fields (rendered dynamically, no hardcoded fields).
  const [territorySettings, setTerritorySettings] = useState<TerritorySettings>(DEFAULT_TERRITORY_SETTINGS);
  const [territoryRows, setTerritoryRows] = useState<Territory[]>([]);
  const [territoryId, setTerritoryId] = useState<string | null>(null);
  const [needsTerritoryReview, setNeedsTerritoryReview] = useState(false);
  // Data-driven: show the cascade once the hierarchy has levels + rows, on any plan.
  const showTerritoryCascade = enabledLevels(territorySettings).length > 0 && territoryRows.length > 0;
  // Area-wise assignment derives each customer's rep from their territory, so a
  // territory is mandatory. Read the AUTHORITATIVE setting (territory_settings via
  // getAccountTerritorySettings), not the stale top-level settings.assignment_mode.
  const isAreaWise = territorySettings.assignment_mode !== 'direct';
  const buyingStatusOn = isBuyingStatusEnabled(account?.settings);

  // "Supplies this area": asked here, so that a new distributor does not have to
  // be set up a second time on the Mapping screen.
  const territoryById = useMemo(() => new Map(territoryRows.map((t) => [t.id, t])), [territoryRows]);
  const originalLevel = contact?.hierarchy_level ?? null;
  const currentSupplyAreas = (areaHolders ?? [])
    .filter((h) => h.parent_contact_id === contact?.id)
    .map((h) => h.territory_id);
  const otherSuppliersOf = (areaId: string | null) =>
    (areaHolders ?? [])
      .filter((h) => h.territory_id === areaId && h.hierarchy_level === hierarchyLevel && h.parent_contact_id !== contact?.id)
      .map((h) => parentCandidates.find((p) => p.id === h.parent_contact_id))
      .filter((p): p is ParentCandidate => !!p);
  const supplies = suppliesOthers(hierarchyLevel, hierarchy.levels);
  const showSupplyArea = areaHolders != null && hierarchy.enabled && supplies && showTerritoryCascade;
  const supplyAreas = supplyAreasAfterSave({
    isNew: !isEdit,
    supplies,
    level: hierarchyLevel,
    originalLevel,
    territoryId,
    originalTerritoryId: (contact as { territory_id?: string | null } | null | undefined)?.territory_id ?? null,
    current: currentSupplyAreas,
    ownAreaTaken: otherSuppliersOf(territoryId).length > 0,
    choice: supplyChoice,
  });

  // When Territory Master is enabled, the flat country/state/city/area system
  // fields are replaced by the Territory picker — hide them from the shared
  // custom-fields renderer (Customer form only; the shared renderer is untouched).
  const GEO_SYSTEM_KEYS = ['country', 'state', 'city', 'area'];
  const renderedCustomFields = useMemo(() => {
    let fields = showTerritoryCascade
      ? customFields.filter((f) => !(f.system_key && GEO_SYSTEM_KEYS.includes(f.system_key)))
      : customFields;

    // Customer Level is drawn by hand in the Sales channel section below, so it
    // is dropped here or it would appear twice.
    //
    // The founder, 2026-11-04: Customer Level "is not visible when we edit the
    // customer". It reached this form only as a row in `custom_fields`, and the
    // section renderer drops any field with is_active === false — so a
    // predefined row deactivated on a tenant before predefined fields were
    // locked stays invisible forever, with no way for an admin to get it back.
    // Drawing it directly makes it independent of that row, the same way
    // "Supplied By", "Also Assigned To" and "Assign Employee" already are. The
    // row itself is left alone so Manage Column and Field Settings are
    // unchanged.
    fields = fields.filter((f) => f.system_key !== 'hierarchy_level');

    fields = [
      ...fields,
      {
        id: 'sys-collaborator_ids',
        account_id: accountId || '',
        module_name: 'contact',
        // `field_name`, not `name`: CustomFieldsSectionRenderer labels every
        // field from `field.field_name`. These two synthetic fields used `name`
        // and the `as unknown as CustomField` cast hid it from the compiler, so
        // both rendered an EMPTY label once the inline <Label>s were removed.
        field_name: 'Also Assigned To',
        system_key: 'collaborator_ids',
        field_type: 'select',
        is_system: true,
        is_active: true,
        is_required: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as unknown as CustomField,
    ];

    if (assignmentMode === 'direct') {
      fields = [
        ...fields,
        {
          id: 'sys-employee_id',
          account_id: accountId || '',
          module_name: 'contact',
          field_name: 'Assign Employee',
          system_key: 'employee_id',
          field_type: 'select',
          is_system: true,
          is_active: true,
          is_required: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as unknown as CustomField
      ];
    }
    return fields;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customFields, showTerritoryCascade, assignmentMode, accountId]);

  useEffect(() => {
    if (open && accountId) {
      setName(contact?.name ?? '');
      setPhone(contact?.phone ?? '');
      setWhatsapp(contact?.whatsapp ?? '+91');
      setEmail(contact?.email ?? '');
      setCompany(contact?.company ?? '');
      setAddress(contact?.address ?? '');
      setArea(contact?.area ?? '');
      setCity(contact?.city ?? '');
      setStateField(contact?.state ?? '');
      setCountry(contact?.country ?? '');
      setPincode(contact?.pincode ?? '');
      setGstNumber((contact as any)?.gst_number ?? '');
      setCustomerCode((contact as any)?.customer_code ?? '');
      setLatitude(contact?.latitude != null ? String(contact.latitude) : '');
      setLongitude(contact?.longitude != null ? String(contact.longitude) : '');
      setCreditLimit((contact as any)?.credit_limit != null ? String((contact as any).credit_limit) : '');
      setCreditDays((contact as any)?.credit_days != null ? String((contact as any).credit_days) : '');
      setOpeningBalance((contact as any)?.opening_balance != null ? String((contact as any).opening_balance) : '');
      setHierarchyLevel(contact?.hierarchy_level ?? null);
      setParentId((contact as { parent_id?: string | null })?.parent_id ?? null);
      {
        const bs = normalizeBuyingStatus((contact as { buying_status?: unknown })?.buying_status);
        setBuyingStatus(bs);
        setOriginalBuyingStatus(bs);
        setBuyingStatusReason(
          (contact as { buying_status_reason?: string | null })?.buying_status_reason ?? '',
        );
      }
      setPriceListId((contact as any)?.price_list_id ?? null);
      setEmployeeId(contact?.employee_id ?? '');
      setCollaboratorIds(
        Array.isArray((contact as { collaborator_ids?: string[] })?.collaborator_ids)
          ? ((contact as { collaborator_ids?: string[] }).collaborator_ids as string[])
          : []
      );
      setDupMatch(null);
      setTerritoryId((contact as Contact & { territory_id?: string | null })?.territory_id ?? null);
      setNeedsTerritoryReview(!!(contact as Contact & { needs_territory_review?: boolean })?.needs_territory_review);
      setFieldsLoaded(false);
      fetchCustomFields().finally(() => setFieldsLoaded(true));
      fetchSettingsConfig();
      fetchTerritoryData();
      setSupplyChoice(undefined);
      setAreaHolders(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact, accountId]);

  async function fetchTerritoryData() {
    if (!accountId) return;
    try {
      const [s, rows] = await Promise.all([
        getAccountTerritorySettings(accountId),
        getTerritoryRows(accountId),
      ]);
      setTerritorySettings(s);
      setTerritoryRows(rows);
    } catch {
      /* territory data is optional enrichment; ignore load failure */
    }
  }

  async function fetchSettingsConfig() {
    if (!accountId) return;
    const [acctRes, profRes] = await Promise.all([
      supabase.from('accounts').select('settings').eq('id', accountId).single(),
      supabase.from('profiles').select('*').order('full_name')
    ]);
    const os = acctRes.data?.settings?.order_settings;
    setHierarchy({ enabled: !!os?.hierarchy_enabled, levels: Array.isArray(os?.levels) ? os.levels : [] });
    setAssignmentMode(acctRes.data?.settings?.assignment_mode || 'area');
    setUniqueKeys(readCustomerUniqueKeys(acctRes.data?.settings));
    setProfiles((profRes.data || []) as Profile[]);
    // Customer mapping. Only fetched when the account has chosen a mode, so a
    // tenant with mapping off pays nothing for it.
    const mode = effectiveMappingMode(acctRes.data?.settings, hasSFA);
    setMappingMode(mode);
    if (mode !== 'off') {
      const [cands, held] = await Promise.all([
        fetchAllRows<ParentCandidate>((from, to) =>
          supabase
            .from('contacts')
            .select('id, company, name, hierarchy_level')
            .eq('account_id', accountId)
            .neq('is_active', false)
            .order('company')
            .order('id')
            .range(from, to),
        ),
        mode === 'area' && canEditSettings
          ? fetchAllRows<AreaHolder>((from, to) =>
              supabase
                .from('customer_channel_parents')
                .select('territory_id, hierarchy_level, parent_contact_id')
                .eq('account_id', accountId)
                .order('territory_id')
                .order('hierarchy_level')
                .order('parent_contact_id')
                .range(from, to),
            )
          : null,
      ]);
      setParentCandidates(cands.rows);
      setAreaHolders(held && !held.error ? held.rows : null);
    }
    // Price Lists (v5) are an SFA-line feature; only load them there.
    if (hasSFA) {
      const { data: pls } = await supabase
        .from('price_lists')
        .select('id, name')
        .eq('account_id', accountId)
        .eq('active', true)
        .order('name');
      setPriceLists((pls ?? []) as { id: string; name: string }[]);
    }
  }

  // Look up an existing contact with this number (new contacts only).
  // Runs on blur so we don't query on every keystroke.
  async function checkDuplicate() {
    if (isEdit || !accountId) return;
    const value = phone.trim();
    if (!value) {
      setDupMatch(null);
      return;
    }
    setCheckingDup(true);
    try {
      const existing = await findExistingContact(supabase, accountId, value);
      setDupMatch(
        existing
          ? { contact: existing, exact: isExactMatch(existing, value) }
          : null,
      );
    } finally {
      setCheckingDup(false);
    }
  }

  async function fetchCustomFields() {
    if (!accountId) return;
    if (user?.id) {
      await ensureDefaultSectionsAndFields(accountId, 'contact', user.id, supabase);
    }
    const { data: fields } = await supabase
      .from('custom_fields')
      .select('*')
      .eq('account_id', accountId)
      .eq('module_name', 'contact')
      .order('position', { ascending: true })
      .order('created_at', { ascending: true });
    
    if (fields) {
      setCustomFields(fields as CustomField[]);
      
      if (isEdit && contact?.id) {
        const { data: values } = await supabase
          .from('contact_custom_values')
          .select('*')
          .eq('contact_id', contact.id);
          
        if (values) {
          const vals: Record<string, string> = {};
          values.forEach((v) => {
            if (v.value) vals[v.custom_field_id] = v.value;
          });
          setCustomValues(vals);
        }
      } else {
        setCustomValues({});
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const formDataMap = {
      company,
      name,
      phone,
      whatsapp,
      email,
      hierarchy_level: hierarchyLevel,
      address,
      area,
      city,
      state: stateField,
      country,
      pincode,
      employee_id: assignmentMode === 'direct' ? (employeeId || null) : null,
      collaborator_ids: collaboratorIds,
    };

    const cfError = validateRequiredCustomFields(renderedCustomFields, customValues, formDataMap);
    if (cfError) {
      toast.error(cfError);
      return;
    }
    if (hierarchy.enabled && hierarchyLevel == null) {
      toast.error('Customer Level is required when secondary sales is enabled');
      return;
    }
    // Checked here rather than letting the save bounce: the reason is mandatory
    // in the database (contacts_blacklist_needs_reason), so a save without one
    // can only fail, and it would fail after the rest of the form was written.
    if (
      buyingStatusOn && isEdit
      && buyingStatus !== originalBuyingStatus
      && requiresReason(buyingStatus)
      && !hasValidReason(buyingStatusReason)
    ) {
      toast.error('Give a reason for blacklisting this customer.');
      return;
    }

    if (!isEdit && dupMatch?.exact) {
      toast.error('A customer with this phone number already exists');
      return;
    }
    
    if (isModuleEnabled('whatsapp') && !whatsapp.trim()) {
      toast.error('WhatsApp Number is required');
      return;
    }

    // Area-wise assignment: every customer must have a territory/area so a rep can
    // be derived from it. Only enforced when the territory picker is actually shown.
    if (isAreaWise && showTerritoryCascade && !territoryId) {
      toast.error('Please assign a territory/area — your account assigns customers area-wise.');
      return;
    }

    if (!accountId || !user) {
      toast.error('Not authenticated');
      return;
    }

    // Duplicate guard — block a save when ANY ticked field already exists on
    // another customer in this account (fields chosen in Extra Settings). Phone
    // duplicates are handled separately above, and the database enforces all of
    // this again so a race or an import cannot slip past.
    for (const field of CUSTOMER_UNIQUE_KEYS) {
      if (!uniqueKeys.includes(field.key)) continue;
      const keyVal = (field.key === 'code' ? customerCode : name).trim();
      if (!keyVal) continue;

      const escaped = keyVal.replace(/[%_\\]/g, '\\$&');
      let q = supabase
        .from('contacts')
        .select('id')
        .eq('account_id', accountId)
        .ilike(field.column, escaped);
      if (isEdit && contact) q = q.neq('id', contact.id);
      const { data: dup } = await q.limit(1);
      if (dup && dup.length > 0) {
        toast.error(`A customer with this ${field.label} already exists.`);
        return;
      }
    }

    setSaving(true);

    try {
      // Direct Supabase writes — the app's standard CRUD pattern (the old
      // useContacts/ApplicationProvider path was never wired up, and the
      // edit path did nothing at all).
      const fields = {
        name: name.trim() || null,          // contact person
        phone: phone.trim(),
        whatsapp: whatsapp.trim() || null,
        email: email.trim() || null,
        company: company.trim() || null,    // company / firm name
        address: address.trim() || null,
        area: area.trim() || null,
        city: city.trim() || null,
        state: stateField.trim() || null,
        country: country.trim() || null,
        pincode: pincode.trim() || null,
        gst_number: gstNumber.trim() || null,
        customer_code: customerCode.trim() || null,
        latitude: latitude.trim() !== '' ? parseFloat(latitude) : null,
        longitude: longitude.trim() !== '' ? parseFloat(longitude) : null,
        hierarchy_level: hierarchy.enabled ? hierarchyLevel : null,
        // Beat mode: the trigger owns parent_id, so the form must not write it
        // or it would fight the beat on every save.
        ...(mappingMode === 'manual' ? { parent_id: parentId } : {}),
        // Area mode: the trigger works the supplier out from the area, so a
        // value typed here is an OVERRIDE and has to be locked or the next area
        // change silently undoes it. Clearing the box unlocks and hands the
        // customer back to the area rule.
        // Sent only when the box was really changed: sending it on every save
        // locked the supplier of every customer that was merely edited.
        ...(mappingMode === 'area'
          && parentId !== ((contact as { parent_id?: string | null } | null | undefined)?.parent_id ?? null)
          ? { parent_id: parentId, parent_locked: parentId != null }
          : {}),
        ...(hasSFA ? { price_list_id: priceListId } : {}),
        employee_id: assignmentMode === 'direct' ? (employeeId || null) : null,
      collaborator_ids: collaboratorIds,
        // Territory Master (authoritative geography). Clearing the review flag
        // once a territory is chosen resolves any "needs migration" state.
        ...(showTerritoryCascade
          ? { territory_id: territoryId, needs_territory_review: territoryId ? false : needsTerritoryReview }
          : {}),
        ...(isModuleEnabled('payment') ? {
          credit_limit: creditLimit ? parseFloat(creditLimit) : null,
          credit_days: creditDays ? parseInt(creditDays, 10) : null,
          opening_balance: openingBalance ? parseFloat(openingBalance) : 0,
        } : {}),
      };

      let contactId: string;
      // Supabase builders are thenable (PromiseLike), not real Promises.
      const parallel: PromiseLike<unknown>[] = [];

      if (isEdit && contact) {
        // Id known → the contacts UPDATE runs alongside the custom-value write
        // below (different tables). A NEW contact must be inserted first for its id.
        contactId = contact.id;
        parallel.push(
          supabase.from('contacts').update(fields).eq('id', contact.id).then(({ error }) => {
            if (error) throw error;
          }),
        );
      } else {
        const { data: created, error } = await supabase
          .from('contacts')
          .insert({ ...fields, account_id: accountId, user_id: user.id })
          .select('id')
          .single();
        if (error) throw error;
        contactId = created.id;
      }

      // Custom values: replace-all → upsert the current values and delete the
      // cleared ones (disjoint rows, run together). Was delete-all + re-insert;
      // UNIQUE(contact_id, custom_field_id) backs the upsert.
      {
        const cid = contactId;
        const cvRows = Object.entries(customValues)
          .filter(([, v]) => v && v.trim())
          .map(([fieldId, v]) => ({ contact_id: cid, custom_field_id: fieldId, value: v }));
        const keepIds = cvRows.map((c) => c.custom_field_id);
        parallel.push((async () => {
          let del = supabase.from('contact_custom_values').delete().eq('contact_id', cid);
          if (keepIds.length > 0) del = del.not('custom_field_id', 'in', `(${keepIds.join(',')})`);
          const writes: PromiseLike<unknown>[] = [del];
          if (cvRows.length > 0) {
            writes.push(supabase.from('contact_custom_values').upsert(cvRows, { onConflict: 'contact_id,custom_field_id' }));
          }
          await Promise.all(writes);
        })());
      }

      await Promise.all(parallel);

      // Which areas this customer supplies. After the customer itself, because
      // the database checks that the level matches. A new level drops the old
      // areas, so all of them are written again at the new one.
      if (areaHolders != null && hierarchy.enabled) {
        const levelChanged = hierarchyLevel !== originalLevel;
        const gone = levelChanged ? currentSupplyAreas : currentSupplyAreas.filter((id) => !supplyAreas.includes(id));
        const added = levelChanged ? supplyAreas : supplyAreas.filter((id) => !currentSupplyAreas.includes(id));
        let areaError: unknown = null;
        if (gone.length > 0) {
          const { error } = await supabase
            .from('customer_channel_parents')
            .delete()
            .eq('parent_contact_id', contactId)
            .in('territory_id', gone);
          areaError = error;
        }
        if (!areaError && added.length > 0 && hierarchyLevel != null) {
          const { error } = await supabase.from('customer_channel_parents').upsert(
            added.map((id) => ({
              account_id: accountId,
              territory_id: id,
              hierarchy_level: hierarchyLevel,
              parent_contact_id: contactId,
            })),
            { onConflict: 'territory_id,hierarchy_level,parent_contact_id' },
          );
          areaError = error;
        }
        if (areaError) {
          toast.error(errorMessage(areaError, 'Customer saved, but the area they supply was not. Set it on Customer mapping.'));
        }
      }

      // Buying Status goes through its own RPC, never the UPDATE above: the
      // status, the lock and who set it when have to be recorded in one breath,
      // and only set_buying_status is allowed to write the column.
      //
      // Called ONLY when a human actually changed it. Writing it on every save
      // would lock the row, and a locked row stops following order history — so
      // simply editing a customer's phone number would freeze their Buying
      // Status forever.
      if (buyingStatusOn && isEdit && buyingStatus !== originalBuyingStatus) {
        const { error: bsError } = await supabase.rpc('set_buying_status', {
          p_contact_id: contactId,
          p_status: buyingStatus,
          p_reason: requiresReason(buyingStatus) ? buyingStatusReason.trim() : null,
        });
        // The rest of the customer is already saved, so this reports itself
        // rather than pretending the whole save failed.
        if (bsError) {
          toast.error(errorMessage(bsError, 'Customer saved, but Buying Status did not change'));
        } else {
          setOriginalBuyingStatus(buyingStatus);
        }
      }

      toast.success(isEdit ? 'Customer updated' : 'Customer created');
      onOpenChange(false);
      onSaved();
    } catch (err: unknown) {
      const message = errorMessage(err, 'Failed to save customer');
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  // Full-page forms use the horizontal space (up to 4 columns) like the
  // reference SFA product; the dialog form keeps a safe 2-column grid.
  const fieldGrid = asPage ? FORM_GRID_PAGE : undefined;

  const formContent = (
    <form onSubmit={handleSubmit} className="space-y-5 mt-2">
          {!fieldsLoaded ? (
            <div className="space-y-4" aria-hidden="true">
              <div className="h-4 w-32 rounded bg-muted animate-pulse" />
              <div className={fieldGrid ?? FORM_GRID_DIALOG}>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex flex-col gap-1.5">
                    <div className="h-3 w-24 rounded bg-muted animate-pulse" />
                    <div className="h-control w-full rounded bg-muted animate-pulse" />
                  </div>
                ))}
              </div>
            </div>
          ) : (
          <>
          <CustomFieldsSectionRenderer
            accountId={accountId}
            moduleName="contact"
            fieldGridClassName={fieldGrid}
            // Says "Auto (CUST-0318)" in the Customer Code box when the account
            // has automatic codes on, and nothing at all when it has not.
            placeholders={{ customer_code: codePlaceholder(account?.settings, 'customer') }}
            customFields={renderedCustomFields}
            customValues={customValues}
            onChange={(fieldId, val) =>
              setCustomValues((prev) => ({ ...prev, [fieldId]: val }))
            }
            formData={{
              company,
              customer_code: customerCode,
              name,
              phone,
              email,
              hierarchy_level: hierarchyLevel,
              address,
              area,
              city,
              state: stateField,
              country,
              pincode,
            }}
            onFormDataChange={(key, val) => {
              if (key === 'company') setCompany(val);
              if (key === 'customer_code') setCustomerCode(val);
              if (key === 'name') setName(val);
              if (key === 'phone') {
                setPhone(val);
                if (dupMatch) setDupMatch(null);
              }
              if (key === 'email') setEmail(val);
              if (key === 'hierarchy_level') setHierarchyLevel(val ? parseInt(val) : null);
              if (key === 'address') setAddress(val);
              if (key === 'area') setArea(val);
              if (key === 'city') setCity(val);
              if (key === 'state') setStateField(val);
              if (key === 'country') setCountry(val);
              if (key === 'pincode') setPincode(val);
            }}
            renderCustomSystemField={(fld) => {
              if (fld.system_key === 'phone') {
                return (
                  <div className="space-y-1">
                    <Input
                      id="cf-phone"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        if (dupMatch) setDupMatch(null);
                      }}
                      onBlur={checkDuplicate}
                      placeholder="+1 234 567 8900"
                      className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
                    />
                    {dupMatch && (
                      <div
                        className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
                          dupMatch.exact
                            ? 'border-red-500/40 bg-red-500/10 text-red-300'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        }`}
                      >
                        <div className="space-y-1">
                          <p>
                            {dupMatch.exact
                              ? 'A customer with this phone number already exists.'
                              : 'A customer with a very similar number already exists.'}
                          </p>
                          {onViewExisting && (
                            <button
                              type="button"
                              onClick={() => onViewExisting(dupMatch.contact.id)}
                              className="font-medium underline underline-offset-2 hover:no-underline"
                            >
                              View {dupMatch.contact.name || dupMatch.contact.phone}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }
              if (fld.system_key === 'whatsapp') {
                if (!isModuleEnabled('whatsapp')) return null;
                fld.is_required = true;
                return (
                  <div className="space-y-1">
                    <Input
                      id="cf-whatsapp"
                      value={whatsapp}
                      onChange={(e) => {
                        setWhatsapp(e.target.value);
                        setSameAsPhone(false);
                      }}
                      className="bg-muted border-border"
                      placeholder="+91..."
                    />
                    <div className="flex items-center gap-2 mt-2">
                      <input 
                        type="checkbox" 
                        id="sameAsPhone" 
                        checked={sameAsPhone}
                        onChange={(e) => {
                          setSameAsPhone(e.target.checked);
                          if (e.target.checked) setWhatsapp(phone);
                        }}
                      />
                      <Label htmlFor="sameAsPhone" className="text-xs text-muted-foreground">Same as Phone Number</Label>
                    </div>
                  </div>
                );
              }
              // These return the CONTROL only. The renderer wraps whatever comes
              // back in a FormField and labels it from the tenant's own field
              // configuration — so a <Label> here was a second label stacked on
              // the first, which is what shipped.
              if (fld.system_key === 'collaborator_ids') {
                return (
                  <div className="space-y-1">
                    <CollaboratorsSelect
                      profiles={profiles}
                      selectedIds={collaboratorIds}
                      onChange={setCollaboratorIds}
                    />
                    <p className="text-micro text-muted-foreground">
                      Everyone here gets full access to this customer. The main owner above is
                      unchanged, so reports and targets still credit one person.
                    </p>
                  </div>
                );
              }
              if (fld.system_key === 'employee_id') {
                return (
                  <SearchableSelect
                    value={employeeId}
                    onChange={setEmployeeId}
                    options={profiles.map((p) => ({
                      label: p.full_name || p.email,
                      value: p.id,
                    }))}
                    placeholder="Select employee..."
                  />
                );
              }
              return undefined;
            }}
          />

          {/* ── Sales channel ───────────────────────────────────
              Customer Level, who supplies this customer, and Buying Status, in
              one place. All three were reported by the founder on 2026-11-04 as
              being editable on the customer's VIEW page and missing from this
              form — "it must be editable in edit view only, but it's not
              visible when we edit the customer". The view page now shows them
              read-only and this is where they are set.

              None of them goes through the custom-fields renderer, so none can
              be hidden by a stale `custom_fields` row. */}
          {(hierarchy.enabled || mappingMode !== 'off' || buyingStatusOn) && (
            <FormSection title="Sales channel">
              <div className="space-y-4">
                {hierarchy.enabled && (
                  <div className="space-y-1">
                    <Label htmlFor="cf-hierarchy-level">Customer Level *</Label>
                    <select
                      id="cf-hierarchy-level"
                      value={hierarchyLevel ?? ''}
                      onChange={(e) =>
                        setHierarchyLevel(e.target.value ? parseInt(e.target.value, 10) : null)
                      }
                      className="h-control w-full rounded-md border border-border bg-background px-3 text-body"
                    >
                      <option value="">Select level...</option>
                      {hierarchy.levels.map((lvl) => (
                        <option key={lvl.position} value={lvl.position}>
                          {lvl.name}
                        </option>
                      ))}
                    </select>
                    <p className="text-caption text-muted-foreground">
                      What kind of customer this is. An order from{' '}
                      {hierarchy.levels[0]?.name
                        ? <strong>{hierarchy.levels[0].name}</strong>
                        : 'your top level'}{' '}
                      is a primary sale; everyone below is secondary.
                    </p>
                  </div>
                )}

                {mappingMode !== 'off' && (
                  <div className="space-y-1">
                    <Label>Supplied By</Label>
                    {canEditParentByHand(account?.settings) ? (
                      <>
                        <SearchableSelect
                          value={parentId ?? ''}
                          onChange={(v) => setParentId(v || null)}
                          options={eligibleParents(parentCandidates, {
                            id: contact?.id,
                            hierarchy_level: hierarchy.enabled ? hierarchyLevel : null,
                          }).map((c) => ({
                            label: c.company || c.name || 'Unnamed',
                            value: c.id,
                          }))}
                          placeholder="Supplied by..."
                        />
                        <p className="text-caption text-muted-foreground">
                          Which customer supplies this one. Only customers above this one in the
                          hierarchy can be chosen
                          {hierarchy.enabled ? '' : '; set Customer Level to narrow the list'}.
                          {mappingMode === 'area'
                            ? ' Your account works this out from the customer’s area — picking somebody here overrides that for this customer only, and keeps overriding it until you clear the box.'
                            : ' Leave it empty for a customer you supply directly.'}
                        </p>
                      </>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-body font-medium">
                          {parentId
                            ? (parentCandidates.find((c) => c.id === parentId)?.company
                                ?? parentCandidates.find((c) => c.id === parentId)?.name
                                ?? 'Set from the beat')
                            : 'Not on a beat with a supplier yet'}
                        </p>
                        <p className="text-caption text-muted-foreground">
                          Taken from this customer&apos;s beat. To change it, change the
                          beat&apos;s supplier on the Routes screen, or switch mapping to
                          &ldquo;By area&rdquo; in Organisation Settings.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {showSupplyArea && (
                  <div className="space-y-1">
                    <Label htmlFor="cf-supplies-area">Supplies Area</Label>
                    {supplyAreas.length > 1 ? (
                      <p className="text-body">
                        Supplies {supplyAreas.length} areas. Change them on Customer mapping.
                      </p>
                    ) : (
                      <>
                        <select
                          id="cf-supplies-area"
                          value={supplyAreas[0] ?? ''}
                          onChange={(e) => setSupplyChoice(e.target.value || null)}
                          className="h-control w-full rounded-md border border-border bg-background px-3 text-body"
                        >
                          <option value="">No area yet</option>
                          {[
                            ...areaAndAbove(territoryId, territoryById),
                            ...supplyAreas.flatMap((id) => territoryById.get(id) ?? []),
                          ]
                            .filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
                            .map((t) => (
                              <option key={t.id} value={t.id}>{t.name}</option>
                            ))}
                        </select>
                        <p className="text-caption text-muted-foreground">
                          {!territoryId
                            ? 'Choose the territory below first.'
                            : otherSuppliersOf(supplyAreas[0] ?? territoryId).length > 0
                              ? `${otherSuppliersOf(supplyAreas[0] ?? territoryId).map((p) => p.company || p.name || 'Unnamed').join(', ')} already supplies this area. With more than one supplier, customers there wait for you to choose on Customer mapping.`
                              : 'Customers one level below, in this area, are supplied by this customer automatically.'}
                        </p>
                      </>
                    )}
                  </div>
                )}

                {/* Only when editing. A brand-new customer has no orders, so the
                    database would say "Yet to Buy" anyway — and setting it here
                    would LOCK that guess, stopping the first real order from
                    ever updating it. */}
                {buyingStatusOn && isEdit && (
                  <div className="space-y-1">
                    <Label htmlFor="cf-buying-status">Buying Status</Label>
                    <select
                      id="cf-buying-status"
                      value={buyingStatus}
                      onChange={(e) => setBuyingStatus(e.target.value as BuyingStatus)}
                      className="h-control w-full rounded-md border border-border bg-background px-3 text-body"
                    >
                      {BUYING_STATUS_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                    {requiresReason(buyingStatus) ? (
                      <div className="space-y-1 pt-1">
                        <Label htmlFor="cf-blacklist-reason">
                          Why is this customer blacklisted? *
                        </Label>
                        <Textarea
                          id="cf-blacklist-reason"
                          rows={2}
                          value={buyingStatusReason}
                          placeholder="e.g. Cheque bounced twice, 90 days overdue"
                          onChange={(e) => setBuyingStatusReason(e.target.value)}
                        />
                        <p className="text-caption text-muted-foreground">
                          A reason is required — the database refuses a blacklist without one.
                        </p>
                      </div>
                    ) : (
                      <p className="text-caption text-muted-foreground">
                        Normally worked out from order history. Choosing it here fixes it by hand
                        and stops it following orders.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </FormSection>
          )}

          {showTerritoryCascade && (
            <div data-tour="customer-territory">
            <FormSection
              title={isAreaWise ? 'Territory (Geography) *' : 'Territory (Geography)'}
              action={needsTerritoryReview ? (
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 bg-amber-500/15 text-amber-600 dark:text-amber-500 gap-1">
                  <AlertTriangle className="size-2.5" /> needs review
                </Badge>
              ) : undefined}
            >
              <TerritoryPicker
                rows={territoryRows}
                settings={territorySettings}
                value={territoryId}
                onChange={(id) => {
                  setTerritoryId(id);
                  setSupplyChoice(undefined);
                }}
                onPathResolve={(pathTerritories) => {
                  let c = '', s = '', t = '', a = '';
                  pathTerritories.forEach(terr => {
                    if (terr.level === 1) c = terr.name;
                    else if (terr.level === 2) s = terr.name;
                    else if (terr.level === 3) t = terr.name;
                    else if (terr.level === 4) a = terr.name;
                  });
                  if (c) setCountry(c);
                  if (s) setStateField(s);
                  if (t) setCity(t);
                  if (a) setArea(a);
                }}
              />
            </FormSection>
            </div>
          )}

          <FormSection title="GPS Coordinates (Optional)">
            <FormGrid variant="dialog">
              <FormField label="Latitude">
                <Input value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="e.g. 19.1197" inputMode="decimal" />
              </FormField>
              <FormField label="Longitude">
                <Input value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="e.g. 72.8464" inputMode="decimal" />
              </FormField>
            </FormGrid>
          </FormSection>

          {/* GST Number (customer GSTIN). Its first two digits are the GST state
              code, used as the authoritative place of supply for a registered
              (B2B) customer and snapshotted onto each order as party_gstin. */}
          <FormField
            label="GST Number"
            hint="First two digits are the GST state code."
            className="max-w-md"
          >
            <Input
              value={gstNumber}
              onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
              placeholder="24AAACX0000X1Z5"
              maxLength={15}
              className="uppercase"
            />
          </FormField>


          {/* Financial Settings (credit limit / days / opening balance) are an
              SFA-line concept. Only show them on plans that include the SFA line
              (SFA, CRM+SFA, and legacy full-access) AND have the payment module on.
              CRM / WFA / CRM+WFA plans never see these fields. */}
          {hasSFA && isModuleEnabled('payment') && (
            <FormSection title="Financial Settings">
              <FormGrid variant="dialog" className="md:grid-cols-3">
                {/* Two of these are money and one is a day count. They were three
                    identical number boxes, which invited typing a rupee value into
                    Credit Days. Affordances only — behaviour is unchanged.
                    `pl-7`/`pr-14` clear the symbol against the shared `px-3`. */}
                <FormField label="Credit Limit">
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body text-muted-foreground">{currencySymbol}</span>
                    <Input type="number" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} placeholder="0.00" disabled={!canEditCreditTerms} className="w-full pl-7 disabled:opacity-60" />
                  </div>
                </FormField>
                <FormField label="Credit Days">
                  <div className="relative">
                    <Input type="number" value={creditDays} onChange={(e) => setCreditDays(e.target.value)} placeholder="30" disabled={!canEditCreditTerms} className="w-full pr-14 disabled:opacity-60" />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-body text-muted-foreground">days</span>
                  </div>
                </FormField>
                <FormField label="Opening Balance">
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body text-muted-foreground">{currencySymbol}</span>
                    <Input type="number" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} placeholder="0.00" disabled={!canEditOpeningBalance} className="w-full pl-7 disabled:opacity-60" />
                  </div>
                </FormField>
                {(!canEditCreditTerms || !canEditOpeningBalance) && (
                  <p className="text-micro text-muted-foreground md:col-span-3">
                    Some financial fields are locked. Changing a customer&apos;s credit terms or
                    opening balance needs a finance permission.
                  </p>
                )}
              </FormGrid>
            </FormSection>
          )}

          {/* Price List (v5) — customer-specific pricing, SFA line only. The
              chosen list's prices apply automatically on web and mobile orders. */}
          {hasSFA && (
            <FormSection title="Pricing">
              <FormField
                label="Price List"
                className="max-w-md"
                hint={
                  priceLists.length === 0
                    ? "No active price lists yet. Create one in Settings → Catalogue Settings → Manage price lists."
                    : "This customer's orders use this list's prices automatically, on web and mobile."
                }
              >
                {/* Native <select> kept deliberately: it is a short, static list
                    and the native control is the most reliable on Android. It
                    now borrows the shared control shape rather than inventing
                    its own 28px/12px one. */}
                <select
                  value={priceListId ?? ''}
                  onChange={(e) => setPriceListId(e.target.value || null)}
                  className={cn(controlSurfaceClassName, controlHeightClassName, controlTextClassName, "w-full px-3")}
                >
                  <option value="">Catalogue price (no price list)</option>
                  {priceLists.map((pl) => (
                    <option key={pl.id} value={pl.id}>{pl.name}</option>
                  ))}
                </select>
              </FormField>
            </FormSection>
          )}
          </>
          )}

          <PortalAccessBlock
            contactId={contact?.id}
            portalEmail={contact?.portal_email}
            portalAccess={contact?.portal_access}
            dmsRights={contact?.dms_rights}
            portalAccessRevokedAt={contact?.portal_access_revoked_at}
            setBy={contact?.portal_access_set_by}
            setAt={contact?.portal_access_set_at}
            customerName={contact?.company || contact?.name}
            hierarchyLevel={contact?.hierarchy_level}
            onChanged={() => { portalChangedRef.current = true; }}
          />

          {asPage ? (
            <FormActions
              submit
              onCancel={() => onOpenChange(false)}
              saving={saving}
              saveDisabled={checkingDup || (!isEdit && !!dupMatch?.exact)}
              saveLabel={isEdit ? 'Save Changes' : 'Create Customer'}
            />
          ) : (
            <FormActions
              submit
              onCancel={() => onOpenChange(false)}
              saving={saving}
              saveDisabled={checkingDup || (!isEdit && !!dupMatch?.exact)}
              saveLabel={isEdit ? 'Save Changes' : 'Create Customer'}
            />
          )}
        </form>
  );

  if (asPage) {
    return (
      <FormPageShell
        icon={Users}
        title={isEdit ? 'Edit Customer' : 'Add New Customer'}
        subtitle={isEdit ? 'Update the contact details below.' : 'Capture a new customer and fill in their details.'}
        onBack={() => onOpenChange(false)}
        width="none"
      >
        {formContent}
      </FormPageShell>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-popover-foreground text-xl">
            {isEdit ? 'Edit Customer' : 'Add Customer'}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {isEdit
              ? 'Update the contact details below.'
              : 'Fill in the details to create a new contact.'}
          </DialogDescription>
        </DialogHeader>
        {formContent}
      </DialogContent>
    </Dialog>
  );
}
