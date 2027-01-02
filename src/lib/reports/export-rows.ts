import type { ReportMeasure } from './types';

type Row = Record<string, unknown>;
type Cell = string | number | null;

/**
 * Report rows for a CSV or Excel file, with a Total row.
 *
 * Numbers stay numbers, so Excel can add them up. A percentage, an average rate
 * or an age cannot be added down a column, so its total is left blank, which is
 * the rule the table on screen follows.
 */
export function exportRows(rows: Row[], measures: ReportMeasure[]): Record<string, Cell>[] {
  if (rows.length === 0) return [];
  const byKey = new Map(measures.map((m) => [m.key, m]));
  const keys = Object.keys(rows[0]);
  const number = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

  const body = rows.map((row) =>
    Object.fromEntries(
      keys.map((k) => [k, byKey.has(k) ? number(row[k]) : ((row[k] ?? '') as Cell)]),
    ),
  );
  const total = Object.fromEntries(
    keys.map((k, i): [string, Cell] => {
      const m = byKey.get(k);
      if (!m) return [k, i === 0 ? 'Total' : ''];
      if (m.type === 'percent' || m.additive === false) return [k, ''];
      const sum = body.reduce((acc, row) => acc + (Number(row[k]) || 0), 0);
      return [k, Math.round(sum * 100) / 100];
    }),
  );
  return [...body, total];
}
