'use client';

/**
 * "Provide DMS Access" — gives one customer a login to the distributor portal.
 *
 * Lives in its own file so the 1,100-line customer form only renders it in one
 * line. Renders NOTHING unless the account holds the DMS add-on (and the viewer
 * is an admin, because the API behind it requires one).
 *
 * Server error text is shown verbatim: the route already words every refusal
 * (seat cap, missing add-on, taken login, order-hierarchy level) for an admin.
 */

import { seatsUsedLine, seatsFullText } from '@/lib/admin/portal-login-text';
import { portalUrl } from '@/lib/dms/portal-url';
import { shareMessage } from '@/lib/dms/share-message';
import { DmsRightsBlock } from '@/components/contacts/dms-rights-block';
import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { useConfirm } from '@/components/shared/confirm-provider';
import { Switch } from '@/components/ui/switch';
import { FormGrid } from '@/components/shared/form-grid';

export interface PortalAccessBlockProps {
  /** Null/undefined while a customer is being created: there is nothing to attach a login to yet. */
  contactId?: string | null;
  portalEmail?: string | null;
  portalAccess?: boolean | null;
  portalAccessRevokedAt?: string | null;
  /** contacts.portal_access_set_by (a profiles.id) and portal_access_set_at. */
  setBy?: string | null;
  setAt?: string | null;
  /** For the remove-access confirmation. */
  customerName?: string | null;
  /** contacts.hierarchy_level: the DB refuses any update to a level-less customer when order hierarchy is on. */
  hierarchyLevel?: number | null;
  /** contacts.dms_rights, straight from the row. Undefined until the column exists: nothing granted. */
  dmsRights?: unknown;
  /**
   * Called after any successful write. Pass the page's FULL reload (e.g.
   * `refreshAll`), never a local setState: a block that refetches itself
   * leaves the rest of the page stale.
   */
  onChanged: () => void;
}

interface ApiBody {
  ok?: boolean;
  error?: string;
  warning?: string;
}

async function call(method: 'POST' | 'PATCH' | 'DELETE', contactId: string, payload?: Record<string, string>) {
  const url =
    method === 'DELETE'
      ? `/api/portal-access?contact_id=${encodeURIComponent(contactId)}`
      : '/api/portal-access';
  const res = await fetch(url, {
    method,
    headers: method === 'DELETE' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'DELETE' ? undefined : JSON.stringify({ contact_id: contactId, ...payload }),
  });
  let body: ApiBody = {};
  try {
    body = (await res.json()) as ApiBody;
  } catch {
    /* non-JSON body: fall through to the status check */
  }
  // A non-2xx means nothing durable changed. A 2xx with `warning` IS success.
  return { ok: res.ok && body.ok !== false, body };
}

export function PortalAccessBlock({
  contactId,
  dmsRights,
  portalEmail,
  portalAccess,
  portalAccessRevokedAt,
  setBy,
  setAt,
  customerName,
  hierarchyLevel,
  onChanged,
}: PortalAccessBlockProps) {
  const { hasDMS, canManageMembers, account, accountId } = useAuth();
  const confirm = useConfirm();

  // What this block has just done, shown until the parent's reload brings the
  // same truth back through props (the list page's `contact` prop is a
  // snapshot that does not refresh).
  const [local, setLocal] = useState<{ email: string; active: boolean } | null>(null);
  useEffect(() => {
    setLocal(null);
  }, [portalEmail, portalAccess, portalAccessRevokedAt]);

  const email = local?.email ?? portalEmail ?? '';
  const hasLogin = email !== '';
  const active = local ? local.active : portalAccess === true && !portalAccessRevokedAt;

  const [wantOpen, setWantOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [seatsUsed, setSeatsUsed] = useState<number | null>(null);
  const [seatsTick, setSeatsTick] = useState(0);
  const [setByName, setSetByName] = useState<string | null>(null);

  const show = hasDMS && canManageMembers;

  useEffect(() => {
    if (!show || !accountId) return;
    let alive = true;
    void (async () => {
      const { data, error: err } = await createClient().rpc('portal_seats_used', {
        p_account_id: accountId,
      });
      if (alive) setSeatsUsed(err || typeof data !== 'number' ? null : data);
    })();
    return () => {
      alive = false;
    };
    // seatsTick: bumped after every write. The portal* props: the count also
    // moves when the parent reloads with a different state.
  }, [show, accountId, seatsTick, portalAccess, portalEmail, portalAccessRevokedAt]);

  useEffect(() => {
    if (!show || !setBy) {
      setSetByName(null);
      return;
    }
    let alive = true;
    void (async () => {
      const { data } = await createClient()
        .from('profiles')
        .select('full_name, email')
        .eq('id', setBy)
        .maybeSingle();
      if (alive) setSetByName(data?.full_name || data?.email || null);
    })();
    return () => {
      alive = false;
    };
  }, [show, setBy]);

  const finish = useCallback(
    (next: { email: string; active: boolean }, message: string, warn?: string) => {
      setLocal(next);
      setPassword('');
      setError(null);
      setSeatsTick((n) => n + 1);
      // Toasts live outside the page's render tree. onChanged may reload the
      // page behind a full-page spinner, which unmounts this block and its
      // local state, so the message must not depend on it. The warning (a
      // persisted restore whose password did NOT change) stays until closed.
      if (warn) toast.warning(`${message} ${warn}`, { duration: Infinity, closeButton: true });
      else toast.success(message);
      onChanged();
    },
    [onChanged],
  );

  if (!show) return null;

  const seatsLimit = account?.portal_seats_limit ?? 0;
  const seatsLine =
    seatsUsed === null
      ? null
      : seatsUsedLine(seatsUsed, seatsLimit);

  if (!contactId) {
    return (
      <section className="rounded-lg border border-border bg-card p-4 space-y-1" data-testid="portal-access-block">
        <h3 className="text-section font-semibold text-foreground">Provide DMS Access</h3>
        <p className="text-body text-muted-foreground">
          Save this customer first. Once it exists, open it again to give it a DMS login.
        </p>
        {seatsLine && <p className="text-caption text-muted-foreground">{seatsLine}</p>}
      </section>
    );
  }

  // The DMS is granted but no logins were bought: the switch could only fail.
  // A login already active (allowance later cut) can still be switched off.
  const noSeats = seatsLimit <= 0 && !active;
  // Seats exist but all are taken. Only a customer who does NOT hold one is
  // blocked (new grant or restore both consume a seat). A null count (read
  // failed) is never "full": the server decides. A holder stays interactive:
  // removing access is how an admin frees a seat.
  const seatsFull = seatsLimit > 0 && seatsUsed !== null && seatsUsed >= seatsLimit && !active;
  // Order hierarchy on + no Customer Level: the DB rejects any update to this
  // customer, and granting access is one. Read from the already-loaded account
  // settings (no fetch).
  const hierarchyOn =
    (account?.settings as { order_settings?: { hierarchy_enabled?: boolean } } | null | undefined)
      ?.order_settings?.hierarchy_enabled === true;
  const needsLevel = hierarchyOn && !active && (hierarchyLevel === null || hierarchyLevel === undefined);
  const blocked = noSeats || seatsFull || needsLevel;
  const open = active || wantOpen;
  const status = active ? 'Login active' : hasLogin ? 'Access withdrawn' : 'No login yet';

  function begin() {
    setBusy(true);
    setError(null);
  }

  async function save() {
    if (!contactId || busy) return;
    begin();
    try {
      // A withdrawn login is restored with its stored email; a new one uses the typed email.
      const sendEmail = hasLogin ? email : loginEmail.trim();
      const payload: Record<string, string> = { email: sendEmail };
      if (password !== '' || !hasLogin) payload.password = password;
      const r = await call('POST', contactId, payload);
      if (!r.ok) {
        setError(r.body.error ?? 'Could not save the login.');
        return;
      }
      finish(
        { email: sendEmail, active: true },
        hasLogin ? 'Access restored.' : 'Login created.',
        r.body.warning,
      );
      setWantOpen(false);
    } catch {
      setError('Could not reach the server. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!contactId || busy) return;
    begin();
    try {
      const r = await call('PATCH', contactId, { password });
      if (!r.ok) {
        setError(r.body.error ?? 'Could not reset the password.');
        return;
      }
      finish({ email, active }, 'Password reset.', r.body.warning);
    } catch {
      setError('Could not reach the server. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!contactId || busy) return;
    const ok = await confirm({
      title: 'Remove DMS access?',
      description: `${customerName ? customerName + ' (' + email + ')' : email} will no longer be able to sign in to the distributor portal. The login is kept and the seat is freed. You can restore it later.`,
      confirmLabel: 'Remove access',
      variant: 'warning',
    });
    if (!ok) return;
    begin();
    try {
      const r = await call('DELETE', contactId);
      if (!r.ok) {
        setError(r.body.error ?? 'Could not remove access.');
        return;
      }
      finish({ email, active: false }, 'Access removed.', r.body.warning);
      setWantOpen(false);
    } catch {
      setError('Could not reach the server. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  // navigator.clipboard is undefined on an insecure origin and throws when the
  // document is not focused, which is exactly what happens if the click lands
  // while a toast is animating. Failing silently would leave the admin
  // believing they had copied the link, so a failure says so.
  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error('Could not copy. Select the text and copy it by hand.');
    }
  }

  // This block sits inside the customer <form>: Enter in a field must not submit the customer.
  const noSubmit = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') e.preventDefault();
  };

  return (
    <section className="rounded-lg border border-border bg-card p-4 space-y-3" data-testid="portal-access-block">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-section font-semibold text-foreground">Provide DMS Access</h3>
          <p className="text-caption text-muted-foreground">{status}</p>
        </div>
        <Switch
          checked={open}
          disabled={busy || blocked}
          aria-label="Provide DMS Access"
          onCheckedChange={(on: boolean) => {
            if (on) setWantOpen(true);
            else if (active) void revoke();
            else setWantOpen(false);
          }}
        />
      </div>

      {noSeats && (
        <p className="text-caption text-muted-foreground" data-testid="portal-no-seats">
          This account has no portal logins included. Contact OZZO to buy some.
        </p>
      )}

      {!noSeats && seatsFull && (
        <p className="text-caption text-muted-foreground" data-testid="portal-seats-full">
          {seatsFullText(seatsLimit)}
        </p>
      )}

      {!noSeats && !seatsFull && needsLevel && (
        <p className="text-caption text-muted-foreground" data-testid="portal-needs-level">
          Set this customer&apos;s Customer Level first. A customer without a level cannot be given a portal login
          while order hierarchy is on.
        </p>
      )}

      {open && !blocked && (
        <div className="space-y-3">
          <FormGrid variant="dialog">
            <div className="space-y-1">
              <Label htmlFor="portal-login-email">Login email</Label>
              <Input
                id="portal-login-email"
                type="email"
                autoComplete="off"
                value={hasLogin ? email : loginEmail}
                readOnly={hasLogin}
                disabled={busy}
                onChange={(e) => setLoginEmail(e.target.value)}
                onKeyDown={noSubmit}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="portal-login-password">{hasLogin ? 'New password' : 'Password'}</Label>
              <Input
                id="portal-login-password"
                type="password"
                autoComplete="new-password"
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={noSubmit}
              />
            </div>
          </FormGrid>

          <div className="flex flex-wrap gap-2">
            {!active && (
              <Button type="button" size="sm" disabled={busy} onClick={() => void save()}>
                {hasLogin ? 'Restore access' : 'Save login'}
              </Button>
            )}
            {active && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || password === ''}
                onClick={() => void reset()}
              >
                Reset password
              </Button>
            )}
            {active && (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void revoke()}>
                Remove access
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Where the customer actually goes. Shown only while the login works:
          handing someone an address that refuses them is worse than handing
          them nothing. The link and the message both come from lib/dms, so the
          address exists in one place and cannot drift between them. */}
      {active && email !== '' && (
        <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3" data-testid="portal-share">
          <p className="text-caption font-medium text-foreground">Send this to the customer</p>
          <p className="text-body break-all">
            <a
              href={portalUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline"
            >
              {portalUrl()}
            </a>
          </p>
          <p className="text-caption text-muted-foreground break-all">Login: {email}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copy(portalUrl(), 'Link copied.')}
            >
              Copy link
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                void copy(
                  shareMessage({ url: portalUrl(), loginEmail: email, companyName: account?.name }),
                  'Message copied. Send the password separately.',
                )
              }
            >
              Copy message
            </Button>
          </div>
          <p className="text-caption text-muted-foreground">
            Send the password on its own, not in the same message.
          </p>
        </div>
      )}

      {hasLogin && (setAt || setByName) && !local && (
        <p className="text-caption text-muted-foreground">
          Last changed
          {setByName ? ` by ${setByName}` : ''}
          {setAt ? ` on ${new Date(setAt).toLocaleString()}` : ''}.
        </p>
      )}
      {seatsLine && <p className="text-caption text-muted-foreground">{seatsLine}</p>}
      {/* Rights for a customer with no login are a promise the portal cannot keep. */}
      {contactId && active && (
        <DmsRightsBlock contactId={contactId} rights={dmsRights} onChanged={onChanged} />
      )}
      {error && (
        <p className="text-caption text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
