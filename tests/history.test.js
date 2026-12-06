import test from "node:test";
import assert from "node:assert/strict";
import {
  appendHistoryEntry,
  computeWeeklyDeepWorkMs,
  createHistoryEntry,
  getStartOfWeekMs,
  SESSION_OUTCOMES,
} from "../src/shared/history.js";

test("createHistoryEntry computes duration and metadata accurately", () => {
  const lockedState = {
    sessionId: "s_abc",
    lockedAt: 1_000_000,
    goal: { title: "Finish 3 exams" },
    policy: { mode: "allowlist" },
  };
  const entry = createHistoryEntry(lockedState, SESSION_OUTCOMES.VERIFIED, 4_600_000);
  assert.equal(entry.id, "s_abc");
  assert.equal(entry.goalTitle, "Finish 3 exams");
  assert.equal(entry.durationMs, 3_600_000);
  assert.equal(entry.status, "VERIFIED");
});

test("computeWeeklyDeepWorkMs sums only VERIFIED sessions from current week", () => {
  // Friday Nov 13, 2026 12:00 local time
  const now = new Date(2026, 10, 13, 12, 0, 0, 0).getTime();
  const weekStart = getStartOfWeekMs(now);

  let list = [];
  list = appendHistoryEntry(list, {
    id: "1",
    goalTitle: "Verified this week",
    endTime: weekStart + 3_600_000,
    durationMs: 3_600_000, // 1h
    status: SESSION_OUTCOMES.VERIFIED,
  });
  list = appendHistoryEntry(list, {
    id: "2",
    goalTitle: "Emergency this week",
    endTime: weekStart + 7_200_000,
    durationMs: 1_800_000, // 30m (should be excluded)
    status: SESSION_OUTCOMES.EMERGENCY,
  });
  list = appendHistoryEntry(list, {
    id: "3",
    goalTitle: "Verified last week",
    endTime: weekStart - 60_000, // before Monday 00:00
    durationMs: 5_400_000, // 1.5h (should be excluded)
    status: SESSION_OUTCOMES.VERIFIED,
  });

  assert.equal(computeWeeklyDeepWorkMs(list, now), 3_600_000);
});

test("createHistoryEntry keeps the audit's remaining items only for early exits", () => {
  const lockedState = {
    sessionId: "s_abc",
    lockedAt: 1000,
    goal: { title: "Ship v1" },
    auditFeedback: { remaining: ["Write docs"] },
  };
  assert.deepEqual(
    createHistoryEntry(lockedState, SESSION_OUTCOMES.EMERGENCY, 2000).remaining,
    ["Write docs"]
  );
  assert.deepEqual(createHistoryEntry(lockedState, SESSION_OUTCOMES.VERIFIED, 2000).remaining, []);
});

test("createHistoryEntry subtracts completed and active break time from durationMs", () => {
  const lockedState = {
    sessionId: "s_breaks",
    lockedAt: 1_000_000,
    goal: { title: "Study algorithms" },
    policy: { mode: "blocklist" },
    breaks: {
      totalBreakMs: 600_000, // 10m completed break
      history: [{ id: "brk_1", actualDurationMs: 600_000 }],
      activeBreak: {
        id: "brk_2",
        startedAt: 4_000_000,
        endsAt: 4_600_000,
        durationSec: 600,
      },
    },
  };

  // Elapsed wall time: 4_300_000 - 1_000_000 = 3_300_000 (55m)
  // Breaks: 600_000 (completed) + 300_000 (5m elapsed of active break) = 900_000 (15m)
  // Active focus duration: 2_400_000 (40m)
  const entry = createHistoryEntry(lockedState, SESSION_OUTCOMES.EMERGENCY, 4_300_000);
  assert.equal(entry.totalBreakMs, 900_000);
  assert.equal(entry.durationMs, 2_400_000);
  assert.equal(entry.breakCount, 2);

  // Backward compatible when breaks property is missing
  const legacyEntry = createHistoryEntry(
    { sessionId: "s_legacy", lockedAt: 1_000_000, goal: { title: "Legacy" } },
    SESSION_OUTCOMES.VERIFIED,
    2_500_000
  );
  assert.equal(legacyEntry.totalBreakMs, 0);
  assert.equal(legacyEntry.durationMs, 1_500_000);
  assert.equal(legacyEntry.breakCount, 0);
});
