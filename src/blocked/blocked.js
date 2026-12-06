import { getExtensionsSettingsLabel } from "../shared/browser-compat.js";
import {
  CHALLENGE_KINDS,
  CHATBOT_PROVIDERS,
  POLICY_MODES,
  STATUS,
  STORAGE_KEY,
} from "../shared/constants.js";
import { bindLockedActions, updateLockedCountdowns } from "../shared/locked-controls.js";
import { isOnBreak } from "../shared/state.js";
import {
  bindModifierHighlight,
  copyTextToClipboard,
  flashKeyTrigger,
  handleVerifierShortcutKey,
  isMacPlatform,
  isTypingTarget,
  openVerifierTab,
  renderCriteriaChecklist,
  renderDomainChips,
  renderVerifierButtons,
  sendAction,
} from "../shared/ui-helpers.js";

const params = new URLSearchParams(window.location.search);
const reasonParam = params.get("reason");
const blockedUrlParam = params.get("url");

const els = {
  statusDot: document.getElementById("statusDot"),
  statusPill: document.getElementById("statusPill"),
  statusText: document.getElementById("statusText"),
  statusSep: document.getElementById("statusSep"),
  elapsedTimer: document.getElementById("elapsedTimer"),
  breakHeaderTimer: document.getElementById("breakHeaderTimer"),
  errorBanner: document.getElementById("errorBanner"),
  unlockedState: document.getElementById("unlockedState"),
  continueToUrlBtn: document.getElementById("continueToUrlBtn"),
  breakState: document.getElementById("breakState"),
  blockedBreakProgressChip: document.getElementById("blockedBreakProgressChip"),
  breakRemainingTimer: document.getElementById("breakRemainingTimer"),
  breakProgressFill: document.getElementById("breakProgressFill"),
  blockedBreakSummary: document.getElementById("blockedBreakSummary"),
  blockedExtensionsNote: document.getElementById("blockedExtensionsNote"),
  breakContinueToUrlBtn: document.getElementById("breakContinueToUrlBtn"),
  endBreakEarlyBtn: document.getElementById("endBreakEarlyBtn"),
  lockedState: document.getElementById("lockedState"),

  blockReasonBadge: document.getElementById("blockReasonBadge"),
  goalTitle: document.getElementById("goalTitle"),
  blockedUrlText: document.getElementById("blockedUrlText"),
  policyModeText: document.getElementById("policyModeText"),
  criteriaList: document.getElementById("criteriaList"),
  chatbotLinks: document.getElementById("chatbotLinks"),

  verifyCardDesc: document.getElementById("verifyCardDesc"),
  verifyDockTabs: document.getElementById("verifyDockTabs"),
  dockModeGoalBtn: document.getElementById("dockModeGoalBtn"),
  dockModeBreakBtn: document.getElementById("dockModeBreakBtn"),
  breakContextBar: document.getElementById("breakContextBar"),
  breakContextText: document.getElementById("breakContextText"),
  copyPromptBtn: document.getElementById("copyPromptBtn"),
  copyPromptLabel: document.getElementById("copyPromptLabel"),
  verifyKeycap: document.getElementById("verifyKeycap"),
  manualReceiptInput: document.getElementById("manualReceiptInput"),
  manualVerifyBtn: document.getElementById("manualVerifyBtn"),

  domainsHeading: document.getElementById("domainsHeading"),
  domainsChips: document.getElementById("domainsChips"),
  verifiersWrapper: document.getElementById("verifiersWrapper"),
  verifiersChips: document.getElementById("verifiersChips"),
  blockDomainSection: document.getElementById("blockDomainSection"),
  blockDomainInput: document.getElementById("blockDomainInput"),
  addBlockDomainBtn: document.getElementById("addBlockDomainBtn"),
  allowDomainSection: document.getElementById("allowDomainSection"),
  tempAllowInput: document.getElementById("tempAllowInput"),
  grantTempAllowBtn: document.getElementById("grantTempAllowBtn"),
  tempAllowStatus: document.getElementById("tempAllowStatus"),
  allowDomainIdle: document.getElementById("allowDomainIdle"),
  allowDomainInput: document.getElementById("allowDomainInput"),
  requestAllowBtn: document.getElementById("requestAllowBtn"),
  allowDomainPending: document.getElementById("allowDomainPending"),
  allowDomainStatusText: document.getElementById("allowDomainStatusText"),
  completeAllowBtn: document.getElementById("completeAllowBtn"),
  cancelAllowBtn: document.getElementById("cancelAllowBtn"),

  emergencyIdle: document.getElementById("emergencyIdle"),
  requestEmergencyBtn: document.getElementById("requestEmergencyBtn"),
  emergencyHoldStage: document.getElementById("emergencyHoldStage"),
  holdEmergencyBtn: document.getElementById("holdEmergencyBtn"),
  holdRingCircle: document.getElementById("holdRingCircle"),
  holdEmergencyLabel: document.getElementById("holdEmergencyLabel"),
  cancelEmergencyHoldBtn: document.getElementById("cancelEmergencyHoldBtn"),
  emergencyPhraseStage: document.getElementById("emergencyPhraseStage"),
  emergencyPhraseText: document.getElementById("emergencyPhraseText"),
  emergencyPhraseInput: document.getElementById("emergencyPhraseInput"),
  submitEmergencyPhraseBtn: document.getElementById("submitEmergencyPhraseBtn"),
  cancelEmergencyPhraseBtn: document.getElementById("cancelEmergencyPhraseBtn"),
  emergencyPending: document.getElementById("emergencyPending"),
  emergencyStatusText: document.getElementById("emergencyStatusText"),
  completeEmergencyBtn: document.getElementById("completeEmergencyBtn"),
  cancelEmergencyBtn: document.getElementById("cancelEmergencyBtn"),
};

let currentState = null;
let tickerId = null;
let dockMode = "goal";
let userChoseDockMode = false;
let lastExpiredBreakId = null;

function handleBreakExpired(activeBreak) {
  if (!activeBreak?.id || lastExpiredBreakId === activeBreak.id) return;
  lastExpiredBreakId = activeBreak.id;
  sendAction("GET_STATE")
    .then((nextState) => render(nextState))
    .catch(() => {});
}

function applyDockModeUI(state) {
  const breaksEnabled = state?.settings?.breaksEnabled !== false;
  els.verifyDockTabs.classList.toggle("hidden", !breaksEnabled);
  if (!breaksEnabled) {
    dockMode = "goal";
  }

  const isBreak = dockMode === "break";
  els.dockModeGoalBtn.classList.toggle("active", !isBreak);
  els.dockModeGoalBtn.setAttribute("aria-selected", String(!isBreak));
  els.dockModeBreakBtn.classList.toggle("active", isBreak);
  els.dockModeBreakBtn.setAttribute("aria-selected", String(isBreak));
  els.breakContextBar.classList.toggle("hidden", !isBreak || !breaksEnabled);

  if (els.verifyCardDesc) {
    els.verifyCardDesc.textContent = isBreak
      ? "Copy the break prompt into your AI conversation. UntilDone grants a timed break once your progress is verified."
      : "Copy the audit prompt into your AI conversation. UntilDone unlocks automatically once your work is verified.";
  }
  if (!els.copyPromptBtn.classList.contains("is-copied")) {
    els.copyPromptLabel.textContent = isBreak
      ? "Copy Break Prompt"
      : "Copy Verification Prompt";
  }
  els.manualReceiptInput.placeholder = isBreak
    ? "BREAK_GRANTED:s_...:b_...:10m:CODE-123"
    : "GOAL_DONE:s_...:c_...:CODE-123";
}

function setDockMode(mode) {
  if (mode === "break" && currentState?.settings?.breaksEnabled === false) return;
  const nextMode = mode === "break" ? "break" : "goal";
  if (nextMode !== dockMode && els.copyPromptBtn.classList.contains("is-copied")) {
    els.copyPromptBtn.classList.remove("is-copied");
    if (els.verifyKeycap?.dataset.defaultKeycap) {
      els.verifyKeycap.textContent = els.verifyKeycap.dataset.defaultKeycap;
    }
  }
  dockMode = nextMode;
  userChoseDockMode = true;
  applyDockModeUI(currentState);
  if (currentState) {
    updateLockedCountdowns(currentState, els);
  }
}

function getSafeReturnUrl() {
  if (!blockedUrlParam) return null;
  try {
    const parsed = new URL(blockedUrlParam);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function showError(msg) {
  els.errorBanner.textContent = msg;
  els.errorBanner.classList.remove("hidden");
}

function showInfo() {
  // Handled in-place without layout-shifting banners.
}

function clearBanners() {
  els.errorBanner.classList.add("hidden");
}

function render(state) {
  currentState = state;
  const isLocked = state.status === STATUS.LOCKED;
  const onBreak = isOnBreak(state);

  if (!isLocked) {
    dockMode = "goal";
    userChoseDockMode = false;
    lastExpiredBreakId = null;
  }

  els.statusDot.classList.toggle("unlocked", !isLocked);
  els.statusDot.classList.toggle("on-break", onBreak);
  els.statusPill.classList.toggle("unlocked", !isLocked);
  els.statusPill.classList.toggle("on-break", onBreak);
  els.statusText.textContent = !isLocked ? "Unlocked" : onBreak ? "On Break" : "Locked";
  els.statusSep.classList.toggle("hidden", !isLocked);
  els.elapsedTimer.classList.toggle("hidden", !isLocked || onBreak);
  els.breakHeaderTimer.classList.toggle("hidden", !onBreak);

  els.lockedState.classList.toggle("hidden", !isLocked || onBreak);
  els.breakState.classList.toggle("hidden", !onBreak);
  els.unlockedState.classList.toggle("hidden", isLocked);

  if (tickerId) {
    clearInterval(tickerId);
    tickerId = null;
  }

  if (!isLocked) {
    const safeUrl = getSafeReturnUrl();
    if (safeUrl) {
      els.continueToUrlBtn.classList.remove("hidden");
      els.continueToUrlBtn.onclick = () => {
        window.location.href = safeUrl;
      };
    } else {
      els.continueToUrlBtn.classList.add("hidden");
    }
    return;
  }

  if (onBreak) {
    const activeBreak = state.breaks?.activeBreak;
    const mins = Math.max(1, Math.round((activeBreak?.durationSec || 0) / 60));
    els.blockedBreakSummary.textContent = `${mins}-minute earned break for "${state.goal?.title || "your goal"}". Sites will re-lock automatically when the timer ends.`;

    if (typeof activeBreak?.progressPct === "number") {
      els.blockedBreakProgressChip.textContent = `~${activeBreak.progressPct}% progress`;
      els.blockedBreakProgressChip.classList.remove("hidden");
    } else {
      els.blockedBreakProgressChip.classList.add("hidden");
    }

    const isExtensionsBlocked = reasonParam === "extensions_locked";
    if (els.blockedExtensionsNote) {
      els.blockedExtensionsNote.textContent = `${getExtensionsSettingsLabel()} remains protected during breaks.`;
    }
    els.blockedExtensionsNote.classList.toggle("hidden", !isExtensionsBlocked);

    const safeUrl = getSafeReturnUrl();
    if (safeUrl && !isExtensionsBlocked) {
      els.breakContinueToUrlBtn.classList.remove("hidden");
      els.breakContinueToUrlBtn.onclick = () => {
        window.location.href = safeUrl;
      };
    } else {
      els.breakContinueToUrlBtn.classList.add("hidden");
    }

    const tickBreak = () =>
      updateLockedCountdowns(currentState, els, { onBreakExpired: handleBreakExpired });
    tickBreak();
    tickerId = setInterval(tickBreak, 1000);
    return;
  }

  if (
    !userChoseDockMode &&
    state.activeChallenge?.kind === CHALLENGE_KINDS.BREAK &&
    state.settings?.breaksEnabled !== false
  ) {
    dockMode = "break";
  }
  applyDockModeUI(state);

  const isAllowlist = state.policy?.mode === POLICY_MODES.ALLOWLIST;

  if (reasonParam === "extensions_locked") {
    els.blockReasonBadge.textContent = `${getExtensionsSettingsLabel()} protected while locked`;
  } else if (isAllowlist) {
    els.blockReasonBadge.textContent = "Not on allowlist";
  } else {
    els.blockReasonBadge.textContent = "Blocked by focus policy";
  }

  const safeUrl = getSafeReturnUrl();
  if (safeUrl) {
    els.blockedUrlText.textContent = safeUrl;
    els.blockedUrlText.classList.remove("hidden");
  } else {
    els.blockedUrlText.classList.add("hidden");
  }

  els.goalTitle.textContent = state.goal?.title || "Stay on track";
  els.policyModeText.textContent = isAllowlist ? "Allowlist" : "Blocklist";

  renderCriteriaChecklist(
    els.criteriaList,
    state.goal?.criteria || [],
    state.sessionId
  );

  const enabledSet = new Set(state.policy?.enabledChatbots || []);
  const enabledProviders = CHATBOT_PROVIDERS.filter((provider) =>
    enabledSet.has(provider.id)
  );
  renderVerifierButtons(els.chatbotLinks, enabledProviders, async (provider, btn) => {
    btn.disabled = true;
    try {
      const actionType =
        dockMode === "break" ? "ISSUE_BREAK_CHALLENGE" : "ISSUE_CHALLENGE";
      const nextState = await sendAction(actionType);
      render(nextState);
      const prompt = nextState.activeChallenge?.expectedPrompt || "";
      if (prompt) {
        await copyTextToClipboard(prompt);
      }
      await openVerifierTab(provider, prompt);
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  els.domainsHeading.textContent = isAllowlist ? "Allowed domains" : "Blocked domains";
  const userDomains = state.policy?.userDomains || [];
  renderDomainChips(
    els.domainsChips,
    userDomains,
    isAllowlist
      ? {
          removeLabel: "Un-allow",
          onRemove: async (domain) => {
            clearBanners();
            try {
              const nextState = await sendAction("UNALLOW_DOMAIN", { domain });
              render(nextState);
              showInfo(`Removed ${domain} from allowlist.`);
            } catch (err) {
              showError(err.message);
            }
          },
        }
      : {}
  );

  if (isAllowlist) {
    els.verifiersWrapper.classList.remove("hidden");
    renderDomainChips(
      els.verifiersChips,
      state.policy?.autoIncludedDomains || [],
      true
    );
    els.blockDomainSection.classList.add("hidden");
    els.allowDomainSection.classList.remove("hidden");
  } else {
    els.verifiersWrapper.classList.add("hidden");
    els.blockDomainSection.classList.remove("hidden");
    els.allowDomainSection.classList.add("hidden");
  }

  const tick = () => updateLockedCountdowns(currentState, els, { onBreakExpired: handleBreakExpired });
  tick();
  tickerId = setInterval(tick, 1000);
}

els.dockModeGoalBtn.addEventListener("click", () => setDockMode("goal"));
els.dockModeBreakBtn.addEventListener("click", () => setDockMode("break"));

bindModifierHighlight();
if (els.verifyKeycap) {
  els.verifyKeycap.textContent = isMacPlatform() ? "⌘↵" : "Ctrl↵";
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    if (!els.breakState.classList.contains("hidden")) {
      e.preventDefault();
      flashKeyTrigger(els.endBreakEarlyBtn);
      els.endBreakEarlyBtn.click();
      return;
    }
    if (!els.lockedState.classList.contains("hidden")) {
      e.preventDefault();
      flashKeyTrigger(els.copyPromptBtn);
      els.copyPromptBtn.click();
      return;
    }
  }

  if (handleVerifierShortcutKey(e, els.chatbotLinks)) {
    return;
  }

  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const activeVerifier = e.target?.closest?.(".verifier-grid-btn");
    if (activeVerifier) {
      const buttons = [...els.chatbotLinks.querySelectorAll(".verifier-grid-btn")];
      const idx = buttons.indexOf(activeVerifier);
      if (idx !== -1 && buttons.length > 1) {
        e.preventDefault();
        const nextIdx =
          e.key === "ArrowRight"
            ? (idx + 1) % buttons.length
            : (idx - 1 + buttons.length) % buttons.length;
        buttons[nextIdx].focus();
      }
    }
    return;
  }

  if (
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !isTypingTarget(e.target) &&
    !els.lockedState.classList.contains("hidden") &&
    e.key.toLowerCase() === "t" &&
    currentState?.settings?.breaksEnabled !== false
  ) {
    e.preventDefault();
    const next = dockMode === "break" ? "goal" : "break";
    setDockMode(next);
    flashKeyTrigger(next === "break" ? els.dockModeBreakBtn : els.dockModeGoalBtn);
  }
});

bindLockedActions(els, {
  render,
  showInfo,
  showError,
  clearBanners,
  getDockMode: () => dockMode,
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[STORAGE_KEY]?.newValue) {
    render(changes[STORAGE_KEY].newValue);
  }
});

const shouldCountBlock =
  Boolean(blockedUrlParam || reasonParam) && !sessionStorage.getItem("untildone_counted_block");

const initialAction = shouldCountBlock ? "RECORD_BLOCKED_ATTEMPT" : "GET_STATE";
if (shouldCountBlock) {
  sessionStorage.setItem("untildone_counted_block", "1");
}

sendAction(initialAction)
  .then((state) => render(state))
  .catch((err) => showError(err.message));
