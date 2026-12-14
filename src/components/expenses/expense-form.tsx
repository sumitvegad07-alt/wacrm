"use client";

import { useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { format } from "date-fns";
import { Receipt } from "lucide-react";
import { FormPageShell, FormActions, MediaUpload, FormField } from "@/components/shared";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useAuth } from "@/hooks/use-auth";
import { Expense, ExpenseType, Profile, CustomField } from "@/types";
import { defaultAmount, isPerKmRate, ratePerKm } from "@/lib/expenses/rate";
import { cn } from "@/lib/utils";
import { CustomFieldInput } from "@/components/ui/custom-field-input";
import { CustomFieldsSectionRenderer } from "@/components/custom-fields/custom-fields-section-renderer";
import { validateRequiredCustomFields, ensureDefaultSectionsAndFields } from "@/lib/custom-fields";

import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";

// We define a flexible schema since fields change based on expense type
const expenseSchema = z.object({
  expense_type_id: z.string().min(1, "Expense type is required"),
  expense_date: z.date(),
  amount: z.number().min(0, "Amount must be positive").optional(),
  travel_km: z.number().min(0, "KM must be positive").optional(),
  odometer_start: z.number().min(0).optional(),
  odometer_end: z.number().min(0).optional(),
  remarks: z.string().optional(),
  proof_file: z.any().optional(),
});

type FormValues = z.infer<typeof expenseSchema>;

interface ExpenseFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asPage?: boolean;
  expense?: Expense | null;
  onSaved: () => void;
}

export function ExpenseForm({ open, onOpenChange, asPage = false, expense, onSaved }: ExpenseFormProps) {
  const { user, accountId, profile, accountRole } = useAuth();
  const isAdmin = accountRole === 'admin' || accountRole === 'owner';
  const supabase = createClient();
  const [loading, setLoading] = useState(false);
  const [expenseTypes, setExpenseTypes] = useState<ExpenseType[]>([]);
  const [selectedType, setSelectedType] = useState<ExpenseType | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  
  const [resolvedAmount, setResolvedAmount] = useState<number | null>(null);
  const [resolvedRate, setResolvedRate] = useState<number | null>(null);
  
  const form = useForm<FormValues>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      expense_date: new Date(),
      remarks: "",
      amount: 0,
      travel_km: 0,
    },
  });

  useEffect(() => {
    if (open && accountId) {
      loadExpenseTypes();
    }
  }, [open, accountId]);

  useEffect(() => {
    if (open && expense) {
      form.reset({
        expense_type_id: expense.expense_type_id,
        expense_date: new Date(expense.expense_date),
        amount: expense.amount,
        travel_km: expense.travel_km || 0,
        odometer_start: expense.odometer_start ?? 0,
        odometer_end: expense.odometer_end ?? 0,
        remarks: expense.remarks || "",
      });
      const type = expenseTypes.find(t => t.id === expense.expense_type_id);
      setSelectedType(type || null);
    } else if (open) {
      form.reset({
        expense_type_id: "",
        expense_date: new Date(),
        amount: 0,
        travel_km: 0,
        odometer_start: 0,
        odometer_end: 0,
        remarks: "",
      });
      setSelectedType(null);
      setProofFile(null);
    }
  }, [open, expense, expenseTypes, form]);

  async function loadExpenseTypes() {
    if (!accountId) return;
    await ensureDefaultSectionsAndFields(accountId, "expense", user?.id, supabase);
    const { data: typesData } = await supabase
      .from("expense_types")
      .select("*")
      .eq("account_id", accountId)
      .eq("status", "Active");
    if (typesData) setExpenseTypes(typesData as ExpenseType[]);

    const { data: cfData } = await supabase
      .from("custom_fields")
      .select("*")
      .eq("account_id", accountId)
      .eq("module_name", "expense")
      .order("field_name");
    
    if (cfData) {
      setCustomFields(cfData as CustomField[]);
      if (expense?.id) {
        const { data: vals } = await supabase.from("expense_custom_values").select("*").eq("expense_id", expense.id);
        if (vals) {
          const cv: Record<string, string> = {};
          vals.forEach(v => { if (v.value) cv[v.custom_field_id] = v.value; });
          setCustomValues(cv);
        }
      } else {
        setCustomValues({});
      }
    }
  }

  const handleTypeChange = async (typeId: string) => {
    form.setValue("expense_type_id", typeId);
    const type = expenseTypes.find(t => t.id === typeId);
    setSelectedType(type || null);
    
    if (type) {
      // Through the helpers: a never-configured column is 0, not null. A null
      // activeAmount went straight into form.setValue("amount", ...).
      let activeAmount = defaultAmount(type);
      let activeRate = ratePerKm(type);
      
      // Resolve Rate Tier (keyed on the employee's role)
      if (type.enable_rate_tiers && profile?.employee_role_id) {
        const { data: tier } = await supabase
          .from('expense_rate_tiers')
          .select('*')
          .eq('expense_type_id', type.id)
          .eq('employee_role_id', profile.employee_role_id)
          .limit(1)
          .maybeSingle();
          
        if (tier) {
          activeAmount = tier.default_amount;
          activeRate = tier.rate_per_km;
        }
      }
      
      setResolvedAmount(activeAmount);
      setResolvedRate(activeRate);
      
      // NOT `=== "NO"`: Food, Hotel and Mobile Recharge carry is_per_km NULL,
      // so they fell into the else and prefilled 0 instead of their ₹200 /
      // ₹1200 / ₹299 default — and the amount box below was locked for anyone
      // who is not an admin, which made the three commonest expense types
      // unusable for a rep. Reported 2026-12-14.
      if (!isPerKmRate(type)) {
        form.setValue("amount", activeAmount);
      } else {
        form.setValue("amount", 0);
      }
      form.setValue("travel_km", 0);
      form.setValue("odometer_start", 0);
      form.setValue("odometer_end", 0);
    }
  };

  // Manual odometer entry: distance = End - Start, amount = distance x admin rate.
  const recomputeFromOdometer = (start: number, end: number) => {
    const km = end > start ? end - start : 0;
    form.setValue("travel_km", km);
    if (isPerKmRate(selectedType)) {
      const rate = resolvedRate !== null ? resolvedRate : ratePerKm(selectedType);
      form.setValue("amount", km * rate);
    }
  };
  const handleOdoStartChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const start = parseFloat(e.target.value) || 0;
    form.setValue("odometer_start", start);
    recomputeFromOdometer(start, form.getValues("odometer_end") || 0);
  };
  const handleOdoEndChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const end = parseFloat(e.target.value) || 0;
    form.setValue("odometer_end", end);
    recomputeFromOdometer(form.getValues("odometer_start") || 0, end);
  };

  const onSubmit = async (data: FormValues) => {
    if (!profile) return;
    
    if (selectedType?.proof_required && !proofFile && !expense?.proof_file) {
      toast.error("Proof file is required for this expense type");
      return;
    }

    // Travelling with manual odometer entry: End must exceed Start.
    if (selectedType?.allowance_type === "TRAVELLING" && selectedType.is_per_km !== "NO") {
      const s = data.odometer_start || 0;
      const en = data.odometer_end || 0;
      if (!(en > s)) {
        toast.error("Enter valid odometer readings — End must be greater than Start.");
        return;
      }
    }

    const cfError = validateRequiredCustomFields(customFields, customValues, {
      expense_type: data.expense_type_id,
      amount: data.amount,
      expense_date: data.expense_date,
    });
    if (cfError) {
      toast.error(cfError);
      return;
    }

    setLoading(true);

    let proofUrl = expense?.proof_file || null;

    if (proofFile) {
      const fileExt = proofFile.name.split('.').pop();
      const fileName = `${Math.random()}.${fileExt}`;
      const filePath = `${accountId}/${profile.id}/${fileName}`;
      
      const { error: uploadError, data: uploadData } = await supabase.storage
        .from('expense_proofs')
        .upload(filePath, proofFile);
        
      if (uploadError) {
        // If bucket doesn't exist, we fallback
        console.error("Storage upload error", uploadError);
        toast.error("Could not upload file. Ensure 'expense_proofs' bucket exists.");
        setLoading(false);
        return;
      }
      
      const { data: publicUrlData } = supabase.storage.from('expense_proofs').getPublicUrl(filePath);
      proofUrl = publicUrlData.publicUrl;
    }

    const payload = {
      account_id: accountId,
      employee_id: profile.id, // Current user claims expense
      expense_type_id: data.expense_type_id,
      expense_date: format(data.expense_date, "yyyy-MM-dd"),
      amount: data.amount,
      travel_km: selectedType?.allowance_type === "TRAVELLING" ? data.travel_km : null,
      odometer_start: selectedType?.allowance_type === "TRAVELLING" ? (data.odometer_start || null) : null,
      odometer_end: selectedType?.allowance_type === "TRAVELLING" ? (data.odometer_end || null) : null,
      rate_per_km: isPerKmRate(selectedType)
        ? (resolvedRate !== null ? resolvedRate : ratePerKm(selectedType))
        : null,
      remarks: data.remarks,
      proof_file: proofUrl,
      status: "Pending", // Reset to pending if edited by employee
    };

    let savedId = expense?.id;
    let error: any = null;
    if (expense) {
      const { error: err } = await supabase.from("expenses").update(payload).eq("id", expense.id);
      error = err;
    } else {
      const { data: insertData, error: err } = await supabase.from("expenses").insert(payload).select('id').single();
      error = err;
      if (insertData) savedId = insertData.id;
    }

    if (error) {
      toast.error(error.message);
    } else if (savedId) {
      const eid = savedId;
      // Sync custom fields: upsert the current values and delete the cleared ones
      // (disjoint rows, run together — was delete-all + re-insert). A
      // UNIQUE(expense_id, custom_field_id) constraint backs the upsert.
      if (customFields.length > 0) {
        const cfUpserts = customFields.filter(f => customValues[f.id] !== undefined).map(f => ({
           expense_id: eid,
           custom_field_id: f.id,
           value: customValues[f.id]
        }));
        const keepIds = cfUpserts.map(c => c.custom_field_id);
        let del = supabase.from('expense_custom_values').delete().eq('expense_id', eid);
        if (keepIds.length > 0) del = del.not('custom_field_id', 'in', `(${keepIds.join(',')})`);
        const writes: PromiseLike<unknown>[] = [del];
        if (cfUpserts.length > 0) {
          writes.push(supabase.from('expense_custom_values').upsert(cfUpserts, { onConflict: 'expense_id,custom_field_id' }));
        }
        await Promise.all(writes);
      }

      toast.success(expense ? "Expense updated" : "Expense submitted");
      onSaved();
      onOpenChange(false);
    }
    
    setLoading(false);
  };

  const formContent = (
    <>
          <div className="grid gap-4">
            <FormField label="Expense Type" required error={form.formState.errors.expense_type_id?.message}>
              <Controller
                control={form.control}
                name="expense_type_id"
                render={({ field }) => (
                  <SearchableSelect
                    value={field.value || ""}
                    onChange={(val) => handleTypeChange(val || "")}
                    options={expenseTypes.map((type) => ({ value: type.id, label: type.expense_name }))}
                    placeholder="Select type..."
                    createLabel="expense type"
                    onCreateOption={async (name) => {
                      if (!accountId) return null;
                      // New inline types default to a REGULAR (non-travel) allowance.
                      const { data, error } = await supabase
                        .from("expense_types")
                        .insert({ account_id: accountId, expense_name: name, allowance_type: "REGULAR" })
                        .select("*")
                        .single();
                      if (error || !data) {
                        toast.error(error?.message || "Could not create expense type");
                        return null;
                      }
                      setExpenseTypes((prev) => [...prev, data as ExpenseType]);
                      return { value: data.id, label: data.expense_name };
                    }}
                  />
                )}
              />
            </FormField>

            {selectedType?.allowance_type === "TRAVELLING" && isPerKmRate(selectedType) && (
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <FormField label="Odometer Start (KM)">
                    <Input
                      type="number"
                      step="0.1"
                      placeholder="Start reading"
                      {...form.register("odometer_start", { valueAsNumber: true })}
                      onChange={handleOdoStartChange}
                    />
                  </FormField>
                  <FormField label="Odometer End (KM)">
                    <Input
                      type="number"
                      step="0.1"
                      placeholder="End reading"
                      {...form.register("odometer_end", { valueAsNumber: true })}
                      onChange={handleOdoEndChange}
                    />
                  </FormField>
                </div>
                <p className="text-xs text-muted-foreground">
                  Distance: {form.watch("travel_km") || 0} KM × ₹{resolvedRate !== null ? resolvedRate : ratePerKm(selectedType)}/KM
                  {" = ₹"}{form.watch("amount") || 0}
                </p>
              </div>
            )}

            <div className="pt-4 border-t border-border mt-2">
              <CustomFieldsSectionRenderer
                accountId={accountId}
                moduleName="expense"
                customFields={customFields}
                customValues={customValues}
                onChange={(fieldId, val) =>
                  setCustomValues((prev) => ({ ...prev, [fieldId]: val }))
                }
                formData={{
                  expense_date: form.watch("expense_date") ? format(form.watch("expense_date"), "yyyy-MM-dd") : "",
                  amount: form.watch("amount") ?? "",
                }}
                onFormDataChange={(key, val) => {
                  if (key === "expense_date" && val) {
                    form.setValue("expense_date", new Date(val));
                  }
                  if (key === "amount") {
                    form.setValue("amount", Number(val) || 0);
                  }
                }}
                renderCustomSystemField={(field) => {
                  if (field.system_key === "amount") {
                    // A per-km type computes its own amount, so the box is
                    // read-only; a flat type is editable unless the admin said
                    // otherwise. Asked through isPerKmRate so a NULL is_per_km
                    // counts as flat rather than locking the field.
                    const perKm = isPerKmRate(selectedType);
                    const isDisabled =
                      !selectedType ||
                      (!isAdmin && (perKm || !selectedType.amount_changeable));
                    return (
                      <Input
                        type="number"
                        step="0.01"
                        value={form.watch("amount") ?? ""}
                        onChange={(e) => form.setValue("amount", e.target.valueAsNumber || 0)}
                        disabled={isDisabled}
                        className={isDisabled ? "bg-muted cursor-not-allowed" : ""}
                      />
                    );
                  }
                  // Other predefined fields (expense_date) fall through to the
                  // default input. null would hide them.
                  return undefined;
                }}
              />
            </div>

            <FormField label="Remarks">
              <Textarea
                placeholder="Optional notes..."
                {...form.register("remarks")}
              />
            </FormField>

            <FormField label="Proof Attachment" required={selectedType?.proof_required}>
              <MediaUpload
                accept="image/*,application/pdf"
                items={
                  proofFile
                    ? [{
                        key: 'proof',
                        url: proofFile.type.startsWith('image/') ? URL.createObjectURL(proofFile) : undefined,
                        label: proofFile.type.startsWith('image/') ? undefined : proofFile.name,
                      }]
                    : expense?.proof_file
                      ? [{ key: 'existing', url: expense.proof_file }]
                      : []
                }
                onPick={(files) => setProofFile(files[0] ?? null)}
                onRemove={() => setProofFile(null)}
                hint={selectedType?.proof_required
                  ? 'A receipt photo or PDF is required for this expense type.'
                  : 'Attach a receipt photo or PDF. Optional.'}
              />
            </FormField>

          </div>
          <FormActions
            submit
            onCancel={() => onOpenChange(false)}
            saving={loading}
            saveLabel={expense ? "Save Changes" : "Submit Expense"}
          />
    </>
  );

  if (asPage) {
    return (
      <FormPageShell
        icon={Receipt}
        title={expense ? "Edit Expense" : "Submit New Expense"}
        subtitle={expense ? "Update the expense details below." : "Submit an expense claim with receipts and remarks."}
        onBack={() => onOpenChange(false)}
        width="none"
      >
        <form onSubmit={form.handleSubmit(onSubmit)}>
          {formContent}
        </form>
      </FormPageShell>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]">
        <form onSubmit={form.handleSubmit(onSubmit)}>
          {formContent}
        </form>
      </DialogContent>
    </Dialog>
  );
}
