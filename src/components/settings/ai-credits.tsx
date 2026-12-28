'use client';

// ============================================================
// AI credits on the Subscription page: how many this month, how many are left,
// and who used them for what.
//
// Everything comes from /api/ai/credits. The bundle's tables have no policy for
// anybody, so a browser read would see nothing. A company without the AI Bundle
// gets nothing on its page, not even while the answer is on its way.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, MessageCircle } from 'lucide-react';
import { DetailGrid } from '@/components/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table/data-table';
import type { ColumnDef, FilterState } from '@/components/ui/data-table/data-table-types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useTableView } from '@/hooks/use-table-view';
import { monthLabel } from '@/lib/admin/ai-bundle';
import {
  CREDIT_KINDS, CREDIT_RESULTS, CREDIT_WHATS, creditLevel, usedPercent,
  type CreditPerson, type CreditsError, type CreditsResponse, type CreditSummary, type CreditUse, type CreditUsesResponse,
} from '@/lib/ai-bundle/credits';
import { SUPPORT_PHONE_DISPLAY, SUPPORT_WHATSAPP } from '@/lib/support-contact';
import { EXPORT_MAX_ROWS } from '@/lib/table/export-all-pages';
import { matchesColumnFilters } from '@/lib/table/match-filters';
import { cn } from '@/lib/utils';

type Loaded = Extract<CreditsResponse, { enabled: true }>;

const count = new Intl.NumberFormat('en-IN');
const FAILED = 'The AI credits could not be loaded. Please try again.';
const INDIA = 'Asia/Kolkata';

async function ask<T>(url: string): Promise<T | CreditsError> {
  try {
    return (await (await fetch(url)).json()) as T | CreditsError;
  } catch {
    return { ok: false, message: FAILED };
  }
}

const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
const timeLabel = (at: string, timeZone: string) =>
  new Date(at).toLocaleString('en-IN', { timeZone, day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const optionsOf = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

export function AiCredits({ customerId }: { customerId: string }) {
  const [month, setMonth] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [view, setView] = useState('people');
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The company has the bundle, even when its numbers did not load.
  const [known, setKnown] = useState(false);

  useEffect(() => {
    // Months can be switched faster than they load; only the last one counts.
    let stale = false;
    (async () => {
      const body = await ask<CreditsResponse>(`/api/ai/credits${month ? `?month=${month}` : ''}`);
      if (stale) return;
      setError(body.ok ? null : body.message);
      if (body.ok) setData(body.enabled ? body : null);
      else if (body.enabled) setKnown(true);
    })();
    return () => {
      stale = true;
    };
  }, [month, reloads]);
  if (!data && !(error && known)) return null;

  // Another month's numbers must never sit under this month's name.
  const chosen = month ?? data?.month ?? null;
  const shown = data && data.month === chosen ? data : null;

  return (
    <section aria-label="AI credits" className="space-y-4">
      <h3 className="border-b border-border pb-2 text-sm font-semibold text-foreground">AI Credits</h3>

      {data && <Summary summary={data.summary} month={data.months[0]} customerId={customerId} />}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>{error}</AlertTitle>
          <AlertDescription>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => setReloads((n) => n + 1)}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {data && chosen && (
        <>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <Tabs value={view} onValueChange={(v) => setView(String(v))}>
              <TabsList>
                <TabsTrigger value="people">By employee</TabsTrigger>
                <TabsTrigger value="uses">Every use</TabsTrigger>
              </TabsList>
            </Tabs>
            <Select value={chosen} onValueChange={(v) => v && setMonth(v)}>
              <SelectTrigger aria-label="Month">
                <SelectValue>{(v: string) => monthLabel(v)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {data.months.map((m) => (
                  <SelectItem key={m} value={m}>
                    {monthLabel(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {view === 'people' ? (
            (shown || !error) && <PeopleTable people={shown?.people ?? null} timezone={data.timezone} month={chosen} />
          ) : (
            <UsesTable key={chosen} month={chosen} people={shown?.people ?? []} timezone={data.timezone} />
          )}

          <p className="text-caption text-muted-foreground">
            One photo or one voice note uses 1 credit. When it could not be read, no credit is used.
            {data.timezone !== INDIA && ' The month starts and ends in India time.'}
          </p>
        </>
      )}
    </section>
  );
}

function Summary({ summary, month, customerId }: { summary: CreditSummary; month: string; customerId: string }) {
  const level = creditLevel(summary);
  const percent = usedPercent(summary);
  const renews = dayLabel(summary.resetsOn);
  const tiles = [
    {
      label: `Credits for ${monthLabel(month)}`,
      value: count.format(summary.limit),
      note: summary.extra > 0 ? `With ${count.format(summary.extra)} extra credits` : null,
      tone: 'text-foreground',
    },
    { label: 'Used', value: count.format(summary.used), note: `${percent}% of this month`, tone: 'text-foreground' },
    {
      label: 'Left',
      value: count.format(summary.remaining),
      note: null,
      tone: { fine: 'text-success', low: 'text-warning', finished: 'text-destructive' }[level],
    },
    { label: 'Renews On', value: renews, note: 'Credits left do not carry over', tone: 'text-primary' },
  ];
  const message = `Hello OZZO, our Customer ID is ${customerId}. We want to buy more AI credits.`;

  return (
    <>
      <DetailGrid cols={4} className="text-center">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-md border border-border bg-muted/30 p-4">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{tile.label}</p>
            <p className={cn('mt-1 text-lg font-bold tabular-nums', tile.tone)}>{tile.value}</p>
            {tile.note && <p className="mt-1 text-caption text-muted-foreground">{tile.note}</p>}
          </div>
        ))}
      </DetailGrid>

      {level !== 'fine' && (
        <Alert variant={level === 'finished' ? 'destructive' : 'default'}>
          <AlertTriangle className={level === 'low' ? 'text-warning!' : undefined} />
          <AlertTitle>
            {level === 'finished'
              ? 'AI credits are finished for this month.'
              : `${percent}% of this month's AI credits are used.`}
          </AlertTitle>
          <AlertDescription>
            <p>
              {level === 'finished'
                ? `Your team can still type everything in. To use AI Photo and Speak before ${renews}, buy more credits from OZZO.`
                : `${count.format(summary.remaining)} left until ${renews}. If you need more, buy extra credits from OZZO.`}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              nativeButton={false}
              render={
                <a
                  href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(message)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <MessageCircle />
              WhatsApp OZZO {SUPPORT_PHONE_DISPLAY}
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

const NUMBER_CELL = 'tabular-nums';

function PeopleTable({ people, timezone, month }: { people: CreditPerson[] | null; timezone: string; month: string }) {
  const tableView = useTableView('wacrm_ai_credits_people_table_columns_v1');
  const columns = useMemo<ColumnDef<CreditPerson>[]>(() => {
    const number = (id: 'credits' | 'photo' | 'voice' | 'notCharged', label: string): ColumnDef<CreditPerson> => ({
      id, label, type: 'range', cellClassName: NUMBER_CELL, render: (p) => count.format(p[id]),
    });
    return [
      {
        id: 'name',
        label: 'Employee',
        type: 'text',
        render: (p) => (
          <span className="flex items-center gap-2 whitespace-nowrap">
            {p.name}
            {p.left && <Badge variant="neutral">Inactive</Badge>}
          </span>
        ),
      },
      number('credits', 'Credits used'),
      number('photo', 'Photo'),
      number('voice', 'Voice'),
      number('notCharged', 'Not charged'),
      { id: 'lastUsed', label: 'Last used', cellClassName: 'whitespace-nowrap', },
    ];
  }, []);
  const rows = useMemo(
    () =>
      (people ?? [])
        .filter((p) => matchesColumnFilters(p, tableView.filterState, columns))
        // Words before the table sees them: Export CSV and Print list take the row as it is.
        .map((p) => ({ ...p, lastUsed: timeLabel(p.lastUsed, timezone) })),
    [people, tableView.filterState, columns, timezone],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      tableView={tableView}
      isLoading={!people}
      rowKey={personKey}
      emptyMessage={people?.length ? 'No employee matches this filter.' : `No AI credits were used in ${monthLabel(month)}.`}
    />
  );
}
const personKey = (p: CreditPerson) => p.id;

/** A row as the table, the CSV and the printed list all read it: words, not keys. */
type UseLine = { id: string; at: string; name: string; what: string; kind: string; result: string; tone: 'success' | 'info' | 'neutral' };
const lineKey = (line: UseLine) => line.id;
const TONES = { charged: 'success', running: 'info', not_charged: 'neutral' } as const;

function usesQuery(month: string, filters: FilterState): string {
  const query = new URLSearchParams({ month });
  for (const [column, name] of [['name', 'user'], ['what', 'what'], ['kind', 'kind'], ['result', 'result']]) {
    const values: unknown = filters[column];
    if (Array.isArray(values)) values.forEach((value) => query.append(name, String(value)));
  }
  return query.toString();
}

function UsesTable({ month, people, timezone }: { month: string; people: CreditPerson[]; timezone: string }) {
  const tableView = useTableView('wacrm_ai_credits_uses_table_columns_v1');
  const { pageSize, setPageSize, filterState } = tableView;
  const base = `/api/ai/credits/uses?${usesQuery(month, filterState)}`;

  // The page belongs to one filter and one page size. When either changes, it is 1 again.
  const pageKey = `${base}&size=${pageSize}`;
  const [turned, setTurned] = useState({ pageKey, page: 1 });
  const page = turned.pageKey === pageKey ? turned.page : 1;

  const url = `${pageKey}&page=${page}`;
  const [answer, setAnswer] = useState<{ url: string; base: string; body: CreditUsesResponse | CreditsError } | null>(null);
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    let stale = false;
    (async () => {
      const body = await ask<CreditUsesResponse>(url);
      if (!stale) setAnswer({ url, base, body });
    })();
    return () => {
      stale = true;
    };
  }, [url, base, reloads]);

  const toLine = useCallback(
    (use: CreditUse): UseLine => ({
      id: use.id,
      at: timeLabel(use.at, timezone),
      name: use.name,
      what: CREDIT_WHATS[use.what],
      kind: CREDIT_KINDS[use.kind],
      result: CREDIT_RESULTS[use.result],
      tone: TONES[use.result],
    }),
    [timezone],
  );
  const columns = useMemo<ColumnDef<UseLine>[]>(
    () => [
      { id: 'at', label: 'Date and time', cellClassName: 'whitespace-nowrap' },
      { id: 'name', label: 'Employee', type: 'select', options: people.map((p) => ({ value: p.id, label: p.name })), cellClassName: 'whitespace-nowrap' },
      { id: 'what', label: 'What for', type: 'select', options: optionsOf(CREDIT_WHATS) },
      { id: 'kind', label: 'Photo or voice', type: 'select', options: optionsOf(CREDIT_KINDS) },
      { id: 'result', label: 'Credit', type: 'select', options: optionsOf(CREDIT_RESULTS), render: (line) => <Badge variant={line.tone}>{line.result}</Badge> },
    ],
    [people],
  );

  // Every row of the filter, for Export CSV and Print list.
  const exportAll = async () => {
    const lines = new Map<string, UseLine>();
    for (let next = 1; ; next += 1) {
      const body = await ask<CreditUsesResponse>(`${base}&size=1000&page=${next}`);
      if (!body.ok) throw new Error(body.message);
      // By id: a use that arrives meanwhile pushes a row onto the next page as well.
      body.uses.forEach((use) => lines.set(use.id, toLine(use)));
      if (body.uses.length < 1000) return { rows: [...lines.values()], truncated: false };
      if (lines.size >= EXPORT_MAX_ROWS) return { rows: [...lines.values()], truncated: true };
    }
  };

  const loaded = answer?.url === url ? answer.body : null;
  const total = answer?.base === base && answer.body.ok ? answer.body.total : 0;

  if (loaded && !loaded.ok) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>{loaded.message}</AlertTitle>
        <AlertDescription>
          <span className="mt-2 flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { setAnswer(null); setReloads((n) => n + 1); }}>
              Try again
            </Button>
            {tableView.activeFilterCount > 0 && (
              <Button variant="outline" size="sm" onClick={tableView.resetFilters}>
                Clear filters
              </Button>
            )}
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <DataTable
      columns={columns}
      data={loaded ? loaded.uses.map(toLine) : []}
      tableView={tableView}
      isLoading={!loaded}
      rowKey={lineKey}
      emptyMessage={tableView.activeFilterCount > 0 ? 'Nothing matches this filter.' : `No AI credits were used in ${monthLabel(month)}.`}
      serverPagination={{
        total,
        page,
        pageSize,
        onPageChange: (next) => setTurned({ pageKey, page: next }),
        onPageSizeChange: setPageSize,
        exportAll,
      }}
    />
  );
}
