import { doxxmarksUrl } from "@/lib/doxxmarks";

/** Legacy key retained in user browsers (not cleared/invalidated). */
export const NEW_YEAR_2027_POPUP_LEGACY_STORAGE_KEY = "lambda-prep:new-year-2027-popup:last-shown";
/** Fresh key so users receive the New Year 2027 popup again. */
export const NEW_YEAR_2027_POPUP_STORAGE_KEY = "lambda-prep:new-year-2027-popup:last-shown:v2";
export const NEW_YEAR_2027_POPUP_COOKIE_NAME = "lp_ny27_seen";

/**
 * Restricts automatic display strictly to the New Year 2027 window:
 * Friday 1 January 2027 through Sunday 3 January 2027 (local time).
 */
export const NEW_YEAR_2027_FORCE_SHOW_NOW = false;

/** True from 1 Jan 2027 (Fri) through Sunday 3 Jan 2027 (23:59 local time) so latecomers also see it. */
export function isNewYear2027Day(date: Date): boolean {
  return (
    date.getFullYear() === 2027 &&
    date.getMonth() === 0 &&
    date.getDate() >= 1 &&
    date.getDate() <= 3
  );
}

/**
 * Decides whether the New Year 2027 popup should appear right now.
 * - Triggers from 1 January 2027 through Sunday 3 January 2027 (00:00 Fri – 23:59 Sun local time),
 *   unless `NEW_YEAR_2027_FORCE_SHOW_NOW` is temporarily enabled.
 * - Shown only ONCE per user (no repeat cooldown once seen/dismissed).
 * - Supports an explicit `preview` override for inspection before Jan 1.
 */
export function shouldShowNewYear2027Popup(
  lastShownRaw: string | null,
  nowMs: number,
  options?: { preview?: boolean; respectDateGate?: boolean },
): boolean {
  if (options?.preview) return true;
  const dateGateActive = options?.respectDateGate ?? !NEW_YEAR_2027_FORCE_SHOW_NOW;
  if (dateGateActive && !isNewYear2027Day(new Date(nowMs))) return false;
  if (!lastShownRaw) return true;
  const trimmed = lastShownRaw.trim();
  if (!trimmed) return true;
  if (trimmed === "1" || trimmed === "true") return false;
  const lastShown = Number(trimmed);
  if (Number.isFinite(lastShown) && lastShown > 0) return false;
  return true;
}

/**
 * Builds the New Year 2027 Doxxmarks link with exact requested UTM attribution:
 * utm_source=lambda-prep, utm_medium=popup, utm_campaign=new-year-2027
 */
export function buildNewYearDoxxmarksUrl(): string {
  return doxxmarksUrl("popup", {
    board: "ICSE",
    campaign: "new-year-2027",
  });
}
