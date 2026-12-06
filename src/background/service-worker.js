import {
  ALARMS,
  BLOCKED_PAGE_PATH,
  CHALLENGE_KINDS,
  CHATBOT_PROVIDERS,
  DRAFT_BLOCKLIST_STORAGE_KEY,
  GATED_TABS_SESSION_KEY,
  HISTORY_STORAGE_KEY,
  PENDING_QUICK_BLOCKS_KEY,
  PREFILL_STORAGE_KEY,
  QUESTIONS_PAGE_PATH,
  QUIZ_PAGE_PATH,
  QUIZ_STORAGE_KEY,
  STATUS,
  STORAGE_KEY,
  WELCOME_PAGE_PATH,
} from "../shared/constants.js";
import { domainMatchesHost } from "../shared/domain-utils.js";
import {
  appendHistoryEntry,
  createHistoryEntry,
  SESSION_OUTCOMES,
} from "../shared/history.js";
import {
  completeTabQuizState,
  createDefaultQuizState,
  deleteQuestionState,
  getEligibleQuestions,
  importQuestionsState,
  loadStarterQuestionsState,
  recordQuestionAnswerState,
  shouldGateNewTab,
  toggleQuestionEnabledState,
  updateQuizSettingsState,
  upsertQuestionState,
} from "../shared/quiz-state.js";
import {
  addBlockedDomainWhileLockedState,
  cancelAllowDomainState,
  cancelEmergencyUnlockState,
  completeAllowDomainState,
  completeEmergencyUnlockState,
  createDefaultState,
  endBreakState,
  expireTempAllowState,
  getEffectivePolicy,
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
  unallowDomainWhileLockedState,
  updateLockedGoalState,
  verifyAndUnlockState,
  verifyBreakAndStartState,
} from "../shared/state.js";
import {
  applyPolicyRules,
  clearAllRules,
  enforceTabUrl,
  isExtensionsSettingsUrl,
  sweepOpenTabs,
} from "./dnr-manager.js";

let mutationChain = Promise.resolve();
let quizChain = Promise.resolve();
let fallbackGatedTabs = {};

function serialize(task) {
  const next = mutationChain.then(task, task);
  mutationChain = next.catch(() => {});
  return next;
}

function serializeQuiz(task) {
  const next = quizChain.then(task, task);
  quizChain = next.catch(() => {});
  return next;
}

async function readState() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return result[STORAGE_KEY] || createDefaultState();
}

async function writeState(state) {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  return state;
}

async function readQuizState() {
  const result = await chrome.storage.local.get(QUIZ_STORAGE_KEY);
  return result[QUIZ_STORAGE_KEY] || createDefaultQuizState();
}

async function writeQuizState(quizState) {
  await chrome.storage.local.set({ [QUIZ_STORAGE_KEY]: quizState });
  return quizState;
}

async function readGatedTabs() {
  if (chrome.storage.session) {
    const res = await chrome.storage.session.get(GATED_TABS_SESSION_KEY);
    const val = res[GATED_TABS_SESSION_KEY];
    return val && typeof val === "object" ? { ...val } : {};
  }
  return { ...fallbackGatedTabs };
}

async function writeGatedTabs(map) {
  const clean = map && typeof map === "object" ? map : {};
  if (chrome.storage.session) {
    await chrome.storage.session.set({ [GATED_TABS_SESSION_KEY]: clean });
  } else {
    fallbackGatedTabs = { ...clean };
  }
}

async function removeGatedTab(tabId) {
  if (!tabId) return;
  return serializeQuiz(async () => {
    const gated = await readGatedTabs();
    if (!Object.prototype.hasOwnProperty.call(gated, tabId)) return;
    delete gated[tabId];
    await writeGatedTabs(gated);
  });
}

async function readHistory() {
  const result = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
  return Array.isArray(result[HISTORY_STORAGE_KEY]) ? result[HISTORY_STORAGE_KEY] : [];
}

async function recordSessionOutcome(lockedState, outcome) {
  const existing = await readHistory();
  const entry = createHistoryEntry(lockedState, outcome);
  const updated = appendHistoryEntry(existing, entry);
  await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: updated });
  return updated;
}

const ACTION_ICON_PATHS = {
  unlocked: {
    16: "/icons/icon16.png",
    32: "/icons/icon32.png",
    48: "/icons/icon48.png",
    128: "/icons/icon128.png",
  },
  locked: {
    16: "/icons/icon-locked-16.png",
    32: "/icons/icon-locked-32.png",
    48: "/icons/icon-locked-48.png",
    128: "/icons/icon-locked-128.png",
  },
};

const QUICK_BLOCK_COMMAND = "block-current-site";
const QUICK_BLOCK_MENU_ID = "untildone-block-current-site";
let badgeClearTimer = null;

async function syncActionIcon(state, quizState = null) {
  const isLocked = state?.status === STATUS.LOCKED;
  const onBreak = isOnBreak(state);
  try {
    await chrome.action.setIcon({
      path: isLocked && !onBreak ? ACTION_ICON_PATHS.locked : ACTION_ICON_PATHS.unlocked,
    });
    if (onBreak) {
      const remMs = Math.max(0, state.breaks.activeBreak.endsAt - Date.now());
      const mins = Math.ceil(remMs / 60_000);
      const label = remMs < 60_000 ? "<1m" : `${mins}m`;
      await chrome.action.setTitle({
        title: `UntilDone — On break (${label} left)`,
      });
      if (!badgeClearTimer) {
        await chrome.action.setBadgeBackgroundColor({ color: "#0284c7" });
        await chrome.action.setBadgeText({ text: label });
      }
    } else if (isLocked) {
      await chrome.action.setTitle({
        title: "UntilDone — Focus lock active",
      });
      if (!badgeClearTimer) {
        await chrome.action.setBadgeText({ text: "" });
      }
    } else {
      const activeQuiz = quizState || (await readQuizState().catch(() => null));
      const quizOn = Boolean(activeQuiz?.enabled);
      await chrome.action.setTitle({
        title: quizOn ? "UntilDone — New Tab Quiz active" : "UntilDone",
      });
      if (!badgeClearTimer) {
        await chrome.action.setBadgeText({ text: "" });
      }
    }
  } catch {
    // Ignore icon sync failures during early worker teardown
  }
}

async function flashActionFeedback(badgeText, color, title) {
  if (badgeClearTimer) {
    clearTimeout(badgeClearTimer);
    badgeClearTimer = null;
  }
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text: badgeText });
    if (title) {
      await chrome.action.setTitle({ title });
    }
  } catch {
    return;
  }
  badgeClearTimer = setTimeout(async () => {
    badgeClearTimer = null;
    try {
      await syncActionIcon(await readState());
    } catch {
      // Ignore cleanup errors
    }
  }, 2200);
}

function ensureContextMenu() {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create(
        {
          id: QUICK_BLOCK_MENU_ID,
          title: "Block this site in UntilDone",
          contexts: ["page"],
          documentUrlPatterns: ["http://*/*", "https://*/*"],
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    });
  } catch {
    // Ignore context menu registration failures
  }
}

async function resolveActiveTabUrl(tab, fallbackUrl) {
  if (typeof tab?.url === "string" && tab.url) return tab.url;
  if (typeof fallbackUrl === "string" && fallbackUrl) return fallbackUrl;
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return activeTab?.url || "";
  } catch {
    return "";
  }
}

async function handleQuickBlockTab(tab, fallbackUrl) {
  const rawUrl = await resolveActiveTabUrl(tab, fallbackUrl);
  return serialize(async () => {
    const state = await reconcileExpiredRecoveryTimers(await readState());
    const stored = await chrome.storage.local.get([
      DRAFT_BLOCKLIST_STORAGE_KEY,
      PENDING_QUICK_BLOCKS_KEY,
    ]);
    const draftBlocklist = Array.isArray(stored[DRAFT_BLOCKLIST_STORAGE_KEY])
      ? stored[DRAFT_BLOCKLIST_STORAGE_KEY]
      : undefined;
    const pendingQuickBlocks = Array.isArray(stored[PENDING_QUICK_BLOCKS_KEY])
      ? stored[PENDING_QUICK_BLOCKS_KEY]
      : [];

    const result = quickBlockUrlState({ state, draftBlocklist, rawUrl });

    if (!result.ok) {
      if (result.reason === "already_blocked") {
        await flashActionFeedback(
          "✓",
          "#64748b",
          `${result.domain} is already on your blocklist`
        );
      } else if (result.reason === "verifier") {
        await flashActionFeedback(
          "!",
          "#f59e0b",
          `${result.domain} is an active AI verifier and cannot be blocked`
        );
      } else if (result.reason === "allowlist_not_allowed") {
        await flashActionFeedback(
          "✓",
          "#64748b",
          `${result.domain} is already blocked by allowlist mode`
        );
      } else {
        await flashActionFeedback(
          "!",
          "#64748b",
          "Open an http(s) website to block it with UntilDone"
        );
      }
      return result;
    }

    if (result.state !== state) {
      await writeState(result.state);
    }

    if (Array.isArray(result.draftBlocklist)) {
      const nextPending =
        result.action === "added_to_blocklist"
          ? [...new Set([...pendingQuickBlocks, result.domain])]
          : pendingQuickBlocks;
      await chrome.storage.local.set({
        [DRAFT_BLOCKLIST_STORAGE_KEY]: result.draftBlocklist,
        [PENDING_QUICK_BLOCKS_KEY]: nextPending,
      });
    }

    if (result.state.status === STATUS.LOCKED) {
      if (!isOnBreak(result.state)) {
        await applyPolicyRules(getEffectivePolicy(result.state));
        await sweepOpenTabs(
          getEffectivePolicy(result.state),
          result.state.policy.guardExtensionsPage
        );
      }
      await flashActionFeedback("✓", "#f59e0b", `Blocked ${result.domain}`);
    } else {
      await flashActionFeedback(
        "+1",
        "#10b981",
        `Added ${result.domain} to UntilDone blocklist`
      );
    }

    return result;
  });
}

async function syncInfrastructure(state) {
  await syncActionIcon(state);
  if (state.status === STATUS.LOCKED) {
    if (isOnBreak(state)) {
      await clearAllRules();
    } else {
      await applyPolicyRules(getEffectivePolicy(state));
    }
    await syncAlarms(state);
  } else {
    await clearAllRules();
    await clearRecoveryAlarms();
  }
}

readState().then(syncActionIcon).catch(() => {});

async function syncAlarms(state) {
  const now = Date.now();

  const allowReadyAt = state.recovery?.pendingAllowReadyAt;
  if (allowReadyAt && allowReadyAt > now) {
    await chrome.alarms.create(ALARMS.ALLOW_DOMAIN, { when: allowReadyAt });
  } else {
    await chrome.alarms.clear(ALARMS.ALLOW_DOMAIN);
  }

  const emergencyReadyAt = state.recovery?.emergencyUnlockReadyAt;
  if (emergencyReadyAt && emergencyReadyAt > now) {
    await chrome.alarms.create(ALARMS.EMERGENCY_UNLOCK, { when: emergencyReadyAt });
  } else {
    await chrome.alarms.clear(ALARMS.EMERGENCY_UNLOCK);
  }

  const tempExpiresAt = state.recovery?.tempAllow?.expiresAt;
  if (tempExpiresAt && tempExpiresAt > now) {
    await chrome.alarms.create(ALARMS.TEMP_ALLOW_EXPIRE, { when: tempExpiresAt });
  } else {
    await chrome.alarms.clear(ALARMS.TEMP_ALLOW_EXPIRE);
  }

  if (isOnBreak(state, now)) {
    await chrome.alarms.create(ALARMS.BREAK_END, { when: state.breaks.activeBreak.endsAt });
    await chrome.alarms.create(ALARMS.BREAK_TICK, { delayInMinutes: 1, periodInMinutes: 1 });
  } else {
    await chrome.alarms.clear(ALARMS.BREAK_END);
    await chrome.alarms.clear(ALARMS.BREAK_TICK);
  }
}

async function clearRecoveryAlarms() {
  await chrome.alarms.clear(ALARMS.ALLOW_DOMAIN);
  await chrome.alarms.clear(ALARMS.EMERGENCY_UNLOCK);
  await chrome.alarms.clear(ALARMS.TEMP_ALLOW_EXPIRE);
  await chrome.alarms.clear(ALARMS.BREAK_END);
  await chrome.alarms.clear(ALARMS.BREAK_TICK);
}

function isTrustedExtensionSender(sender) {
  if (sender.id !== chrome.runtime.id) return false;
  if (!sender.tab) return true;
  const extensionOrigin = chrome.runtime.getURL("");
  return typeof sender.url === "string" && sender.url.startsWith(extensionOrigin);
}

function isSupportedChatbotSender(sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab?.url) return false;
  try {
    const parsed = new URL(sender.tab.url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return CHATBOT_PROVIDERS.some((provider) =>
      [provider.domain, ...(provider.extraDomains || [])].some((domain) =>
        domainMatchesHost(domain, host)
      )
    );
  } catch {
    return false;
  }
}

async function reconcileExpiredRecoveryTimers(state) {
  let current = state;
  let changed = false;
  const now = Date.now();

  if (
    current.status === STATUS.LOCKED &&
    current.recovery?.pendingAllowDomain &&
    current.recovery?.pendingAllowReadyAt &&
    now >= current.recovery.pendingAllowReadyAt
  ) {
    current = completeAllowDomainState(current, now);
    changed = true;
  }

  if (
    current.status === STATUS.LOCKED &&
    current.recovery?.tempAllow?.expiresAt &&
    now >= current.recovery.tempAllow.expiresAt
  ) {
    current = expireTempAllowState(current);
    changed = true;
  }

  if (hasExpiredBreak(current, now)) {
    current = endBreakState(current, now);
    changed = true;
  }

  if (changed) {
    await writeState(current);
    await syncInfrastructure(current);
    if (!isOnBreak(current)) {
      await sweepOpenTabs(getEffectivePolicy(current), current.policy.guardExtensionsPage);
    }
  }
  return current;
}

async function enforceTabForState(tabId, url) {
  if (!tabId || !url) return false;
  const state = await readState();
  if (state.status !== STATUS.LOCKED) return false;
  if (hasExpiredBreak(state)) {
    await serialize(async () => {
      await reconcileExpiredRecoveryTimers(await readState());
    });
    return true;
  }
  if (isOnBreak(state)) {
    if (state.policy?.guardExtensionsPage && isExtensionsSettingsUrl(url)) {
      const target = `${chrome.runtime.getURL(BLOCKED_PAGE_PATH)}?reason=extensions_locked`;
      await chrome.tabs.update(tabId, { url: target });
      return true;
    }
    return false;
  }
  return enforceTabUrl(
    tabId,
    url,
    getEffectivePolicy(state),
    state.policy.guardExtensionsPage
  );
}

function isNewTabUrl(url) {
  if (typeof url !== "string") return false;
  const lower = url.trim().toLowerCase().replace(/\/+$/, "");
  return (
    lower === "chrome://newtab" ||
    lower === "edge://newtab" ||
    lower === "brave://newtab" ||
    lower === "about:newtab"
  );
}

function isQuizPageUrl(url) {
  if (typeof url !== "string") return false;
  return url.startsWith(chrome.runtime.getURL(QUIZ_PAGE_PATH));
}

function buildQuizTabUrl(tabId, targetUrl = null) {
  const base = `${chrome.runtime.getURL(QUIZ_PAGE_PATH)}?tabId=${encodeURIComponent(String(tabId))}`;
  if (
    typeof targetUrl === "string" &&
    (targetUrl.startsWith("http://") || targetUrl.startsWith("https://"))
  ) {
    return `${base}&target=${encodeURIComponent(targetUrl)}`;
  }
  return base;
}

async function handleNewTabGating(tabId, url) {
  if (!tabId || !url) return;
  const extensionOrigin = chrome.runtime.getURL("");
  if (isQuizPageUrl(url) || url.startsWith(extensionOrigin)) {
    return;
  }

  await serializeQuiz(async () => {
    const quizState = await readQuizState();
    const gated = await readGatedTabs();
    const entry = gated[tabId];

    if (entry) {
      if (!quizState.enabled || getEligibleQuestions(quizState).length === 0) {
        delete gated[tabId];
        await writeGatedTabs(gated);
        return;
      }

      if (isNewTabUrl(url)) {
        const liveTab = await chrome.tabs.get(tabId).catch(() => null);
        const liveUrl = liveTab?.pendingUrl || liveTab?.url || "";
        if (isQuizPageUrl(liveUrl)) return;
        await chrome.tabs.update(tabId, { url: buildQuizTabUrl(tabId, entry.targetUrl) });
        return;
      }

      if (url.startsWith("http://") || url.startsWith("https://")) {
        gated[tabId] = { ...entry, targetUrl: url };
        await writeGatedTabs(gated);
        await chrome.tabs.update(tabId, { url: buildQuizTabUrl(tabId, url) });
        return;
      }

      return;
    }

    if (isNewTabUrl(url) && shouldGateNewTab(quizState)) {
      gated[tabId] = { createdAt: Date.now(), targetUrl: null };
      await writeGatedTabs(gated);
      await chrome.tabs.update(tabId, { url: buildQuizTabUrl(tabId) });
    }
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  ensureContextMenu();
  serialize(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const state = stored[STORAGE_KEY] || (await writeState(createDefaultState()));
    await syncInfrastructure(state);
    if (details?.reason === "install") {
      await chrome.tabs.create({ url: chrome.runtime.getURL(WELCOME_PAGE_PATH) }).catch(() => {});
    }
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureContextMenu();
  chrome.action.setBadgeText({ text: "" }).catch(() => {});
  serialize(async () => {
    const state = await reconcileExpiredRecoveryTimers(await readState());
    await syncInfrastructure(state);
    if (state.status === STATUS.LOCKED && !isOnBreak(state)) {
      await sweepOpenTabs(getEffectivePolicy(state), state.policy.guardExtensionsPage);
    }
  });
});

if (chrome.permissions?.onAdded) {
  chrome.permissions.onAdded.addListener(() => {
    serialize(async () => {
      const state = await reconcileExpiredRecoveryTimers(await readState());
      await syncInfrastructure(state);
      if (state.status === STATUS.LOCKED && !isOnBreak(state)) {
        await sweepOpenTabs(getEffectivePolicy(state), state.policy.guardExtensionsPage);
      }
    }).catch(() => {});
  });
}

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === QUICK_BLOCK_COMMAND) {
      handleQuickBlockTab(tab).catch(() => {});
    }
  });
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === QUICK_BLOCK_MENU_ID) {
      handleQuickBlockTab(tab, info.pageUrl).catch(() => {});
    }
  });
}

chrome.tabs.onCreated.addListener((tab) => {
  const url = tab?.pendingUrl || tab?.url || "";
  if (tab?.id && isNewTabUrl(url)) {
    handleNewTabGating(tab.id, url).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  removeGatedTab(tabId).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const urlToCheck = changeInfo.url || (changeInfo.status === "loading" ? tab?.url : null);
  if (!urlToCheck) return;
  enforceTabForState(tabId, urlToCheck)
    .then((redirected) => {
      if (!redirected) {
        return handleNewTabGating(tabId, urlToCheck);
      }
    })
    .catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs
    .get(tabId)
    .then((tab) => (tab?.url ? enforceTabForState(tabId, tab.url) : undefined))
    .catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (
    alarm.name === ALARMS.ALLOW_DOMAIN ||
    alarm.name === ALARMS.TEMP_ALLOW_EXPIRE ||
    alarm.name === ALARMS.BREAK_END
  ) {
    serialize(async () => {
      const state = await readState();
      await reconcileExpiredRecoveryTimers(state);
    }).catch(() => {});
  } else if (alarm.name === ALARMS.BREAK_TICK) {
    serialize(async () => {
      const state = await reconcileExpiredRecoveryTimers(await readState());
      await syncActionIcon(state);
    }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err?.message || "Unexpected error" }));
  return true;
});

async function handleMessage(message, sender) {
  const type = message?.type;

  if (type === "SUBMIT_VERIFICATION") {
    if (!isSupportedChatbotSender(sender)) {
      throw new Error("Verification rejected: untrusted sender.");
    }
    return serialize(async () => {
      const state = await reconcileExpiredRecoveryTimers(await readState());
      const nextState = verifyAndUnlockState(state, message.receipt);
      await recordSessionOutcome(state, SESSION_OUTCOMES.VERIFIED);
      await writeState(nextState);
      await syncInfrastructure(nextState);
      return { ok: true, state: nextState };
    });
  }

  if (type === "SUBMIT_BREAK_VERIFICATION") {
    if (!isSupportedChatbotSender(sender)) {
      throw new Error("Break verification rejected: untrusted sender.");
    }
    return serialize(async () => {
      const state = await reconcileExpiredRecoveryTimers(await readState());
      const nextState = verifyBreakAndStartState(state, message.receipt, {
        progressPct: message.progressPct,
        credited: message.credited,
      });
      await writeState(nextState);
      await syncInfrastructure(nextState);
      return {
        ok: true,
        state: nextState,
        breakInfo: nextState.breaks?.activeBreak || null,
      };
    });
  }

  if (type === "RECORD_AUDIT_FEEDBACK") {
    if (!isSupportedChatbotSender(sender)) {
      throw new Error("Audit report rejected: untrusted sender.");
    }
    return serialize(async () => {
      const state = await readState();
      const nextState = recordAuditFeedbackState(state, message.feedback);
      await writeState(nextState);
      return { ok: true };
    });
  }

  if (!isTrustedExtensionSender(sender)) {
    throw new Error("Action rejected: untrusted sender.");
  }

  switch (type) {
    case "GET_STATE": {
      return serialize(async () => {
        const state = await reconcileExpiredRecoveryTimers(await readState());
        return { ok: true, state };
      });
    }

    case "RECORD_BLOCKED_ATTEMPT": {
      return serialize(async () => {
        const state = await reconcileExpiredRecoveryTimers(await readState());
        if (state.status !== STATUS.LOCKED) {
          return { ok: true, state };
        }
        const nextState = recordBlockedAttemptState(state);
        await writeState(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "GET_HISTORY": {
      const history = await readHistory();
      return { ok: true, history };
    }

    case "LOCK_SESSION": {
      return serialize(async () => {
        const state = await readState();
        const nextState = lockState(state, message.payload);
        await writeState(nextState);
        await syncInfrastructure(nextState);
        await sweepOpenTabs(
          getEffectivePolicy(nextState),
          nextState.policy.guardExtensionsPage
        );
        return { ok: true, state: nextState };
      });
    }

    case "UPDATE_LOCKED_GOAL": {
      return serialize(async () => {
        const state = await readState();
        const nextState = updateLockedGoalState(state, message.payload);
        await writeState(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "ISSUE_CHALLENGE": {
      return serialize(async () => {
        const state = await reconcileExpiredRecoveryTimers(await readState());
        const nextState = issueChallengeState(state);
        await writeState(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "ISSUE_BREAK_CHALLENGE": {
      return serialize(async () => {
        const state = await reconcileExpiredRecoveryTimers(await readState());
        const nextState = issueBreakChallengeState(state);
        await writeState(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "END_BREAK_EARLY": {
      return serialize(async () => {
        const state = await readState();
        const nextState = endBreakState(state, Date.now(), { early: true });
        await writeState(nextState);
        await syncInfrastructure(nextState);
        if (nextState.status === STATUS.LOCKED && !isOnBreak(nextState)) {
          await sweepOpenTabs(
            getEffectivePolicy(nextState),
            nextState.policy.guardExtensionsPage
          );
        }
        return { ok: true, state: nextState };
      });
    }

    case "OPEN_VERIFIER_TAB": {
      const provider = CHATBOT_PROVIDERS.find((p) => p.id === message.providerId);
      if (!provider) {
        throw new Error("Unknown verifier provider.");
      }
      if (message.prompt) {
        await chrome.storage.local.set({
          [PREFILL_STORAGE_KEY]: {
            providerId: provider.id,
            prompt: String(message.prompt),
            ...(message.autoSend === false ? { autoSend: false } : {}),
            expiresAt: Date.now() + 25_000,
          },
        });
      }
      const patterns = [provider.domain, ...(provider.extraDomains || [])].map(
        (d) => `https://${d}/*`
      );
      const matchingTabs = await chrome.tabs.query({ url: patterns });
      if (matchingTabs.length > 0) {
        const currentWindowTabs = await chrome.tabs.query({
          url: patterns,
          currentWindow: true,
        });
        const target = currentWindowTabs[0] || matchingTabs[0];
        await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
        await chrome.tabs.update(target.id, { active: true });
      } else {
        await chrome.tabs.create({ url: provider.url });
      }
      const state = await readState();
      return { ok: true, state };
    }

    case "MANUAL_UNLOCK": {
      return serialize(async () => {
        const state = await reconcileExpiredRecoveryTimers(await readState());
        if (state.activeChallenge?.kind === CHALLENGE_KINDS.BREAK) {
          const nextState = verifyBreakAndStartState(state, message.receipt);
          await writeState(nextState);
          await syncInfrastructure(nextState);
          return {
            ok: true,
            state: nextState,
            outcome: "break",
            breakInfo: nextState.breaks?.activeBreak || null,
          };
        }
        const nextState = verifyAndUnlockState(state, message.receipt);
        await recordSessionOutcome(state, SESSION_OUTCOMES.VERIFIED);
        await writeState(nextState);
        await syncInfrastructure(nextState);
        return { ok: true, state: nextState, outcome: "unlocked" };
      });
    }

    case "REQUEST_ALLOW_DOMAIN": {
      return serialize(async () => {
        const state = await readState();
        const nextState = requestAllowDomainState(state, message.domain);
        await writeState(nextState);
        await syncAlarms(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "CANCEL_ALLOW_DOMAIN": {
      return serialize(async () => {
        const state = await readState();
        const nextState = cancelAllowDomainState(state);
        await writeState(nextState);
        await syncAlarms(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "COMPLETE_ALLOW_DOMAIN": {
      return serialize(async () => {
        const state = await readState();
        const nextState = completeAllowDomainState(state);
        await writeState(nextState);
        if (!isOnBreak(nextState)) {
          await applyPolicyRules(getEffectivePolicy(nextState));
        }
        await syncAlarms(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "ADD_BLOCKED_DOMAIN": {
      return serialize(async () => {
        const state = await readState();
        const nextState = addBlockedDomainWhileLockedState(state, message.domain);
        await writeState(nextState);
        await chrome.storage.local
          .set({ [DRAFT_BLOCKLIST_STORAGE_KEY]: [...(nextState.policy?.userDomains || [])] })
          .catch(() => {});
        if (!isOnBreak(nextState)) {
          await applyPolicyRules(getEffectivePolicy(nextState));
          await sweepOpenTabs(
            getEffectivePolicy(nextState),
            nextState.policy.guardExtensionsPage
          );
        }
        return { ok: true, state: nextState };
      });
    }

    case "UNALLOW_DOMAIN": {
      return serialize(async () => {
        const state = await readState();
        const nextState = unallowDomainWhileLockedState(state, message.domain);
        await writeState(nextState);
        if (!isOnBreak(nextState)) {
          await applyPolicyRules(getEffectivePolicy(nextState));
          await sweepOpenTabs(
            getEffectivePolicy(nextState),
            nextState.policy.guardExtensionsPage
          );
        }
        return { ok: true, state: nextState };
      });
    }

    case "GRANT_TEMP_ALLOW": {
      return serialize(async () => {
        const state = await readState();
        const nextState = grantTempAllowState(state, message.domain);
        await writeState(nextState);
        if (!isOnBreak(nextState)) {
          await applyPolicyRules(getEffectivePolicy(nextState));
        }
        await syncAlarms(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "PREPARE_EMERGENCY_UNLOCK": {
      return serialize(async () => {
        const state = await readState();
        const nextState = prepareEmergencyUnlockState(state);
        await writeState(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "REQUEST_EMERGENCY_UNLOCK": {
      return serialize(async () => {
        const state = await readState();
        const nextState = requestEmergencyUnlockState(state, message.phrase);
        await writeState(nextState);
        await syncAlarms(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "CANCEL_EMERGENCY_UNLOCK": {
      return serialize(async () => {
        const state = await readState();
        const nextState = cancelEmergencyUnlockState(state);
        await writeState(nextState);
        await syncAlarms(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "COMPLETE_EMERGENCY_UNLOCK": {
      return serialize(async () => {
        const state = await readState();
        const nextState = completeEmergencyUnlockState(state);
        await recordSessionOutcome(state, SESSION_OUTCOMES.EMERGENCY);
        await writeState(nextState);
        await syncInfrastructure(nextState);
        return { ok: true, state: nextState };
      });
    }

    case "GET_QUIZ_STATE": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        return { ok: true, quizState };
      });
    }

    case "UPDATE_QUIZ_SETTINGS": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const nextQuizState = updateQuizSettingsState(quizState, message.patch || {});
        await writeQuizState(nextQuizState);
        if (!nextQuizState.enabled) {
          await writeGatedTabs({});
        }
        await syncActionIcon(await readState(), nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "SAVE_QUIZ_QUESTION": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const nextQuizState = upsertQuestionState(quizState, message.question);
        await writeQuizState(nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "DELETE_QUIZ_QUESTION": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const nextQuizState = deleteQuestionState(quizState, message.questionId);
        await writeQuizState(nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "TOGGLE_QUIZ_QUESTION": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const nextQuizState = toggleQuestionEnabledState(
          quizState,
          message.questionId,
          message.enabled
        );
        await writeQuizState(nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "IMPORT_QUIZ_QUESTIONS": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const result = importQuestionsState(quizState, message.items, {
          replace: Boolean(message.replace),
        });
        await writeQuizState(result.state);
        return {
          ok: true,
          quizState: result.state,
          importedCount: result.importedCount,
          skippedCount: result.skippedCount,
        };
      });
    }

    case "LOAD_STARTER_QUESTIONS": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const nextQuizState = loadStarterQuestionsState(quizState);
        await writeQuizState(nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "RECORD_QUIZ_ANSWER": {
      return serializeQuiz(async () => {
        const quizState = await readQuizState();
        const nextQuizState = recordQuestionAnswerState(
          quizState,
          message.questionId,
          Boolean(message.correct)
        );
        await writeQuizState(nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "COMPLETE_TAB_QUIZ": {
      return serializeQuiz(async () => {
        const practice = Boolean(message.practice);
        const tabId = sender.tab?.id ?? message.tabId;
        if (!practice && tabId) {
          const gated = await readGatedTabs();
          if (Object.prototype.hasOwnProperty.call(gated, tabId)) {
            delete gated[tabId];
            await writeGatedTabs(gated);
          }
        }
        const quizState = await readQuizState();
        const nextQuizState = completeTabQuizState(quizState, Date.now(), { practice });
        await writeQuizState(nextQuizState);
        return { ok: true, quizState: nextQuizState };
      });
    }

    case "OPEN_QUESTIONS_PAGE": {
      const baseUrl = chrome.runtime.getURL(QUESTIONS_PAGE_PATH);
      const query = message.ai ? "?ai=1" : message.bulk ? "?bulk=1" : "";
      const targetUrl = `${baseUrl}${query}`;
      const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
      if (existingTabs.length > 0) {
        const target = existingTabs[0];
        await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
        if (query && !String(target.url || "").includes(query)) {
          await chrome.tabs.update(target.id, { active: true, url: targetUrl });
        } else {
          await chrome.tabs.update(target.id, { active: true });
        }
      } else {
        await chrome.tabs.create({ url: targetUrl });
      }
      return { ok: true };
    }

    case "OPEN_WELCOME_PAGE": {
      const baseUrl = chrome.runtime.getURL(WELCOME_PAGE_PATH);
      const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
      if (existingTabs.length > 0) {
        const target = existingTabs[0];
        await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
        await chrome.tabs.update(target.id, { active: true });
      } else {
        await chrome.tabs.create({ url: baseUrl });
      }
      return { ok: true };
    }

    case "OPEN_PRACTICE_QUIZ": {
      const url = `${chrome.runtime.getURL(QUIZ_PAGE_PATH)}?practice=1`;
      await chrome.tabs.create({ url });
      return { ok: true };
    }

    default:
      throw new Error(`Unknown message type: ${String(type)}`);
  }
}
