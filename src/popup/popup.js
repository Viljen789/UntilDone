import { getExtensionsSettingsLabel } from "../shared/browser-compat.js";
import {
  AUTO_SEND_STORAGE_KEY,
  CHALLENGE_KINDS,
  CHATBOT_PROVIDERS,
  DEFAULT_BLOCKLIST_DOMAINS,
  DEFAULT_ENABLED_CHATBOTS,
  DEFAULT_SETTINGS,
  DRAFT_BLOCKLIST_STORAGE_KEY,
  HISTORY_STORAGE_KEY,
  MAX_BREAK_MIN_LIMIT,
  PENDING_QUICK_BLOCKS_KEY,
  POLICY_MODES,
  QUESTION_TYPES,
  QUESTIONS_PAGE_PATH,
  QUIZ_LIMITS,
  QUIZ_PAGE_PATH,
  QUIZ_STORAGE_KEY,
  STATUS,
  STORAGE_KEY,
  VERIFIER_DEBUG_KEY,
  WELCOME_PAGE_PATH,
} from "../shared/constants.js";
import {
  findMatchingDomain,
  getChatbotDomains,
  hasDomainOverlap,
  normalizeDomain,
  parseDomainList,
} from "../shared/domain-utils.js";
import { computeWeeklyDeepWorkMs, SESSION_OUTCOMES } from "../shared/history.js";
import { bindLockedActions, updateLockedCountdowns } from "../shared/locked-controls.js";
import {
  createDefaultQuizState,
  getAllQuestionTags,
  getEligibleQuestions,
  isQuizGraceActive,
  parseTags,
} from "../shared/quiz-state.js";
import { getActiveWorkMs, isOnBreak } from "../shared/state.js";
import {
  bindModifierHighlight,
  clearElement,
  copyTextToClipboard,
  createProviderIcon,
  flashKeyTrigger,
  formatCompactDuration,
  formatDuration,
  formatShortDate,
  handleVerifierShortcutKey,
  isMacPlatform,
  isStaleWorkerError,
  isTypingTarget,
  openVerifierTab,
  renderCriteriaChecklist,
  renderDomainChips,
  renderVerifierButtons,
  sendAction,
} from "../shared/ui-helpers.js";

const DRAFT_STORAGE_KEYS = {
  goalTitle: "untildone_draft_goal",
  criteria: "untildone_draft_criteria",
  blocklist: "untildone_draft_blocklist_list",
  allowlist: "untildone_draft_allowlist_list",
  prefs: "untildone_draft_prefs",
};

const els = {
  mainHeaderLeft: document.getElementById("mainHeaderLeft"),
  headerLed: document.getElementById("headerLed"),
  subviewBackBtn: document.getElementById("subviewBackBtn"),
  subviewBackTitle: document.getElementById("subviewBackTitle"),
  unlockedHeaderActions: document.getElementById("unlockedHeaderActions"),
  openHelpBtn: document.getElementById("openHelpBtn"),
  openHistoryBtn: document.getElementById("openHistoryBtn"),
  openSettingsBtn: document.getElementById("openSettingsBtn"),
  lockedStatusPill: document.getElementById("lockedStatusPill"),
  breakStatusPill: document.getElementById("breakStatusPill"),
  breakHeaderTimer: document.getElementById("breakHeaderTimer"),
  modeSwitcher: document.getElementById("modeSwitcher"),
  modeFocusBtn: document.getElementById("modeFocusBtn"),
  modeQuizBtn: document.getElementById("modeQuizBtn"),
  focusModeDot: document.getElementById("focusModeDot"),
  quizModeDot: document.getElementById("quizModeDot"),
  errorBanner: document.getElementById("errorBanner"),
  hostPermissionBanner: document.getElementById("hostPermissionBanner"),
  grantHostPermBtn: document.getElementById("grantHostPermBtn"),
  guardExtensionsUrlCode: document.getElementById("guardExtensionsUrlCode"),

  setupView: document.getElementById("setupView"),
  unlockedConfirmView: document.getElementById("unlockedConfirmView"),
  settingsView: document.getElementById("settingsView"),
  historyView: document.getElementById("historyView"),
  lockedView: document.getElementById("lockedView"),
  onBreakView: document.getElementById("onBreakView"),
  lockedRulesView: document.getElementById("lockedRulesView"),
  quizModeView: document.getElementById("quizModeView"),

  quizEnabledCheckbox: document.getElementById("quizEnabledCheckbox"),
  quizStatusSub: document.getElementById("quizStatusSub"),
  quizCountInput: document.getElementById("quizCountInput"),
  quizGraceInput: document.getElementById("quizGraceInput"),
  quizTagFilterRow: document.getElementById("quizTagFilterRow"),
  quizTagChips: document.getElementById("quizTagChips"),
  openQuestionsBankBtn: document.getElementById("openQuestionsBankBtn"),
  quizDeckCountBadge: document.getElementById("quizDeckCountBadge"),
  quickAddToggleBtn: document.getElementById("quickAddToggleBtn"),
  openBulkQuestionsBtn: document.getElementById("openBulkQuestionsBtn"),
  openPracticeQuizBtn: document.getElementById("openPracticeQuizBtn"),
  quickAddDrawer: document.getElementById("quickAddDrawer"),
  quickAddTypeSelect: document.getElementById("quickAddTypeSelect"),
  quickAddTagsInput: document.getElementById("quickAddTagsInput"),
  quickAddPromptInput: document.getElementById("quickAddPromptInput"),
  quickAddAnswerInput: document.getElementById("quickAddAnswerInput"),
  quickAddCancelBtn: document.getElementById("quickAddCancelBtn"),
  quickAddSaveBtn: document.getElementById("quickAddSaveBtn"),
  quizStatsBar: document.getElementById("quizStatsBar"),

  confirmGoalTitle: document.getElementById("confirmGoalTitle"),
  confirmDurationStat: document.getElementById("confirmDurationStat"),
  confirmBreaksRow: document.getElementById("confirmBreaksRow"),
  confirmBreaksStat: document.getElementById("confirmBreaksStat"),
  confirmNewSessionBtn: document.getElementById("confirmNewSessionBtn"),
  confirmNewKeycap: document.getElementById("confirmNewKeycap"),
  confirmHistoryBtn: document.getElementById("confirmHistoryBtn"),

  weeklyDeepWorkStat: document.getElementById("weeklyDeepWorkStat"),
  historyList: document.getElementById("historyList"),

  goalTitle: document.getElementById("goalTitle"),
  criteriaEditList: document.getElementById("criteriaEditList"),
  criterionAddInput: document.getElementById("criterionAddInput"),

  modeBlocklistBtn: document.getElementById("modeBlocklistBtn"),
  modeAllowlistBtn: document.getElementById("modeAllowlistBtn"),
  blockCountLabel: document.getElementById("blockCountLabel"),
  allowCountLabel: document.getElementById("allowCountLabel"),
  domainTagBox: document.getElementById("domainTagBox"),
  domainPills: document.getElementById("domainPills"),
  domainTagInput: document.getElementById("domainTagInput"),
  quickBlockCurrentBtn: document.getElementById("quickBlockCurrentBtn"),
  quickBlockPrefix: document.getElementById("quickBlockPrefix"),
  quickBlockDomain: document.getElementById("quickBlockDomain"),
  quickBlockKbd: document.getElementById("quickBlockKbd"),
  ruleCaption: document.getElementById("ruleCaption"),
  chatbotsContainer: document.getElementById("chatbotsContainer"),
  lockBtn: document.getElementById("lockBtn"),
  lockBtnLabel: document.getElementById("lockBtnLabel"),
  lockKeycap: document.getElementById("lockKeycap"),

  guardExtensionsCheckbox: document.getElementById("guardExtensionsCheckbox"),
  autoSendCheckbox: document.getElementById("autoSendCheckbox"),
  breaksEnabledCheckbox: document.getElementById("breaksEnabledCheckbox"),
  maxBreakRow: document.getElementById("maxBreakRow"),
  maxBreakMin: document.getElementById("maxBreakMin"),
  auditFeedbackBox: document.getElementById("auditFeedbackBox"),
  auditFeedbackLabel: document.getElementById("auditFeedbackLabel"),
  auditFeedbackList: document.getElementById("auditFeedbackList"),
  auditFeedbackNext: document.getElementById("auditFeedbackNext"),
  auditFeedbackTime: document.getElementById("auditFeedbackTime"),
  allowCooldownMin: document.getElementById("allowCooldownMin"),
  emergencyCooldownMin: document.getElementById("emergencyCooldownMin"),

  elapsedTimer: document.getElementById("elapsedTimer"),
  lockedGoalTitle: document.getElementById("lockedGoalTitle"),
  lockedCriteriaList: document.getElementById("lockedCriteriaList"),
  openLockedRulesBtn: document.getElementById("openLockedRulesBtn"),
  lockedQuickBlockBtn: document.getElementById("lockedQuickBlockBtn"),
  lockedQuickBlockAction: document.getElementById("lockedQuickBlockAction"),
  lockedQuickBlockDomain: document.getElementById("lockedQuickBlockDomain"),
  editLockedGoalBtn: document.getElementById("editLockedGoalBtn"),
  editGoalForm: document.getElementById("editGoalForm"),
  editGoalInput: document.getElementById("editGoalInput"),
  editCriteriaInput: document.getElementById("editCriteriaInput"),
  saveGoalEditBtn: document.getElementById("saveGoalEditBtn"),
  cancelGoalEditBtn: document.getElementById("cancelGoalEditBtn"),
  lockedPolicySummary: document.getElementById("lockedPolicySummary"),
  lockedBlockedCounter: document.getElementById("lockedBlockedCounter"),
  lockedPolicyModeLabel: document.getElementById("lockedPolicyModeLabel"),
  lockedDomainsChips: document.getElementById("lockedDomainsChips"),
  lockedChatbotsWrapper: document.getElementById("lockedChatbotsWrapper"),
  lockedChatbotsChips: document.getElementById("lockedChatbotsChips"),
  verifyDockTabs: document.getElementById("verifyDockTabs"),
  dockModeGoalBtn: document.getElementById("dockModeGoalBtn"),
  dockModeBreakBtn: document.getElementById("dockModeBreakBtn"),
  breakContextBar: document.getElementById("breakContextBar"),
  breakContextText: document.getElementById("breakContextText"),
  copyPromptBtn: document.getElementById("copyPromptBtn"),
  copyPromptLabel: document.getElementById("copyPromptLabel"),
  verifyKeycap: document.getElementById("verifyKeycap"),
  chatbotQuickLinks: document.getElementById("chatbotQuickLinks"),
  manualReceiptInput: document.getElementById("manualReceiptInput"),
  manualVerifyBtn: document.getElementById("manualVerifyBtn"),
  receiptFocusKbd: document.getElementById("receiptFocusKbd"),
  lockedVerifierStatus: document.getElementById("lockedVerifierStatus"),

  breakProgressChip: document.getElementById("breakProgressChip"),
  breakRemainingTimer: document.getElementById("breakRemainingTimer"),
  breakProgressFill: document.getElementById("breakProgressFill"),
  breakEarnedSummary: document.getElementById("breakEarnedSummary"),
  breakCreditedList: document.getElementById("breakCreditedList"),
  breakGoalTitle: document.getElementById("breakGoalTitle"),
  breakFocusBanked: document.getElementById("breakFocusBanked"),
  endBreakEarlyBtn: document.getElementById("endBreakEarlyBtn"),
  endBreakKeycap: document.getElementById("endBreakKeycap"),
  openBreakRulesBtn: document.getElementById("openBreakRulesBtn"),
  breakPolicySummary: document.getElementById("breakPolicySummary"),

  blockDomainSection: document.getElementById("blockDomainSection"),
  rulesQuickBlockBtn: document.getElementById("rulesQuickBlockBtn"),
  rulesQuickBlockLabel: document.getElementById("rulesQuickBlockLabel"),
  blockDomainInput: document.getElementById("blockDomainInput"),
  addBlockDomainBtn: document.getElementById("addBlockDomainBtn"),
  allowDomainSection: document.getElementById("allowDomainSection"),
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
let currentQuizState = createDefaultQuizState();
const ACK_VERIFIED_AT_KEY = "untildone_ack_verified_at";
const POPUP_MODE_KEY = "untildone_popup_mode";

let appMode = localStorage.getItem(POPUP_MODE_KEY) === "quiz" ? "quiz" : "focus"; // "focus" | "quiz"
let selectedMode = POLICY_MODES.BLOCKLIST;
let setupInitialized = false;
let unlockedSubView = "setup"; // "setup" | "confirm" | "settings" | "history"
let lockedSubView = "main"; // "main" | "rules"
let tickerId = null;
let quizGraceTickerId = null;
let previousRenderedStatus = null;
let confirmedSessionData = null;
let dockMode = "goal"; // "goal" | "break"
let userChoseDockMode = false;
let lastExpiredBreakId = null;

let draftCriteria = [];
let draftDomains = {
  blocklist: [...DEFAULT_BLOCKLIST_DOMAINS],
  allowlist: [],
};
let enabledChatbots = new Set(DEFAULT_ENABLED_CHATBOTS);
let activeTabDomain = null;
let syncedDraftBlocklist = null;
let pendingQuickBlocks = [];

const isMac = isMacPlatform();
let globalBlockShortcut = isMac ? "⌥⇧B" : "Alt+Shift+B";
const shortcutHint = isMac ? "⌘↵" : "Ctrl↵";
els.lockKeycap.textContent = shortcutHint;
els.verifyKeycap.textContent = shortcutHint;
if (els.endBreakKeycap) els.endBreakKeycap.textContent = shortcutHint;
if (els.confirmNewKeycap) els.confirmNewKeycap.textContent = "↵";
const openExtKey = document.getElementById("openExtShortcutKey");
if (openExtKey) openExtKey.textContent = isMac ? "⌘⇧U" : "Alt+U";
const prefsKey = document.getElementById("prefsShortcutKey");
if (prefsKey) prefsKey.textContent = isMac ? "⌘," : "Ctrl+,";
els.openSettingsBtn.title = isMac ? "Preferences (⌘,)" : "Preferences (Ctrl+,)";
bindModifierHighlight();

function showReloadWorkerBanner() {
  clearElement(els.errorBanner);
  const row = document.createElement("div");
  row.className = "banner-reload-row";

  const text = document.createElement("span");
  text.textContent =
    "Background worker is out of date — reload the extension to activate new features.";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "banner-reload-btn";
  btn.textContent = "Reload extension";
  btn.addEventListener("click", () => {
    chrome.runtime.reload();
  });

  row.appendChild(text);
  row.appendChild(btn);
  els.errorBanner.appendChild(row);
  els.errorBanner.classList.remove("hidden");
}

function showError(msg) {
  if (isStaleWorkerError(msg)) {
    showReloadWorkerBanner();
    return;
  }
  els.errorBanner.textContent = msg;
  els.errorBanner.classList.remove("hidden");
}

function showInfo() {
  // Status updates happen in-place without layout-shifting alert banners.
}

function clearBanners() {
  els.errorBanner.classList.add("hidden");
}

function loadJsonDraft(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function syncBreakSettingRow() {
  const enabled = els.breaksEnabledCheckbox.checked;
  els.maxBreakRow.classList.toggle("is-disabled", !enabled);
  els.maxBreakMin.disabled = !enabled;
}

function saveDrafts() {
  localStorage.setItem(DRAFT_STORAGE_KEYS.goalTitle, els.goalTitle.value);
  localStorage.setItem(DRAFT_STORAGE_KEYS.criteria, JSON.stringify(draftCriteria));
  localStorage.setItem(DRAFT_STORAGE_KEYS.blocklist, JSON.stringify(draftDomains.blocklist));
  localStorage.setItem(DRAFT_STORAGE_KEYS.allowlist, JSON.stringify(draftDomains.allowlist));
  localStorage.setItem(
    DRAFT_STORAGE_KEYS.prefs,
    JSON.stringify({
      enabledChatbots: [...enabledChatbots],
      guardExtensionsPage: els.guardExtensionsCheckbox.checked,
      allowCooldownMin: Number(els.allowCooldownMin.value) || 3,
      emergencyCooldownMin: Number(els.emergencyCooldownMin.value) || 10,
      breaksEnabled: els.breaksEnabledCheckbox.checked,
      maxBreakMin: Number(els.maxBreakMin.value) || DEFAULT_SETTINGS.maxBreakMin,
    })
  );
  chrome.storage?.local
    ?.set({ [DRAFT_BLOCKLIST_STORAGE_KEY]: [...draftDomains.blocklist] })
    .catch(() => {});
}

async function refreshActiveTabDomain() {
  try {
    if (!chrome.tabs?.query) {
      activeTabDomain = null;
      return null;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabDomain = tab?.url ? normalizeDomain(tab.url) : null;
  } catch {
    activeTabDomain = null;
  }
  return activeTabDomain;
}

async function readDraftSyncState() {
  try {
    if (chrome.commands?.getAll) {
      const commands = await chrome.commands.getAll();
      const quickBlockCmd = commands.find((cmd) => cmd.name === "block-current-site");
      if (quickBlockCmd?.shortcut) {
        globalBlockShortcut = quickBlockCmd.shortcut;
      }
    }
  } catch {
    // Ignore command metadata failures
  }
  try {
    if (!chrome.storage?.local) return;
    const stored = await chrome.storage.local.get([
      DRAFT_BLOCKLIST_STORAGE_KEY,
      PENDING_QUICK_BLOCKS_KEY,
    ]);
    syncedDraftBlocklist = Array.isArray(stored[DRAFT_BLOCKLIST_STORAGE_KEY])
      ? stored[DRAFT_BLOCKLIST_STORAGE_KEY]
      : null;
    pendingQuickBlocks = Array.isArray(stored[PENDING_QUICK_BLOCKS_KEY])
      ? stored[PENDING_QUICK_BLOCKS_KEY]
      : [];
  } catch {
    // Ignore storage read failures
  }
}

function consumePendingQuickBlocks() {
  if (!pendingQuickBlocks.length) return false;
  let changed = false;
  for (const rawDomain of pendingQuickBlocks) {
    const normalized = normalizeDomain(rawDomain);
    if (!normalized) continue;
    if (!findMatchingDomain(normalized, draftDomains.blocklist)) {
      draftDomains.blocklist.push(normalized);
      changed = true;
    }
  }
  pendingQuickBlocks = [];
  chrome.storage?.local?.remove(PENDING_QUICK_BLOCKS_KEY).catch(() => {});
  if (changed) {
    saveDrafts();
  }
  return changed;
}

function getLockedQuickBlockAction(state) {
  if (!state || state.status !== STATUS.LOCKED || !activeTabDomain) return null;
  if (hasDomainOverlap(activeTabDomain, state.policy?.autoIncludedDomains || [])) {
    return null;
  }
  if (state.policy?.mode === POLICY_MODES.ALLOWLIST) {
    const temp = state.recovery?.tempAllow;
    const activeTemp =
      temp?.domain && typeof temp.expiresAt === "number" && temp.expiresAt > Date.now()
        ? [temp.domain]
        : [];
    const matched = findMatchingDomain(activeTabDomain, [
      ...(state.policy?.userDomains || []),
      ...activeTemp,
    ]);
    return matched ? { type: "UNALLOW_DOMAIN", domain: matched, label: "Un-allow" } : null;
  }
  const matched = findMatchingDomain(activeTabDomain, state.policy?.userDomains || []);
  return matched ? null : { type: "ADD_BLOCKED_DOMAIN", domain: activeTabDomain, label: "Block" };
}

function renderQuickBlockControls(state) {
  const isLocked = state?.status === STATUS.LOCKED;
  if (isLocked) {
    els.quickBlockCurrentBtn?.classList.add("hidden");
    const action = getLockedQuickBlockAction(state);
    if (action) {
      els.lockedQuickBlockAction.textContent = action.label;
      els.lockedQuickBlockDomain.textContent = action.domain;
      els.lockedQuickBlockBtn.title = `${action.label} ${action.domain} (B · global ${globalBlockShortcut})`;
      els.lockedQuickBlockBtn.classList.remove("hidden");
    } else {
      els.lockedQuickBlockBtn.classList.add("hidden");
    }

    if (action?.type === "ADD_BLOCKED_DOMAIN") {
      els.rulesQuickBlockLabel.textContent = `+ ${action.domain}`;
      els.rulesQuickBlockBtn.title = `Block ${action.domain} now (B)`;
      els.rulesQuickBlockBtn.classList.remove("hidden");
    } else {
      els.rulesQuickBlockBtn.classList.add("hidden");
    }
    return;
  }

  els.lockedQuickBlockBtn?.classList.add("hidden");
  els.rulesQuickBlockBtn?.classList.add("hidden");

  if (selectedMode !== POLICY_MODES.BLOCKLIST || !activeTabDomain) {
    els.quickBlockCurrentBtn.classList.add("hidden");
    return;
  }

  const verifierDomains = getChatbotDomains([...enabledChatbots]);
  if (hasDomainOverlap(activeTabDomain, verifierDomains)) {
    els.quickBlockCurrentBtn.classList.add("hidden");
    return;
  }

  const matched = findMatchingDomain(activeTabDomain, draftDomains.blocklist);
  els.quickBlockCurrentBtn.classList.remove("hidden");
  els.quickBlockDomain.textContent = activeTabDomain;
  if (matched) {
    els.quickBlockCurrentBtn.classList.add("is-added");
    els.quickBlockCurrentBtn.disabled = true;
    els.quickBlockPrefix.textContent = "✓";
    els.quickBlockKbd.classList.add("hidden");
    els.quickBlockCurrentBtn.title =
      matched === activeTabDomain
        ? `${activeTabDomain} is in your blocklist`
        : `${activeTabDomain} is blocked via ${matched}`;
  } else {
    els.quickBlockCurrentBtn.classList.remove("is-added");
    els.quickBlockCurrentBtn.disabled = false;
    els.quickBlockPrefix.textContent = "+";
    els.quickBlockKbd.classList.remove("hidden");
    els.quickBlockCurrentBtn.title = `Add ${activeTabDomain} to blocklist (B · global ${globalBlockShortcut})`;
  }
}

function renderCriteriaEditList() {
  clearElement(els.criteriaEditList);
  draftCriteria.forEach((text, index) => {
    const row = document.createElement("div");
    row.className = "criterion-item";

    const check = document.createElement("span");
    check.className = "sq-check";

    const span = document.createElement("span");
    span.className = "criterion-text";
    span.textContent = text;

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "criterion-remove";
    removeBtn.setAttribute("aria-label", `Remove criterion: ${text}`);
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", () => {
      draftCriteria.splice(index, 1);
      saveDrafts();
      renderCriteriaEditList();
    });

    row.appendChild(check);
    row.appendChild(span);
    row.appendChild(removeBtn);
    els.criteriaEditList.appendChild(row);
  });
}

function commitCriterionInput() {
  const value = els.criterionAddInput.value.trim();
  if (!value) return false;
  draftCriteria.push(value);
  els.criterionAddInput.value = "";
  saveDrafts();
  renderCriteriaEditList();
  return true;
}

function renderDomainPills() {
  const list = draftDomains[selectedMode];
  clearElement(els.domainPills);

  list.forEach((domain, index) => {
    const pill = document.createElement("span");
    pill.className = "domain-pill";

    const label = document.createElement("span");
    label.textContent = domain;

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "domain-remove";
    removeBtn.setAttribute("aria-label", `Remove ${domain}`);
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      draftDomains[selectedMode].splice(index, 1);
      saveDrafts();
      renderDomainPills();
      updateRuleSummary();
      renderQuickBlockControls(currentState);
    });

    pill.appendChild(label);
    pill.appendChild(removeBtn);
    els.domainPills.appendChild(pill);
  });
}

function commitDomainInput(rawValue) {
  const text = (rawValue ?? els.domainTagInput.value).trim();
  if (!text) return { ok: true };

  const { valid, invalid } = parseDomainList(text);
  if (valid.length > 0) {
    const existing = new Set(draftDomains[selectedMode]);
    for (const d of valid) {
      if (!existing.has(d)) {
        existing.add(d);
        draftDomains[selectedMode].push(d);
      }
    }
    saveDrafts();
    renderDomainPills();
    updateRuleSummary();
    renderQuickBlockControls(currentState);
  }

  if (invalid.length > 0) {
    els.ruleCaption.textContent = `Invalid domain: ${invalid.join(", ")}`;
    els.ruleCaption.classList.add("warn");
    els.ruleCaption.classList.remove("hidden");
    return { ok: false, invalid };
  }

  els.domainTagInput.value = "";
  return { ok: true };
}

function renderProviderChips() {
  clearElement(els.chatbotsContainer);

  for (const provider of CHATBOT_PROVIDERS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "provider-chip";
    const isActive = enabledChatbots.has(provider.id);
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));

    const dot = document.createElement("span");
    dot.className = "provider-dot";

    btn.appendChild(dot);
    btn.appendChild(createProviderIcon(provider.id));
    const text = document.createElement("span");
    text.textContent = provider.name;
    btn.appendChild(text);

    btn.addEventListener("click", () => {
      if (enabledChatbots.has(provider.id)) {
        enabledChatbots.delete(provider.id);
      } else {
        enabledChatbots.add(provider.id);
      }
      saveDrafts();
      renderProviderChips();
      updateRuleSummary();
      renderQuickBlockControls(currentState);
    });

    els.chatbotsContainer.appendChild(btn);
  }
}

function updateRuleSummary() {
  const blockCount = draftDomains.blocklist.length;
  const allowCount = draftDomains.allowlist.length;
  els.blockCountLabel.textContent = String(blockCount);
  els.allowCountLabel.textContent = String(allowCount);

  els.ruleCaption.classList.remove("warn");
  if (selectedMode === POLICY_MODES.BLOCKLIST) {
    els.ruleCaption.classList.add("hidden");
    els.lockBtnLabel.textContent =
      blockCount === 1 ? "Lock 1 Site" : `Lock ${blockCount} Sites`;
  } else {
    const total = new Set([
      ...draftDomains.allowlist,
      ...getChatbotDomains([...enabledChatbots]),
    ]).size;
    els.ruleCaption.textContent = "Sign in to SSO before locking.";
    els.ruleCaption.classList.remove("hidden");
    els.lockBtnLabel.textContent = `Start Allowlist Lock (${total})`;
  }
}

function setModeUI(mode) {
  selectedMode = mode;
  els.modeBlocklistBtn.classList.toggle("active", mode === POLICY_MODES.BLOCKLIST);
  els.modeAllowlistBtn.classList.toggle("active", mode === POLICY_MODES.ALLOWLIST);

  els.domainTagInput.placeholder =
    mode === POLICY_MODES.BLOCKLIST ? "+ add domain…" : "+ allow domain…";

  renderDomainPills();
  updateRuleSummary();
  renderQuickBlockControls(currentState);
}

function initSetupForm(state) {
  if (!setupInitialized) {
    const savedGoal = localStorage.getItem(DRAFT_STORAGE_KEYS.goalTitle);
    els.goalTitle.value = savedGoal !== null ? savedGoal : state.goal?.title || "";

    const fallbackCriteria = state.goal?.criteria || [];
    draftCriteria = loadJsonDraft(DRAFT_STORAGE_KEYS.criteria, fallbackCriteria);

    const stateMode = state.policy?.mode || POLICY_MODES.BLOCKLIST;
    const defaultBlock =
      stateMode === POLICY_MODES.BLOCKLIST && state.policy?.userDomains?.length
        ? state.policy.userDomains
        : DEFAULT_BLOCKLIST_DOMAINS;
    const defaultAllow =
      stateMode === POLICY_MODES.ALLOWLIST && state.policy?.userDomains?.length
        ? state.policy.userDomains
        : [];

    const hasLocalBlocklist = localStorage.getItem(DRAFT_STORAGE_KEYS.blocklist) !== null;
    draftDomains.blocklist = hasLocalBlocklist
      ? loadJsonDraft(DRAFT_STORAGE_KEYS.blocklist, defaultBlock)
      : Array.isArray(syncedDraftBlocklist)
        ? [...syncedDraftBlocklist]
        : defaultBlock;
    draftDomains.allowlist = loadJsonDraft(DRAFT_STORAGE_KEYS.allowlist, defaultAllow);
    consumePendingQuickBlocks();

    let savedPrefs = null;
    try {
      savedPrefs = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEYS.prefs) || "null");
    } catch {
      savedPrefs = null;
    }

    const chatbotList =
      Array.isArray(savedPrefs?.enabledChatbots)
        ? savedPrefs.enabledChatbots
        : state.policy?.enabledChatbots?.length
          ? state.policy.enabledChatbots
          : DEFAULT_ENABLED_CHATBOTS;
    enabledChatbots = new Set(chatbotList);

    els.guardExtensionsCheckbox.checked =
      typeof savedPrefs?.guardExtensionsPage === "boolean"
        ? savedPrefs.guardExtensionsPage
        : (state.settings?.guardExtensionsPage ?? true);
    els.allowCooldownMin.value =
      savedPrefs?.allowCooldownMin ||
      Math.round((state.settings?.allowAddCooldownSec || 180) / 60);
    els.emergencyCooldownMin.value =
      savedPrefs?.emergencyCooldownMin ||
      Math.round((state.settings?.emergencyUnlockCooldownSec || 600) / 60);
    els.breaksEnabledCheckbox.checked =
      typeof savedPrefs?.breaksEnabled === "boolean"
        ? savedPrefs.breaksEnabled
        : (state.settings?.breaksEnabled ?? DEFAULT_SETTINGS.breaksEnabled);
    els.maxBreakMin.value =
      savedPrefs?.maxBreakMin ||
      state.settings?.maxBreakMin ||
      DEFAULT_SETTINGS.maxBreakMin;
    syncBreakSettingRow();

    renderCriteriaEditList();
    renderProviderChips();
    setModeUI(stateMode);
    setupInitialized = true;
  } else {
    consumePendingQuickBlocks();
    renderDomainPills();
    renderCriteriaEditList();
    renderProviderChips();
    updateRuleSummary();
    renderQuickBlockControls(state);
  }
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

  if (!els.copyPromptBtn.classList.contains("is-copied")) {
    els.copyPromptLabel.textContent = isBreak
      ? "Copy Break Prompt"
      : "Copy Verification Prompt";
  }
  els.manualReceiptInput.placeholder = isBreak
    ? "Paste BREAK_GRANTED:…"
    : "Paste GOAL_DONE:…";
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

function renderOnBreakView(state) {
  const activeBreak = state.breaks?.activeBreak;
  if (!activeBreak) return;

  const mins = Math.max(1, Math.round((activeBreak.durationSec || 0) / 60));
  els.breakEarnedSummary.textContent = `${mins}-minute earned break · sites unblocked until timer ends`;

  if (typeof activeBreak.progressPct === "number") {
    els.breakProgressChip.textContent = `~${activeBreak.progressPct}% progress`;
    els.breakProgressChip.classList.remove("hidden");
  } else {
    els.breakProgressChip.classList.add("hidden");
  }

  const credited = Array.isArray(activeBreak.credited) ? activeBreak.credited : [];
  clearElement(els.breakCreditedList);
  if (credited.length > 0) {
    for (const item of credited) {
      const li = document.createElement("li");
      li.textContent = item;
      els.breakCreditedList.appendChild(li);
    }
    els.breakCreditedList.classList.remove("hidden");
  } else {
    els.breakCreditedList.classList.add("hidden");
  }

  els.breakGoalTitle.textContent = state.goal?.title || "";
  els.breakFocusBanked.textContent = `${formatCompactDuration(getActiveWorkMs(state))} focused`;

  const isAllowlist = state.policy?.mode === POLICY_MODES.ALLOWLIST;
  const domainCount = state.policy?.userDomains?.length || 0;
  els.breakPolicySummary.textContent = isAllowlist
    ? `Allowlist · ${domainCount}`
    : `Blocklist · ${domainCount}`;
}

function renderLockedView(state) {
  els.lockedGoalTitle.textContent = state.goal?.title || "";

  if (
    !userChoseDockMode &&
    state.activeChallenge?.kind === CHALLENGE_KINDS.BREAK &&
    state.settings?.breaksEnabled !== false
  ) {
    dockMode = "break";
  }
  applyDockModeUI(state);

  renderCriteriaChecklist(
    els.lockedCriteriaList,
    state.goal?.criteria || [],
    state.sessionId
  );

  const isAllowlist = state.policy?.mode === POLICY_MODES.ALLOWLIST;
  const userDomains = state.policy?.userDomains || [];
  if (isAllowlist) {
    draftDomains.allowlist = [...userDomains];
    localStorage.setItem(DRAFT_STORAGE_KEYS.allowlist, JSON.stringify(draftDomains.allowlist));
  } else {
    draftDomains.blocklist = [...userDomains];
    localStorage.setItem(DRAFT_STORAGE_KEYS.blocklist, JSON.stringify(draftDomains.blocklist));
  }

  const domainCount = userDomains.length;
  const blockedCount = Number(state.stats?.blockedCount) || 0;
  els.lockedPolicySummary.textContent = isAllowlist
    ? `Allowlist · ${domainCount}`
    : `Blocklist · ${domainCount}`;

  if (blockedCount > 0) {
    els.lockedBlockedCounter.textContent = `${blockedCount} blocked`;
    els.lockedBlockedCounter.classList.remove("hidden");
  } else {
    els.lockedBlockedCounter.classList.add("hidden");
  }

  els.lockedPolicyModeLabel.textContent = isAllowlist
    ? "Allowed domains"
    : "Blocked domains";

  renderDomainChips(
    els.lockedDomainsChips,
    userDomains,
    isAllowlist
      ? {
          removeLabel: "Un-allow",
          onRemove: async (domain) => {
            clearBanners();
            try {
              const nextState = await sendAction("UNALLOW_DOMAIN", { domain });
              render(nextState);
            } catch (err) {
              showError(err.message);
            }
          },
        }
      : {}
  );

  if (isAllowlist) {
    els.lockedChatbotsWrapper.classList.remove("hidden");
    renderDomainChips(
      els.lockedChatbotsChips,
      state.policy?.autoIncludedDomains || [],
      true
    );
    els.blockDomainSection.classList.add("hidden");
    els.allowDomainSection.classList.remove("hidden");
  } else {
    els.lockedChatbotsWrapper.classList.add("hidden");
    els.blockDomainSection.classList.remove("hidden");
    els.allowDomainSection.classList.add("hidden");
  }

  const enabledSet = new Set(state.policy?.enabledChatbots || []);
  const enabledProviders = CHATBOT_PROVIDERS.filter((provider) =>
    enabledSet.has(provider.id)
  );
  renderVerifierButtons(els.chatbotQuickLinks, enabledProviders, async (provider) => {
    clearBanners();
    try {
      const actionType =
        dockMode === "break" ? "ISSUE_BREAK_CHALLENGE" : "ISSUE_CHALLENGE";
      const nextState = await sendAction(actionType);
      const prompt = nextState.activeChallenge.expectedPrompt;
      await copyTextToClipboard(prompt);
      await openVerifierTab(provider, prompt);
      window.close();
    } catch (err) {
      showError(err.message);
    }
  });

  renderAuditFeedback(state.auditFeedback);
  renderQuickBlockControls(state);
  refreshVerifierDebugHint(state).catch(() => {});
}

function renderAuditFeedback(feedback) {
  const items = Array.isArray(feedback?.remaining) ? feedback.remaining : [];
  const nextStep = typeof feedback?.nextStep === "string" ? feedback.nextStep : "";
  if (items.length === 0 && !nextStep) {
    els.auditFeedbackBox.classList.add("hidden");
    return;
  }
  els.auditFeedbackLabel.textContent =
    feedback?.kind === CHALLENGE_KINDS.BREAK
      ? "Break check · last audit"
      : "Still to do · last audit";
  clearElement(els.auditFeedbackList);
  for (const text of items) {
    const li = document.createElement("li");
    li.textContent = text;
    els.auditFeedbackList.appendChild(li);
  }
  els.auditFeedbackList.classList.toggle("hidden", items.length === 0);
  els.auditFeedbackNext.textContent = nextStep ? `Next: ${nextStep}` : "";
  els.auditFeedbackNext.classList.toggle("hidden", !nextStep);
  els.auditFeedbackTime.textContent = feedback.receivedAt
    ? formatShortDate(feedback.receivedAt)
    : "";
  els.auditFeedbackBox.classList.remove("hidden");
}

async function refreshVerifierDebugHint(state) {
  const debugTargets = [els.verifierDebugLine, els.lockedVerifierStatus].filter(Boolean);
  if (debugTargets.length === 0) return;

  const challengeId = state.activeChallenge?.challengeId;
  const stored = await chrome.storage.local.get(VERIFIER_DEBUG_KEY);
  const debug = stored[VERIFIER_DEBUG_KEY];

  if (!debug) {
    debugTargets.forEach((el) => el.classList.add("hidden"));
    return;
  }
  if (debug.reason !== "init_failed" && (!challengeId || debug.challengeId !== challengeId)) {
    debugTargets.forEach((el) => el.classList.add("hidden"));
    return;
  }

  const isBreakChallenge = state.activeChallenge?.kind === CHALLENGE_KINDS.BREAK;
  const labels = {
    response_streaming: "Waiting for response to finish streaming",
    audit_prompt_not_found: "Sent prompt did not match exact audit text",
    receipt_not_in_paired_reply: isBreakChallenge
      ? "Waiting for the BREAK_GRANTED code in a reply"
      : "Waiting for the GOAL_DONE code in a reply",
    receipt_not_standalone: "Code found inside other text — ask the AI for the code on its own line",
    no_messages: "No conversation turns detected on page",
    challenge_expired: "Prompt expired — copy a fresh prompt",
    submit_rejected: debug.error || "Background rejected verification",
    init_failed: `Verifier load error (${debug.error || "reload tab"})`,
  };
  const msg = labels[debug.reason] || debug.reason;
  const prefix = debug.adapterId ? `${debug.adapterId}: ` : "";
  debugTargets.forEach((el) => {
    el.textContent = `${prefix}${msg}`;
    el.classList.remove("hidden");
  });
}

async function renderHistoryView() {
  const response = await chrome.runtime.sendMessage({ type: "GET_HISTORY" });
  const history = response?.ok && Array.isArray(response.history) ? response.history : [];

  const weeklyMs = computeWeeklyDeepWorkMs(history);
  els.weeklyDeepWorkStat.textContent = formatCompactDuration(weeklyMs);

  clearElement(els.historyList);
  if (history.length === 0) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "No completed sessions yet.";
    els.historyList.appendChild(empty);
    return;
  }

  for (const item of history) {
    const row = document.createElement("div");
    row.className = "history-row";

    const statusIcon = document.createElement("span");
    const isVerified = item.status === SESSION_OUTCOMES.VERIFIED;
    statusIcon.className = `history-status ${isVerified ? "verified" : "emergency"}`;
    statusIcon.title = isVerified ? "Verified" : "Emergency unlock";
    statusIcon.innerHTML = isVerified
      ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"/></svg>'
      : '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M5 5l6 6M11 5l-6 6"/></svg>';

    const goal = document.createElement("span");
    goal.className = "history-goal";
    goal.textContent = item.goalTitle;

    const meta = document.createElement("span");
    meta.className = "history-meta";
    meta.textContent = `${formatShortDate(item.endTime)} · ${formatCompactDuration(item.durationMs)}`;

    row.appendChild(statusIcon);
    row.appendChild(goal);
    row.appendChild(meta);

    const remaining = Array.isArray(item.remaining) ? item.remaining : [];
    if (remaining.length > 0) {
      row.classList.add("has-remaining");
      const left = document.createElement("span");
      left.className = "history-remaining";
      left.textContent = `Left: ${remaining.join(" · ")}`;
      left.title = remaining.join("\n");
      row.appendChild(left);
    }
    els.historyList.appendChild(row);
  }
}

function acknowledgeConfirmation() {
  if (confirmedSessionData?.endTime) {
    localStorage.setItem(ACK_VERIFIED_AT_KEY, String(confirmedSessionData.endTime));
  }
  confirmedSessionData = null;
}

async function checkVerifiedConfirmation({ maxAgeMs = 120_000 } = {}) {
  if (!chrome.storage?.local) return false;
  try {
    const items = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
    const latest = items?.[HISTORY_STORAGE_KEY]?.[0];
    if (!latest || latest.status !== SESSION_OUTCOMES.VERIFIED || !latest.endTime) {
      return false;
    }
    if (String(latest.endTime) === localStorage.getItem(ACK_VERIFIED_AT_KEY)) {
      return false;
    }
    if (maxAgeMs && Date.now() - latest.endTime > maxAgeMs) {
      return false;
    }
    if (currentState?.status === STATUS.LOCKED) {
      return false;
    }
    confirmedSessionData = latest;
    unlockedSubView = "confirm";
    render(currentState);
    return true;
  } catch {
    return false;
  }
}

function handleBreakExpired(activeBreak) {
  if (!activeBreak?.id || lastExpiredBreakId === activeBreak.id) return;
  lastExpiredBreakId = activeBreak.id;
  sendAction("GET_STATE")
    .then((nextState) => render(nextState))
    .catch(() => {});
}

async function sendQuizAction(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) {
    throw new Error(response?.error || "Quiz action failed.");
  }
  return response;
}

function updateModeSwitcherDots() {
  const isLocked = currentState?.status === STATUS.LOCKED;
  const onBreak = isOnBreak(currentState);
  els.focusModeDot.classList.toggle("locked", isLocked && !onBreak);
  els.focusModeDot.classList.toggle("on-break", onBreak);

  const eligibleCount = getEligibleQuestions(currentQuizState).length;
  const quizOn = Boolean(currentQuizState?.enabled);
  els.quizModeDot.classList.toggle("active", quizOn && eligibleCount > 0);
  els.quizModeDot.classList.toggle("warn", quizOn && eligibleCount === 0);
}

function updateQuizStatusSub(quizState) {
  const eligibleCount = getEligibleQuestions(quizState).length;
  els.quizStatusSub.classList.remove("warn");
  if (!quizState.enabled) {
    els.quizStatusSub.textContent = "Paused — normal New Tab";
    return false;
  }
  if (eligibleCount === 0) {
    els.quizStatusSub.textContent = "Add at least 1 matching question to activate";
    els.quizStatusSub.classList.add("warn");
    return false;
  }
  if (isQuizGraceActive(quizState)) {
    const rem = quizState.graceUntil - Date.now();
    els.quizStatusSub.textContent = `Grace active · ${formatDuration(rem)} left`;
    return true;
  }
  if (quizState.gracePeriodMin > 0) {
    els.quizStatusSub.textContent = `Prompts every ${quizState.gracePeriodMin}m · ${quizState.questionsPerTab} Qs`;
    return false;
  }
  els.quizStatusSub.textContent = `Prompts on every new tab · ${quizState.questionsPerTab} Qs`;
  return false;
}

function renderQuizModeView(quizState = currentQuizState) {
  currentQuizState = quizState || createDefaultQuizState();
  updateModeSwitcherDots();

  els.quizEnabledCheckbox.checked = Boolean(currentQuizState.enabled);
  els.quizCountInput.value = String(currentQuizState.questionsPerTab || 2);
  els.quizGraceInput.value = String(currentQuizState.gracePeriodMin ?? 0);

  const totalCount = currentQuizState.questions?.length || 0;
  const eligibleCount = getEligibleQuestions(currentQuizState).length;
  els.quizDeckCountBadge.textContent =
    eligibleCount === totalCount ? String(totalCount) : `${eligibleCount}/${totalCount}`;

  const unlockedCount = Number(currentQuizState.stats?.tabsUnlocked) || 0;
  const answeredCount = Number(currentQuizState.stats?.totalAnswered) || 0;
  els.quizStatsBar.textContent = `${unlockedCount} tab${unlockedCount === 1 ? "" : "s"} unlocked · ${answeredCount} answered`;

  els.openPracticeQuizBtn.disabled = eligibleCount === 0;

  // Topic tags filter
  const allTags = getAllQuestionTags(currentQuizState);
  clearElement(els.quizTagChips);
  if (allTags.length === 0) {
    els.quizTagFilterRow.classList.add("hidden");
  } else {
    els.quizTagFilterRow.classList.remove("hidden");
    const activeTags = new Set(currentQuizState.activeTags || []);

    const makeChip = (label, isActive, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `provider-chip${isActive ? " active" : ""}`;
      btn.textContent = label;
      btn.addEventListener("click", onClick);
      els.quizTagChips.appendChild(btn);
    };

    makeChip("All", activeTags.size === 0, () => {
      updateQuizSettings({ activeTags: [] });
    });

    for (const { tag, count } of allTags) {
      makeChip(`${tag} (${count})`, activeTags.has(tag), () => {
        const next = new Set(activeTags);
        if (next.has(tag)) {
          next.delete(tag);
        } else {
          next.add(tag);
        }
        updateQuizSettings({ activeTags: [...next] });
      });
    }
  }

  if (quizGraceTickerId) {
    clearInterval(quizGraceTickerId);
    quizGraceTickerId = null;
  }
  if (updateQuizStatusSub(currentQuizState)) {
    quizGraceTickerId = setInterval(() => {
      if (!updateQuizStatusSub(currentQuizState)) {
        clearInterval(quizGraceTickerId);
        quizGraceTickerId = null;
      }
    }, 1000);
  }
}

async function updateQuizSettings(patch) {
  clearBanners();
  try {
    const res = await sendQuizAction("UPDATE_QUIZ_SETTINGS", { patch });
    renderQuizModeView(res.quizState);
  } catch (err) {
    showError(err.message);
  }
}

function setAppMode(nextMode) {
  appMode = nextMode === "quiz" ? "quiz" : "focus";
  localStorage.setItem(POPUP_MODE_KEY, appMode);
  if (currentState) {
    render(currentState);
  }
}

function render(state) {
  const wasLocked = previousRenderedStatus === STATUS.LOCKED;
  previousRenderedStatus = state.status;
  currentState = state;
  const isLocked = state.status === STATUS.LOCKED;
  const onBreak = isOnBreak(state);

  if (isLocked) {
    unlockedSubView = "setup";
  } else {
    lockedSubView = "main";
    dockMode = "goal";
    userChoseDockMode = false;
    lastExpiredBreakId = null;
  }

  const inSubview = isLocked
    ? lockedSubView !== "main"
    : unlockedSubView === "settings" || unlockedSubView === "history";
  const inConfirm = !isLocked && unlockedSubView === "confirm";
  const showQuizMode = appMode === "quiz" && !inSubview && !inConfirm;

  els.modeSwitcher.classList.toggle("hidden", inSubview || inConfirm);
  els.modeFocusBtn.classList.toggle("active", !showQuizMode);
  els.modeFocusBtn.setAttribute("aria-selected", String(!showQuizMode));
  els.modeQuizBtn.classList.toggle("active", showQuizMode);
  els.modeQuizBtn.setAttribute("aria-selected", String(showQuizMode));
  updateModeSwitcherDots();

  els.headerLed.classList.toggle("locked", isLocked && !onBreak);
  els.headerLed.classList.toggle("on-break", onBreak);
  els.mainHeaderLeft.classList.toggle("hidden", inSubview);
  els.subviewBackBtn.classList.toggle("hidden", !inSubview);
  if (inSubview) {
    if (isLocked) {
      els.subviewBackTitle.textContent = "Rules & overrides";
    } else {
      els.subviewBackTitle.textContent =
        unlockedSubView === "settings" ? "Preferences" : "History";
    }
  }

  els.unlockedHeaderActions.classList.toggle("hidden", isLocked || inSubview);
  els.lockedStatusPill.classList.toggle("hidden", !isLocked || onBreak);
  els.breakStatusPill.classList.toggle("hidden", !onBreak);

  els.quizModeView.classList.toggle("hidden", !showQuizMode);
  els.setupView.classList.toggle("hidden", showQuizMode || isLocked || unlockedSubView !== "setup");
  els.unlockedConfirmView.classList.toggle("hidden", isLocked || unlockedSubView !== "confirm");
  els.settingsView.classList.toggle("hidden", isLocked || unlockedSubView !== "settings");
  els.historyView.classList.toggle("hidden", isLocked || unlockedSubView !== "history");
  els.lockedView.classList.toggle("hidden", showQuizMode || !isLocked || onBreak || lockedSubView !== "main");
  els.onBreakView.classList.toggle("hidden", showQuizMode || !onBreak || lockedSubView !== "main");
  els.lockedRulesView.classList.toggle("hidden", !isLocked || lockedSubView !== "rules");

  if (tickerId) {
    clearInterval(tickerId);
    tickerId = null;
  }

  if (showQuizMode) {
    renderQuizModeView(currentQuizState);
  }

  if (isLocked) {
    renderLockedView(state);
    if (onBreak) {
      renderOnBreakView(state);
    }
    const tick = () => updateLockedCountdowns(currentState, els, { onBreakExpired: handleBreakExpired });
    tick();
    tickerId = setInterval(tick, 1000);
  } else {
    if (wasLocked) {
      checkVerifiedConfirmation({ maxAgeMs: 60_000 }).catch(() => {});
    }
    if (unlockedSubView === "confirm") {
      els.confirmGoalTitle.textContent =
        confirmedSessionData?.goalTitle || state.goal?.title || "Goal complete";
      els.confirmDurationStat.textContent = formatDuration(
        confirmedSessionData?.durationMs || 0
      );
      const breakCount = Number(confirmedSessionData?.breakCount) || 0;
      const totalBreakMs = Number(confirmedSessionData?.totalBreakMs) || 0;
      if (breakCount > 0) {
        els.confirmBreaksStat.textContent = `${breakCount} (${formatCompactDuration(totalBreakMs)})`;
        els.confirmBreaksRow.classList.remove("hidden");
      } else {
        els.confirmBreaksRow.classList.add("hidden");
      }
    } else if (unlockedSubView === "setup" && !showQuizMode) {
      initSetupForm(state);
    } else if (unlockedSubView === "history") {
      renderHistoryView().catch((err) => showError(err.message));
    }
  }
}

// Header & Subview Navigation
els.confirmNewSessionBtn.addEventListener("click", () => {
  clearBanners();
  acknowledgeConfirmation();
  unlockedSubView = "setup";
  if (currentState) render(currentState);
  els.goalTitle.focus();
});

els.confirmHistoryBtn.addEventListener("click", () => {
  clearBanners();
  acknowledgeConfirmation();
  unlockedSubView = "history";
  if (currentState) render(currentState);
});

function openWelcomeGuide() {
  chrome.runtime.sendMessage({ type: "OPEN_WELCOME_PAGE" }).catch(() => {
    chrome.tabs?.create?.({ url: chrome.runtime.getURL(WELCOME_PAGE_PATH) }).catch(() => {});
  });
}

if (els.openHelpBtn) {
  els.openHelpBtn.addEventListener("click", openWelcomeGuide);
}

els.openSettingsBtn.addEventListener("click", () => {
  clearBanners();
  acknowledgeConfirmation();
  unlockedSubView = "settings";
  if (currentState) render(currentState);
});

els.openHistoryBtn.addEventListener("click", () => {
  clearBanners();
  acknowledgeConfirmation();
  unlockedSubView = "history";
  if (currentState) render(currentState);
});

els.openLockedRulesBtn.addEventListener("click", () => {
  clearBanners();
  lockedSubView = "rules";
  if (currentState) render(currentState);
});

els.openBreakRulesBtn.addEventListener("click", () => {
  clearBanners();
  lockedSubView = "rules";
  if (currentState) render(currentState);
});

els.dockModeGoalBtn.addEventListener("click", () => setDockMode("goal"));
els.dockModeBreakBtn.addEventListener("click", () => setDockMode("break"));

els.subviewBackBtn.addEventListener("click", () => {
  clearBanners();
  if (currentState?.status === STATUS.LOCKED) {
    lockedSubView = "main";
  } else {
    unlockedSubView = "setup";
  }
  if (currentState) render(currentState);
});

// Setup Listeners
els.goalTitle.addEventListener("input", saveDrafts);
els.goalTitle.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    els.criterionAddInput.focus();
  }
});
els.guardExtensionsCheckbox.addEventListener("change", saveDrafts);
if (els.guardExtensionsUrlCode) {
  els.guardExtensionsUrlCode.textContent = getExtensionsSettingsLabel();
}
async function checkHostPermissions() {
  if (!els.hostPermissionBanner || !chrome.permissions?.contains) return true;
  try {
    const granted = await chrome.permissions.contains({ origins: ["<all_urls>"] });
    els.hostPermissionBanner.classList.toggle("hidden", granted);
    return granted;
  } catch {
    return true;
  }
}
if (els.grantHostPermBtn) {
  els.grantHostPermBtn.addEventListener("click", async () => {
    if (!chrome.permissions?.request) return;
    try {
      const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
      if (granted) {
        els.hostPermissionBanner?.classList.add("hidden");
        refreshActiveTabDomain()
          .then(() => {
            if (currentState) renderQuickBlockControls(currentState);
          })
          .catch(() => {});
      }
    } catch {
      // Ignore permission prompt cancellation
    }
  });
}
chrome.storage.local
  .get(AUTO_SEND_STORAGE_KEY)
  .then((stored) => {
    els.autoSendCheckbox.checked = stored[AUTO_SEND_STORAGE_KEY] === true;
  })
  .catch(() => {});
els.autoSendCheckbox.addEventListener("change", () => {
  chrome.storage.local
    .set({ [AUTO_SEND_STORAGE_KEY]: els.autoSendCheckbox.checked })
    .catch(() => {});
});
els.allowCooldownMin.addEventListener("input", saveDrafts);
els.emergencyCooldownMin.addEventListener("input", saveDrafts);
els.breaksEnabledCheckbox.addEventListener("change", () => {
  syncBreakSettingRow();
  saveDrafts();
});
els.maxBreakMin.addEventListener("input", saveDrafts);

els.modeFocusBtn.addEventListener("click", () => setAppMode("focus"));
els.modeQuizBtn.addEventListener("click", () => setAppMode("quiz"));

els.quizEnabledCheckbox.addEventListener("change", () => {
  updateQuizSettings({ enabled: els.quizEnabledCheckbox.checked });
});
els.quizCountInput.addEventListener("change", () => {
  const val = Math.max(
    QUIZ_LIMITS.MIN_QUESTIONS_PER_TAB,
    Math.min(QUIZ_LIMITS.MAX_QUESTIONS_PER_TAB, Number(els.quizCountInput.value) || 2)
  );
  updateQuizSettings({ questionsPerTab: val });
});
els.quizGraceInput.addEventListener("change", () => {
  const parsed = Number(els.quizGraceInput.value);
  const val = Math.max(
    QUIZ_LIMITS.MIN_GRACE_MIN,
    Math.min(QUIZ_LIMITS.MAX_GRACE_MIN, Number.isFinite(parsed) ? parsed : 0)
  );
  updateQuizSettings({ gracePeriodMin: val });
});

els.openQuestionsBankBtn.addEventListener("click", async () => {
  clearBanners();
  try {
    await sendQuizAction("OPEN_QUESTIONS_PAGE");
    window.close();
  } catch (err) {
    if (isStaleWorkerError(err)) {
      await chrome.tabs.create({ url: chrome.runtime.getURL(QUESTIONS_PAGE_PATH) });
      window.close();
    } else {
      showError(err.message);
    }
  }
});

els.openBulkQuestionsBtn.addEventListener("click", async () => {
  clearBanners();
  try {
    await sendQuizAction("OPEN_QUESTIONS_PAGE", { bulk: true });
    window.close();
  } catch (err) {
    if (isStaleWorkerError(err)) {
      await chrome.tabs.create({
        url: `${chrome.runtime.getURL(QUESTIONS_PAGE_PATH)}?bulk=1`,
      });
      window.close();
    } else {
      showError(err.message);
    }
  }
});

els.openPracticeQuizBtn.addEventListener("click", async () => {
  clearBanners();
  try {
    await sendQuizAction("OPEN_PRACTICE_QUIZ");
    window.close();
  } catch (err) {
    if (isStaleWorkerError(err)) {
      await chrome.tabs.create({
        url: `${chrome.runtime.getURL(QUIZ_PAGE_PATH)}?practice=1`,
      });
      window.close();
    } else {
      showError(err.message);
    }
  }
});

els.quickAddToggleBtn.addEventListener("click", () => {
  clearBanners();
  const willOpen = els.quickAddDrawer.classList.contains("hidden");
  els.quickAddDrawer.classList.toggle("hidden", !willOpen);
  if (willOpen) {
    els.quickAddPromptInput.focus();
  }
});

els.quickAddCancelBtn.addEventListener("click", () => {
  els.quickAddDrawer.classList.add("hidden");
});

els.quickAddTypeSelect.addEventListener("change", () => {
  els.quickAddAnswerInput.placeholder =
    els.quickAddTypeSelect.value === QUESTION_TYPES.EXACT
      ? "Accepted answers (one per line)…"
      : "Reference solution (supports **bold** and $LaTeX$)…";
});

els.quickAddSaveBtn.addEventListener("click", async () => {
  clearBanners();
  try {
    const type = els.quickAddTypeSelect.value;
    const prompt = els.quickAddPromptInput.value.trim();
    const rawAns = els.quickAddAnswerInput.value.trim();
    const tags = parseTags(els.quickAddTagsInput.value);
    const question =
      type === QUESTION_TYPES.EXACT
        ? { type, prompt, acceptedAnswers: rawAns, tags, enabled: true }
        : { type: QUESTION_TYPES.FLASHCARD, prompt, answer: rawAns, tags, enabled: true };
    const res = await sendQuizAction("SAVE_QUIZ_QUESTION", { question });
    els.quickAddPromptInput.value = "";
    els.quickAddAnswerInput.value = "";
    els.quickAddTagsInput.value = "";
    els.quickAddDrawer.classList.add("hidden");
    renderQuizModeView(res.quizState);
  } catch (err) {
    showError(err.message);
  }
});

document.querySelectorAll(".stepper-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.stepTarget);
    if (!input) return;
    const min = input.min !== "" ? Number(input.min) : 1;
    const max = input.max !== "" ? Number(input.max) : 120;
    const delta = Number(btn.dataset.step) || 0;
    const current = Number(input.value);
    const baseVal = Number.isFinite(current) ? current : min;
    const next = Math.max(min, Math.min(max, baseVal + delta));
    input.value = String(next);
    if (input === els.quizCountInput) {
      updateQuizSettings({ questionsPerTab: next });
    } else if (input === els.quizGraceInput) {
      updateQuizSettings({ gracePeriodMin: next });
    } else {
      saveDrafts();
    }
  });
});

els.criterionAddInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    commitCriterionInput();
  }
});

els.modeBlocklistBtn.addEventListener("click", () => setModeUI(POLICY_MODES.BLOCKLIST));
els.modeAllowlistBtn.addEventListener("click", () => setModeUI(POLICY_MODES.ALLOWLIST));
[els.modeBlocklistBtn, els.modeAllowlistBtn].forEach((tab) => {
  tab.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setModeUI(POLICY_MODES.ALLOWLIST);
      els.modeAllowlistBtn.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setModeUI(POLICY_MODES.BLOCKLIST);
      els.modeBlocklistBtn.focus();
    }
  });
});

els.domainTagBox.addEventListener("click", () => els.domainTagInput.focus());

els.domainTagInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " " || e.key === "," || e.key === ";") {
    e.preventDefault();
    commitDomainInput();
  } else if (e.key === "Backspace" && els.domainTagInput.value === "") {
    if (draftDomains[selectedMode].length > 0) {
      draftDomains[selectedMode].pop();
      saveDrafts();
      renderDomainPills();
      updateRuleSummary();
    }
  }
});

els.domainTagInput.addEventListener("paste", (e) => {
  const pasted = e.clipboardData?.getData("text");
  if (!pasted) return;
  if (/[\s,;]/.test(pasted)) {
    e.preventDefault();
    commitDomainInput(pasted);
  }
});

els.domainTagInput.addEventListener("blur", () => {
  if (els.domainTagInput.value.trim()) {
    commitDomainInput();
  }
});

els.quickBlockCurrentBtn.addEventListener("click", () => {
  if (!activeTabDomain || selectedMode !== POLICY_MODES.BLOCKLIST) return;
  if (findMatchingDomain(activeTabDomain, draftDomains.blocklist)) return;
  clearBanners();
  draftDomains.blocklist.push(activeTabDomain);
  saveDrafts();
  renderDomainPills();
  updateRuleSummary();
  renderQuickBlockControls(currentState);
});

async function executeLockedQuickBlock() {
  const action = getLockedQuickBlockAction(currentState);
  if (!action) return;
  clearBanners();
  try {
    const nextState = await sendAction(action.type, { domain: action.domain });
    await refreshActiveTabDomain();
    render(nextState);
  } catch (err) {
    showError(err.message);
  }
}

els.lockedQuickBlockBtn.addEventListener("click", executeLockedQuickBlock);
els.rulesQuickBlockBtn.addEventListener("click", executeLockedQuickBlock);

els.lockBtn.addEventListener("click", async () => {
  clearBanners();
  commitCriterionInput();
  const domainCommit = commitDomainInput();
  if (!domainCommit.ok) {
    showError(`Invalid domain(s): ${domainCommit.invalid.join(", ")}`);
    return;
  }

  try {
    saveDrafts();
    const nextState = await sendAction("LOCK_SESSION", {
      payload: {
        goalTitle: els.goalTitle.value,
        criteria: draftCriteria,
        mode: selectedMode,
        domains: draftDomains[selectedMode],
        enabledChatbots: [...enabledChatbots],
        guardExtensionsPage: els.guardExtensionsCheckbox.checked,
        settings: {
          allowAddCooldownSec: Number(els.allowCooldownMin.value) * 60,
          emergencyUnlockCooldownSec: Number(els.emergencyCooldownMin.value) * 60,
          guardExtensionsPage: els.guardExtensionsCheckbox.checked,
          breaksEnabled: els.breaksEnabledCheckbox.checked,
          maxBreakMin: Math.max(
            MAX_BREAK_MIN_LIMIT.MIN,
            Math.min(
              MAX_BREAK_MIN_LIMIT.MAX,
              Number(els.maxBreakMin.value) || DEFAULT_SETTINGS.maxBreakMin
            )
          ),
        },
      },
    });
    setupInitialized = false;
    dockMode = "goal";
    userChoseDockMode = false;
    appMode = "focus";
    localStorage.setItem(POPUP_MODE_KEY, "focus");
    render(nextState);
    showInfo("Focus lock active.");
  } catch (err) {
    showError(err.message);
  }
});

// Edit Goal While Locked
els.editLockedGoalBtn.addEventListener("click", () => {
  if (!currentState || currentState.status !== STATUS.LOCKED) return;
  clearBanners();
  els.editGoalInput.value = currentState.goal?.title || "";
  els.editCriteriaInput.value = (currentState.goal?.criteria || []).join("\n");
  els.editGoalForm.classList.remove("hidden");
  els.editGoalInput.focus();
});

els.cancelGoalEditBtn.addEventListener("click", () => {
  els.editGoalForm.classList.add("hidden");
});

els.saveGoalEditBtn.addEventListener("click", async () => {
  clearBanners();
  try {
    const nextState = await sendAction("UPDATE_LOCKED_GOAL", {
      payload: {
        goalTitle: els.editGoalInput.value,
        criteria: els.editCriteriaInput.value,
      },
    });
    els.editGoalForm.classList.add("hidden");
    render(nextState);
    showInfo("Goal updated — re-copy the verification prompt when done.");
  } catch (err) {
    showError(err.message);
  }
});

function stepBackFromSubview() {
  if (!els.editGoalForm.classList.contains("hidden")) {
    els.editGoalForm.classList.add("hidden");
    return true;
  }
  if (currentState?.status === STATUS.LOCKED && lockedSubView !== "main") {
    clearBanners();
    lockedSubView = "main";
    render(currentState);
    return true;
  }
  if (unlockedSubView !== "setup") {
    clearBanners();
    acknowledgeConfirmation();
    unlockedSubView = "setup";
    if (currentState) render(currentState);
    return true;
  }
  return false;
}

// Keyboard shortcuts & directional navigation across controls
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (document.activeElement === els.manualReceiptInput) {
      e.preventDefault();
      els.manualReceiptInput.blur();
      return;
    }
    if (stepBackFromSubview()) {
      e.preventDefault();
    }
    return;
  }

  if ((e.metaKey || e.ctrlKey) && e.key === "[") {
    if (stepBackFromSubview()) {
      e.preventDefault();
    }
    return;
  }

  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    if (e.target === els.manualReceiptInput) {
      e.preventDefault();
      flashKeyTrigger(els.manualVerifyBtn);
      els.manualVerifyBtn.click();
    } else if (!els.setupView.classList.contains("hidden")) {
      e.preventDefault();
      flashKeyTrigger(els.lockBtn);
      els.lockBtn.click();
    } else if (!els.unlockedConfirmView.classList.contains("hidden")) {
      e.preventDefault();
      flashKeyTrigger(els.confirmNewSessionBtn);
      els.confirmNewSessionBtn.click();
    } else if (!els.onBreakView.classList.contains("hidden")) {
      e.preventDefault();
      flashKeyTrigger(els.endBreakEarlyBtn);
      els.endBreakEarlyBtn.click();
    } else if (
      !els.lockedView.classList.contains("hidden") &&
      els.editGoalForm.classList.contains("hidden")
    ) {
      e.preventDefault();
      flashKeyTrigger(els.copyPromptBtn);
      els.copyPromptBtn.click();
    }
    return;
  }

  const isLockedMainVisible = !els.lockedView.classList.contains("hidden");
  const isOnBreakVisible = !els.onBreakView.classList.contains("hidden");
  const isLockedRulesVisible = !els.lockedRulesView.classList.contains("hidden");
  const isSetupVisible = !els.setupView.classList.contains("hidden");
  const isConfirmVisible = !els.unlockedConfirmView.classList.contains("hidden");

  if (isLockedMainVisible && handleVerifierShortcutKey(e, els.chatbotQuickLinks)) {
    return;
  }

  if ((e.metaKey || e.ctrlKey) && e.key === "," && currentState?.status !== STATUS.LOCKED) {
    e.preventDefault();
    clearBanners();
    acknowledgeConfirmation();
    unlockedSubView = unlockedSubView === "settings" ? "setup" : "settings";
    flashKeyTrigger(els.openSettingsBtn);
    render(currentState);
    return;
  }

  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const activeVerifier = e.target?.closest?.(".verifier-grid-btn");
    if (activeVerifier && isLockedMainVisible) {
      const buttons = [...els.chatbotQuickLinks.querySelectorAll(".verifier-grid-btn")];
      const idx = buttons.indexOf(activeVerifier);
      if (idx !== -1 && buttons.length > 1) {
        e.preventDefault();
        const nextIdx =
          e.key === "ArrowRight"
            ? (idx + 1) % buttons.length
            : (idx - 1 + buttons.length) % buttons.length;
        buttons[nextIdx].focus();
      }
      return;
    }
  }

  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const activeCheck = e.target?.closest?.("#lockedCriteriaList .check-row");
    if (activeCheck && isLockedMainVisible) {
      const rows = [...els.lockedCriteriaList.querySelectorAll(".check-row")];
      const idx = rows.indexOf(activeCheck);
      if (idx !== -1 && rows.length > 1) {
        e.preventDefault();
        const nextIdx =
          e.key === "ArrowDown"
            ? (idx + 1) % rows.length
            : (idx - 1 + rows.length) % rows.length;
        rows[nextIdx].focus();
      }
      return;
    }
  }

  if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) {
    return;
  }

  if (e.key === "Backspace" || e.key === "[") {
    if (stepBackFromSubview()) {
      e.preventDefault();
    }
    return;
  }

  const key = e.key.toLowerCase();
  if (e.key === "?" && currentState?.status !== STATUS.LOCKED) {
    e.preventDefault();
    flashKeyTrigger(els.openHelpBtn);
    openWelcomeGuide();
    return;
  }
  const isQuizVisible = !els.quizModeView.classList.contains("hidden");
  if (key === "q" && !els.modeSwitcher.classList.contains("hidden")) {
    e.preventDefault();
    const nextMode = appMode === "quiz" ? "focus" : "quiz";
    setAppMode(nextMode);
    flashKeyTrigger(nextMode === "quiz" ? els.modeQuizBtn : els.modeFocusBtn);
    return;
  }
  if (isQuizVisible) {
    if (key === "h" && currentState?.status !== STATUS.LOCKED) {
      e.preventDefault();
      flashKeyTrigger(els.openHistoryBtn);
      els.openHistoryBtn.click();
    } else if (e.key === "," && currentState?.status !== STATUS.LOCKED) {
      e.preventDefault();
      flashKeyTrigger(els.openSettingsBtn);
      els.openSettingsBtn.click();
    }
    return;
  }
  if (isConfirmVisible) {
    if (e.key === "Enter") {
      e.preventDefault();
      flashKeyTrigger(els.confirmNewSessionBtn);
      els.confirmNewSessionBtn.click();
    } else if (key === "h") {
      e.preventDefault();
      flashKeyTrigger(els.confirmHistoryBtn);
      els.confirmHistoryBtn.click();
    } else if (e.key === ",") {
      e.preventDefault();
      flashKeyTrigger(els.openSettingsBtn);
      els.openSettingsBtn.click();
    }
    return;
  }
  if (isSetupVisible) {
    if (key === "h") {
      e.preventDefault();
      flashKeyTrigger(els.openHistoryBtn);
      els.openHistoryBtn.click();
    } else if (key === "b" && !els.quickBlockCurrentBtn.classList.contains("hidden") && !els.quickBlockCurrentBtn.disabled) {
      e.preventDefault();
      flashKeyTrigger(els.quickBlockCurrentBtn);
      els.quickBlockCurrentBtn.click();
    } else if (e.key === ",") {
      e.preventDefault();
      flashKeyTrigger(els.openSettingsBtn);
      els.openSettingsBtn.click();
    }
  } else if (isLockedMainVisible && key === "b" && !els.lockedQuickBlockBtn.classList.contains("hidden")) {
    e.preventDefault();
    flashKeyTrigger(els.lockedQuickBlockBtn);
    els.lockedQuickBlockBtn.click();
  } else if (isLockedRulesVisible && key === "b" && !els.rulesQuickBlockBtn.classList.contains("hidden")) {
    e.preventDefault();
    flashKeyTrigger(els.rulesQuickBlockBtn);
    els.rulesQuickBlockBtn.click();
  } else if (isLockedMainVisible && key === "v") {
    e.preventDefault();
    flashKeyTrigger(els.receiptFocusKbd);
    els.manualReceiptInput?.focus();
    els.manualReceiptInput?.select();
  } else if (isLockedMainVisible && key === "r") {
    e.preventDefault();
    flashKeyTrigger(els.openLockedRulesBtn);
    els.openLockedRulesBtn.click();
  } else if (isOnBreakVisible && key === "r") {
    e.preventDefault();
    flashKeyTrigger(els.openBreakRulesBtn);
    els.openBreakRulesBtn.click();
  } else if (
    isLockedMainVisible &&
    key === "t" &&
    currentState?.settings?.breaksEnabled !== false
  ) {
    e.preventDefault();
    const next = dockMode === "break" ? "goal" : "break";
    setDockMode(next);
    flashKeyTrigger(next === "break" ? els.dockModeBreakBtn : els.dockModeGoalBtn);
  } else if (isLockedRulesVisible && key === "e" && els.editGoalForm.classList.contains("hidden")) {
    e.preventDefault();
    flashKeyTrigger(els.editLockedGoalBtn);
    els.editLockedGoalBtn.click();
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
  if (areaName !== "local") return;
  if (Array.isArray(changes[PENDING_QUICK_BLOCKS_KEY]?.newValue) && changes[PENDING_QUICK_BLOCKS_KEY].newValue.length > 0) {
    pendingQuickBlocks = changes[PENDING_QUICK_BLOCKS_KEY].newValue;
    if (setupInitialized && currentState?.status !== STATUS.LOCKED) {
      consumePendingQuickBlocks();
      renderDomainPills();
      updateRuleSummary();
      renderQuickBlockControls(currentState);
    }
  }
  if (changes[STORAGE_KEY]?.newValue) {
    render(changes[STORAGE_KEY].newValue);
  }
  if (changes[QUIZ_STORAGE_KEY]?.newValue) {
    renderQuizModeView(changes[QUIZ_STORAGE_KEY].newValue);
  }
  if (changes[VERIFIER_DEBUG_KEY] && currentState?.status === STATUS.LOCKED) {
    refreshVerifierDebugHint(currentState).catch(() => {});
  }
});

let staleWorkerDetected = false;

Promise.all([
  sendAction("GET_STATE"),
  sendQuizAction("GET_QUIZ_STATE").catch((err) => {
    if (isStaleWorkerError(err)) {
      staleWorkerDetected = true;
    }
    return { quizState: createDefaultQuizState() };
  }),
  refreshActiveTabDomain(),
  readDraftSyncState(),
  checkHostPermissions().catch(() => true),
])
  .then(async ([state, quizRes]) => {
    currentQuizState = quizRes?.quizState || createDefaultQuizState();
    render(state);
    if (staleWorkerDetected) {
      showReloadWorkerBanner();
    }
    if (state.status !== STATUS.LOCKED) {
      await checkVerifiedConfirmation({ maxAgeMs: 120_000 });
      if (
        appMode === "focus" &&
        unlockedSubView === "setup" &&
        !els.goalTitle.value.trim()
      ) {
        els.goalTitle.focus();
      }
    }
  })
  .catch((err) => showError(err.message));
