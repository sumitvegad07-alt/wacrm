import { afterEach, describe, expect, it, vi } from 'vitest';
import { postWhenAllowed } from '@/hooks/use-broadcast-sending';
import { minutesOfDay } from '@/lib/dashboard/date-utils';
import { RECORDED_STATUSES } from '@/lib/payments/statuses';
import { exportRows } from '@/lib/reports/export-rows';
import { assignmentsOnDate } from '@/lib/route/planner-dates';
import { exportRightFor } from '@/lib/table/export-right';

describe('the route planner calendar', () => {
  const weekly = { assignee_id: 'a', day_of_week: 1, start_date: '2027-01-01', end_date: null, route: 'weekly' };
  const cover = { assignee_id: 'a', day_of_week: null, start_date: '2027-01-11', end_date: '2027-01-11', route: 'cover' };
  const on = (d: string) => assignmentsOnDate([weekly, cover], d).map((a) => a.route);

  it('shows a weekly route on its weekday only', () => {
    expect(on('2027-01-04')).toEqual(['weekly']);
    expect(on('2027-01-05')).toEqual([]);
  });
  it('shows a one-day route on that day only, in place of the weekly one', () => {
    expect(on('2027-01-11')).toEqual(['cover']);
    expect(on('2027-01-18')).toEqual(['weekly']);
  });
});

describe('a report file', () => {
  it('has numbers, and no total under a percentage', () => {
    const rows = exportRows(
      [{ user: 'A', net: '10.5', pct: '50' }, { user: 'B', net: 4.5, pct: null }],
      [{ key: 'net', label: 'Net', type: 'currency' }, { key: 'pct', label: '%', type: 'percent' }],
    );
    expect(rows[0]).toEqual({ user: 'A', net: 10.5, pct: 50 });
    expect(rows[1].pct).toBeNull();
    expect(rows[2]).toEqual({ user: 'Total', net: 15, pct: '' });
  });
});

describe('a broadcast that is going too fast', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('waits as long as it is told, then goes on', async () => {
    const replies = [new Response('', { status: 429, headers: { 'Retry-After': '7' } }), new Response('{}')];
    vi.stubGlobal('fetch', vi.fn(async () => replies.shift()));
    const wait = vi.fn(async () => undefined);
    expect((await postWhenAllowed('/x', {}, wait)).status).toBe(200);
    expect(wait).toHaveBeenCalledWith(7000);
  });
});

it('office hours are read on the company clock', () => {
  expect(minutesOfDay('Asia/Kolkata', new Date('2027-01-01T18:45:00Z'))).toBe(15);
});

it('a list asks for its own export right', () => {
  expect(exportRightFor('wacrm_contacts_table_v3')).toBe('export_contacts');
  expect(exportRightFor('wacrm_units_table')).toBeNull();
});

it('a payment waiting for approval counts as collected, a cancelled one does not', () => {
  expect([...RECORDED_STATUSES].sort()).toEqual(['Approved', 'Pending']);
});
