/**
 * How to word `device_health_snapshots.battery_optimization_on` for an admin.
 *
 * The founder's complaint, 2026-12-22: "it shows battery optimisation unknown
 * which is not ideal and that is the only reason clients get confused that all
 * is good still why I am not getting the location."
 *
 * He is right, and the word was doing real damage. "Unknown" sat in a row of
 * On/Off answers and read as "the app does not work", when what it actually
 * meant was "this app never asked". The mobile app hardcoded NULL here from
 * the day the feature shipped, because nothing in expo-* exposes the setting;
 * `modules/ozzo-power` now reads it from Android's PowerManager.
 *
 * So there are now three real answers and never a shrug:
 *  - ON   — the phone may stop tracking. This is the default on every Android.
 *  - OFF  — the exemption is in place.
 *  - and, where no answer exists, say WHY and what to do about it, which is a
 *    different sentence on an iPhone (no such setting) than on an Android that
 *    is simply running a build older than this one.
 *
 * Pure, so the wording is tested without a device or a database.
 */

export type BatteryOptimizationTone = "bad" | "good" | "neutral";

export interface BatteryOptimizationState {
  /** The words in the value column. */
  label: string;
  /** Green / red / plain. `null` ok means "do not colour this row". */
  ok: boolean | null;
  tone: BatteryOptimizationTone;
  /** One line under the row when there is something the admin should do. */
  hint: string | null;
}

export interface BatteryOptimizationInput {
  /** `device_health_snapshots.battery_optimization_on`. */
  on: boolean | null | undefined;
  /** `android_api_level` — a number on Android, null on iOS. */
  androidApiLevel?: number | null;
  /** `manufacturer`, used only to recognise an iPhone when the API level is absent. */
  manufacturer?: string | null;
}

/** An iPhone reports no Android API level and says Apple. */
function isApple(input: BatteryOptimizationInput): boolean {
  if (input.androidApiLevel != null) return false;
  return /apple/i.test(input.manufacturer ?? "");
}

export function batteryOptimizationState(
  input: BatteryOptimizationInput,
): BatteryOptimizationState {
  if (input.on === true) {
    return {
      label: "On",
      ok: false,
      tone: "bad",
      hint: "Android can put the app to sleep, which stops location. Ask the rep to allow unrestricted battery use for OZZO.",
    };
  }

  if (input.on === false) {
    return { label: "Off", ok: true, tone: "good", hint: null };
  }

  if (isApple(input)) {
    return {
      label: "Not used on iPhone",
      ok: null,
      tone: "neutral",
      hint: null,
    };
  }

  return {
    label: "Not reported",
    ok: null,
    tone: "neutral",
    hint: "This phone is on an app build from before OZZO could read this setting. Ask the rep to update the app.",
  };
}
