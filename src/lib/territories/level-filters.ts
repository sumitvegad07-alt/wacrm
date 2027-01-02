// Filtering a list by the levels below City — "Area" and "Sub Area" by default,
// whatever the account has named them.
//
// Country, State and City each have a column of their own on customers and
// leads. Area has one too, but leads added on a phone never filled it in, and
// Sub Area has none anywhere. What every record does carry is territory_id, so
// these two levels are read and filtered through the territory tree.

import type { ColumnOption, FilterState } from "@/components/ui/data-table/data-table-types";
import type { TerritoryLevel, TerritorySettings } from "./types";

/** Area. Everything from here down goes through the tree. */
export const FIRST_SMALL_LEVEL = 4;

export interface DeepTerritory {
  id: string;
  parent_id: string | null;
  level: number;
  name: string;
  /** Only to tell two areas of the same name apart. */
  parentName: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const levelColumnId = (position: number) => `territory_level_${position}`;

/** The levels below City this account has switched on. */
export function smallLevels(settings: TerritorySettings): TerritoryLevel[] {
  return settings.levels.filter((l) => l.enabled && l.position >= FIRST_SMALL_LEVEL);
}

export function optionsForLevel(rows: readonly DeepTerritory[], level: number): ColumnOption[] {
  const here = rows.filter((r) => r.level === level);
  const uses = new Map<string, number>();
  for (const r of here) uses.set(r.name, (uses.get(r.name) ?? 0) + 1);
  return here
    .map((r) => ({
      value: r.id,
      label: (uses.get(r.name) ?? 0) > 1 && r.parentName ? `${r.name} (${r.parentName})` : r.name,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The name of the territory at `level` that `territoryId` is, or sits inside. */
export function nameAtLevel(
  rows: readonly DeepTerritory[] | ReadonlyMap<string, DeepTerritory>,
  territoryId: string | null | undefined,
  level: number,
): string | null {
  const byId = rows instanceof Map ? rows : new Map((rows as readonly DeepTerritory[]).map((r) => [r.id, r]));
  let cur = territoryId ? byId.get(territoryId) : undefined;
  for (let guard = 0; cur && guard < 12; guard++) {
    if (cur.level === level) return cur.name;
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return null;
}

function chosenIds(filters: FilterState, position: number): string[] {
  const value = filters?.[levelColumnId(position)];
  return (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === "string" && UUID.test(v),
  );
}

/** The chosen territories and everything beneath them. */
function withDescendants(rows: readonly DeepTerritory[], ids: readonly string[]): string[] {
  const all = new Set(ids);
  // Rows may come in any order, so repeat until a pass adds nothing.
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) {
      if (r.parent_id && all.has(r.parent_id) && !all.has(r.id)) {
        all.add(r.id);
        grew = true;
      }
    }
  }
  return [...all];
}

const quoted = (name: string) => `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

type Builder = {
  in: (column: string, values: readonly unknown[]) => Builder;
  or: (expression: string) => Builder;
};

/**
 * Push the Area and Sub Area filters into a customers or leads query.
 *
 * An Area also finds records that only have its name typed in and no territory
 * chosen, which is how imported leads arrive.
 */
export function applyTerritoryLevelFilters<T>(
  query: T,
  filters: FilterState,
  rows: readonly DeepTerritory[],
  settings: TerritorySettings,
): T {
  let next = query as Builder;
  for (const { position } of smallLevels(settings)) {
    const chosen = chosenIds(filters, position);
    if (!chosen.length) continue;
    const ids = withDescendants(rows, chosen);
    const names =
      position === FIRST_SMALL_LEVEL
        ? [...new Set(rows.filter((r) => chosen.includes(r.id)).map((r) => r.name))]
        : [];
    next = names.length
      ? next.or(
          `territory_id.in.(${ids.join(",")}),and(territory_id.is.null,area.in.(${names.map(quoted).join(",")}))`,
        )
      : next.in("territory_id", ids);
  }
  return next as T;
}

/**
 * A query dependency that changes when the areas arrive, but only if one is
 * being filtered — otherwise every list would load twice.
 */
export function levelFilterKey(filters: FilterState, rows: readonly DeepTerritory[]): string {
  const active = Object.keys(filters ?? {}).some((key) => {
    const position = /^territory_level_(\d+)$/.exec(key)?.[1];
    return position ? chosenIds(filters, Number(position)).length > 0 : false;
  });
  return active ? `areas:${rows.length}` : "";
}
