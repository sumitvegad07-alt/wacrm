"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef, FilterState } from "@/components/ui/data-table/data-table-types";
import { useAuth } from "@/hooks/use-auth";
import { getSmallTerritories } from "@/lib/territories/api";
import {
  applyTerritoryLevelFilters,
  levelColumnId,
  levelFilterKey,
  nameAtLevel,
  optionsForLevel,
  smallLevels,
  type DeepTerritory,
} from "@/lib/territories/level-filters";
import { normalizeTerritorySettings } from "@/lib/territories/settings";

const NONE: DeepTerritory[] = [];

/**
 * An Area column, and a Sub Area column, for a list of customers or leads —
 * each only if the account has that level switched on.
 *
 * Shown by default: an admin who switches a level on is looking for it. An
 * account without either level loads nothing extra.
 */
export function useTerritoryLevelColumns() {
  const { account, accountId, isModuleEnabled } = useAuth();
  const enabled = isModuleEnabled("territory");
  const raw = (account?.settings as { territory_settings?: unknown } | null)?.territory_settings;

  const settings = useMemo(() => {
    const s = normalizeTerritorySettings(raw);
    return enabled ? s : { ...s, levels: [] };
  }, [raw, enabled]);
  const levels = useMemo(() => smallLevels(settings), [settings]);

  const [loaded, setLoaded] = useState<{ accountId: string; rows: DeepTerritory[] } | null>(null);
  const wanted = levels.length > 0;
  useEffect(() => {
    if (!accountId || !wanted) return;
    let alive = true;
    getSmallTerritories(accountId)
      .then((rows) => {
        if (alive) setLoaded({ accountId, rows });
      })
      .catch((err) => console.error("Could not load areas", err));
    return () => {
      alive = false;
    };
  }, [accountId, wanted]);
  const rows = loaded && loaded.accountId === accountId ? loaded.rows : NONE;

  const columns = useMemo(
    () =>
      levels.map(
        (level): ColumnDef<Record<string, unknown>> => ({
          id: levelColumnId(level.position),
          label: level.name,
          type: "select",
          options: optionsForLevel(rows, level.position),
          visibleByDefault: true,
          render: (row) => (
            <span className="text-sm">{(row[levelColumnId(level.position)] as string | null) || "-"}</span>
          ),
        }),
      ),
    [levels, rows],
  );

  /** The names a row shows in those columns — also what an export writes. */
  const valuesFor = useMemo(() => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return (row: Record<string, unknown>): Record<string, string | null> => {
      const out: Record<string, string | null> = {};
      for (const { position } of levels) {
        const tagged = row.territory_id as string | null | undefined;
        out[levelColumnId(position)] =
          nameAtLevel(byId, tagged, position) ??
          (position === 4 && !tagged ? ((row.area as string | null) ?? null) : null);
      }
      return out;
    };
  }, [levels, rows]);

  const applyFilters = useCallback(
    <T,>(query: T, filters: FilterState): T => applyTerritoryLevelFilters(query, filters, rows, settings),
    [rows, settings],
  );
  const filterKey = useCallback((filters: FilterState) => levelFilterKey(filters, rows), [rows]);

  return { columns, valuesFor, applyFilters, filterKey };
}
