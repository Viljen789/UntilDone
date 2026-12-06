import { MAX_HISTORY_ENTRIES } from "./constants.js";
import { createRandomId, getTotalBreakMs } from "./state.js";

export const SESSION_OUTCOMES = {
  VERIFIED: "VERIFIED",
  EMERGENCY: "EMERGENCY",
};

/**
 * Return local Monday 00:00:00.000 timestamp for the week containing `now`.
 */
export function getStartOfWeekMs(now = Date.now()) {
  const date = new Date(now);
  const day = date.getDay(); // 0 (Sun) .. 6 (Sat)
  const diffToMonday = (day + 6) % 7;
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - diffToMonday);
  return date.getTime();
}

export function createHistoryEntry(lockedState, status, now = Date.now()) {
  const startTime = lockedState?.lockedAt || now;
  const endTime = Math.max(startTime, now);
  const totalBreakMs = getTotalBreakMs(lockedState, endTime);
  const durationMs = Math.max(0, endTime - startTime - totalBreakMs);
  const breakCount =
    (lockedState?.breaks?.history?.length || 0) + (lockedState?.breaks?.activeBreak ? 1 : 0);
  return {
    id: lockedState?.sessionId || createRandomId("h"),
    goalTitle: lockedState?.goal?.title || "Untitled goal",
    mode: lockedState?.policy?.mode || "blocklist",
    startTime,
    endTime,
    durationMs,
    breakCount,
    totalBreakMs,
    status,
    // What the last audit said was unfinished (only meaningful for early exits).
    remaining:
      status !== SESSION_OUTCOMES.VERIFIED &&
      Array.isArray(lockedState?.auditFeedback?.remaining)
      ? lockedState.auditFeedback.remaining.slice(0, 12)
      : [],
  };
}

export function appendHistoryEntry(historyList, entry) {
  const current = Array.isArray(historyList) ? historyList : [];
  return [entry, ...current].slice(0, MAX_HISTORY_ENTRIES);
}

/**
 * Sum durationMs of VERIFIED sessions completed during the current week.
 */
export function computeWeeklyDeepWorkMs(historyList, now = Date.now()) {
  if (!Array.isArray(historyList)) return 0;
  const weekStart = getStartOfWeekMs(now);
  return historyList.reduce((sum, entry) => {
    if (entry?.status !== SESSION_OUTCOMES.VERIFIED) return sum;
    if (typeof entry.endTime !== "number" || entry.endTime < weekStart) return sum;
    return sum + Math.max(0, Number(entry.durationMs) || 0);
  }, 0);
}
