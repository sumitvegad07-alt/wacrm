/**
 * What a report's Country / State / City / Area box may list.
 *
 * Always the territories of its OWN level, narrowed to the nearest level above
 * once that is chosen. Without the level, a box opened before its parent was
 * chosen listed the whole tree — countries and states offered as Areas.
 */
export function territoryOptionFilters(
  level: number,
  enabledPositions: readonly number[],
  chosen: Record<string, unknown>,
): Record<string, string | number | null> {
  const filters: Record<string, string | number | null> = { level, deleted_at: null };
  const parentLevel = Math.max(0, ...enabledPositions.filter((p) => p < level));
  const parent = parentLevel ? chosen[`territory_${parentLevel}`] : null;
  // parent_id only links neighbouring levels; across a switched-off level the
  // tree editor attaches a child straight to the nearest enabled one.
  if (typeof parent === "string" && parent) filters.parent_id = parent;
  return filters;
}
