'use client';

/**
 * The eight per-distributor DMS rights, under the Provide DMS Access toggle.
 *
 * Founder, 2026-11-30: "i think you can place it where admin have the toggle
 * button of Provide DMS Access." Spec §4.5.
 *
 * Each tick saves on its own — there is no Save button, because this block lives
 * inside the customer form and an admin who ticks a box and then presses Escape
 * must not be left believing it saved. Buttons are disabled while in flight.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { FormGrid } from '@/components/shared/form-grid';
import { DMS_RIGHTS, readDmsRights, type DmsRightKey } from '@/lib/dms/rights';

export interface DmsRightsBlockProps {
  contactId: string;
  /** contacts.dms_rights, straight from the row. Any shape is tolerated. */
  rights: unknown;
  /** The page's full reload, never a local setState — see PortalAccessBlock. */
  onChanged: () => void;
}

export function DmsRightsBlock({ contactId, rights, onChanged }: DmsRightsBlockProps) {
  const [value, setValue] = useState(() => readDmsRights(rights));
  const [busy, setBusy] = useState(false);

  async function toggle(key: DmsRightKey, on: boolean) {
    if (busy) return;
    const next = { ...value, [key]: on };
    setValue(next);          // optimistic: a checkbox that lags feels broken
    setBusy(true);
    try {
      const res = await fetch('/api/portal-access', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId, rights: next }),
      });
      const body = await res.json();
      if (!res.ok) {
        setValue(value);     // put the tick back where it was
        toast.error(body.error ?? 'Could not save the rights.');
        return;
      }
      onChanged();
    } catch {
      setValue(value);
      toast.error('Could not reach the server. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="space-y-2 border-t border-border pt-3"
      data-testid="dms-rights-block"
      // This block sits inside the customer <form>: a checkbox must not submit it.
      onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
    >
      <p className="text-caption font-medium text-foreground">What this distributor may do</p>
      <FormGrid variant="dialog" className="gap-y-2">
        {DMS_RIGHTS.map((r: { key: DmsRightKey; label: string; hint?: string }) => (
          <div key={r.key} className="flex items-start gap-2">
            <Checkbox
              id={`dms-right-${r.key}`}
              checked={value[r.key]}
              disabled={busy}
              onCheckedChange={(on: boolean) => void toggle(r.key, on === true)}
            />
            <div className="min-w-0">
              <Label htmlFor={`dms-right-${r.key}`} className="text-caption font-normal">
                {r.label}
              </Label>
              {r.hint ? (
                <p className="text-caption text-muted-foreground">{r.hint}</p>
              ) : null}
            </div>
          </div>
        ))}
      </FormGrid>
    </div>
  );
}
