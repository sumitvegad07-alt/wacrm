/**
 * Smart Selling: the Organisation Settings switch.
 *
 * Free for every company with field sales. Missing means off. The database asks
 * the same question in `smart_selling_enabled()`, which also checks the plan;
 * that one is the gate, this one only decides what a screen shows.
 */

/**
 * Flip to true on launch day, when the phone screens are out. Until then the
 * switch is hidden, so no customer turns on an update that shows them nothing.
 */
export const SMART_SELLING_LAUNCHED: boolean = false;

export function isSmartSellingEnabled(accountSettings: unknown): boolean {
  const extra = (accountSettings as { extra_settings?: { smart_selling_enabled?: unknown } | null } | null)
    ?.extra_settings;
  return extra?.smart_selling_enabled === true;
}

/** Before launch, only a company where it is already on (a demo) sees the switch. */
export function showSmartSellingSetting(
  accountSettings: unknown,
  launched: boolean = SMART_SELLING_LAUNCHED,
): boolean {
  return launched || isSmartSellingEnabled(accountSettings);
}
