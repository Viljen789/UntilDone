import { QUESTION_TYPES, QUIZ_STORAGE_KEY } from "../shared/constants.js";
import {
  checkExactAnswer,
  createDefaultQuizState,
  getEligibleQuestions,
  selectQuizQuestions,
} from "../shared/quiz-state.js";
import { renderRichText } from "../shared/rich-text.js";
import {
  clearElement,
  formatDuration,
  isStaleWorkerError,
  isTypingTarget,
} from "../shared/ui-helpers.js";

const params = new URLSearchParams(window.location.search);
const tabIdParam = Number(params.get("tabId")) || null;
let practiceMode = params.get("practice") === "1";
const rawTargetParam = params.get("target");

function getSafeTargetUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

const safeTargetUrl = getSafeTargetUrl(rawTargetParam);

const els = {
  quizLed: document.getElementById("quizLed"),
  modeLabel: document.getElementById("modeLabel"),
  targetHostPill: document.getElementById("targetHostPill"),
  progressText: document.getElementById("progressText"),
  progressTrack: document.getElementById("progressTrack"),
  progressFill: document.getElementById("progressFill"),
  openBankTopBtn: document.getElementById("openBankTopBtn"),

  emptyQuizView: document.getElementById("emptyQuizView"),
  emptyOpenBankBtn: document.getElementById("emptyOpenBankBtn"),
  emptyContinueBtn: document.getElementById("emptyContinueBtn"),

  quizCard: document.getElementById("quizCard"),
  qTypeBadge: document.getElementById("qTypeBadge"),
  qTagsWrap: document.getElementById("qTagsWrap"),
  toggleHintBtn: document.getElementById("toggleHintBtn"),
  hintBox: document.getElementById("hintBox"),
  promptDisplay: document.getElementById("promptDisplay"),

  flashcardArea: document.getElementById("flashcardArea"),
  scratchpadInput: document.getElementById("scratchpadInput"),
  toggleScratchPreviewBtn: document.getElementById("toggleScratchPreviewBtn"),
  scratchpadPreview: document.getElementById("scratchpadPreview"),
  flashcardRevealBar: document.getElementById("flashcardRevealBar"),
  revealSolutionBtn: document.getElementById("revealSolutionBtn"),
  solutionPanel: document.getElementById("solutionPanel"),
  solutionDisplay: document.getElementById("solutionDisplay"),
  gradeAgainBtn: document.getElementById("gradeAgainBtn"),
  gradeGotItBtn: document.getElementById("gradeGotItBtn"),

  exactArea: document.getElementById("exactArea"),
  exactForm: document.getElementById("exactForm"),
  exactInput: document.getElementById("exactInput"),
  exactCheckBtn: document.getElementById("exactCheckBtn"),
  exactFeedbackRow: document.getElementById("exactFeedbackRow"),
  exactFeedbackMsg: document.getElementById("exactFeedbackMsg"),
  exactExplanationDisplay: document.getElementById("exactExplanationDisplay"),
  exactSkipBtn: document.getElementById("exactSkipBtn"),
  exactNextBtn: document.getElementById("exactNextBtn"),

  mcqArea: document.getElementById("mcqArea"),
  mcqOptionsList: document.getElementById("mcqOptionsList"),
  mcqFeedbackRow: document.getElementById("mcqFeedbackRow"),
  mcqFeedbackMsg: document.getElementById("mcqFeedbackMsg"),
  mcqExplanationDisplay: document.getElementById("mcqExplanationDisplay"),
  mcqNextBtn: document.getElementById("mcqNextBtn"),

  launcherView: document.getElementById("launcherView"),
  launcherEyebrow: document.getElementById("launcherEyebrow"),
  launcherSubtitle: document.getElementById("launcherSubtitle"),
  launcherSearchForm: document.getElementById("launcherSearchForm"),
  launcherSearchInput: document.getElementById("launcherSearchInput"),
  launcherManageBtn: document.getElementById("launcherManageBtn"),
  launcherPracticeBtn: document.getElementById("launcherPracticeBtn"),
};

let quizState = createDefaultQuizState();
let queue = [];
let reservePool = [];
let currentQuestion = null;
let requiredCount = 0;
let solvedCount = 0;
let totalAttempts = 0;
let flashcardRevealed = false;
let exactSettled = false;
let exactWasCorrect = false;
let mcqSettled = false;
let mcqWasCorrect = false;
let unlocked = false;
let scratchPreviewForced = false;
let autoAdvanceTimer = null;

async function sendQuizMessage(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) {
    throw new Error(response?.error || "Request failed.");
  }
  return response;
}

function updateProgressUI() {
  if (practiceMode) {
    els.progressText.textContent = `Practice · ${solvedCount}/${requiredCount}`;
  } else {
    const step = Math.min(requiredCount, solvedCount + 1);
    els.progressText.textContent = `${step} / ${requiredCount}`;
  }
  const pct = requiredCount > 0 ? Math.min(100, (solvedCount / requiredCount) * 100) : 0;
  els.progressFill.style.width = `${pct}%`;
}

function showView(viewName) {
  els.emptyQuizView.classList.toggle("hidden", viewName !== "empty");
  els.quizCard.classList.toggle("hidden", viewName !== "quiz");
  els.launcherView.classList.toggle("hidden", viewName !== "launcher");
  els.progressTrack.classList.toggle("hidden", viewName !== "quiz");
  els.progressText.classList.toggle("hidden", viewName !== "quiz");
}

function setHeaderTargetPill() {
  if (!practiceMode && safeTargetUrl) {
    try {
      const host = new URL(safeTargetUrl).hostname;
      els.targetHostPill.textContent = `→ ${host}`;
      els.targetHostPill.classList.remove("hidden");
      return;
    } catch {
      // ignore
    }
  }
  els.targetHostPill.classList.add("hidden");
}

function syncScratchPreview() {
  const val = els.scratchpadInput.value;
  const hasRich = /[$\\`*]/.test(val);
  const shouldShow = val.trim().length > 0 && (scratchPreviewForced || hasRich);
  els.scratchpadPreview.classList.toggle("hidden", !shouldShow);
  if (shouldShow) {
    els.scratchpadPreview.innerHTML = renderRichText(val);
  }
}

function pullReplacementIntoQueue(missedQuestion) {
  if (reservePool.length > 0) {
    const nextFresh = reservePool.shift();
    queue.push(nextFresh);
  }
  // Always keep missed question in rotation at the end if deck has room or needs review
  if (missedQuestion) {
    queue.push(missedQuestion);
  }
}

async function recordAnswer(questionId, correct) {
  totalAttempts += 1;
  try {
    const res = await sendQuizMessage("RECORD_QUIZ_ANSWER", { questionId, correct });
    if (res?.quizState) {
      quizState = res.quizState;
    }
  } catch {
    // Non-fatal stats error
  }
}

async function finishQuizSession() {
  if (unlocked) return;
  unlocked = true;
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
  }

  try {
    const res = await sendQuizMessage("COMPLETE_TAB_QUIZ", {
      tabId: tabIdParam,
      practice: practiceMode,
    });
    if (res?.quizState) {
      quizState = res.quizState;
    }
  } catch {
    // Continue to unlock view even if stats write failed
  }

  if (!practiceMode && safeTargetUrl) {
    window.location.replace(safeTargetUrl);
    return;
  }

  showLauncher(quizState);
}

function showLauncher(state = quizState) {
  unlocked = true;
  els.quizLed.className = "status-led unlocked";
  els.targetHostPill.classList.add("hidden");
  showView("launcher");

  if (practiceMode && solvedCount > 0) {
    els.launcherEyebrow.textContent = "PRACTICE COMPLETE";
    els.launcherSubtitle.textContent = `Reviewed ${solvedCount} question${solvedCount === 1 ? "" : "s"} (${totalAttempts} total attempt${totalAttempts === 1 ? "" : "s"}).`;
  } else if (solvedCount > 0) {
    els.launcherEyebrow.textContent = "TAB UNLOCKED";
    const graceMin = Number(state?.gracePeriodMin) || 0;
    const graceNote =
      graceMin > 0 && state?.graceUntil > Date.now()
        ? ` · ${formatDuration(state.graceUntil - Date.now())} grace period active`
        : "";
    els.launcherSubtitle.textContent = `Solved ${solvedCount}/${requiredCount} questions${graceNote}.`;
  } else {
    els.launcherEyebrow.textContent = "NEW TAB READY";
    els.launcherSubtitle.textContent = "New Tab Quiz is paused.";
  }

  els.launcherSearchInput.focus();
}

function advanceQueueOrFinish() {
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
  }
  if (solvedCount >= requiredCount) {
    finishQuizSession();
    return;
  }
  if (queue.length === 0) {
    // Refill from eligible pool if somehow exhausted
    const eligible = selectQuizQuestions(quizState, requiredCount);
    queue = eligible.length > 0 ? eligible : [];
  }
  if (queue.length === 0) {
    finishQuizSession();
    return;
  }
  renderCurrentQuestion(queue.shift());
}

function renderCurrentQuestion(q) {
  currentQuestion = q;
  flashcardRevealed = false;
  exactSettled = false;
  exactWasCorrect = false;
  mcqSettled = false;
  mcqWasCorrect = false;
  scratchPreviewForced = false;
  updateProgressUI();

  els.qTypeBadge.className = `q-type-badge q-type-${q.type}`;
  els.qTypeBadge.textContent =
    q.type === QUESTION_TYPES.EXACT
      ? "EXACT ANSWER"
      : q.type === QUESTION_TYPES.MCQ
        ? "MULTIPLE CHOICE"
        : "FLASHCARD";

  clearElement(els.qTagsWrap);
  for (const tag of q.tags || []) {
    const chip = document.createElement("span");
    chip.className = "q-tag";
    chip.textContent = `#${tag}`;
    els.qTagsWrap.appendChild(chip);
  }

  const hasHint = Boolean(q.hint && q.hint.trim());
  els.toggleHintBtn.classList.toggle("hidden", !hasHint);
  els.hintBox.classList.add("hidden");
  els.hintBox.innerHTML = hasHint ? renderRichText(q.hint) : "";

  els.promptDisplay.innerHTML = renderRichText(q.prompt);

  els.flashcardArea.classList.toggle("hidden", q.type !== QUESTION_TYPES.FLASHCARD);
  els.exactArea.classList.toggle("hidden", q.type !== QUESTION_TYPES.EXACT);
  els.mcqArea.classList.toggle("hidden", q.type !== QUESTION_TYPES.MCQ);

  if (q.type === QUESTION_TYPES.FLASHCARD) {
    els.scratchpadInput.value = "";
    els.scratchpadPreview.innerHTML = "";
    els.scratchpadPreview.classList.add("hidden");
    els.flashcardRevealBar.classList.remove("hidden");
    els.solutionPanel.classList.add("hidden");
    els.solutionDisplay.innerHTML = renderRichText(q.answer);
  } else if (q.type === QUESTION_TYPES.EXACT) {
    els.exactInput.value = "";
    els.exactInput.disabled = false;
    els.exactCheckBtn.disabled = false;
    els.exactFeedbackRow.classList.add("hidden");
    els.exactFeedbackMsg.className = "feedback-msg";
    els.exactExplanationDisplay.classList.add("hidden");
    els.exactSkipBtn.classList.add("hidden");
    els.exactNextBtn.classList.add("hidden");
    requestAnimationFrame(() => els.exactInput.focus());
  } else if (q.type === QUESTION_TYPES.MCQ) {
    clearElement(els.mcqOptionsList);
    els.mcqFeedbackRow.classList.add("hidden");
    els.mcqFeedbackMsg.className = "feedback-msg";
    els.mcqExplanationDisplay.classList.add("hidden");

    (q.choices || []).forEach((choiceText, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mcq-option-btn";
      btn.dataset.choiceIndex = String(idx);

      const letter = document.createElement("span");
      letter.className = "mcq-letter mono";
      letter.textContent = String(idx + 1);

      const body = document.createElement("div");
      body.className = "mcq-option-body rt-content";
      body.innerHTML = renderRichText(choiceText);

      btn.appendChild(letter);
      btn.appendChild(body);
      btn.addEventListener("click", () => handleMcqChoice(idx));
      els.mcqOptionsList.appendChild(btn);
    });
  }
}

async function handleFlashcardGrade(gotIt) {
  if (!currentQuestion || !flashcardRevealed) return;
  els.gradeAgainBtn.disabled = true;
  els.gradeGotItBtn.disabled = true;
  await recordAnswer(currentQuestion.id, gotIt);
  if (gotIt) {
    solvedCount += 1;
  } else {
    pullReplacementIntoQueue(currentQuestion);
  }
  els.gradeAgainBtn.disabled = false;
  els.gradeGotItBtn.disabled = false;
  advanceQueueOrFinish();
}

async function handleExactSubmit(e) {
  e.preventDefault();
  if (!currentQuestion || currentQuestion.type !== QUESTION_TYPES.EXACT) return;
  if (exactSettled) {
    advanceQueueOrFinish();
    return;
  }

  const val = els.exactInput.value;
  if (!val.trim()) return;

  const isCorrect = checkExactAnswer(val, currentQuestion.acceptedAnswers);
  if (isCorrect) {
    exactSettled = true;
    exactWasCorrect = true;
    els.exactInput.disabled = true;
    els.exactCheckBtn.disabled = true;
    els.exactFeedbackRow.classList.remove("hidden");
    els.exactFeedbackMsg.className = "feedback-msg is-ok";
    els.exactFeedbackMsg.textContent = "Correct!";
    els.exactSkipBtn.classList.add("hidden");

    await recordAnswer(currentQuestion.id, true);
    solvedCount += 1;
    updateProgressUI();

    if (currentQuestion.answer && currentQuestion.answer.trim()) {
      els.exactExplanationDisplay.innerHTML = renderRichText(currentQuestion.answer);
      els.exactExplanationDisplay.classList.remove("hidden");
      els.exactNextBtn.classList.remove("hidden");
      els.exactNextBtn.focus();
    } else {
      els.exactNextBtn.classList.remove("hidden");
      autoAdvanceTimer = setTimeout(advanceQueueOrFinish, 450);
    }
  } else {
    els.exactFeedbackRow.classList.remove("hidden");
    els.exactFeedbackMsg.className = "feedback-msg is-err";
    els.exactFeedbackMsg.textContent = "Not quite — try again, or reveal the answer.";
    els.exactSkipBtn.classList.remove("hidden");
    els.exactNextBtn.classList.add("hidden");
    els.exactInput.select();
  }
}

async function handleExactRevealAndSkip() {
  if (!currentQuestion || exactSettled) return;
  exactSettled = true;
  exactWasCorrect = false;
  els.exactInput.disabled = true;
  els.exactCheckBtn.disabled = true;
  els.exactSkipBtn.classList.add("hidden");

  await recordAnswer(currentQuestion.id, false);
  pullReplacementIntoQueue(currentQuestion);

  els.exactFeedbackRow.classList.remove("hidden");
  els.exactFeedbackMsg.className = "feedback-msg is-err";
  els.exactFeedbackMsg.textContent = `Accepted: ${(currentQuestion.acceptedAnswers || []).join("  |  ")}`;
  if (currentQuestion.answer && currentQuestion.answer.trim()) {
    els.exactExplanationDisplay.innerHTML = renderRichText(currentQuestion.answer);
    els.exactExplanationDisplay.classList.remove("hidden");
  }
  els.exactNextBtn.classList.remove("hidden");
  els.exactNextBtn.focus();
}

async function handleMcqChoice(chosenIdx) {
  if (!currentQuestion || currentQuestion.type !== QUESTION_TYPES.MCQ || mcqSettled) return;
  mcqSettled = true;
  const correctIdx = Number(currentQuestion.correctChoiceIndex) || 0;
  mcqWasCorrect = chosenIdx === correctIdx;

  els.mcqOptionsList.querySelectorAll(".mcq-option-btn").forEach((btn, idx) => {
    btn.disabled = true;
    if (idx === correctIdx) {
      btn.classList.add("is-correct");
    } else if (idx === chosenIdx && !mcqWasCorrect) {
      btn.classList.add("is-wrong");
    }
  });

  await recordAnswer(currentQuestion.id, mcqWasCorrect);
  if (mcqWasCorrect) {
    solvedCount += 1;
    updateProgressUI();
  } else {
    pullReplacementIntoQueue(currentQuestion);
  }

  els.mcqFeedbackRow.classList.remove("hidden");
  els.mcqFeedbackMsg.className = `feedback-msg ${mcqWasCorrect ? "is-ok" : "is-err"}`;
  els.mcqFeedbackMsg.textContent = mcqWasCorrect
    ? "Correct!"
    : `Incorrect — option ${correctIdx + 1} is right (won't count toward unlock).`;

  if (currentQuestion.answer && currentQuestion.answer.trim()) {
    els.mcqExplanationDisplay.innerHTML = renderRichText(currentQuestion.answer);
    els.mcqExplanationDisplay.classList.remove("hidden");
  } else {
    els.mcqExplanationDisplay.classList.add("hidden");
  }

  if (mcqWasCorrect && !(currentQuestion.answer && currentQuestion.answer.trim())) {
    autoAdvanceTimer = setTimeout(advanceQueueOrFinish, 450);
  } else {
    els.mcqNextBtn.focus();
  }
}

function resolveLauncherDestination(rawInput) {
  const query = String(rawInput || "").trim();
  if (!query) return null;
  if (/^https?:\/\//i.test(query)) {
    try {
      return new URL(query).href;
    } catch {
      // fall through to search
    }
  }
  if (!/\s/.test(query) && /^(?:localhost(?::\d+)?|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?)(?:[/?#].*)?$/i.test(query)) {
    return `https://${query}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

async function startQuizSession() {
  unlocked = false;
  solvedCount = 0;
  totalAttempts = 0;
  els.modeLabel.textContent = practiceMode ? "Practice Quiz" : "New Tab Quiz";
  els.quizLed.className = "status-led active";
  setHeaderTargetPill();

  const res = await sendQuizMessage("GET_QUIZ_STATE");
  quizState = res.quizState || createDefaultQuizState();

  if (!practiceMode && !quizState.enabled) {
    if (safeTargetUrl) {
      window.location.replace(safeTargetUrl);
      return;
    }
    showLauncher(quizState);
    return;
  }

  const eligible = getEligibleQuestions(quizState);
  if (eligible.length === 0) {
    showView("empty");
    return;
  }

  requiredCount = Math.min(eligible.length, Math.max(1, quizState.questionsPerTab || 2));
  const ordered = selectQuizQuestions(quizState, eligible.length);
  queue = ordered.slice(0, requiredCount);
  reservePool = ordered.slice(requiredCount);

  showView("quiz");
  renderCurrentQuestion(queue.shift());
}

// Event listeners
els.openBankTopBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_QUESTIONS_PAGE" }).catch(() => {});
});
let staleWorkerDetected = false;

els.emptyOpenBankBtn.addEventListener("click", () => {
  if (staleWorkerDetected) {
    chrome.runtime.reload();
    return;
  }
  chrome.runtime.sendMessage({ type: "OPEN_QUESTIONS_PAGE" }).catch(() => {});
});
els.emptyContinueBtn.addEventListener("click", () => finishQuizSession());
els.launcherManageBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_QUESTIONS_PAGE" }).catch(() => {});
});
els.launcherPracticeBtn.addEventListener("click", () => {
  practiceMode = true;
  startQuizSession().catch(() => {});
});

els.toggleHintBtn.addEventListener("click", () => {
  els.hintBox.classList.toggle("hidden");
});

els.scratchpadInput.addEventListener("input", syncScratchPreview);
els.toggleScratchPreviewBtn.addEventListener("click", () => {
  scratchPreviewForced = !scratchPreviewForced;
  syncScratchPreview();
});

els.revealSolutionBtn.addEventListener("click", () => {
  if (!currentQuestion || currentQuestion.type !== QUESTION_TYPES.FLASHCARD) return;
  flashcardRevealed = true;
  els.flashcardRevealBar.classList.add("hidden");
  els.solutionPanel.classList.remove("hidden");
  els.gradeGotItBtn.focus();
});

els.gradeAgainBtn.addEventListener("click", () => handleFlashcardGrade(false));
els.gradeGotItBtn.addEventListener("click", () => handleFlashcardGrade(true));

els.exactForm.addEventListener("submit", handleExactSubmit);
els.exactSkipBtn.addEventListener("click", handleExactRevealAndSkip);
els.exactNextBtn.addEventListener("click", advanceQueueOrFinish);
els.mcqNextBtn.addEventListener("click", advanceQueueOrFinish);

els.launcherSearchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const dest = resolveLauncherDestination(els.launcherSearchInput.value);
  if (dest) {
    window.location.href = dest;
  }
});

document.addEventListener("keydown", (e) => {
  if (els.quizCard.classList.contains("hidden") || !currentQuestion) return;

  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    if (currentQuestion.type === QUESTION_TYPES.FLASHCARD && !flashcardRevealed) {
      e.preventDefault();
      els.revealSolutionBtn.click();
    }
    return;
  }

  if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) {
    return;
  }

  const key = e.key.toLowerCase();
  if (key === "h" && !els.toggleHintBtn.classList.contains("hidden")) {
    e.preventDefault();
    els.toggleHintBtn.click();
    return;
  }

  if (currentQuestion.type === QUESTION_TYPES.FLASHCARD) {
    if (!flashcardRevealed && e.key === " ") {
      e.preventDefault();
      els.revealSolutionBtn.click();
    } else if (flashcardRevealed && e.key === "1") {
      e.preventDefault();
      els.gradeAgainBtn.click();
    } else if (flashcardRevealed && (e.key === "2" || e.key === "Enter")) {
      e.preventDefault();
      els.gradeGotItBtn.click();
    }
  } else if (currentQuestion.type === QUESTION_TYPES.EXACT && exactSettled && e.key === "Enter") {
    e.preventDefault();
    advanceQueueOrFinish();
  } else if (currentQuestion.type === QUESTION_TYPES.MCQ) {
    if (!mcqSettled && /^[1-6]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < (currentQuestion.choices || []).length) {
        e.preventDefault();
        handleMcqChoice(idx);
      }
    } else if (mcqSettled && e.key === "Enter") {
      e.preventDefault();
      advanceQueueOrFinish();
    }
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes[QUIZ_STORAGE_KEY]?.newValue) return;
  const nextQuiz = changes[QUIZ_STORAGE_KEY].newValue;
  quizState = nextQuiz;
  if (!practiceMode && !unlocked && !nextQuiz.enabled) {
    if (safeTargetUrl) {
      window.location.replace(safeTargetUrl);
    } else {
      showLauncher(nextQuiz);
    }
  }
});

startQuizSession().catch((err) => {
  if (isStaleWorkerError(err)) {
    staleWorkerDetected = true;
    const titleEl = els.emptyQuizView.querySelector("h1");
    const descEl = els.emptyQuizView.querySelector(".muted-text");
    if (titleEl) titleEl.textContent = "Extension update needed";
    if (descEl) {
      descEl.textContent =
        "The background service worker is still running an older version. Reload UntilDone to activate New Tab Quiz.";
    }
    els.emptyOpenBankBtn.textContent = "Reload extension";
  }
  showView("empty");
});
