'use client';
/**
 * Target Report — target vs achievement for everyone, for one period.
 *
 * Achievement is read through the SAME path the settings screen and the rep's
 * phone use (src/lib/targets/achievement.ts), which runs the SAME report an
 * admin would run by hand. Three surfaces, one definition of the number.
 *
 * A failed read is shown as "Not measured", never as 0%. The two are
 * indistinguishable otherwise, and an admin reads 0% as "they sold nothing" --
 * which is how a query failing with HTTP 400 on every single call went
 * unnoticed for four days in December 2026.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { ReportPageLayout, LineItemsTable, LineItemsHead } from '@/components/shared';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Loader2, Target as TargetIcon, Download } from 'lucide-react';
import { fetchAchievements, type Achievement, type TargetRow } from '@/lib/targets/achievement';
import { targetTypeFor } from '@/lib/targets/catalog';

type PeriodType = 'month' | 'quarter' | 'year';

interface Row extends TargetRow {
  notes: string | null;
}

interface Person {
  id: string;
  name: string;
  userId: string | null;
  roleId: string | null;
}

export default function TargetReportPage() {
  const supabase = createClient();
  const { accountId, isModuleEnabled, moduleSettingsLoaded } = useAuth();

  const [rows, setRows] = useState<Row[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [progress, setProgress] = useState<Map<string, Achievement>>(new Map());
  const [loading, setLoading] = useState(true);
  const [measuring, setMeasuring] = useState(false);
  const [periodType, setPeriodType] = useState<PeriodType>('month');
  const [roleFilter, setRoleFilter] = useState<string>('all');

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);

    const { data: profs } = await supabase
      .from('profiles')
      .select('id, full_name, user_id, status, employee_role_id')
      .eq('account_id', accountId)
      .order('full_name');
    // Production stores status lowercase.
    const active = ((profs ?? []) as {
      id: string;
      full_name: string | null;
      user_id: string | null;
      status: string | null;
      employee_role_id: string | null;
    }[]).filter((p) => (p.status ?? '').toLowerCase() !== 'inactive');
    setPeople(
      active.map((p) => ({
        id: p.id,
        name: p.full_name ?? 'Unnamed',
        userId: p.user_id,
        roleId: p.employee_role_id,
      })),
    );

    const { data: roleRows } = await supabase
      .from('employee_roles')
      .select('id, name')
      .eq('account_id', accountId)
      .order('name');
    setRoles((roleRows ?? []) as { id: string; name: string }[]);

    const { data } = await supabase
      .from('targets')
      .select(
        'id, report_module, measure_key, filters, label, employee_id, period_type, period_start, period_end, target_value, notes',
      )
      .eq('account_id', accountId)
      .eq('period_type', periodType)
      .order('period_start', { ascending: false })
      .order('label', { ascending: true });
    setRows((data ?? []) as Row[]);
    setLoading(false);
  }, [accountId, periodType, supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!accountId || rows.length === 0) {
      setProgress(new Map());
      return;
    }
    let cancelled = false;
    setMeasuring(true);
    void (async () => {
      const byProfile = new Map(people.map((p) => [p.id, p.userId]));
      const result = await fetchAchievements(
        supabase,
        accountId,
        rows,
        (employeeId) => byProfile.get(employeeId) ?? null,
      );
      if (cancelled) return;
      setProgress(result);
      setMeasuring(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, rows, people, supabase]);

  const nameFor = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  const roleFor = useMemo(() => new Map(people.map((p) => [p.id, p.roleId])), [people]);
  const roleName = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles]);

  const visible = useMemo(
    () =>
      roleFilter === 'all'
        ? rows
        : rows.filter((r) => roleFor.get(r.employee_id) === roleFilter),
    [rows, roleFilter, roleFor],
  );

  const unitFor = (r: Row): 'number' | 'currency' =>
    targetTypeFor(r.report_module, r.measure_key, r.filters)?.unit ?? 'number';

  const fmt = (n: number, unit: 'number' | 'currency') =>
    unit === 'currency'
      ? n.toLocaleString('en-IN', { maximumFractionDigits: 0 })
      : n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

  const periodItems = useMemo(
    () => ({ month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' }),
    [],
  );
  const roleItems = useMemo(
    () => ({ all: 'All roles', ...Object.fromEntries(roles.map((r) => [r.id, r.name])) }),
    [roles],
  );

  const exportCsv = () => {
    const head = [
      'Employee',
      'Role',
      'Target',
      'Period start',
      'Period end',
      'Target value',
      'Achieved',
      'Percent',
      'Status',
    ];
    const lines = visible.map((r) => {
      const a = progress.get(r.id);
      const unit = unitFor(r);
      const rid = roleFor.get(r.employee_id);
      // A failed read must never export as 0 -- a spreadsheet keeps that
      // number long after the screen's warning is forgotten.
      const achieved = a?.failed ? '' : a ? String(a.achieved) : '';
      const pct = a?.failed ? '' : a ? String(a.rawPct) : '';
      const status = a?.failed
        ? 'Not measured'
        : a
          ? a.rawPct >= 100
            ? 'Achieved'
            : 'In progress'
          : 'Measuring';
      return [
        nameFor.get(r.employee_id) ?? 'Unknown',
        (rid && roleName.get(rid)) || '',
        r.label,
        r.period_start,
        r.period_end,
        String(r.target_value),
        achieved,
        pct,
        status,
      ]
        .map((c) => `"${String(c).replace(/"/g, '""')}"`)
        .join(',');
    });
    const csv = [head.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `target-report-${periodType}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    void fmt;
  };

  if (moduleSettingsLoaded && !isModuleEnabled('target')) {
    return (
      <ReportPageLayout className="space-y-5">
        <div className="rounded-lg border border-dashed p-8 text-center">
          <TargetIcon className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="font-medium">Targets are switched off</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Turn on Targets in Organization Settings to use this report.
          </p>
        </div>
      </ReportPageLayout>
    );
  }

  return (
    <ReportPageLayout className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Target Report</h1>
          <p className="text-sm text-muted-foreground">
            What each person was set, and what they have done so far.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            items={periodItems}
            value={periodType}
            onValueChange={(v) => setPeriodType((v ?? 'month') as PeriodType)}
          >
            <SelectTrigger className="w-36" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="month">Monthly</SelectItem>
              <SelectItem value="quarter">Quarterly</SelectItem>
              <SelectItem value="year">Yearly</SelectItem>
            </SelectContent>
          </Select>
          <Select
            items={roleItems}
            value={roleFilter}
            onValueChange={(v) => setRoleFilter(v ?? 'all')}
          >
            <SelectTrigger className="w-44" aria-label="Role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              {roles.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={visible.length === 0}
          >
            <Download className="mr-1.5 h-4 w-4" />
            Export
          </Button>
        </div>
      </div>

      {measuring && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Reading progress…
        </p>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <TargetIcon className="mx-auto mb-3 size-8 text-muted-foreground/60" />
          <p className="font-medium">No targets for this period</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Set targets in Organization Settings → Target Management.
          </p>
        </div>
      ) : (
        <LineItemsTable
          minWidth="52rem"
          head={
            <tr>
              {['Employee', 'Role', 'Target', 'Period', 'Set', 'Done', '%', 'Status'].map(
                (h, i) => (
                  <LineItemsHead key={h} className={i >= 4 && i <= 6 ? 'text-right' : undefined}>
                    {h}
                  </LineItemsHead>
                ),
              )}
            </tr>
          }
        >
          {visible.map((r) => {
            const a = progress.get(r.id);
            const unit = unitFor(r);
            const rid = roleFor.get(r.employee_id);
            return (
              <tr key={r.id} className="border-b last:border-b-0">
                <td className="px-3 py-2 text-sm">{nameFor.get(r.employee_id) ?? 'Unknown'}</td>
                <td className="px-3 py-2 text-sm text-muted-foreground">
                  {(rid && roleName.get(rid)) || '—'}
                </td>
                <td className="px-3 py-2 text-sm">{r.label}</td>
                <td className="px-3 py-2 text-sm text-muted-foreground">
                  {r.period_start} → {r.period_end}
                </td>
                <td className="px-3 py-2 text-right text-sm">{fmt(r.target_value, unit)}</td>
                <td className="px-3 py-2 text-right text-sm">
                  {a?.failed ? '—' : a ? fmt(a.achieved, unit) : '…'}
                </td>
                <td className="px-3 py-2 text-right text-sm">
                  {a?.failed ? '—' : a ? `${a.rawPct}%` : '…'}
                </td>
                <td className="px-3 py-2 text-sm">
                  {a?.failed ? (
                    <span className="text-amber-600">Not measured</span>
                  ) : a ? (
                    a.rawPct >= 100 ? (
                      <span className="text-emerald-600">Achieved</span>
                    ) : (
                      <span className="text-muted-foreground">In progress</span>
                    )
                  ) : (
                    <span className="text-muted-foreground">Measuring…</span>
                  )}
                </td>
              </tr>
            );
          })}
        </LineItemsTable>
      )}
    </ReportPageLayout>
  );
}
