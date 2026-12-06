import {
  CHALLENGE_KINDS,
  DEFAULT_BLOCKLIST_DOMAINS,
  DEFAULT_ENABLED_CHATBOTS,
  DEFAULT_SETTINGS,
  EMERGENCY_FRICTION_PHRASES,
  MAX_BREAK_MIN_LIMIT,
  MIN_BREAK_MINUTES,
  POLICY_MODES,
  STATUS,
  TEMP_ALLOW_DURATION_SEC,
} from "./constants.js";
import {
  findMatchingDomain,
  getChatbotDomains,
  hasDomainOverlap,
  normalizeDomain,
  parseDomainList,
} from "./domain-utils.js";
import {
  buildAuditPrompt,
  buildBreakAuditPrompt,
  buildReceipt,
  deriveChallengeProof,
  isStandaloneBreakReceipt,
  parseCriteria,
  sanitizeGoalTitle,
} from "./prompt-builder.js";

/**
 * Generate a short URL/token-safe random ID with the given prefix.
 */
export function createRandomId(prefix = "id") {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

export function sanitizeSettings(rawSettings = {}) {
  const allowAddCooldownSec = clampInt(
    rawSettings.allowAddCooldownSec,
    30,
    3600,
    DEFAULT_SETTINGS.allowAddCooldownSec
  );
  const emergencyUnlockCooldownSec = clampInt(
    rawSettings.emergencyUnlockCooldownSec,
    60,
    7200,
    DEFAULT_SETTINGS.emergencyUnlockCooldownSec
  );
  const challengeTtlSec = clampInt(
    rawSettings.challengeTtlSec,
    60,
    86400,
    DEFAULT_SETTINGS.challengeTtlSec
  );
  const guardExtensionsPage =
    typeof rawSettings.guardExtensionsPage === "boolean"
      ? rawSettings.guardExtensionsPage
      : DEFAULT_SETTINGS.guardExtensionsPage;
  const breaksEnabled =
    typeof rawSettings.breaksEnabled === "boolean"
      ? rawSettings.breaksEnabled
      : DEFAULT_SETTINGS.breaksEnabled;
  const maxBreakMin = clampInt(
    rawSettings.maxBreakMin,
    MAX_BREAK_MIN_LIMIT.MIN,
    MAX_BREAK_MIN_LIMIT.MAX,
    DEFAULT_SETTINGS.maxBreakMin
  );

  return {
    allowAddCooldownSec,
    emergencyUnlockCooldownSec,
    challengeTtlSec,
    guardExtensionsPage,
    breaksEnabled,
    maxBreakMin,
  };
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function createEmptyBreaks() {
  return {
    activeBreak: null,
    history: [],
    totalBreakMs: 0,
  };
}

export function createDefaultState() {
  return {
    status: STATUS.UNLOCKED,
    sessionId: null,
    lockedAt: null,
    goal: {
      title: "",
      criteria: [],
    },
    policy: {
      mode: POLICY_MODES.BLOCKLIST,
      userDomains: [...DEFAULT_BLOCKLIST_DOMAINS],
      enabledChatbots: [...DEFAULT_ENABLED_CHATBOTS],
      autoIncludedDomains: getChatbotDomains(DEFAULT_ENABLED_CHATBOTS),
      guardExtensionsPage: DEFAULT_SETTINGS.guardExtensionsPage,
    },
    settings: { ...DEFAULT_SETTINGS },
    activeChallenge: null,
    breaks: createEmptyBreaks(),
    recovery: createEmptyRecovery(),
    stats: { blockedCount: 0 },
  };
}

export function isOnBreak(state, now = Date.now()) {
  const active = state?.breaks?.activeBreak;
  return (
    state?.status === STATUS.LOCKED &&
    Boolean(active && typeof active.endsAt === "number" && active.endsAt > now)
  );
}

export function hasExpiredBreak(state, now = Date.now()) {
  const active = state?.breaks?.activeBreak;
  return (
    state?.status === STATUS.LOCKED &&
    Boolean(active && typeof active.endsAt === "number" && now >= active.endsAt)
  );
}

export function getTotalBreakMs(state, now = Date.now()) {
  const completedMs = Number(state?.breaks?.totalBreakMs) || 0;
  const active = state?.breaks?.activeBreak;
  if (!active || typeof active.startedAt !== "number" || typeof active.endsAt !== "number") {
    return completedMs;
  }
  const ongoingMs = Math.max(0, Math.min(now, active.endsAt) - active.startedAt);
  return completedMs + ongoingMs;
}

export function getActiveWorkMs(state, now = Date.now()) {
  if (state?.status !== STATUS.LOCKED || !state.lockedAt) return 0;
  return Math.max(0, now - state.lockedAt - getTotalBreakMs(state, now));
}

export function getWorkSinceLastBreakMs(state, now = Date.now()) {
  if (state?.status !== STATUS.LOCKED || !state.lockedAt) return 0;
  if (isOnBreak(state, now)) return 0;
  const active = state?.breaks?.activeBreak;
  if (active && typeof active.endsAt === "number" && now >= active.endsAt) {
    return Math.max(0, now - active.endsAt);
  }
  const history = state?.breaks?.history;
  if (Array.isArray(history) && history.length > 0) {
    const last = history[history.length - 1];
    return Math.max(0, now - (last?.endedAt || state.lockedAt));
  }
  return getActiveWorkMs(state, now);
}

export function createEmptyRecovery() {
  return {
    pendingAllowDomain: null,
    pendingAllowReadyAt: null,
    tempAllow: null,
    emergencyPhrase: null,
    emergencyUnlockReadyAt: null,
  };
}

/**
 * Return the active policy enriched with any non-expired temporary SSO allow domain.
 */
export function getEffectivePolicy(state, now = Date.now()) {
  if (!state?.policy) return null;
  const temp = state.recovery?.tempAllow;
  const tempAllowedDomains =
    temp?.domain && typeof temp.expiresAt === "number" && temp.expiresAt > now
      ? [temp.domain]
      : [];
  return {
    ...state.policy,
    tempAllowedDomains,
  };
}

/**
 * Transition state from UNLOCKED -> LOCKED after validating inputs.
 */
export function lockState(currentState, payload, now = Date.now()) {
  if (currentState?.status === STATUS.LOCKED) {
    throw new Error("Session is already locked.");
  }

  const title = sanitizeGoalTitle(payload?.goalTitle || "");
  if (title.length < 3) {
    throw new Error("Please enter a goal title of at least 3 characters.");
  }

  const criteria = parseCriteria(payload?.criteria || []);
  const mode =
    payload?.mode === POLICY_MODES.ALLOWLIST
      ? POLICY_MODES.ALLOWLIST
      : POLICY_MODES.BLOCKLIST;

  const { valid: userDomains, invalid } = parseDomainList(payload?.domains ?? []);
  if (invalid.length > 0) {
    throw new Error(`Invalid domain(s): ${invalid.join(", ")}`);
  }

  const enabledChatbots = Array.isArray(payload?.enabledChatbots) && payload.enabledChatbots.length > 0
    ? payload.enabledChatbots
    : [...DEFAULT_ENABLED_CHATBOTS];
  const autoIncludedDomains = getChatbotDomains(enabledChatbots);

  if (mode === POLICY_MODES.BLOCKLIST && userDomains.length === 0) {
    throw new Error("Add at least one domain to block in Blocklist mode.");
  }

  const settings = sanitizeSettings({
    ...(currentState?.settings || {}),
    ...(payload?.settings || {}),
  });

  const guardExtensionsPage =
    typeof payload?.guardExtensionsPage === "boolean"
      ? payload.guardExtensionsPage
      : settings.guardExtensionsPage;

  settings.guardExtensionsPage = guardExtensionsPage;

  return {
    status: STATUS.LOCKED,
    sessionId: createRandomId("s"),
    lockedAt: now,
    goal: { title, criteria },
    policy: {
      mode,
      userDomains,
      enabledChatbots,
      autoIncludedDomains,
      guardExtensionsPage,
    },
    settings,
    activeChallenge: null,
    auditFeedback: null,
    breaks: createEmptyBreaks(),
    recovery: createEmptyRecovery(),
    stats: { blockedCount: 0 },
  };
}

/**
 * Store the latest "not done yet" report the AI produced for the active challenge.
 */
export function recordAuditFeedbackState(currentState, feedback, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  const challengeId = currentState.activeChallenge?.challengeId;
  if (!challengeId || feedback?.challengeId !== challengeId) {
    throw new Error("Audit report does not match the active verification challenge.");
  }
  const clean = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((item) => typeof item === "string" && item.trim())
      .map((item) => item.trim().slice(0, 240))
      .slice(0, 12);
  return {
    ...currentState,
    auditFeedback: {
      kind:
        feedback?.kind === CHALLENGE_KINDS.BREAK
          ? CHALLENGE_KINDS.BREAK
          : CHALLENGE_KINDS.GOAL,
      challengeId,
      done: clean(feedback.done),
      remaining: clean(feedback.remaining),
      nextStep: typeof feedback.nextStep === "string" ? feedback.nextStep.trim().slice(0, 240) : "",
      receivedAt: now,
    },
  };
}

/**
 * Issue a fresh single-use verification challenge for the active locked session.
 */
export function issueChallengeState(currentState, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED || !currentState.sessionId) {
    throw new Error("Cannot issue a verification challenge while unlocked.");
  }
  if (isOnBreak(currentState, now)) {
    throw new Error("End your break before running a goal audit.");
  }

  const challengeId = createRandomId("c");
  const ttlMs = (currentState.settings?.challengeTtlSec || DEFAULT_SETTINGS.challengeTtlSec) * 1000;
  const expectedPrompt = buildAuditPrompt(
    currentState.goal,
    currentState.sessionId,
    challengeId
  );
  const expectedReceipt = buildReceipt(currentState.sessionId, challengeId);

  return {
    ...currentState,
    activeChallenge: {
      kind: CHALLENGE_KINDS.GOAL,
      challengeId,
      issuedAt: now,
      expiresAt: now + ttlMs,
      expectedPrompt,
      expectedReceipt,
      consumed: false,
    },
  };
}

/**
 * Issue a fresh mid-session [BREAK_AUDIT] challenge to evaluate earned break time.
 */
export function issueBreakChallengeState(currentState, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED || !currentState.sessionId) {
    throw new Error("Cannot issue a break challenge while unlocked.");
  }
  if (isOnBreak(currentState, now)) {
    throw new Error("You are already on a break.");
  }
  if (currentState.settings?.breaksEnabled === false) {
    throw new Error("Earned breaks are disabled for this session.");
  }

  const challengeId = createRandomId("b");
  const ttlMs = (currentState.settings?.challengeTtlSec || DEFAULT_SETTINGS.challengeTtlSec) * 1000;
  const maxBreakMin = clampInt(
    currentState.settings?.maxBreakMin,
    MAX_BREAK_MIN_LIMIT.MIN,
    MAX_BREAK_MIN_LIMIT.MAX,
    DEFAULT_SETTINGS.maxBreakMin
  );
  const proof = deriveChallengeProof(currentState.sessionId, challengeId);
  const expectedPrompt = buildBreakAuditPrompt(
    currentState.goal,
    currentState.sessionId,
    challengeId,
    {
      activeWorkMs: getActiveWorkMs(currentState, now),
      workSinceLastBreakMs: getWorkSinceLastBreakMs(currentState, now),
      previousBreaks: currentState.breaks?.history || [],
      maxBreakMin,
    }
  );

  return {
    ...currentState,
    activeChallenge: {
      kind: CHALLENGE_KINDS.BREAK,
      sessionId: currentState.sessionId,
      challengeId,
      issuedAt: now,
      expiresAt: now + ttlMs,
      expectedPrompt,
      expectedReceipt: null,
      expectedReceiptPrefix: `BREAK_GRANTED:${currentState.sessionId}:${challengeId}`,
      expectedProofCode: proof.code,
      maxBreakMin,
      consumed: false,
    },
  };
}

/**
 * Validate a BREAK_GRANTED receipt and start a timed break while keeping the session locked.
 */
export function verifyBreakAndStartState(currentState, receipt, metadata = {}, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED || !currentState.sessionId) {
    throw new Error("Session is not locked.");
  }
  if (isOnBreak(currentState, now)) {
    throw new Error("You are already on a break.");
  }
  if (currentState.settings?.breaksEnabled === false) {
    throw new Error("Earned breaks are disabled for this session.");
  }

  const challenge = currentState.activeChallenge;
  if (!challenge || challenge.kind !== CHALLENGE_KINDS.BREAK) {
    throw new Error("No break prompt has been generated yet.");
  }
  if (challenge.consumed) {
    throw new Error("This break challenge has already been used.");
  }
  if (typeof challenge.expiresAt === "number" && now > challenge.expiresAt) {
    throw new Error("Break challenge expired. Generate a fresh prompt.");
  }

  const cleanedReceipt = String(receipt || "")
    .trim()
    .replace(/^[`"'\s]+|[`"'\s]+$/g, "");
  const parsed = isStandaloneBreakReceipt(cleanedReceipt, {
    sessionId: currentState.sessionId,
    challengeId: challenge.challengeId,
    proofCode: challenge.expectedProofCode,
  });
  if (!parsed) {
    throw new Error("Break receipt does not match the active break challenge.");
  }

  const maxBreakMin = clampInt(
    challenge.maxBreakMin ?? currentState.settings?.maxBreakMin,
    MAX_BREAK_MIN_LIMIT.MIN,
    MAX_BREAK_MIN_LIMIT.MAX,
    DEFAULT_SETTINGS.maxBreakMin
  );
  const minutes = Math.max(MIN_BREAK_MINUTES, Math.min(maxBreakMin, parsed.minutes));
  const durationSec = minutes * 60;

  const rawPct = Number(metadata?.progressPct);
  const progressPct =
    metadata?.progressPct !== null &&
    metadata?.progressPct !== undefined &&
    Number.isFinite(rawPct) &&
    rawPct >= 0 &&
    rawPct <= 100
      ? Math.round(rawPct)
      : null;

  const credited = (Array.isArray(metadata?.credited) ? metadata.credited : [])
    .filter((item) => typeof item === "string" && item.trim())
    .map((item) => item.trim().slice(0, 160))
    .slice(0, 6);

  const prevBreaks = currentState.breaks || createEmptyBreaks();

  return {
    ...currentState,
    activeChallenge: null,
    auditFeedback: null,
    breaks: {
      ...prevBreaks,
      activeBreak: {
        id: createRandomId("brk"),
        challengeId: challenge.challengeId,
        startedAt: now,
        endsAt: now + durationSec * 1000,
        durationSec,
        progressPct,
        credited,
      },
    },
  };
}

/**
 * End the active break (either naturally upon expiry or early by user request)
 * and record its actual elapsed duration in session break history.
 */
export function endBreakState(currentState, now = Date.now(), { early = false } = {}) {
  if (currentState?.status !== STATUS.LOCKED || !currentState.breaks?.activeBreak) {
    return currentState;
  }

  const active = currentState.breaks.activeBreak;
  const actualEndedAt = Math.min(now, active.endsAt);
  const actualDurationMs = Math.max(0, actualEndedAt - active.startedAt);
  const historyEntry = {
    id: active.id,
    startedAt: active.startedAt,
    endedAt: actualEndedAt,
    plannedDurationSec: active.durationSec,
    actualDurationMs,
    endedEarly: Boolean(early && now < active.endsAt),
    progressPct: active.progressPct ?? null,
    credited: Array.isArray(active.credited) ? active.credited : [],
  };

  const prevHistory = Array.isArray(currentState.breaks.history) ? currentState.breaks.history : [];
  const nextHistory = [...prevHistory, historyEntry].slice(-50);

  return {
    ...currentState,
    breaks: {
      activeBreak: null,
      history: nextHistory,
      totalBreakMs: (Number(currentState.breaks.totalBreakMs) || 0) + actualDurationMs,
    },
  };
}

/**
 * Validate a verification receipt and transition LOCKED -> UNLOCKED, preserving
 * the user's policy & settings as defaults for future sessions.
 */
export function verifyAndUnlockState(currentState, receipt, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }

  const challenge = currentState.activeChallenge;
  if (!challenge) {
    throw new Error("No verification prompt has been generated yet.");
  }
  if (challenge.kind === CHALLENGE_KINDS.BREAK || !challenge.expectedReceipt) {
    throw new Error("Active challenge is a break check, not a goal completion audit.");
  }
  if (challenge.consumed) {
    throw new Error("This verification challenge has already been used.");
  }
  if (typeof challenge.expiresAt === "number" && now > challenge.expiresAt) {
    throw new Error("Verification challenge expired. Generate a fresh prompt.");
  }

  const cleanedReceipt = String(receipt || "")
    .trim()
    .replace(/^[`"'\s]+|[`"'\s]+$/g, "");
  if (cleanedReceipt !== challenge.expectedReceipt) {
    throw new Error("Receipt does not match the active verification challenge.");
  }

  return transitionToUnlocked(currentState);
}

/**
 * Transition to UNLOCKED while keeping configured policy and settings intact.
 */
export function transitionToUnlocked(currentState) {
  return {
    ...currentState,
    status: STATUS.UNLOCKED,
    sessionId: null,
    lockedAt: null,
    activeChallenge: null,
    auditFeedback: null,
    breaks: createEmptyBreaks(),
    recovery: createEmptyRecovery(),
    stats: { blockedCount: 0 },
  };
}

export function recordBlockedAttemptState(currentState, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED || isOnBreak(currentState, now)) {
    return currentState;
  }
  const prev = Number(currentState.stats?.blockedCount) || 0;
  return {
    ...currentState,
    stats: {
      ...(currentState.stats || {}),
      blockedCount: prev + 1,
    },
  };
}

/**
 * Start a delayed request to allow an extra domain in Allowlist mode.
 */
export function requestAllowDomainState(currentState, rawDomain, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  if (currentState.policy?.mode !== POLICY_MODES.ALLOWLIST) {
    throw new Error("Adding allowed domains is only available in Allowlist mode.");
  }

  const normalized = normalizeDomain(rawDomain);
  if (!normalized) {
    throw new Error("Please enter a valid domain (e.g., docs.python.org).");
  }

  const alreadyAllowed = new Set([
    ...(currentState.policy.userDomains || []),
    ...(currentState.policy.autoIncludedDomains || []),
  ]);
  if (alreadyAllowed.has(normalized)) {
    throw new Error(`${normalized} is already allowed.`);
  }

  const cooldownMs =
    (currentState.settings?.allowAddCooldownSec || DEFAULT_SETTINGS.allowAddCooldownSec) * 1000;

  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      pendingAllowDomain: normalized,
      pendingAllowReadyAt: now + cooldownMs,
    },
  };
}

/**
 * Complete a pending allowlist domain addition once its cooldown has elapsed.
 */
export function completeAllowDomainState(currentState, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  const { pendingAllowDomain, pendingAllowReadyAt } = currentState.recovery || {};
  if (!pendingAllowDomain || !pendingAllowReadyAt) {
    throw new Error("No pending domain request.");
  }
  if (now < pendingAllowReadyAt) {
    throw new Error("Cooldown has not finished yet.");
  }

  const updatedDomains = [...new Set([...(currentState.policy.userDomains || []), pendingAllowDomain])];

  return {
    ...currentState,
    policy: {
      ...currentState.policy,
      userDomains: updatedDomains,
    },
    recovery: {
      ...currentState.recovery,
      pendingAllowDomain: null,
      pendingAllowReadyAt: null,
    },
  };
}

export function cancelAllowDomainState(currentState) {
  if (currentState?.status !== STATUS.LOCKED) {
    return currentState;
  }
  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      pendingAllowDomain: null,
      pendingAllowReadyAt: null,
    },
  };
}

/**
 * Immediately add another blocked domain while locked in Blocklist mode (stricter).
 */
export function addBlockedDomainWhileLockedState(currentState, rawDomain) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  if (currentState.policy?.mode !== POLICY_MODES.BLOCKLIST) {
    throw new Error("Blocking individual sites is only available in Blocklist mode.");
  }

  const normalized = normalizeDomain(rawDomain);
  if (!normalized) {
    throw new Error("Please enter a valid domain (e.g., reddit.com).");
  }

  const autoIncluded = currentState.policy.autoIncludedDomains || [];
  if (hasDomainOverlap(normalized, autoIncluded)) {
    throw new Error(`${normalized} is or covers an active AI verifier and cannot be blocked.`);
  }

  const existing = currentState.policy.userDomains || [];
  const matched = findMatchingDomain(normalized, existing);
  if (matched) {
    throw new Error(
      matched === normalized
        ? `${normalized} is already blocked.`
        : `${normalized} is already blocked (via ${matched}).`
    );
  }

  return {
    ...currentState,
    policy: {
      ...currentState.policy,
      userDomains: [...existing, normalized],
    },
  };
}

/**
 * Quickly block the website at `rawUrl` across both unlocked and locked states.
 */
export function quickBlockUrlState({ state, draftBlocklist, rawUrl, now = Date.now() }) {
  const currentState = state || createDefaultState();
  const normalized = normalizeDomain(rawUrl);
  if (!normalized) {
    return { ok: false, reason: "invalid_url", domain: null, state: currentState };
  }

  if (currentState.status === STATUS.LOCKED) {
    const autoIncluded = currentState.policy?.autoIncludedDomains || [];
    if (hasDomainOverlap(normalized, autoIncluded)) {
      return { ok: false, reason: "verifier", domain: normalized, state: currentState };
    }

    if (currentState.policy?.mode === POLICY_MODES.ALLOWLIST) {
      const temp = currentState.recovery?.tempAllow;
      const activeTemp =
        temp?.domain && typeof temp.expiresAt === "number" && temp.expiresAt > now
          ? [temp.domain]
          : [];
      const matched = findMatchingDomain(normalized, [
        ...(currentState.policy.userDomains || []),
        ...activeTemp,
      ]);
      if (!matched) {
        return {
          ok: false,
          reason: "allowlist_not_allowed",
          domain: normalized,
          state: currentState,
        };
      }
      const nextState = unallowDomainWhileLockedState(currentState, matched);
      return {
        ok: true,
        action: "unallowed_now",
        domain: matched,
        state: nextState,
      };
    }

    const matched = findMatchingDomain(normalized, currentState.policy?.userDomains || []);
    if (matched) {
      return {
        ok: false,
        reason: "already_blocked",
        domain: normalized,
        matchedDomain: matched,
        state: currentState,
      };
    }

    const nextState = addBlockedDomainWhileLockedState(currentState, normalized);
    return {
      ok: true,
      action: "blocked_now",
      domain: normalized,
      state: nextState,
      draftBlocklist: [...(nextState.policy.userDomains || [])],
    };
  }

  const enabledChatbots =
    currentState.policy?.enabledChatbots?.length > 0
      ? currentState.policy.enabledChatbots
      : DEFAULT_ENABLED_CHATBOTS;
  if (hasDomainOverlap(normalized, getChatbotDomains(enabledChatbots))) {
    return { ok: false, reason: "verifier", domain: normalized, state: currentState };
  }

  const baseBlocklist = Array.isArray(draftBlocklist)
    ? [...draftBlocklist]
    : currentState.policy?.mode === POLICY_MODES.BLOCKLIST &&
        currentState.policy?.userDomains?.length > 0
      ? [...currentState.policy.userDomains]
      : [...DEFAULT_BLOCKLIST_DOMAINS];

  const matched = findMatchingDomain(normalized, baseBlocklist);
  if (matched) {
    return {
      ok: false,
      reason: "already_blocked",
      domain: normalized,
      matchedDomain: matched,
      state: currentState,
    };
  }

  const nextBlocklist = [...baseBlocklist, normalized];
  const nextState =
    currentState.policy?.mode === POLICY_MODES.ALLOWLIST
      ? currentState
      : {
          ...currentState,
          policy: {
            ...currentState.policy,
            userDomains: nextBlocklist,
          },
        };

  return {
    ok: true,
    action: "added_to_blocklist",
    domain: normalized,
    state: nextState,
    draftBlocklist: nextBlocklist,
  };
}

/**
 * Immediately remove a custom-allowed domain while locked in Allowlist mode (stricter).
 */
export function unallowDomainWhileLockedState(currentState, rawDomain) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  if (currentState.policy?.mode !== POLICY_MODES.ALLOWLIST) {
    throw new Error("Un-allowing sites is only available in Allowlist mode.");
  }

  const normalized = normalizeDomain(rawDomain);
  if (!normalized) {
    throw new Error("Please specify a valid domain.");
  }

  const existing = currentState.policy.userDomains || [];
  const inUserDomains = existing.includes(normalized);
  const matchesTempAllow = currentState.recovery?.tempAllow?.domain === normalized;
  if (!inUserDomains && !matchesTempAllow) {
    throw new Error(`${normalized} is not in your custom allowlist.`);
  }

  const nextTempAllow = matchesTempAllow ? null : currentState.recovery?.tempAllow || null;

  return {
    ...currentState,
    policy: {
      ...currentState.policy,
      userDomains: existing.filter((domain) => domain !== normalized),
    },
    recovery: {
      ...currentState.recovery,
      tempAllow: nextTempAllow,
    },
  };
}

/**
 * Update the active session goal/criteria while locked, invalidating any prior challenge.
 */
export function updateLockedGoalState(currentState, payload) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  const title = sanitizeGoalTitle(payload?.goalTitle || "");
  if (title.length < 3) {
    throw new Error("Please enter a goal title of at least 3 characters.");
  }
  const criteria = parseCriteria(payload?.criteria || []);
  return {
    ...currentState,
    goal: { title, criteria },
    activeChallenge: null,
  };
}

/**
 * Temporarily allow a domain (e.g. OAuth/SSO login) for 2 minutes in Allowlist mode.
 */
export function grantTempAllowState(currentState, rawDomain, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  if (currentState.policy?.mode !== POLICY_MODES.ALLOWLIST) {
    throw new Error("Temporary login allow is only needed in Allowlist mode.");
  }
  const normalized = normalizeDomain(rawDomain);
  if (!normalized) {
    throw new Error("Please enter a valid domain (e.g. accounts.google.com).");
  }
  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      tempAllow: {
        domain: normalized,
        expiresAt: now + TEMP_ALLOW_DURATION_SEC * 1000,
      },
    },
  };
}

export function expireTempAllowState(currentState) {
  if (!currentState?.recovery?.tempAllow) return currentState;
  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      tempAllow: null,
    },
  };
}

/**
 * Step 2 of emergency friction: issue an accountability phrase after 5s hold.
 */
export function prepareEmergencyUnlockState(currentState) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  if (currentState.recovery?.emergencyPhrase) {
    return currentState;
  }
  const idx = Math.floor(Math.random() * EMERGENCY_FRICTION_PHRASES.length);
  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      emergencyPhrase: EMERGENCY_FRICTION_PHRASES[idx],
    },
  };
}

/**
 * Step 3 of emergency friction: verify the typed phrase and start the cooldown timer.
 */
export function requestEmergencyUnlockState(currentState, typedPhrase, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  if (currentState.recovery?.emergencyUnlockReadyAt) {
    return currentState;
  }
  const expectedPhrase = currentState.recovery?.emergencyPhrase;
  if (!expectedPhrase) {
    throw new Error("Complete the 5-second hold step first.");
  }
  if (String(typedPhrase || "").trim() !== expectedPhrase) {
    throw new Error("Confirmation phrase does not match exactly.");
  }

  const cooldownMs =
    (currentState.settings?.emergencyUnlockCooldownSec ||
      DEFAULT_SETTINGS.emergencyUnlockCooldownSec) * 1000;

  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      emergencyPhrase: null,
      emergencyUnlockReadyAt: now + cooldownMs,
    },
  };
}

export function cancelEmergencyUnlockState(currentState) {
  if (currentState?.status !== STATUS.LOCKED) {
    return currentState;
  }
  return {
    ...currentState,
    recovery: {
      ...currentState.recovery,
      emergencyPhrase: null,
      emergencyUnlockReadyAt: null,
    },
  };
}

/**
 * Complete emergency unlock once the cooldown timer has elapsed.
 */
export function completeEmergencyUnlockState(currentState, now = Date.now()) {
  if (currentState?.status !== STATUS.LOCKED) {
    throw new Error("Session is not locked.");
  }
  const readyAt = currentState.recovery?.emergencyUnlockReadyAt;
  if (!readyAt) {
    throw new Error("Emergency unlock has not been requested.");
  }
  if (now < readyAt) {
    throw new Error("Emergency unlock cooldown has not finished yet.");
  }
  return transitionToUnlocked(currentState);
}
