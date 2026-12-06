import test from "node:test";
import assert from "node:assert/strict";
import {
  CHALLENGE_KINDS,
  MAX_BREAK_MIN_LIMIT,
  POLICY_MODES,
  STATUS,
  TEMP_ALLOW_DURATION_SEC,
} from "../src/shared/constants.js";
import { buildBreakReceipt } from "../src/shared/prompt-builder.js";
import {
  addBlockedDomainWhileLockedState,
  cancelAllowDomainState,
  cancelEmergencyUnlockState,
  completeAllowDomainState,
  completeEmergencyUnlockState,
  createDefaultState,
  endBreakState,
  expireTempAllowState,
  getActiveWorkMs,
  getEffectivePolicy,
  getTotalBreakMs,
  getWorkSinceLastBreakMs,
  grantTempAllowState,
  hasExpiredBreak,
  isOnBreak,
  issueBreakChallengeState,
  issueChallengeState,
  lockState,
  prepareEmergencyUnlockState,
  quickBlockUrlState,
  recordAuditFeedbackState,
  recordBlockedAttemptState,
  requestAllowDomainState,
  requestEmergencyUnlockState,
  sanitizeSettings,
  unallowDomainWhileLockedState,
  updateLockedGoalState,
  verifyAndUnlockState,
  verifyBreakAndStartState,
} from "../src/shared/state.js";

test("lockState validates goal and blocklist domains", () => {
  const initial = createDefaultState();

  assert.throws(
    () => lockState(initial, { goalTitle: "hi", mode: POLICY_MODES.BLOCKLIST, domains: "reddit.com" }),
    /at least 3 characters/
  );

  assert.throws(
    () => lockState(initial, { goalTitle: "Study math", mode: POLICY_MODES.BLOCKLIST, domains: "" }),
    /at least one domain/
  );

  const locked = lockState(
    initial,
    {
      goalTitle: "Finish 3 exams",
      criteria: "Exam 1\nExam 2\nExam 3",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "youtube.com, reddit.com",
    },
    1000
  );

  assert.equal(locked.status, STATUS.LOCKED);
  assert.equal(locked.goal.title, "Finish 3 exams");
  assert.deepEqual(locked.goal.criteria, ["Exam 1", "Exam 2", "Exam 3"]);
  assert.deepEqual(locked.policy.userDomains, ["youtube.com", "reddit.com"]);
});

test("issueChallengeState and verifyAndUnlockState enforce receipt matching and preserve policy", () => {
  const initial = createDefaultState();
  const locked = lockState(
    initial,
    {
      goalTitle: "Review lecture notes",
      mode: POLICY_MODES.ALLOWLIST,
      domains: "ntnu.no",
      enabledChatbots: ["gemini"],
    },
    1000
  );

  const withChallenge = issueChallengeState(locked, 2000);
  assert.ok(withChallenge.activeChallenge);
  assert.equal(withChallenge.activeChallenge.consumed, false);

  assert.throws(
    () => verifyAndUnlockState(withChallenge, "GOAL_DONE:wrong:receipt", 3000),
    /does not match/
  );

  const unlocked = verifyAndUnlockState(
    withChallenge,
    withChallenge.activeChallenge.expectedReceipt,
    3000
  );
  assert.equal(unlocked.status, STATUS.UNLOCKED);
  assert.equal(unlocked.activeChallenge, null);
  assert.deepEqual(unlocked.policy.userDomains, ["ntnu.no"]);
  assert.deepEqual(unlocked.policy.autoIncludedDomains, ["gemini.google.com"]);
});

test("updateLockedGoalState updates goal and invalidates existing challenge", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Read 3 chapters",
      criteria: "Ch 1\nCh 2\nCh 3",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "reddit.com",
    },
    1000
  );
  const challenged = issueChallengeState(locked, 2000);
  assert.ok(challenged.activeChallenge);

  const updated = updateLockedGoalState(challenged, {
    goalTitle: "Read Chapter 1",
    criteria: "Ch 1",
  });
  assert.equal(updated.goal.title, "Read Chapter 1");
  assert.deepEqual(updated.goal.criteria, ["Ch 1"]);
  assert.equal(updated.activeChallenge, null);
});

test("allowlist delayed domain addition enforces cooldown and cancellation", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Complete lab",
      mode: POLICY_MODES.ALLOWLIST,
      domains: "ntnu.no",
      settings: { allowAddCooldownSec: 180 },
    },
    1000
  );

  const pending = requestAllowDomainState(locked, "https://docs.python.org/3/", 5000);
  assert.equal(pending.recovery.pendingAllowDomain, "docs.python.org");
  assert.equal(pending.recovery.pendingAllowReadyAt, 5000 + 180_000);

  assert.throws(() => completeAllowDomainState(pending, 10_000), /Cooldown has not finished/);

  const cancelled = cancelAllowDomainState(pending);
  assert.equal(cancelled.recovery.pendingAllowDomain, null);

  const pendingAgain = requestAllowDomainState(cancelled, "docs.python.org", 5000);
  const completed = completeAllowDomainState(pendingAgain, 5000 + 180_000);
  assert.deepEqual(completed.policy.userDomains, ["ntnu.no", "docs.python.org"]);
  assert.equal(completed.recovery.pendingAllowDomain, null);
});

test("temporary SSO allow grants 2-minute access and expires cleanly", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Submit assignment",
      mode: POLICY_MODES.ALLOWLIST,
      domains: "ntnu.no",
    },
    1000
  );

  const tempState = grantTempAllowState(locked, "https://accounts.google.com/signin", 5000);
  assert.equal(tempState.recovery.tempAllow.domain, "accounts.google.com");
  assert.equal(
    tempState.recovery.tempAllow.expiresAt,
    5000 + TEMP_ALLOW_DURATION_SEC * 1000
  );

  const activePolicy = getEffectivePolicy(tempState, 60_000);
  assert.deepEqual(activePolicy.tempAllowedDomains, ["accounts.google.com"]);

  const expiredPolicy = getEffectivePolicy(tempState, 5000 + TEMP_ALLOW_DURATION_SEC * 1000 + 1);
  assert.deepEqual(expiredPolicy.tempAllowedDomains, []);

  const cleared = expireTempAllowState(tempState);
  assert.equal(cleared.recovery.tempAllow, null);
});

test("emergency unlock enforces hold phrase match and cooldown before unlocking", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Write essay",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "x.com",
      settings: { emergencyUnlockCooldownSec: 600 },
    },
    1000
  );

  assert.throws(() => requestEmergencyUnlockState(locked, "anything", 2000), /5-second hold/);

  const prepared = prepareEmergencyUnlockState(locked);
  assert.ok(prepared.recovery.emergencyPhrase);

  assert.throws(
    () => requestEmergencyUnlockState(prepared, "wrong phrase", 2000),
    /does not match/
  );

  const requested = requestEmergencyUnlockState(prepared, prepared.recovery.emergencyPhrase, 2000);
  assert.equal(requested.recovery.emergencyPhrase, null);
  assert.equal(requested.recovery.emergencyUnlockReadyAt, 2000 + 600_000);

  assert.throws(() => completeEmergencyUnlockState(requested, 100_000), /cooldown has not finished/);

  const cancelled = cancelEmergencyUnlockState(requested);
  assert.equal(cancelled.recovery.emergencyUnlockReadyAt, null);

  const preparedAgain = prepareEmergencyUnlockState(cancelled);
  const requestedAgain = requestEmergencyUnlockState(
    preparedAgain,
    preparedAgain.recovery.emergencyPhrase,
    2000
  );
  const unlocked = completeEmergencyUnlockState(requestedAgain, 2000 + 600_000);
  assert.equal(unlocked.status, STATUS.UNLOCKED);
});

test("addBlockedDomainWhileLockedState immediately tightens blocklist while guarding verifiers", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Study algorithms",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "youtube.com",
      enabledChatbots: ["gemini"],
    },
    1000
  );
  const challenged = issueChallengeState(locked, 2000);

  const tightened = addBlockedDomainWhileLockedState(challenged, "https://www.reddit.com/r/all");
  assert.deepEqual(tightened.policy.userDomains, ["youtube.com", "reddit.com"]);
  assert.equal(tightened.activeChallenge.challengeId, challenged.activeChallenge.challengeId);

  assert.throws(
    () => addBlockedDomainWhileLockedState(tightened, "reddit.com"),
    /already blocked/
  );
  assert.throws(
    () => addBlockedDomainWhileLockedState(tightened, "old.reddit.com"),
    /already blocked/
  );
  assert.throws(
    () => addBlockedDomainWhileLockedState(tightened, "gemini.google.com"),
    /active AI verifier/
  );
  assert.throws(
    () => addBlockedDomainWhileLockedState(tightened, "google.com"),
    /active AI verifier/
  );
});

test("unallowDomainWhileLockedState immediately removes user and temp allowed domains", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Read lecture notes",
      mode: POLICY_MODES.ALLOWLIST,
      domains: "ntnu.no, wikipedia.org",
      enabledChatbots: ["claude"],
    },
    1000
  );
  const withTemp = grantTempAllowState(locked, "accounts.google.com", 2000);
  const removedCustom = unallowDomainWhileLockedState(withTemp, "https://www.wikipedia.org/wiki/DAG");
  assert.deepEqual(removedCustom.policy.userDomains, ["ntnu.no"]);
  assert.equal(removedCustom.recovery.tempAllow.domain, "accounts.google.com");

  const removedTemp = unallowDomainWhileLockedState(removedCustom, "accounts.google.com");
  assert.equal(removedTemp.recovery.tempAllow, null);

  assert.throws(
    () => unallowDomainWhileLockedState(removedTemp, "claude.ai"),
    /not in your custom allowlist/
  );
});

test("recordBlockedAttemptState increments blockedCount while locked and resets on unlock", () => {
  const initial = createDefaultState();
  assert.equal(recordBlockedAttemptState(initial).stats.blockedCount, 0);

  const locked = lockState(
    initial,
    {
      goalTitle: "Complex analysis ch 5-7",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "youtube.com",
    },
    1000
  );
  const once = recordBlockedAttemptState(locked);
  const twice = recordBlockedAttemptState(once);
  assert.equal(twice.stats.blockedCount, 2);

  const challenged = issueChallengeState(twice, 2000);
  const unlocked = verifyAndUnlockState(challenged, challenged.activeChallenge.expectedReceipt, 3000);
  assert.equal(unlocked.stats.blockedCount, 0);
});

test("recordAuditFeedbackState stores reports for the active challenge only and clears on unlock", () => {
  const locked = issueChallengeState(
    lockState(createDefaultState(), { goalTitle: "Ship v1", domains: ["youtube.com"] }, 1000),
    2000
  );
  const challengeId = locked.activeChallenge.challengeId;

  assert.throws(
    () => recordAuditFeedbackState(locked, { challengeId: "c_other", remaining: ["x"] }),
    /does not match/
  );

  const withFeedback = recordAuditFeedbackState(
    locked,
    { challengeId, remaining: ["Write docs", 42], nextStep: "Start docs" },
    3000
  );
  assert.deepEqual(withFeedback.auditFeedback.remaining, ["Write docs"]);
  assert.equal(withFeedback.auditFeedback.nextStep, "Start docs");
  assert.equal(withFeedback.auditFeedback.receivedAt, 3000);

  // A fresh prompt keeps the last report visible.
  assert.ok(issueChallengeState(withFeedback, 4000).auditFeedback);

  const unlocked = verifyAndUnlockState(withFeedback, withFeedback.activeChallenge.expectedReceipt, 5000);
  assert.equal(unlocked.auditFeedback, null);
});

test("quickBlockUrlState adds current site to blocklist when unlocked without touching allowlist", () => {
  const initial = createDefaultState();

  const invalid = quickBlockUrlState({
    state: initial,
    draftBlocklist: ["youtube.com"],
    rawUrl: "chrome://extensions",
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid_url");

  const verifier = quickBlockUrlState({
    state: initial,
    draftBlocklist: ["youtube.com"],
    rawUrl: "https://claude.ai/chats",
  });
  assert.equal(verifier.ok, false);
  assert.equal(verifier.reason, "verifier");

  const dup = quickBlockUrlState({
    state: initial,
    draftBlocklist: ["youtube.com"],
    rawUrl: "https://m.youtube.com/watch?v=1",
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, "already_blocked");
  assert.equal(dup.matchedDomain, "youtube.com");

  const added = quickBlockUrlState({
    state: initial,
    draftBlocklist: ["youtube.com"],
    rawUrl: "https://news.ycombinator.com/item?id=42",
  });
  assert.equal(added.ok, true);
  assert.equal(added.action, "added_to_blocklist");
  assert.equal(added.domain, "news.ycombinator.com");
  assert.deepEqual(added.draftBlocklist, ["youtube.com", "news.ycombinator.com"]);
  assert.deepEqual(added.state.policy.userDomains, ["youtube.com", "news.ycombinator.com"]);

  // Prior allowlist session: userDomains stays untouched while draftBlocklist updates
  const unlockedFromAllowlist = {
    ...createDefaultState(),
    policy: {
      ...createDefaultState().policy,
      mode: POLICY_MODES.ALLOWLIST,
      userDomains: ["ntnu.no"],
    },
  };
  const addedDraftOnly = quickBlockUrlState({
    state: unlockedFromAllowlist,
    draftBlocklist: ["youtube.com"],
    rawUrl: "https://twitch.tv/directory",
  });
  assert.equal(addedDraftOnly.ok, true);
  assert.deepEqual(addedDraftOnly.draftBlocklist, ["youtube.com", "twitch.tv"]);
  assert.deepEqual(addedDraftOnly.state.policy.userDomains, ["ntnu.no"]);
});

test("quickBlockUrlState blocks immediately while locked in blocklist and un-allows in allowlist", () => {
  const lockedBlocklist = lockState(
    createDefaultState(),
    {
      goalTitle: "Write tests",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "youtube.com",
      enabledChatbots: ["gemini"],
    },
    1000
  );

  const blocked = quickBlockUrlState({
    state: lockedBlocklist,
    rawUrl: "https://www.reddit.com/r/typescript",
  });
  assert.equal(blocked.ok, true);
  assert.equal(blocked.action, "blocked_now");
  assert.equal(blocked.domain, "reddit.com");
  assert.deepEqual(blocked.state.policy.userDomains, ["youtube.com", "reddit.com"]);

  const lockedAllowlist = lockState(
    createDefaultState(),
    {
      goalTitle: "Study docs",
      mode: POLICY_MODES.ALLOWLIST,
      domains: "ntnu.no, python.org",
      enabledChatbots: ["claude"],
    },
    1000
  );

  const unallowed = quickBlockUrlState({
    state: lockedAllowlist,
    rawUrl: "https://docs.python.org/3/library/",
    now: 2000,
  });
  assert.equal(unallowed.ok, true);
  assert.equal(unallowed.action, "unallowed_now");
  assert.equal(unallowed.domain, "python.org");
  assert.deepEqual(unallowed.state.policy.userDomains, ["ntnu.no"]);

  const notAllowed = quickBlockUrlState({
    state: lockedAllowlist,
    rawUrl: "https://reddit.com",
    now: 2000,
  });
  assert.equal(notAllowed.ok, false);
  assert.equal(notAllowed.reason, "allowlist_not_allowed");
});

test("sanitizeSettings clamps maxBreakMin and preserves breaksEnabled", () => {
  const low = sanitizeSettings({ breaksEnabled: false, maxBreakMin: 1 });
  assert.equal(low.breaksEnabled, false);
  assert.equal(low.maxBreakMin, MAX_BREAK_MIN_LIMIT.MIN);

  const high = sanitizeSettings({ breaksEnabled: true, maxBreakMin: 999 });
  assert.equal(high.breaksEnabled, true);
  assert.equal(high.maxBreakMin, MAX_BREAK_MIN_LIMIT.MAX);
});

test("earned breaks lifecycle tracks progress, clamps minutes, pauses focus time, and resumes cleanly", () => {
  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Finish 3 exams",
      criteria: "Exam 1\nExam 2\nExam 3",
      mode: POLICY_MODES.BLOCKLIST,
      domains: "youtube.com",
      settings: { maxBreakMin: 15 },
    },
    10_000
  );

  // 25 minutes of focus work
  const tIssue1 = 10_000 + 25 * 60_000;
  const withBreakChallenge = issueBreakChallengeState(locked, tIssue1);
  assert.equal(withBreakChallenge.activeChallenge.kind, CHALLENGE_KINDS.BREAK);
  assert.equal(withBreakChallenge.activeChallenge.maxBreakMin, 15);
  assert.match(withBreakChallenge.activeChallenge.expectedPrompt, /^\[BREAK_AUDIT\]/);

  // Wrong proof code is rejected
  assert.throws(
    () =>
      verifyBreakAndStartState(
        withBreakChallenge,
        `BREAK_GRANTED:${locked.sessionId}:${withBreakChallenge.activeChallenge.challengeId}:10m:WRONG-99`,
        {},
        tIssue1 + 5000
      ),
    /does not match/
  );

  // Goal unlock rejects a break challenge
  assert.throws(
    () => verifyAndUnlockState(withBreakChallenge, "null", tIssue1 + 5000),
    /break check/
  );

  // LLM asks for 99m -> clamped to maxBreakMin (15m)
  const overGrantReceipt = buildBreakReceipt(
    locked.sessionId,
    withBreakChallenge.activeChallenge.challengeId,
    99
  );
  const tBreak1Start = tIssue1 + 5000;
  const onBreak1 = verifyBreakAndStartState(
    withBreakChallenge,
    overGrantReceipt,
    { progressPct: 50, credited: ["Completed Exam 1", "Started Exam 2"] },
    tBreak1Start
  );

  assert.equal(onBreak1.status, STATUS.LOCKED);
  assert.equal(onBreak1.activeChallenge, null);
  assert.equal(isOnBreak(onBreak1, tBreak1Start + 1000), true);
  assert.equal(hasExpiredBreak(onBreak1, tBreak1Start + 1000), false);
  assert.equal(onBreak1.breaks.activeBreak.durationSec, 15 * 60);
  assert.equal(onBreak1.breaks.activeBreak.progressPct, 50);
  assert.deepEqual(onBreak1.breaks.activeBreak.credited, [
    "Completed Exam 1",
    "Started Exam 2",
  ]);

  // Cannot issue goal/break challenges or increment blocked attempts while on break
  assert.throws(() => issueChallengeState(onBreak1, tBreak1Start + 1000), /End your break/);
  assert.throws(() => issueBreakChallengeState(onBreak1, tBreak1Start + 1000), /already on a break/);
  assert.equal(recordBlockedAttemptState(onBreak1, tBreak1Start + 1000).stats.blockedCount, 0);

  // Active work freezes during break; break time increases
  assert.equal(getActiveWorkMs(onBreak1, tBreak1Start + 5 * 60_000), 25 * 60_000 + 5000);
  assert.equal(getTotalBreakMs(onBreak1, tBreak1Start + 5 * 60_000), 5 * 60_000);
  assert.equal(getWorkSinceLastBreakMs(onBreak1, tBreak1Start + 5 * 60_000), 0);

  // Natural expiry check
  const tBreak1End = tBreak1Start + 15 * 60_000;
  assert.equal(isOnBreak(onBreak1, tBreak1End), false);
  assert.equal(hasExpiredBreak(onBreak1, tBreak1End), true);

  const afterBreak1 = endBreakState(onBreak1, tBreak1End + 30_000);
  assert.equal(afterBreak1.breaks.activeBreak, null);
  assert.equal(afterBreak1.breaks.history.length, 1);
  assert.equal(afterBreak1.breaks.history[0].endedEarly, false);
  assert.equal(afterBreak1.breaks.history[0].actualDurationMs, 15 * 60_000);
  assert.equal(afterBreak1.breaks.totalBreakMs, 15 * 60_000);

  // Second break after 10 more minutes of focus, ended early at 3m
  const tIssue2 = tBreak1End + 10 * 60_000;
  assert.equal(getWorkSinceLastBreakMs(afterBreak1, tIssue2), 10 * 60_000);
  const break2Challenge = issueBreakChallengeState(afterBreak1, tIssue2);
  assert.match(break2Challenge.activeChallenge.expectedPrompt, /Break #1: 15m \(~50% progress/);

  const receipt2 = buildBreakReceipt(
    locked.sessionId,
    break2Challenge.activeChallenge.challengeId,
    10
  );
  const onBreak2 = verifyBreakAndStartState(
    break2Challenge,
    receipt2,
    { progressPct: 80, credited: ["Finished Exam 2"] },
    tIssue2
  );
  const afterBreak2 = endBreakState(onBreak2, tIssue2 + 3 * 60_000, { early: true });
  assert.equal(afterBreak2.breaks.history.length, 2);
  assert.equal(afterBreak2.breaks.history[1].endedEarly, true);
  assert.equal(afterBreak2.breaks.history[1].actualDurationMs, 3 * 60_000);
  assert.equal(afterBreak2.breaks.totalBreakMs, 18 * 60_000);
  assert.equal(getActiveWorkMs(afterBreak2, tIssue2 + 3 * 60_000), 35 * 60_000 + 5000);

  // Final goal verification clears break state
  const goalChallenge = issueChallengeState(afterBreak2, tIssue2 + 5 * 60_000);
  const unlocked = verifyAndUnlockState(
    goalChallenge,
    goalChallenge.activeChallenge.expectedReceipt,
    tIssue2 + 5 * 60_000
  );
  assert.equal(unlocked.status, STATUS.UNLOCKED);
  assert.deepEqual(unlocked.breaks, { activeBreak: null, history: [], totalBreakMs: 0 });
});

test("issueBreakChallengeState rejects when breaksEnabled is false or challenge is expired", () => {
  const lockedNoBreaks = lockState(
    createDefaultState(),
    {
      goalTitle: "Write report",
      domains: "reddit.com",
      settings: { breaksEnabled: false },
    },
    1000
  );
  assert.throws(() => issueBreakChallengeState(lockedNoBreaks, 2000), /disabled/);

  const locked = lockState(
    createDefaultState(),
    {
      goalTitle: "Write report",
      domains: "reddit.com",
      settings: { challengeTtlSec: 60 },
    },
    1000
  );
  const challenged = issueBreakChallengeState(locked, 2000);
  const receipt = buildBreakReceipt(locked.sessionId, challenged.activeChallenge.challengeId, 5);
  assert.throws(() => verifyBreakAndStartState(challenged, receipt, {}, 100_000), /expired/);
});
