"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  ConfirmProvider,
  FormActions,
  FormField,
  FormGrid,
  FormSection,
  useConfirm,
} from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  AI_BUNDLE_DEFAULTS,
  bundleState,
  currentMonth,
  monthLabel,
  nextMonth,
  validateBundlePack,
  validateBundleSettings,
  type BundleCompany,
  type BundlePack,
  type FieldErrors,
} from "@/lib/admin/ai-bundle";
import { formatDay } from "@/lib/admin/subscription-period";

interface Props {
  company: BundleCompany;
  /** The month chosen on the page; its packs are the ones listed. */
  month: string;
  onClose: () => void;
  onChanged: () => void;
}

export function ManageBundleDialog(props: Props) {
  const { company, onClose } = props;
  // The form keeps the version it was opened on, so a list that reloads behind
  // it cannot quietly pair old values with a new version. Only after the server
  // has said the settings changed does it start again from the latest ones.
  const [followLatest, setFollowLatest] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>AI Bundle for {company.name || "Unnamed"}</DialogTitle>
          <DialogDescription>
            {company.customer_id ? `Customer id ${company.customer_id}. ` : ""}
            Changes work at once. No new app is needed.
          </DialogDescription>
        </DialogHeader>
        {/* The admin area has no ConfirmProvider, and without one useConfirm
            falls back to the browser's own box. It sits inside the dialog so
            that answering the question does not count as a click outside. */}
        <ConfirmProvider>
          <SettingsForm
            key={followLatest ? (company.settings?.updated_at ?? "none") : "opened"}
            {...props}
            onConflict={() => {
              setFollowLatest(true);
              props.onChanged();
            }}
          />
          <Packs {...props} />
        </ConfirmProvider>
      </DialogContent>
    </Dialog>
  );
}

/** Sends a change and returns the server's own words when it refuses. */
async function send(
  url: string,
  method: "PUT" | "POST" | "DELETE",
  body?: unknown,
): Promise<{ status: number; error: string; fields: FieldErrors } | null> {
  try {
    const res = await fetch(url, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (res.ok) return null;
    const payload = await res.json().catch(() => ({}));
    return {
      status: res.status,
      error: payload.error || "Could not save.",
      fields: payload.fields ?? {},
    };
  } catch {
    return {
      status: 0,
      error: "Could not reach the server. Nothing was confirmed as saved.",
      fields: {},
    };
  }
}

function SettingsForm({
  company,
  onClose,
  onChanged,
  onConflict,
}: Props & { onConflict: () => void }) {
  const confirm = useConfirm();
  const [opened] = useState(company.settings);
  const saved = opened ?? AI_BUNDLE_DEFAULTS;
  // The number boxes hold text. A number type input reports unreadable text as
  // blank, and a blank "users covered" means everybody.
  const [form, setForm] = useState({
    enabled: saved.enabled,
    entriesPerUser: String(saved.entries_per_user),
    seats: saved.seats === null ? "" : String(saved.seats),
    maxVoiceSeconds: String(saved.max_voice_seconds),
    strongPercent: String(saved.strong_percent),
    endsOn: saved.ends_on ?? "",
    note: saved.note ?? "",
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const checked = validateBundleSettings(form);
    setErrors(checked.ok ? {} : checked.errors);
    if (!checked.ok) return;

    if (saved.enabled && !form.enabled) {
      const yes = await confirm({
        title: `Turn off the AI Bundle for ${company.name || "this company"}?`,
        description:
          "The camera and microphone buttons disappear for their users. Nothing already saved changes.",
        confirmLabel: "Turn off",
        variant: "warning",
      });
      if (!yes) return;
    }

    setSaving(true);
    const failed = await send(`/api/admin/ai-bundle/${company.id}`, "PUT", {
      ...form,
      updatedAt: opened?.updated_at ?? null,
    });
    setSaving(false);
    if (failed) {
      if (failed.status === 409) onConflict();
      setErrors(failed.fields);
      toast.error(failed.error);
      return;
    }
    toast.success("AI Bundle settings saved.");
    onChanged();
    onClose();
  }

  return (
    <form onSubmit={save} className="min-w-0 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="ai-bundle-on">
          {form.enabled ? "On for this company" : "Off for this company"}
        </Label>
        <Switch
          id="ai-bundle-on"
          checked={form.enabled}
          onCheckedChange={(enabled) => set({ enabled })}
        />
      </div>
      <FormGrid variant="dialog">
        <FormField
          label="Entries per user per month"
          required
          hint="The whole company shares the total."
          error={errors.entriesPerUser}
        >
          <Input
            inputMode="numeric"
            value={form.entriesPerUser}
            onChange={(e) => set({ entriesPerUser: e.target.value })}
          />
        </FormField>
        <FormField
          label="Users covered"
          hint="Leave blank for all paid users."
          error={errors.seats}
        >
          <Input
            inputMode="numeric"
            placeholder="All paid users"
            value={form.seats}
            onChange={(e) => set({ seats: e.target.value })}
          />
        </FormField>
        <FormField
          label="Longest voice note, in seconds"
          required
          hint="From 5 to 120."
          error={errors.maxVoiceSeconds}
        >
          <Input
            inputMode="numeric"
            value={form.maxVoiceSeconds}
            onChange={(e) => set({ maxVoiceSeconds: e.target.value })}
          />
        </FormField>
        <FormField
          label="Strong share, in percent"
          required
          hint="Share of the monthly limit that may use the costlier AI."
          error={errors.strongPercent}
        >
          <Input
            inputMode="numeric"
            value={form.strongPercent}
            onChange={(e) => set({ strongPercent: e.target.value })}
          />
        </FormField>
        <FormField
          label="Ends on"
          hint="The last day it works. Leave blank for no end."
          error={errors.endsOn}
        >
          <Input
            type="date"
            value={form.endsOn}
            onChange={(e) => set({ endsOn: e.target.value })}
          />
        </FormField>
        <FormField label="Note" hint="Only OZZO sees this." error={errors.note} span="full">
          <Textarea rows={2} value={form.note} onChange={(e) => set({ note: e.target.value })} />
        </FormField>
      </FormGrid>
      <FormActions submit saving={saving} saveLabel="Save settings" onCancel={onClose} />
    </form>
  );
}

function Packs({ company, month, onChanged }: Props) {
  const confirm = useConfirm();
  const thisMonth = currentMonth();
  const choices = [thisMonth, nextMonth(thisMonth)];
  // The id goes with these exact values. It is sent again when an add fails,
  // because the server may have added the pack and only the reply was lost.
  const [form, setForm] = useState(() => ({
    id: crypto.randomUUID(),
    entries: "",
    month: choices.includes(month) ? month : thisMonth,
    note: "",
  }));
  const change = (patch: { entries?: string; month?: string; note?: string }) =>
    setForm((f) => ({ ...f, ...patch, id: crypto.randomUUID() }));
  const endsOn = company.settings?.ends_on ?? null;
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const url = `/api/admin/ai-bundle/${company.id}/packs`;

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const checked = validateBundlePack(form);
    setErrors(checked.ok ? {} : checked.errors);
    if (!checked.ok) return;

    setBusy(true);
    const failed = await send(url, "POST", form);
    setBusy(false);
    if (failed) {
      setErrors(failed.fields);
      toast.error(failed.error);
      // The id belongs to a different pack, so it can never succeed.
      if (failed.status === 409) change({});
      onChanged();
      return;
    }
    toast.success(
      form.month === month
        ? "Extra pack added."
        : `Extra pack added for ${monthLabel(form.month)}. Choose that month on the page to see it.`,
    );
    change({ entries: "", note: "" });
    onChanged();
  }

  async function remove(pack: BundlePack) {
    const yes = await confirm({
      title: `Remove this pack of ${pack.entries} entries?`,
      description: `The limit for ${monthLabel(month)} goes down by ${pack.entries}. Nothing already saved changes.`,
      confirmLabel: "Remove",
      variant: "danger",
    });
    if (!yes) return;
    setBusy(true);
    const failed = await send(`${url}?packId=${pack.id}`, "DELETE");
    setBusy(false);
    if (failed) toast.error(failed.error);
    else toast.success("Extra pack removed.");
    // Also after a refusal: the pack may already be gone.
    onChanged();
  }

  return (
    <FormSection title="Extra packs">
      <div className="min-w-0 space-y-4">
        {bundleState(company.settings) !== "on" && (
          <p className="text-caption text-warning">
            The bundle is not working for this company now, so a pack does nothing until it is on.
          </p>
        )}
        {endsOn !== null && endsOn < `${form.month}-01` && (
          <p className="text-caption text-warning">
            The bundle ends on {formatDay(endsOn)}, before {monthLabel(form.month)} starts, so a pack
            for that month does nothing.
          </p>
        )}
        {company.packs === null ? (
          <p className="text-body text-destructive">The extra packs could not be loaded.</p>
        ) : company.packs.length === 0 ? (
          <p className="text-body text-muted-foreground">No extra pack in {monthLabel(month)}.</p>
        ) : (
          <ul className="space-y-2" aria-label={`Extra packs in ${monthLabel(month)}`}>
            {company.packs.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 text-body break-words">
                  {p.entries} entries, {monthLabel(month)}
                  {p.note && (
                    <span className="block text-caption text-muted-foreground">{p.note}</span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  aria-label={`Remove the pack of ${p.entries} entries`}
                  onClick={() => remove(p)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="space-y-4">
          <FormGrid variant="dialog">
            <FormField label="Entries" required error={errors.entries}>
              <Input
                inputMode="numeric"
                value={form.entries}
                onChange={(e) => change({ entries: e.target.value })}
              />
            </FormField>
            <FormField label="Month" required error={errors.month}>
              <Select
                value={form.month}
                onValueChange={(v) => v && change({ month: v })}
              >
                <SelectTrigger>
                  <SelectValue>{(v: string) => monthLabel(v)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {choices.map((m) => (
                    <SelectItem key={m} value={m}>
                      {monthLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Pack note" error={errors.note} span="full">
              <Input
                value={form.note}
                onChange={(e) => change({ note: e.target.value })}
              />
            </FormField>
          </FormGrid>
          <div className="flex justify-end">
            <Button type="submit" variant="outline" disabled={busy}>
              {busy ? "Please wait…" : "Add extra pack"}
            </Button>
          </div>
        </form>
      </div>
    </FormSection>
  );
}
