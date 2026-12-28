'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { AiCredits } from '@/components/settings/ai-credits';
import { SettingsPanel } from '@/components/settings/settings-layout';
import { isNewPlan, PLAN_LABEL } from '@/lib/plans/catalog';
import { countSeatUsage } from '@/lib/billing/seats';

interface SubscriptionData {
  customerId: string;
  /** Human plan label, e.g. "CRM + SFA". Legacy values (Enterprise, Pro, Basic)
   *  are shown as stored — they are real contracts, just not line plans. */
  planLabel: string;
  startDate: string;
  expiryDate: string;
  userLimit: number;
  /** Users holding a paid seat. Deactivated people are not counted. */
  staffCreated: number;
  /** Deactivated users, shown so the number above is not a mystery. */
  inactiveUsers: number;
}

export function SubscriptionPanel() {
  const { accountId } = useAuth();
  const supabase = createClient();
  const [data, setData] = useState<SubscriptionData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadData() {
      if (!accountId) return;
      try {
        // Seats in use, not bodies on the account: a deactivated person is not
        // billed, so they must not show against the limit either.
        // See src/lib/billing/seats.ts.
        const [acctRes, seatUsage] = await Promise.all([
          supabase.from('accounts').select('created_at, customer_id, subscription_expires_at, user_count, subscription_plan').eq('id', accountId).single(),
          countSeatUsage(supabase, accountId),
        ]);

        const createdAt = acctRes.data?.created_at ? new Date(acctRes.data.created_at) : new Date();
        const expiryDate = acctRes.data?.subscription_expires_at 
          ? new Date(acctRes.data.subscription_expires_at) 
          : new Date(createdAt);
        
        if (!acctRes.data?.subscription_expires_at) {
          expiryDate.setFullYear(expiryDate.getFullYear() + 1);
        }

        const rawPlan = acctRes.data?.subscription_plan ?? null;

        setData({
          customerId: acctRes.data?.customer_id || '-',
          // The page never named the plan, so a customer could not tell from
          // the product which one they were on.
          planLabel: isNewPlan(rawPlan) ? PLAN_LABEL[rawPlan] : (rawPlan || '-'),
          startDate: createdAt.toLocaleDateString('en-GB').replace(/\//g, '-'),
          expiryDate: expiryDate.toLocaleDateString('en-GB').replace(/\//g, '-'),
          userLimit: acctRes.data?.user_count || 1,
          staffCreated: seatUsage?.used ?? 0,
          inactiveUsers: seatUsage?.freed ?? 0,
        });
      } catch (err) {
        console.error('Failed to load subscription data:', err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [accountId, supabase]);

  if (loading) {
    return (
      <div className="flex h-32 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) return null;

  return (
    <SettingsPanel
      className="animate-in fade-in-50 duration-200"
    >
      
      <div className="mt-6 space-y-6 w-full">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="bg-muted/30 border border-border p-6 rounded-md text-center">
            <p className="text-sm font-semibold uppercase text-muted-foreground tracking-wide">
              Your Unique Customer ID Is
            </p>
            <p className="text-2xl font-bold text-success mt-1">{data.customerId}</p>
          </div>
          <div className="bg-muted/30 border border-border p-6 rounded-md text-center">
            <p className="text-sm font-semibold uppercase text-muted-foreground tracking-wide">
              Your Plan
            </p>
            <p className="text-2xl font-bold text-primary mt-1">{data.planLabel}</p>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-foreground border-b border-border pb-2 mb-4">
            Subscription Duration
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
            <div className="bg-muted/30 border border-border p-4 rounded-md">
              <p className="text-xs font-semibold uppercase text-muted-foreground tracking-wide">Start Date</p>
              <p className="text-lg font-bold text-success mt-1">{data.startDate}</p>
            </div>
            <div className="bg-muted/30 border border-border p-4 rounded-md">
              <p className="text-xs font-semibold uppercase text-muted-foreground tracking-wide">Latest Renewal Date</p>
              <p className="text-lg font-bold text-primary mt-1">-</p>
            </div>
            <div className="bg-muted/30 border border-border p-4 rounded-md">
              <p className="text-xs font-semibold uppercase text-muted-foreground tracking-wide">Expiry Date</p>
              <p className="text-lg font-bold text-danger mt-1">{data.expiryDate}</p>
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-foreground border-b border-border pb-2 mb-4">
            User Limit Detail
          </h3>
          <div className="bg-muted/30 border border-border p-6 rounded-md flex flex-col sm:flex-row justify-between items-center gap-4">
            <div>
              <p className="font-semibold text-lg">Staff Users</p>
              <p className="text-sm text-muted-foreground mt-1">
                You are using <span className="font-semibold text-foreground">{data.staffCreated}</span> of{' '}
                <span className="font-semibold text-foreground">{data.userLimit}</span> allowed users.
              </p>
              {data.inactiveUsers > 0 ? (
                <p className="text-sm text-muted-foreground mt-1">
                  <span className="font-semibold text-foreground">{data.inactiveUsers}</span>{' '}
                  inactive {data.inactiveUsers === 1 ? 'user is' : 'users are'} not counted, so{' '}
                  {data.inactiveUsers === 1 ? 'that seat is' : 'those seats are'} free to reuse.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground mt-1">
                  Set a user who has left to Inactive in Team &rarr; Employees to free their seat.
                </p>
              )}
            </div>
            <div className="flex flex-col items-end">
              <span className="text-3xl font-bold text-primary">
                {data.staffCreated} / {data.userLimit}
              </span>
              <span className="text-xs text-muted-foreground mt-1 uppercase tracking-wide">Users created</span>
            </div>
          </div>
        </div>

        <AiCredits customerId={data.customerId} />
      </div>
    </SettingsPanel>
  );
}
