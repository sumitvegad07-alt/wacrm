"use client";

import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Task, Contact, Deal, Product, Conversation, Profile, TaskStatus, TaskPriority, CustomField } from "@/types";
import { CustomFieldInput } from "@/components/ui/custom-field-input";
import { CustomFieldsSectionRenderer } from "@/components/custom-fields/custom-fields-section-renderer";
import { validateRequiredCustomFields, ensureDefaultSectionsAndFields } from "@/lib/custom-fields";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { logModuleActivity } from "@/lib/activities";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { MultiSelect } from "@/components/ui/multi-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2, X, CheckSquare } from "lucide-react";
import { FormPageShell, FormActions, FormField} from "@/components/shared";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { useAssignableProfiles } from "@/hooks/use-assignable-profiles";
import { cn } from "@/lib/utils";
import { customerName } from "@/lib/names/party-name";

const TIME_OPTIONS = Array.from({ length: 288 }).map((_, i) => {
  const hours24 = Math.floor(i / 12);
  const minutes = (i % 12) * 5;
  const ampm = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  const label = `${hours12.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")} ${ampm}`;
  const value = `${hours24.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:00`;
  return { label, value };
});

interface TaskFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asPage?: boolean;
  task?: Task | null;
  defaultContactId?: string;
  defaultDealId?: string;
  defaultProductId?: string;
  defaultSchemeId?: string;
  defaultConversationId?: string;
  defaultQuotationId?: string;
  defaultLeadId?: string;
  defaultExpenseId?: string;
  defaultOrderId?: string;
  defaultDispatchId?: string;
  defaultEmployeeId?: string;
  defaultPaymentId?: string;
  defaultLeaveId?: string;
  onSaved: () => void;
}

const STATUSES: TaskStatus[] = ["Pending", "In Progress", "Waiting", "Completed", "Cancelled"];
const PRIORITIES: TaskPriority[] = ["Low", "Medium", "High", "Urgent"];

/** Value -> label for the "Linked To" picker. Also feeds Select's `items` so the trigger shows
 *  the label rather than the raw value. */
const LINKED_MODULE_LABELS: Record<string, string> = {
  None: "None",
  Contact: "Customer",
  Lead: "Lead",
  Deal: "Deal",
  Quotation: "Quotation",
  Product: "Product",
  Scheme: "Scheme",
  Conversation: "Conversation",
  Expense: "Expense",
  Payment: "Payment",
  Order: "Order",
  Leave: "Leave",
  Dispatch: "Dispatch",
  Employee: "Employee/User",
};

export function TaskForm({
  open,
  onOpenChange,
  asPage = false,
  task,
  defaultContactId,
  defaultDealId,
  defaultProductId,
  defaultSchemeId,
  defaultConversationId,
  defaultQuotationId,
  defaultLeadId,
  defaultExpenseId,
  defaultOrderId,
  defaultDispatchId,
  defaultEmployeeId,
  defaultPaymentId,
  defaultLeaveId,
  onSaved,
}: TaskFormProps) {
  const supabase = createClient();
  // accountRole / hasPermission were read only to decide who could be assigned
  // work; useAssignableProfiles answers that now.
  const { user, profile, accountId } = useAuth();

  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<TaskStatus>("Pending");
  const [priority, setPriority] = useState<TaskPriority>("Medium");
  // First in the list is the one written to tasks.assigned_user_id, which is
  // what the report engine and the APKs already in the field read.
  const [assignedUserIds, setAssignedUserIds] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("");
  const [activityType, setActivityType] = useState("Task");
  
  const [contactId, setContactId] = useState("");
  const [dealId, setDealId] = useState("");
  const [productId, setProductId] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [quotationId, setQuotationId] = useState("");
  const [leadId, setLeadId] = useState("");
  const [expenseId, setExpenseId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [leaveId, setLeaveId] = useState("");
  const [leaves, setLeaves] = useState<any[]>([]);
  const [dispatchId, setDispatchId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [paymentId, setPaymentId] = useState("");

  const [schemeId, setSchemeId] = useState("");
  const [schemes, setSchemes] = useState<any[]>([]);

  const [linkedModule, setLinkedModule] = useState<"None"|"Contact"|"Deal"|"Product"|"Scheme"|"Conversation"|"Quotation"|"Lead"|"Expense"|"Order"|"Dispatch"|"Employee"|"Payment"|"Leave">("None");

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [quotations, setQuotations] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [dispatches, setDispatches] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);

  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  const [taskTypes, setTaskTypes] = useState<string[]>(["Task", "Call", "Visit", "Meeting", "Follow up", "Note"]);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Fetch account settings for task types
  useEffect(() => {
    if (accountId && open) {
      supabase.from('accounts').select('settings').eq('id', accountId).single().then(({ data }) => {
        if (data?.settings?.task_types && Array.isArray(data.settings.task_types)) {
          setTaskTypes(data.settings.task_types);
          if (!task && !activityType) {
            setActivityType(data.settings.task_types[0] || "Task");
          }
        }
      });
    }
  }, [accountId, open, supabase]);

  // Load who the task is assigned to, from the form itself.
  //
  // It would be lighter to rely on whatever screen opened this dialog having
  // selected the rows — but a screen that did not would show one assignee for
  // a three-person task, and saving would then drop the other two. The form
  // owns the question instead, so every entry point behaves the same.
  useEffect(() => {
    if (!open || !task?.id) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("task_assignees")
        .select("profile_id, created_at, id")
        .eq("task_id", task.id)
        .order("created_at")
        .order("id");
      if (cancelled || !data) return;
      if (data.length > 0) setAssignedUserIds(data.map((r) => r.profile_id));
    })();
    return () => {
      cancelled = true;
    };
  }, [open, task?.id, supabase]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (open) {
      setConfirmDelete(false);
      if (task) {
        setDescription(task.description || "");
        setStatus(task.status);
        setPriority(task.priority);
        setAssignedUserIds(
          task.assignees?.length
            ? task.assignees.map((a) => a.profile_id)
            : task.assigned_user_id
              ? [task.assigned_user_id]
              : [],
        );
        setDueDate(task.due_date ? task.due_date.split("T")[0] : "");
        setDueTime(task.due_time || "");
        setActivityType(task.activity_type || "Task");
        setContactId(task.contact_id || "");
        setDealId(task.deal_id || "");
        setProductId(task.product_id || "");
        setSchemeId(task.scheme_id || "");
        setConversationId(task.conversation_id || "");
        setQuotationId(task.quotation_id || "");
        setLeadId(task.lead_id || "");
        setExpenseId(task.expense_id || "");
        setOrderId(task.order_id || "");
        setLeaveId(task.leave_id || "");
        setDispatchId(task.dispatch_id || "");
        setEmployeeId(task.employee_id || "");
        setPaymentId(task.payment_id || "");
        if (task.contact_id) setLinkedModule("Contact");
        else if (task.lead_id) setLinkedModule("Lead");
        else if (task.expense_id) setLinkedModule("Expense");
        else if (task.payment_id) setLinkedModule("Payment");
        else if (task.deal_id) setLinkedModule("Deal");
        else if (task.quotation_id) setLinkedModule("Quotation");
        else if (task.product_id) setLinkedModule("Product");
        else if (task.scheme_id) setLinkedModule("Scheme");
        else if (task.conversation_id) setLinkedModule("Conversation");
        else if (task.order_id) setLinkedModule("Order");
        else if (task.leave_id) setLinkedModule("Leave");
        else if (task.dispatch_id) setLinkedModule("Dispatch");
        else if (task.employee_id) setLinkedModule("Employee");
        else setLinkedModule("None");
      } else {
        setDescription("");
        setStatus("Pending");
        setPriority("Medium");
        setAssignedUserIds(profile?.id ? [profile.id] : []);
        // Default a new task to today's date and the current time (device-local),
        // so the user isn't forced to fill them in every time. They stay editable.
        {
          const now = new Date();
          const pad = (n: number) => String(n).padStart(2, "0");
          setDueDate(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
          // Time picker options are 5-minute slots formatted "HH:MM:00" — snap the
          // current time to the nearest slot so the default actually matches an
          // option (an off-grid "HH:MM" would show as blank).
          let h = now.getHours();
          let m = Math.round(now.getMinutes() / 5) * 5;
          if (m === 60) { m = 0; h = (h + 1) % 24; }
          setDueTime(`${pad(h)}:${pad(m)}:00`);
        }
        setActivityType(taskTypes[0] || "Task");
        setContactId(defaultContactId || "");
        setDealId(defaultDealId || "");
        setProductId(defaultProductId || "");
        setSchemeId(defaultSchemeId || "");
        setConversationId(defaultConversationId || "");
        setQuotationId(defaultQuotationId || "");
        setLeadId(defaultLeadId || "");
        setExpenseId(defaultExpenseId || "");
        setOrderId(defaultOrderId || "");
        setDispatchId(defaultDispatchId || "");
        setEmployeeId(defaultEmployeeId || "");
        setPaymentId(defaultPaymentId || "");
        setLeaveId(defaultLeaveId || "");

        if (defaultContactId) setLinkedModule("Contact");
        else if (defaultLeadId) setLinkedModule("Lead");
        else if (defaultExpenseId) setLinkedModule("Expense");
        else if (defaultPaymentId) setLinkedModule("Payment");
        else if (defaultDealId) setLinkedModule("Deal");
        else if (defaultQuotationId) setLinkedModule("Quotation");
        else if (defaultProductId) setLinkedModule("Product");
        else if (defaultSchemeId) setLinkedModule("Scheme");
        else if (defaultConversationId) setLinkedModule("Conversation");
        else if (defaultOrderId) setLinkedModule("Order");
        else if (defaultLeaveId) setLinkedModule("Leave");
        else if (defaultDispatchId) setLinkedModule("Dispatch");
        else if (defaultEmployeeId) setLinkedModule("Employee");
        else setLinkedModule("None");
      }
    }
  }, [open, task, defaultContactId, defaultDealId, defaultProductId, defaultSchemeId, defaultConversationId, defaultQuotationId, defaultLeadId, defaultExpenseId, defaultPaymentId, defaultOrderId, defaultDispatchId, defaultEmployeeId, defaultLeaveId, profile?.id]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!open || !accountId) return;
    let cancelled = false;
    (async () => {
      await ensureDefaultSectionsAndFields(accountId, "task", user?.id, supabase);
      const [pRes, cRes, dRes, prodRes, convRes, cfRes, qRes, lRes, expRes, oRes, dispRes, payRes, lvRes, schRes] = await Promise.all([
        supabase.from("profiles").select("*").order("full_name"),
        supabase.from("contacts").select("*").order("name"),
        supabase.from("deals").select("*").order("title"),
        supabase.from("products").select("*").order("name"),
        supabase.from("conversations").select("*, contact:contacts(name, phone)").order("last_message_at", { ascending: false }),
        supabase.from("custom_fields").select("*").eq("account_id", accountId).eq("module_name", "task").order("field_name"),
        supabase.from("quotations").select("*, contact:contacts(company, name)").order("quotation_number", { ascending: false }),
        supabase.from("leads").select("*").order("name"),
        supabase.from("expenses").select("*, expense_type:expense_types(expense_name)").order("created_at", { ascending: false }),
        supabase.from("orders").select("id, order_number, contact:contacts!orders_contact_id_fkey(company, name)").order("created_at", { ascending: false }),
        supabase.from("order_dispatches").select("id, dispatch_number, order:orders(order_number)").order("created_at", { ascending: false }),
        supabase.from("payments").select("id, payment_number, amount, contact:contacts(company, name)").order("created_at", { ascending: false }),
        supabase.from("leaves").select("id, leave_number, employee:profiles!leaves_employee_id_fkey(full_name)").order("created_at", { ascending: false }),
        supabase.from("schemes").select("id, name").order("name"),
      ]);
      if (cancelled) return;
      setProfiles((pRes.data ?? []) as Profile[]);
      setContacts((cRes.data ?? []) as Contact[]);
      setDeals((dRes.data ?? []) as Deal[]);
      setProducts((prodRes.data ?? []) as Product[]);
      setConversations((convRes.data ?? []) as Conversation[]);
      setQuotations((qRes.data ?? []) as any[]);
      setLeads((lRes.data ?? []) as any[]);
      setExpenses((expRes.data ?? []) as any[]);
      setOrders((oRes.data ?? []) as any[]);
      setDispatches((dispRes.data ?? []) as any[]);
      setPayments((payRes.data ?? []) as any[]);
      setLeaves((lvRes.data ?? []) as any[]);
      setSchemes((schRes.data ?? []) as any[]);
      
      const fields = cfRes.data as CustomField[] ?? [];
      setCustomFields(fields);
      
      if (task?.id) {
        const { data: values } = await supabase
          .from("task_custom_values")
          .select("*")
          .eq("task_id", task.id);
          
        if (cancelled) return;
          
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
    })();
    return () => {
      cancelled = true;
    };
  }, [open, task, supabase]);

  async function handleSave() {
    const isNoteType = activityType.toLowerCase() === "note";
    if (isNoteType && !description.trim()) {
      toast.error("Note text is required");
      return;
    }

    const cfError = validateRequiredCustomFields(customFields, customValues, {
      due_date: dueDate,
      priority,
    });
    if (cfError) {
      toast.error(cfError);
      return;
    }

    setSaving(true);

    const payload = {
      account_id: accountId,
      title: null, // Title is no longer used, we save to description
      description: description.trim(),
      activity_type: activityType,
      status: activityType.toLowerCase() === "note" ? "Completed" : status,
      priority,
      // The first assignee. Setting it here rather than leaving it to the
      // rollup trigger is deliberate: the trigger would change the column
      // after the fact, which fires trg_notif_task_assigned_upd and tells
      // this person they were assigned a second time.
      assigned_user_id: assignedUserIds[0] || null,
      due_date: dueDate || null,
      due_time: dueTime || null,
      contact_id: linkedModule === "Contact" ? contactId : null,
      deal_id: linkedModule === "Deal" ? dealId : null,
      product_id: linkedModule === "Product" ? productId : null,
      scheme_id: linkedModule === "Scheme" ? schemeId : null,
      conversation_id: linkedModule === "Conversation" ? conversationId : null,
      quotation_id: linkedModule === "Quotation" ? quotationId : null,
      lead_id: linkedModule === "Lead" ? leadId : null,
      expense_id: linkedModule === "Expense" ? expenseId : null,
      payment_id: linkedModule === "Payment" ? paymentId : null,
      order_id: linkedModule === "Order" ? orderId : null,
      leave_id: linkedModule === "Leave" ? leaveId : null,
      dispatch_id: linkedModule === "Dispatch" ? dispatchId : null,
      employee_id: linkedModule === "Employee" ? employeeId : null,
    };

    let savedTaskId = task?.id;

    if (task) {
      const { error } = await supabase
        .from("tasks")
        .update(payload)
        .eq("id", task.id);
      if (error) {
        toast.error("Failed to save task");
        setSaving(false);
        return;
      }
    } else {
      if (!user) {
        toast.error("Not signed in");
        setSaving(false);
        return;
      }
      const { data, error } = await supabase
        .from("tasks")
        .insert({ ...payload, user_id: user.id })
        .select("id")
        .single();
      if (error) {
        console.error("Task Insert Error:", error);
        toast.error(`Failed to create task: ${error.message}`);
        setSaving(false);
        return;
      }
      savedTaskId = data.id;
    }

    if (savedTaskId) {
      const tid = savedTaskId;

      // Assignees, reconciled rather than replaced.
      //
      // Delete-then-insert would be shorter, but it would throw away the
      // completed_at of everyone already done — so editing a task's due date
      // would quietly un-complete it for the whole team. Only the people who
      // actually joined or left are touched.
      //
      // Awaited and checked, unlike the activity logs below: these rows are
      // what My Activity filters on, so a task whose rows failed to write
      // would be invisible to the very people it was assigned to.
      {
        const { data: existingRows, error: readErr } = await supabase
          .from("task_assignees")
          .select("id, profile_id")
          .eq("task_id", tid);

        if (readErr) {
          toast.error("Saved, but could not read who this is assigned to.");
        } else {
          const existing = existingRows ?? [];
          const keep = new Set(assignedUserIds);
          const have = new Set(existing.map((r) => r.profile_id));

          const removeIds = existing.filter((r) => !keep.has(r.profile_id)).map((r) => r.id);
          const addRows = assignedUserIds
            .filter((pid) => !have.has(pid))
            .map((pid) => ({ task_id: tid, profile_id: pid }));

          // account_id is filled in by a BEFORE trigger from the parent task,
          // so it is deliberately not sent here.
          const [del, ins] = await Promise.all([
            removeIds.length
              ? supabase.from("task_assignees").delete().in("id", removeIds)
              : Promise.resolve({ error: null }),
            addRows.length
              ? supabase.from("task_assignees").insert(addRows)
              : Promise.resolve({ error: null }),
          ]);

          if (del.error || ins.error) {
            toast.error("Saved, but assigning it to everyone failed.");
          }
        }
      }
      // Custom values + the linked-record activity logs are all independent →
      // run them in one parallel batch (was: delete, insert, then the logs).
      // task_custom_values has no unique key, so its values stay delete-then-
      // insert within a single task. Log writes never fail the save.
      const post: PromiseLike<unknown>[] = [];

      const cfUpserts = customFields
        .filter(f => customValues[f.id] !== undefined)
        .map((f) => ({ task_id: tid, custom_field_id: f.id, value: customValues[f.id] }));
      if (cfUpserts.length > 0) {
        post.push((async () => {
          await supabase.from('task_custom_values').delete().eq('task_id', tid);
          await supabase.from('task_custom_values').insert(cfUpserts);
        })());
      }

      const msg = task ? `${activityType} updated` : `${activityType} created`;
      const act = task ? 'updated' : 'created';
      const log = (moduleName: string, recordId: string) =>
        post.push(logModuleActivity(supabase, { moduleName, recordId, action: act, message: msg }).catch(() => {}));
      if (contactId) log('contact', contactId);
      if (dealId) log('deal', dealId);
      if (quotationId) log('quotation', quotationId);
      if (productId) log('product', productId);
      if (leadId) log('lead', leadId);
      if (expenseId) log('expense', expenseId);
      if (paymentId) log('payment', paymentId);
      if (linkedModule === "Order" && orderId) log('order', orderId);
      if (linkedModule === "Leave" && leaveId) log('leave', leaveId);
      if (linkedModule === "Dispatch" && dispatchId) log('dispatch', dispatchId);
      await Promise.all(post);
    }

    setSaving(false);
    toast.success(task ? "Saved successfully" : "Created successfully");
    onOpenChange(false);
    onSaved();
  }

  async function handleDelete() {
    if (!task) return;
    setDeleting(true);
    const { error } = await supabase.from("tasks").delete().eq("id", task.id);
    setDeleting(false);
    if (error) {
      toast.error("Failed to delete");
      return;
    }
    toast.success("Deleted successfully");
    setConfirmDelete(false);
    onOpenChange(false);
    onSaved();
  }

  const isNote = activityType.toLowerCase() === "note";
  
  /**
   * Who this user may hand the activity to.
   *
   * This was one `_all || _parent || _child` question answered against the
   * whole staff roster, so a Sales Executive holding only `assign_tasks_child`
   * was offered every employee in the company. Its else branch compared
   * `profiles.id` to the auth user id — different id spaces, so it matched
   * nothing and a user without the right got an empty picker instead of their
   * own name. useAssignableProfiles applies the directional rule properly.
   */
  const assignableScope = useAssignableProfiles();
  const canAssignOthers = assignableScope.canAssignOthers;
  const assignableProfiles = assignableScope.profiles;

  const formBody = (
    <>
        {/* Custom Header similar to Note Screenshot */}
        <div className="flex items-center justify-between border-b border-border pb-3 mb-3 pr-6">
          <h2 className="text-xl font-light text-foreground">{task ? "Edit" : "Add"} {isNote ? "Note" : "Activity"}</h2>
        </div>

        {/* Activity Type Tabs (Always Visible) */}
        <div className="flex flex-wrap gap-1 bg-muted p-1 rounded-md w-fit mb-4">
          {taskTypes.map((type) => (
            <button
              key={type}
              onClick={() => setActivityType(type)}
              className={cn(
                "px-4 py-1.5 text-sm font-semibold rounded transition-colors uppercase",
                activityType === type 
                  ? "bg-primary text-primary-foreground shadow-sm" 
                  : "text-muted-foreground hover:bg-background hover:text-foreground"
              )}
            >
              {type}
            </button>
          ))}
        </div>

        {isNote ? (
          /* NOTE VIEW */
          <div className="space-y-4">
            <Textarea
              // The box exists to be typed in — land the cursor here instead of
              // making the user click before every note.
              autoFocus
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Note"
              className="min-h-[150px] border-primary/50 focus-visible:ring-primary shadow-sm bg-background text-foreground text-base resize-none"
            />
          </div>
        ) : (
          /* STANDARD ACTIVITY VIEW */
          <div className="space-y-4">
            <div className="space-y-4">
              <Input
                // Same reason as the note box: this is the first thing anyone types.
                autoFocus
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={activityType}
                className="border-primary/50 focus-visible:ring-primary bg-background text-foreground h-11 text-base shadow-sm"
              />

              {/* Order requested: Schedule Date, Schedule Time, Priority, Assigned To, then the rest. */}
              <div className="grid grid-cols-2 gap-4">
                <FormField label="Scheduled Date" labelClassName="uppercase">
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="h-10 w-full bg-background"
                  />
                </FormField>
                <FormField label="Scheduled Time" labelClassName="uppercase">
                  <SearchableSelect
                    value={dueTime}
                    onChange={setDueTime}
                    options={TIME_OPTIONS}
                    placeholder="Select time"
                    className="h-10 w-full bg-background"
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <FormField label="Priority" labelClassName="uppercase">
                  <Select
                    value={priority}
                    items={Object.fromEntries(PRIORITIES.map((p) => [p, p]))}
                    onValueChange={(v) => setPriority((v as TaskPriority) ?? priority)}
                  >
                    <SelectTrigger className="h-10 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRIORITIES.map((p) => (
                        <SelectItem key={p} value={p}>{p}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                {/* Hidden outright when there is nobody else to choose. A
                    disabled picker advertises a choice the role does not have;
                    the activity simply stays with its creator. */}
                {canAssignOthers && (
                <FormField label="Assigned To" labelClassName="uppercase">
                  {/* Several people can share a task, and each ticks off their
                      own copy. Searchable: an account with a hundred employees
                      cannot be scrolled. Assignment stays optional — nobody on
                      a task is still valid. */}
                  <MultiSelect
                    selectedValues={assignedUserIds}
                    onChange={setAssignedUserIds}
                    placeholder="Unassigned"
                    emptyMessage="No employees found."
                    searchable
                    options={assignableProfiles.map((p) => ({
                      value: p.id,
                      label: p.full_name || p.email,
                    }))}
                  />
                </FormField>
                )}
              </div>

              {/* `empty:hidden` so the divider goes too when the renderer paints
                  nothing — otherwise a stray line and 32px of dead space push the
                  Save buttons off the bottom of the dialog. */}
              <div className="pt-4 mt-4 border-t border-border/50 empty:hidden empty:border-0">
                <CustomFieldsSectionRenderer
                  accountId={accountId}
                  moduleName="task"
                  customFields={customFields}
                  customValues={customValues}
                  onChange={(fieldId, val) =>
                    setCustomValues((prev) => ({ ...prev, [fieldId]: val }))
                  }
                  formData={{
                    due_date: dueDate,
                    priority,
                  }}
                  onFormDataChange={(key, val) => {
                    if (key === "due_date") setDueDate(val);
                    if (key === "priority") setPriority(val as TaskPriority);
                  }}
                  renderCustomSystemField={(field) => {
                    // Scheduled Date + Priority are shown explicitly above (in the
                    // requested order), so hide them from the custom section.
                    if (field.system_key === 'priority' || field.system_key === 'due_date') return null;
                    return undefined;
                  }}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-border/50">
                <FormField label="Linked To" labelClassName="uppercase">
                  {/* A native <select> renders a BROWSER dropdown, which opens whichever way the
                      browser feels like and cannot be styled. Using the house Select keeps this
                      opening downward like every other dropdown on the form. */}
                  <Select
                    value={linkedModule}
                    items={LINKED_MODULE_LABELS}
                    onValueChange={(v) => setLinkedModule((v as typeof linkedModule) ?? "None")}
                  >
                    <SelectTrigger className="h-10 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(LINKED_MODULE_LABELS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>

                {linkedModule !== "None" && (
                  <div className="grid gap-2">
                    <Label className="text-transparent text-xs hidden md:block">Record</Label>
                    {linkedModule === "Contact" && (
                      <SearchableSelect
                        value={contactId}
                        onChange={setContactId}
                        placeholder="Select Customer..."
                        searchPlaceholder="Search contacts..."
                        options={contacts.map((c) => ({ value: c.id, label: customerName(c, c.phone || 'Unnamed Customer') }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Lead" && (
                      <SearchableSelect
                        value={leadId}
                        onChange={setLeadId}
                        placeholder="Select Lead..."
                        options={leads.map((l) => ({ value: l.id, label: l.name }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Deal" && (
                      <SearchableSelect
                        value={dealId}
                        onChange={setDealId}
                        placeholder="Select Deal..."
                        options={deals.map((d) => ({ value: d.id, label: d.title }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Quotation" && (
                      <SearchableSelect
                        value={quotationId}
                        onChange={setQuotationId}
                        placeholder="Select Quotation..."
                        options={quotations.map((q) => ({ value: q.id, label: `${q.quotation_number} - ${customerName(q.contact, 'Unknown')}` }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Product" && (
                      <SearchableSelect
                        value={productId}
                        onChange={setProductId}
                        placeholder="Select Product..."
                        options={products.map((p) => ({ value: p.id, label: p.name }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Scheme" && (
                      <SearchableSelect
                        value={schemeId}
                        onChange={setSchemeId}
                        placeholder="Select Scheme..."
                        options={schemes.map((s) => ({ value: s.id, label: s.name }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Conversation" && (
                      <SearchableSelect
                        value={conversationId}
                        onChange={setConversationId}
                        placeholder="Select Conversation..."
                        options={conversations.map((c) => ({ value: c.id, label: `${c.contact?.name || c.contact?.phone || 'Unknown'} - ${new Date(c.last_message_at || c.created_at).toLocaleDateString()}` }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Expense" && (
                      <SearchableSelect
                        value={expenseId}
                        onChange={setExpenseId}
                        placeholder="Select Expense..."
                        options={expenses.map((e) => ({ value: e.id, label: `${e.expense_type?.expense_name} - ₹${e.amount}` }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Payment" && (
                      <SearchableSelect
                        value={paymentId}
                        onChange={setPaymentId}
                        placeholder="Select Payment..."
                        options={payments.map((p) => ({ value: p.id, label: `${p.payment_number} - ₹${p.amount}` }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Order" && (
                      <SearchableSelect
                        value={orderId}
                        onChange={setOrderId}
                        placeholder="Select Order..."
                        searchPlaceholder="Search orders..."
                        options={orders.map((o) => ({ value: o.id, label: `${o.order_number || 'Order'} - ${o.contact?.company || o.contact?.name || 'Unknown'}` }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Leave" && (
                      <SearchableSelect
                        value={leaveId}
                        onChange={setLeaveId}
                        placeholder="Select Leave..."
                        searchPlaceholder="Search leave..."
                        options={leaves.map((l) => ({
                          value: l.id,
                          label: `${l.leave_number} - ${l.employee?.full_name || 'Unknown'}`,
                        }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Dispatch" && (
                      <SearchableSelect
                        value={dispatchId}
                        onChange={setDispatchId}
                        placeholder="Select Dispatch..."
                        searchPlaceholder="Search dispatches..."
                        options={dispatches.map((d) => ({ value: d.id, label: `${d.dispatch_number || 'Dispatch'}${d.order?.order_number ? ` - ${d.order.order_number}` : ''}` }))}
                        className="h-10 bg-background"
                      />
                    )}
                    {linkedModule === "Employee" && (
                      <SearchableSelect
                        value={employeeId}
                        onChange={setEmployeeId}
                        placeholder="Select Employee..."
                        searchPlaceholder="Search employees..."
                        options={profiles.map((p) => ({ value: p.id, label: p.full_name || p.email }))}
                        className="h-10 bg-background"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

    </>
  );

  const formFooter = (
        <FormActions
          onCancel={() => onOpenChange(false)}
          onSave={handleSave}
          saving={saving}
          saveDisabled={isNote && !description.trim()}
          saveLabel={task ? "Save Changes" : isNote ? "Create Note" : "Create Task"}
          leftSlot={
            task && !isNote ? (
              confirmDelete ? (
                <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs w-max">
                  <span className="text-red-300">Delete this?</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="rounded px-2 py-1 text-muted-foreground hover:bg-muted"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {deleting ? "Deleting..." : "Confirm"}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1 text-xs text-red-400 hover:text-red-300 w-max"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )
            ) : undefined
          }
        />
  );

  if (asPage) {
    return (
      <FormPageShell
        icon={CheckSquare}
        title={`${task ? "Edit" : "Add"} ${isNote ? "Note" : "Task / Activity"}`}
        subtitle={task ? "Update the activity details below." : "Create a new task, meeting, call, or note."}
        onBack={() => onOpenChange(false)}
        width="none"
      >
        {formBody}
        {formFooter}
      </FormPageShell>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Column layout, not one long scroll: only the FIELDS scroll, so Create Task
          is always on screen. Previously the whole dialog scrolled and the button
          was cut off at the bottom edge. */}
      <DialogContent
        className={cn(
          "bg-popover border-border text-popover-foreground flex flex-col max-h-[85vh] gap-0",
          isNote ? "sm:max-w-lg" : "sm:max-w-xl",
        )}
      >
        {/* The negative margin lets the scroll area use the dialog's own padding,
            so focus rings aren't clipped at the edges. */}
        <div className="min-h-0 flex-1 overflow-y-auto -mx-6 px-6">{formBody}</div>
        <div className="shrink-0">{formFooter}</div>
      </DialogContent>
    </Dialog>
  );
}
