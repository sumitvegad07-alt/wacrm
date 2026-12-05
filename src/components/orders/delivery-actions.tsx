'use client';

import { useState } from 'react';
import { Truck, PackageCheck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import { PERMISSIONS } from '@/lib/auth/permissions-registry';

/**
 * Mark ONE load In Transit or Delivered.
 *
 * Spec section 4.1. Delivery is a property of the load, never of the order —
 * `set_dispatch_delivery` (migration 20261205120000) holds every rule, and
 * this component holds none of them. It only decides which buttons to draw.
 *
 * A BUTTON A USER CANNOT USE IS NOT DRAWN. The database refuses the call
 * either way (`set_dispatch_delivery` checks `has_permission` against
 * mark_dispatch_in_transit / mark_dispatch_delivered), so drawing a button
 * that always comes back refused is worse than drawing none.
 *
 * GOING BACKWARDS IS DELIBERATELY NOT OFFERED. Spec section 4.1 rule 1 makes
 * Delivered terminal and a correction an admin's job, by hand.
 *
 * A MISSING STATUS READS AS 'Not sent'. The app and the database deploy
 * separately; until the 2026-12-05 block is pasted, every row comes back
 * without the column, and that must not look like a landed delivery.
 */
export function DeliveryActions({
  dispatchId,
  status,
  onDone,
}: {
  dispatchId: string;
  status: string | null | undefined;
  onDone: () => void;
}) {
  const { hasPermission } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const current = status || 'Not sent';
  if (current === 'Delivered') return null;

  const canTransit = current === 'Not sent' && hasPermission(PERMISSIONS.DISPATCH.MARK_IN_TRANSIT);
  const canDeliver = hasPermission(PERMISSIONS.DISPATCH.MARK_DELIVERED);
  if (!canTransit && !canDeliver) return null;

  async function mark(next: 'In Transit' | 'Delivered') {
    setBusy(next);
    const supabase = createClient();
    const { error } = await supabase.rpc('set_dispatch_delivery', {
      p_dispatch_id: dispatchId,
      p_status: next,
      p_note: note.trim() || null,
    });
    setBusy(null);
    if (error) {
      // The database's own sentence, which names the load's current state, the
      // dead order, or the missing permission. Nothing is added to it: a
      // generic "something went wrong" is the message that wastes a phone call.
      toast.error(error.message);
      return;
    }
    toast.success(`Load marked ${next}`);
    setNote('');
    onDone();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Note (optional) — e.g. left with the shop boy"
        // No height of its own: the shared Input sets it, so this row matches
        // every other control on the page and follows the density tokens.
        className="max-w-xs"
      />
      {canTransit && (
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={busy !== null}
          onClick={() => mark('In Transit')}
        >
          {busy === 'In Transit' ? <Loader2 className="size-4 animate-spin" /> : <Truck className="size-4" />}
          Mark In Transit
        </Button>
      )}
      {canDeliver && (
        <Button
          size="sm"
          className="gap-1.5"
          disabled={busy !== null}
          onClick={() => mark('Delivered')}
        >
          {busy === 'Delivered' ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />}
          Mark Delivered
        </Button>
      )}
    </div>
  );
}
