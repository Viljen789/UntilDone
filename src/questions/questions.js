import {
  CHATBOT_PROVIDERS,
  QUESTION_TYPES,
  QUIZ_LIMITS,
  QUIZ_STORAGE_KEY,
} from "../shared/constants.js";
import {
  createDefaultQuizState,
  exportQuestionsPayload,
  getAllQuestionTags,
  getEligibleQuestions,
  parseTags,
} from "../shared/quiz-state.js";
import {
  AI_QUESTION_GENERATOR_PROMPT,
  BULK_JSON_TEMPLATE,
  BULK_TEXT_TEMPLATE,
  buildAiQuestionGeneratorPrompt,
  parseBulkJson,
  parseBulkText,
} from "../shared/quiz-bulk-parser.js";
import { renderRichText, stripFormattingForPreview } from "../shared/rich-text.js";
import {
  clearElement,
  copyTextToClipboard,
  createProviderIcon,
  isMacPlatform,
  isStaleWorkerError,
  isTypingTarget,
} from "../shared/ui-helpers.js";

const els = {
  quizLed: document.getElementById("quizLed"),
  quizModeToggleBtn: document.getElementById("quizModeToggleBtn"),
  quizPillDot: document.getElementById("quizPillDot"),
  quizModeToggleLabel: document.getElementById("quizModeToggleLabel"),
  practiceBtn: document.getElementById("practiceBtn"),
  openAiGeneratorBtn: document.getElementById("openAiGeneratorBtn"),
  openBulkModalBtn: document.getElementById("openBulkModalBtn"),
  importFileInput: document.getElementById("importFileInput"),
  exportBtn: document.getElementById("exportBtn"),
  newQuestionBtn: document.getElementById("newQuestionBtn"),
  statusBanner: document.getElementById("statusBanner"),

  searchInput: document.getElementById("searchInput"),
  typeFilterGroup: document.getElementById("typeFilterGroup"),
  sidebarTagChips: document.getElementById("sidebarTagChips"),
  emptyDeckCard: document.getElementById("emptyDeckCard"),
  loadStartersBtn: document.getElementById("loadStartersBtn"),
  emptyAiBtn: document.getElementById("emptyAiBtn"),
  emptyBulkBtn: document.getElementById("emptyBulkBtn"),
  emptyNewBtn: document.getElementById("emptyNewBtn"),

  bulkAddModal: document.getElementById("bulkAddModal"),
  bulkTabJson: document.getElementById("bulkTabJson"),
  bulkTabText: document.getElementById("bulkTabText"),
  bulkTabAi: document.getElementById("bulkTabAi"),
  bulkCloseBtn: document.getElementById("bulkCloseBtn"),
  bulkToolbar: document.getElementById("bulkToolbar"),
  bulkGrid: document.getElementById("bulkGrid"),
  bulkModalFooter: document.getElementById("bulkModalFooter"),
  bulkAiPane: document.getElementById("bulkAiPane"),
  aiCountSelect: document.getElementById("aiCountSelect"),
  aiTypeSelect: document.getElementById("aiTypeSelect"),
  aiTagsInput: document.getElementById("aiTagsInput"),
  aiTopicInput: document.getElementById("aiTopicInput"),
  aiPromptPreview: document.getElementById("aiPromptPreview"),
  aiCopyPromptBtn: document.getElementById("aiCopyPromptBtn"),
  aiProviderLinks: document.getElementById("aiProviderLinks"),
  aiGoToJsonBtn: document.getElementById("aiGoToJsonBtn"),
  bulkJsonActions: document.getElementById("bulkJsonActions"),
  bulkTextActions: document.getElementById("bulkTextActions"),
  bulkInsertJsonTemplateBtn: document.getElementById("bulkInsertJsonTemplateBtn"),
  bulkCopyAiPromptBtn: document.getElementById("bulkCopyAiPromptBtn"),
  bulkUploadJsonBtn: document.getElementById("bulkUploadJsonBtn"),
  bulkInsertTextTemplateBtn: document.getElementById("bulkInsertTextTemplateBtn"),
  bulkInput: document.getElementById("bulkInput"),
  bulkValidBadge: document.getElementById("bulkValidBadge"),
  bulkErrorBadge: document.getElementById("bulkErrorBadge"),
  bulkRepairedBadge: document.getElementById("bulkRepairedBadge"),
  bulkErrorList: document.getElementById("bulkErrorList"),
  bulkPreviewList: document.getElementById("bulkPreviewList"),
  bulkDefaultTagsInput: document.getElementById("bulkDefaultTagsInput"),
  bulkReplaceCheckbox: document.getElementById("bulkReplaceCheckbox"),
  bulkCancelBtn: document.getElementById("bulkCancelBtn"),
  bulkCommitBtn: document.getElementById("bulkCommitBtn"),
  bulkCommitLabel: document.getElementById("bulkCommitLabel"),
  bulkCommitKeycap: document.getElementById("bulkCommitKeycap"),
  questionList: document.getElementById("questionList"),

  editorHeading: document.getElementById("editorHeading"),
  questionTypeSegment: document.getElementById("questionTypeSegment"),
  formatToolbar: document.getElementById("formatToolbar"),

  promptInput: document.getElementById("promptInput"),
  promptPreview: document.getElementById("promptPreview"),

  flashcardSection: document.getElementById("flashcardSection"),
  solutionInput: document.getElementById("solutionInput"),
  solutionPreview: document.getElementById("solutionPreview"),

  exactSection: document.getElementById("exactSection"),
  acceptedAnswersInput: document.getElementById("acceptedAnswersInput"),
  exactExplanationInput: document.getElementById("exactExplanationInput"),
  exactExplanationPreview: document.getElementById("exactExplanationPreview"),

  mcqSection: document.getElementById("mcqSection"),
  mcqChoicesList: document.getElementById("mcqChoicesList"),
  addMcqChoiceBtn: document.getElementById("addMcqChoiceBtn"),
  mcqExplanationInput: document.getElementById("mcqExplanationInput"),
  mcqExplanationPreview: document.getElementById("mcqExplanationPreview"),

  hintInput: document.getElementById("hintInput"),
  hintPreview: document.getElementById("hintPreview"),
  tagsInput: document.getElementById("tagsInput"),
  questionEnabledCheckbox: document.getElementById("questionEnabledCheckbox"),
  deleteQuestionBtn: document.getElementById("deleteQuestionBtn"),
  duplicateQuestionBtn: document.getElementById("duplicateQuestionBtn"),
  saveQuestionBtn: document.getElementById("saveQuestionBtn"),
  saveKeycap: document.getElementById("saveKeycap"),
};

let quizState = createDefaultQuizState();
let editingId = null;
let currentType = QUESTION_TYPES.FLASHCARD;
let mcqChoices = ["", ""];
let mcqCorrectIndex = 0;
let typeFilter = "all";
let tagFilter = "";
let searchQuery = "";
let lastFocusedEditorInput = els.promptInput;
let bannerTimer = null;
let bulkMode = "json";
let lastBulkParse = { items: [], errors: [], repairedLatex: false };
let bulkParseTimer = null;

els.saveKeycap.textContent = isMacPlatform() ? "⌘S" : "Ctrl+S";
els.bulkCommitKeycap.textContent = isMacPlatform() ? "⌘↵" : "Ctrl↵";

async function sendQuizMessage(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) {
    throw new Error(response?.error || "Request failed.");
  }
  return response;
}

function showBanner(msg, kind = "info") {
  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
  if (kind === "error" && isStaleWorkerError(msg)) {
    clearElement(els.statusBanner);
    const span = document.createElement("span");
    span.textContent =
      "Extension background worker is out of date — reload the extension to save or toggle New Tab Quiz. ";
    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "btn btn-secondary btn-sm";
    reloadBtn.textContent = "Reload extension";
    reloadBtn.addEventListener("click", () => chrome.runtime.reload());
    els.statusBanner.append(span, reloadBtn);
    els.statusBanner.className = "banner banner-error";
    els.statusBanner.classList.remove("hidden");
    return;
  }
  els.statusBanner.textContent = msg;
  els.statusBanner.className = `banner banner-${kind}`;
  els.statusBanner.classList.remove("hidden");
  bannerTimer = setTimeout(() => {
    els.statusBanner.classList.add("hidden");
    bannerTimer = null;
  }, 4500);
}

function renderPreviewInto(container, source, emptyPlaceholder = "Live preview…") {
  const html = renderRichText(source);
  if (!html) {
    container.innerHTML = `<span class="preview-empty">${emptyPlaceholder}</span>`;
  } else {
    container.innerHTML = html;
  }
}

function updateAllPreviews() {
  renderPreviewInto(els.promptPreview, els.promptInput.value, "Prompt preview…");
  renderPreviewInto(els.solutionPreview, els.solutionInput.value, "Solution preview…");
  renderPreviewInto(
    els.exactExplanationPreview,
    els.exactExplanationInput.value,
    "Explanation preview…"
  );
  renderPreviewInto(
    els.mcqExplanationPreview,
    els.mcqExplanationInput.value,
    "Explanation preview…"
  );
  const hintVal = els.hintInput.value.trim();
  if (hintVal) {
    renderPreviewInto(els.hintPreview, hintVal, "");
    els.hintPreview.classList.remove("hidden");
  } else {
    els.hintPreview.classList.add("hidden");
  }
}

function setEditorType(nextType) {
  currentType = Object.values(QUESTION_TYPES).includes(nextType)
    ? nextType
    : QUESTION_TYPES.FLASHCARD;

  els.questionTypeSegment.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.qtype === currentType);
  });

  els.flashcardSection.classList.toggle("hidden", currentType !== QUESTION_TYPES.FLASHCARD);
  els.exactSection.classList.toggle("hidden", currentType !== QUESTION_TYPES.EXACT);
  els.mcqSection.classList.toggle("hidden", currentType !== QUESTION_TYPES.MCQ);
}

function renderMcqChoicesEditor() {
  clearElement(els.mcqChoicesList);
  els.addMcqChoiceBtn.disabled = mcqChoices.length >= QUIZ_LIMITS.MAX_MCQ_CHOICES;

  mcqChoices.forEach((choiceText, idx) => {
    const row = document.createElement("div");
    row.className = "mcq-choice-row";

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "mcqCorrectRadio";
    radio.checked = idx === mcqCorrectIndex;
    radio.title = "Mark as correct answer";
    radio.addEventListener("change", () => {
      mcqCorrectIndex = idx;
    });

    const inputWrap = document.createElement("div");
    inputWrap.className = "mcq-choice-input-wrap";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "clean-input";
    input.value = choiceText;
    input.placeholder = `Choice ${String.fromCharCode(65 + idx)} (supports $LaTeX$)…`;
    input.addEventListener("focus", () => {
      lastFocusedEditorInput = input;
    });

    const miniPreview = document.createElement("div");
    miniPreview.className = "mcq-choice-preview rt-content";
    const syncMini = () => {
      const html = renderRichText(input.value);
      miniPreview.innerHTML = html;
      miniPreview.classList.toggle("hidden", !html);
    };
    input.addEventListener("input", () => {
      mcqChoices[idx] = input.value;
      syncMini();
    });
    syncMini();

    inputWrap.appendChild(input);
    inputWrap.appendChild(miniPreview);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn-ghost btn-sm mcq-remove-btn";
    removeBtn.textContent = "×";
    removeBtn.title = "Remove choice";
    removeBtn.disabled = mcqChoices.length <= QUIZ_LIMITS.MIN_MCQ_CHOICES;
    removeBtn.addEventListener("click", () => {
      if (mcqChoices.length <= QUIZ_LIMITS.MIN_MCQ_CHOICES) return;
      mcqChoices.splice(idx, 1);
      if (mcqCorrectIndex >= mcqChoices.length) {
        mcqCorrectIndex = mcqChoices.length - 1;
      } else if (idx < mcqCorrectIndex) {
        mcqCorrectIndex -= 1;
      }
      renderMcqChoicesEditor();
    });

    row.appendChild(radio);
    row.appendChild(inputWrap);
    row.appendChild(removeBtn);
    els.mcqChoicesList.appendChild(row);
  });
}

function loadQuestionIntoEditor(question = null) {
  editingId = question?.id || null;
  els.editorHeading.textContent = editingId ? "Edit question" : "New question";
  els.deleteQuestionBtn.classList.toggle("hidden", !editingId);
  els.duplicateQuestionBtn.classList.toggle("hidden", !editingId);

  setEditorType(question?.type || QUESTION_TYPES.FLASHCARD);
  els.promptInput.value = question?.prompt || "";
  els.solutionInput.value =
    question?.type === QUESTION_TYPES.FLASHCARD ? question.answer || "" : "";
  els.acceptedAnswersInput.value =
    question?.type === QUESTION_TYPES.EXACT
      ? (question.acceptedAnswers || []).join("\n")
      : "";
  els.exactExplanationInput.value =
    question?.type === QUESTION_TYPES.EXACT ? question.answer || "" : "";
  els.mcqExplanationInput.value =
    question?.type === QUESTION_TYPES.MCQ ? question.answer || "" : "";

  mcqChoices =
    question?.type === QUESTION_TYPES.MCQ && Array.isArray(question.choices) && question.choices.length >= 2
      ? [...question.choices]
      : ["", ""];
  mcqCorrectIndex =
    question?.type === QUESTION_TYPES.MCQ
      ? Math.max(0, Math.min(mcqChoices.length - 1, Number(question.correctChoiceIndex) || 0))
      : 0;
  renderMcqChoicesEditor();

  els.hintInput.value = question?.hint || "";
  els.tagsInput.value = Array.isArray(question?.tags) ? question.tags.join(", ") : "";
  els.questionEnabledCheckbox.checked = question ? question.enabled !== false : true;

  lastFocusedEditorInput = els.promptInput;
  updateAllPreviews();
  renderSidebar();
}

function buildQuestionPayloadFromEditor({ asCopy = false } = {}) {
  const base = {
    id: asCopy ? undefined : editingId || undefined,
    type: currentType,
    prompt: els.promptInput.value,
    hint: els.hintInput.value,
    tags: parseTags(els.tagsInput.value),
    enabled: els.questionEnabledCheckbox.checked,
  };

  if (currentType === QUESTION_TYPES.FLASHCARD) {
    return { ...base, answer: els.solutionInput.value };
  }
  if (currentType === QUESTION_TYPES.EXACT) {
    return {
      ...base,
      acceptedAnswers: els.acceptedAnswersInput.value,
      answer: els.exactExplanationInput.value,
    };
  }
  return {
    ...base,
    choices: mcqChoices,
    correctChoiceIndex: mcqCorrectIndex,
    answer: els.mcqExplanationInput.value,
  };
}

function renderHeaderStatus() {
  const isOn = Boolean(quizState.enabled);
  const eligibleCount = getEligibleQuestions(quizState).length;
  els.quizLed.classList.toggle("active", isOn && eligibleCount > 0);
  els.quizLed.classList.toggle("warn", isOn && eligibleCount === 0);
  els.quizPillDot.classList.toggle("active", isOn && eligibleCount > 0);
  els.quizPillDot.classList.toggle("warn", isOn && eligibleCount === 0);
  els.quizModeToggleBtn.classList.toggle("is-on", isOn);
  els.quizModeToggleLabel.textContent = isOn
    ? eligibleCount > 0
      ? "New Tab Quiz: ON"
      : "New Tab Quiz: ON (no active Qs)"
    : "New Tab Quiz: OFF";
  els.practiceBtn.disabled = eligibleCount === 0;
}

function renderSidebar() {
  const questions = quizState.questions || [];
  els.emptyDeckCard.classList.toggle("hidden", questions.length > 0);
  els.exportBtn.disabled = questions.length === 0;

  // Tags bar
  const allTags = getAllQuestionTags(quizState);
  clearElement(els.sidebarTagChips);
  if (allTags.length === 0) {
    els.sidebarTagChips.classList.add("hidden");
    tagFilter = "";
  } else {
    els.sidebarTagChips.classList.remove("hidden");
    const addTagChip = (label, value) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tag-filter-chip${tagFilter === value ? " active" : ""}`;
      btn.textContent = label;
      btn.addEventListener("click", () => {
        tagFilter = tagFilter === value ? "" : value;
        renderSidebar();
      });
      els.sidebarTagChips.appendChild(btn);
    };
    addTagChip("All tags", "");
    for (const { tag } of allTags) {
      addTagChip(`#${tag}`, tag);
    }
  }

  const query = searchQuery.trim().toLowerCase();
  const filtered = questions.filter((q) => {
    if (typeFilter !== "all" && q.type !== typeFilter) return false;
    if (tagFilter && !(q.tags || []).includes(tagFilter)) return false;
    if (query) {
      const haystack = `${q.prompt} ${(q.tags || []).join(" ")}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  clearElement(els.questionList);
  if (questions.length > 0 && filtered.length === 0) {
    const noMatch = document.createElement("div");
    noMatch.className = "sidebar-empty-match";
    noMatch.textContent = "No questions match this filter.";
    els.questionList.appendChild(noMatch);
    return;
  }

  for (const q of filtered) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `question-item${q.id === editingId ? " active" : ""}${q.enabled === false ? " is-paused" : ""}`;

    const top = document.createElement("div");
    top.className = "question-item-top";

    const typeBadge = document.createElement("span");
    typeBadge.className = `q-type-badge q-type-${q.type}`;
    typeBadge.textContent =
      q.type === QUESTION_TYPES.EXACT
        ? "EXACT"
        : q.type === QUESTION_TYPES.MCQ
          ? "MCQ"
          : "CARD";
    top.appendChild(typeBadge);

    if (q.enabled === false) {
      const paused = document.createElement("span");
      paused.className = "q-meta-pill";
      paused.textContent = "Paused";
      top.appendChild(paused);
    } else if (q.stats?.seen > 0) {
      const statsPill = document.createElement("span");
      statsPill.className = "q-meta-pill mono";
      statsPill.textContent = `${q.stats.correct}/${q.stats.seen}`;
      top.appendChild(statsPill);
    }

    const preview = document.createElement("div");
    preview.className = "question-item-preview";
    preview.textContent = stripFormattingForPreview(q.prompt, 96) || "(Empty prompt)";

    item.appendChild(top);
    item.appendChild(preview);

    if (Array.isArray(q.tags) && q.tags.length > 0) {
      const tagsRow = document.createElement("div");
      tagsRow.className = "question-item-tags";
      for (const tag of q.tags.slice(0, 4)) {
        const chip = document.createElement("span");
        chip.className = "q-tag";
        chip.textContent = `#${tag}`;
        tagsRow.appendChild(chip);
      }
      item.appendChild(tagsRow);
    }

    item.addEventListener("click", () => {
      loadQuestionIntoEditor(q);
    });
    els.questionList.appendChild(item);
  }
}

function renderAll() {
  renderHeaderStatus();
  renderSidebar();
}

function insertSnippetIntoField(field, prefix, suffix, placeholder) {
  if (!field || !field.isConnected) {
    field = els.promptInput;
  }
  const start = typeof field.selectionStart === "number" ? field.selectionStart : field.value.length;
  const end = typeof field.selectionEnd === "number" ? field.selectionEnd : start;
  const selected = field.value.slice(start, end) || placeholder || "";
  const replacement = `${prefix}${selected}${suffix}`;
  field.value = `${field.value.slice(0, start)}${replacement}${field.value.slice(end)}`;
  field.focus();

  const selStart = start + prefix.length;
  const selEnd = selStart + selected.length;
  field.setSelectionRange?.(selStart, selEnd);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

// Track last focused editor field for formatting toolbar
for (const inputEl of [
  els.promptInput,
  els.solutionInput,
  els.acceptedAnswersInput,
  els.exactExplanationInput,
  els.mcqExplanationInput,
  els.hintInput,
]) {
  inputEl.addEventListener("focus", () => {
    lastFocusedEditorInput = inputEl;
  });
  inputEl.addEventListener("input", updateAllPreviews);
}

els.formatToolbar.querySelectorAll(".tool-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    insertSnippetIntoField(
      lastFocusedEditorInput,
      btn.dataset.prefix || "",
      btn.dataset.suffix || "",
      btn.dataset.placeholder || ""
    );
  });
});

els.questionTypeSegment.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => setEditorType(btn.dataset.qtype));
});

els.addMcqChoiceBtn.addEventListener("click", () => {
  if (mcqChoices.length >= QUIZ_LIMITS.MAX_MCQ_CHOICES) return;
  mcqChoices.push("");
  renderMcqChoicesEditor();
});

els.typeFilterGroup.querySelectorAll(".filter-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    typeFilter = tab.dataset.typeFilter || "all";
    els.typeFilterGroup.querySelectorAll(".filter-tab").forEach((t) => {
      t.classList.toggle("active", t === tab);
    });
    renderSidebar();
  });
});

els.searchInput.addEventListener("input", () => {
  searchQuery = els.searchInput.value;
  renderSidebar();
});

els.quizModeToggleBtn.addEventListener("click", async () => {
  try {
    const res = await sendQuizMessage("UPDATE_QUIZ_SETTINGS", {
      patch: { enabled: !quizState.enabled },
    });
    quizState = res.quizState;
    renderAll();
  } catch (err) {
    showBanner(err.message, "error");
  }
});

els.practiceBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "OPEN_PRACTICE_QUIZ" }).catch(() => {});
});

els.newQuestionBtn.addEventListener("click", () => {
  loadQuestionIntoEditor(null);
  els.promptInput.focus();
});

els.emptyNewBtn.addEventListener("click", () => {
  loadQuestionIntoEditor(null);
  els.promptInput.focus();
});

els.loadStartersBtn.addEventListener("click", async () => {
  try {
    const res = await sendQuizMessage("LOAD_STARTER_QUESTIONS");
    quizState = res.quizState;
    renderAll();
    if (quizState.questions.length > 0) {
      loadQuestionIntoEditor(quizState.questions[0]);
    }
    showBanner("Loaded 3 LaTeX starter questions.", "success");
  } catch (err) {
    showBanner(err.message, "error");
  }
});

async function saveCurrentQuestion({ asCopy = false } = {}) {
  try {
    const prevIds = new Set((quizState.questions || []).map((q) => q.id));
    const question = buildQuestionPayloadFromEditor({ asCopy });
    const res = await sendQuizMessage("SAVE_QUIZ_QUESTION", { question });
    quizState = res.quizState;

    const saved = asCopy || !editingId
      ? (quizState.questions || []).find((q) => !prevIds.has(q.id)) || quizState.questions[0]
      : (quizState.questions || []).find((q) => q.id === editingId);

    renderAll();
    if (saved) {
      loadQuestionIntoEditor(saved);
    }
    showBanner(asCopy ? "Question duplicated." : "Question saved.", "success");
  } catch (err) {
    showBanner(err.message, "error");
  }
}

els.saveQuestionBtn.addEventListener("click", () => saveCurrentQuestion());
els.duplicateQuestionBtn.addEventListener("click", () => saveCurrentQuestion({ asCopy: true }));

els.deleteQuestionBtn.addEventListener("click", async () => {
  if (!editingId) return;
  try {
    const res = await sendQuizMessage("DELETE_QUIZ_QUESTION", { questionId: editingId });
    quizState = res.quizState;
    loadQuestionIntoEditor(quizState.questions?.[0] || null);
    renderAll();
    showBanner("Question deleted.", "success");
  } catch (err) {
    showBanner(err.message, "error");
  }
});

els.exportBtn.addEventListener("click", () => {
  const payload = exportQuestionsPayload(quizState);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `untildone-questions-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

function renderBulkPreviewCards(items) {
  clearElement(els.bulkPreviewList);
  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "preview-empty";
    empty.textContent = els.bulkInput.value.trim()
      ? "Fix the errors above to preview valid cards."
      : "Paste JSON or Quick Text on the left to preview rendered LaTeX cards before adding.";
    els.bulkPreviewList.appendChild(empty);
    return;
  }

  const MAX_PREVIEW_CARDS = 40;
  items.slice(0, MAX_PREVIEW_CARDS).forEach((q, idx) => {
    const card = document.createElement("article");
    card.className = "bulk-preview-card";

    const head = document.createElement("div");
    head.className = "bulk-card-head";

    const num = document.createElement("span");
    num.className = "q-meta-pill mono";
    num.textContent = `#${idx + 1}`;

    const badge = document.createElement("span");
    badge.className = `q-type-badge q-type-${q.type}`;
    badge.textContent =
      q.type === QUESTION_TYPES.EXACT
        ? "EXACT"
        : q.type === QUESTION_TYPES.MCQ
          ? "MCQ"
          : "CARD";

    head.append(num, badge);
    if (Array.isArray(q.tags) && q.tags.length > 0) {
      const tags = document.createElement("span");
      tags.className = "q-tag";
      tags.textContent = q.tags.map((t) => `#${t}`).join(" ");
      head.appendChild(tags);
    }

    const promptDiv = document.createElement("div");
    promptDiv.className = "bulk-card-prompt rt-content";
    promptDiv.innerHTML = renderRichText(q.prompt);

    const answerDiv = document.createElement("div");
    answerDiv.className = "bulk-card-answer rt-content";
    if (q.type === QUESTION_TYPES.FLASHCARD) {
      answerDiv.innerHTML = renderRichText(q.answer);
    } else if (q.type === QUESTION_TYPES.EXACT) {
      const strong = document.createElement("span");
      strong.className = "mono";
      strong.textContent = `Accepted: ${(q.acceptedAnswers || []).join(" | ")}`;
      answerDiv.appendChild(strong);
    } else if (q.type === QUESTION_TYPES.MCQ) {
      const list = document.createElement("div");
      list.className = "bulk-card-choices";
      (q.choices || []).forEach((choice, cIdx) => {
        const line = document.createElement("div");
        line.className = `bulk-card-choice${cIdx === q.correctChoiceIndex ? " is-correct" : ""}`;
        const prefix = document.createElement("span");
        prefix.className = "mono";
        prefix.textContent = cIdx === q.correctChoiceIndex ? "✓" : `${String.fromCharCode(65 + cIdx)}.`;
        const body = document.createElement("span");
        body.innerHTML = renderRichText(choice);
        line.append(prefix, body);
        list.appendChild(line);
      });
      answerDiv.appendChild(list);
    }

    card.append(head, promptDiv, answerDiv);
    els.bulkPreviewList.appendChild(card);
  });

  if (items.length > MAX_PREVIEW_CARDS) {
    const more = document.createElement("div");
    more.className = "preview-empty";
    more.textContent = `+ ${items.length - MAX_PREVIEW_CARDS} more valid questions ready to add.`;
    els.bulkPreviewList.appendChild(more);
  }
}

function runBulkParseNow() {
  const defaultTags = parseTags(els.bulkDefaultTagsInput.value);
  const raw = els.bulkInput.value;
  lastBulkParse =
    bulkMode === "json"
      ? parseBulkJson(raw, { defaultTags })
      : parseBulkText(raw, { defaultTags });

  const validCount = lastBulkParse.items.length;
  const errCount = lastBulkParse.errors.length;

  els.bulkValidBadge.textContent = `${validCount} valid`;
  els.bulkErrorBadge.textContent = `${errCount} error${errCount === 1 ? "" : "s"}`;
  els.bulkErrorBadge.classList.toggle("hidden", errCount === 0);
  els.bulkRepairedBadge.classList.toggle("hidden", !lastBulkParse.repairedLatex);

  clearElement(els.bulkErrorList);
  if (errCount > 0) {
    els.bulkErrorList.classList.remove("hidden");
    for (const err of lastBulkParse.errors.slice(0, 12)) {
      const li = document.createElement("li");
      const prefix = err.index > 0 ? `#${err.index}: ` : "";
      const snippet = err.preview ? ` ("${err.preview}…")` : "";
      li.textContent = `${prefix}${err.message}${snippet}`;
      els.bulkErrorList.appendChild(li);
    }
  } else {
    els.bulkErrorList.classList.add("hidden");
  }

  els.bulkCommitBtn.disabled = validCount === 0;
  els.bulkCommitLabel.textContent = `Add ${validCount} question${validCount === 1 ? "" : "s"}`;
  renderBulkPreviewCards(lastBulkParse.items);
}

function scheduleBulkParse() {
  if (bulkParseTimer) clearTimeout(bulkParseTimer);
  bulkParseTimer = setTimeout(() => {
    bulkParseTimer = null;
    runBulkParseNow();
  }, 120);
}

function buildCurrentAiPrompt() {
  return buildAiQuestionGeneratorPrompt({
    topic: els.aiTopicInput?.value || "",
    count: els.aiCountSelect?.value || 10,
    focusType: els.aiTypeSelect?.value || "mix",
    tags: els.aiTagsInput?.value || "",
  });
}

function updateAiPromptPreview() {
  if (!els.aiPromptPreview) return;
  els.aiPromptPreview.textContent = buildCurrentAiPrompt();
}

function renderAiProviderButtons() {
  if (!els.aiProviderLinks) return;
  clearElement(els.aiProviderLinks);
  for (const provider of CHATBOT_PROVIDERS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-secondary btn-sm ai-provider-btn";
    btn.title = `Copy & paste prompt into ${provider.name}`;
    btn.appendChild(createProviderIcon(provider.id));
    const label = document.createElement("span");
    label.textContent = provider.name;
    btn.appendChild(label);

    btn.addEventListener("click", async () => {
      const prompt = buildCurrentAiPrompt();
      try {
        await copyTextToClipboard(prompt);
      } catch {
        // Ignore clipboard error; prefill still runs
      }
      try {
        await sendQuizMessage("OPEN_VERIFIER_TAB", {
          providerId: provider.id,
          prompt,
          autoSend: false,
        });
      } catch {
        chrome.tabs?.create?.({ url: provider.url }).catch(() => {});
      }
      showBanner(
        `Prompt copied & pasted into ${provider.name} — attach any notes and press Enter, then paste the JSON back here.`,
        "success"
      );
    });
    els.aiProviderLinks.appendChild(btn);
  }
}

function setBulkMode(mode) {
  bulkMode = mode === "text" || mode === "ai" ? mode : "json";
  const isJson = bulkMode === "json";
  const isText = bulkMode === "text";
  const isAi = bulkMode === "ai";

  els.bulkTabJson.classList.toggle("active", isJson);
  els.bulkTabJson.setAttribute("aria-selected", String(isJson));
  els.bulkTabText.classList.toggle("active", isText);
  els.bulkTabText.setAttribute("aria-selected", String(isText));
  els.bulkTabAi?.classList.toggle("active", isAi);
  els.bulkTabAi?.setAttribute("aria-selected", String(isAi));

  els.bulkAiPane?.classList.toggle("hidden", !isAi);
  els.bulkToolbar?.classList.toggle("hidden", isAi);
  els.bulkGrid?.classList.toggle("hidden", isAi);
  els.bulkModalFooter?.classList.toggle("hidden", isAi);

  if (isAi) {
    updateAiPromptPreview();
    return;
  }

  els.bulkJsonActions.classList.toggle("hidden", !isJson);
  els.bulkTextActions.classList.toggle("hidden", isJson);
  els.bulkInput.placeholder = isJson
    ? 'Paste a JSON array of questions (supports ```json fences and auto-repairs single-backslash LaTeX)…'
    : "Q: Your question ($LaTeX$ supported directly)\nA: Answer\n---\nQ: Evaluate $$\\int_0^1 x\\,dx$$\nExact: 0.5 | 1/2";
  runBulkParseNow();
}

function openBulkModal(mode = bulkMode) {
  setBulkMode(mode);
  els.bulkAddModal.classList.remove("hidden");
  requestAnimationFrame(() => {
    if (bulkMode === "ai") {
      els.aiTopicInput?.focus();
    } else {
      els.bulkInput.focus();
    }
  });
}

function closeBulkModal() {
  els.bulkAddModal.classList.add("hidden");
}

els.openAiGeneratorBtn?.addEventListener("click", () => openBulkModal("ai"));
els.emptyAiBtn?.addEventListener("click", () => openBulkModal("ai"));
els.openBulkModalBtn.addEventListener("click", () => openBulkModal("json"));
els.emptyBulkBtn.addEventListener("click", () => openBulkModal("json"));
els.bulkCloseBtn.addEventListener("click", closeBulkModal);
els.bulkCancelBtn.addEventListener("click", closeBulkModal);
els.bulkAddModal.addEventListener("click", (e) => {
  if (e.target === els.bulkAddModal) closeBulkModal();
});
els.bulkTabJson.addEventListener("click", () => setBulkMode("json"));
els.bulkTabText.addEventListener("click", () => setBulkMode("text"));
els.bulkTabAi?.addEventListener("click", () => setBulkMode("ai"));
els.aiCountSelect?.addEventListener("change", updateAiPromptPreview);
els.aiTypeSelect?.addEventListener("change", updateAiPromptPreview);
els.aiTagsInput?.addEventListener("input", updateAiPromptPreview);
els.aiTopicInput?.addEventListener("input", updateAiPromptPreview);
els.aiGoToJsonBtn?.addEventListener("click", () => {
  setBulkMode("json");
  requestAnimationFrame(() => els.bulkInput.focus());
});
let aiGeneratorCopyTimer = null;
els.aiCopyPromptBtn?.addEventListener("click", async () => {
  try {
    await copyTextToClipboard(buildCurrentAiPrompt());
    els.aiCopyPromptBtn.textContent = "Copied!";
    if (aiGeneratorCopyTimer) clearTimeout(aiGeneratorCopyTimer);
    aiGeneratorCopyTimer = setTimeout(() => {
      els.aiCopyPromptBtn.textContent = "Copy prompt";
      aiGeneratorCopyTimer = null;
    }, 1800);
  } catch (err) {
    showBanner(err.message, "error");
  }
});
renderAiProviderButtons();
updateAiPromptPreview();
els.bulkInput.addEventListener("input", scheduleBulkParse);
els.bulkDefaultTagsInput.addEventListener("input", scheduleBulkParse);

els.bulkInsertJsonTemplateBtn.addEventListener("click", () => {
  els.bulkInput.value = BULK_JSON_TEMPLATE;
  runBulkParseNow();
  els.bulkInput.focus();
});

els.bulkInsertTextTemplateBtn.addEventListener("click", () => {
  els.bulkInput.value = BULK_TEXT_TEMPLATE;
  runBulkParseNow();
  els.bulkInput.focus();
});

let aiPromptResetTimer = null;
els.bulkCopyAiPromptBtn.addEventListener("click", async () => {
  try {
    await copyTextToClipboard(AI_QUESTION_GENERATOR_PROMPT);
    els.bulkCopyAiPromptBtn.textContent = "Copied AI prompt!";
    if (aiPromptResetTimer) clearTimeout(aiPromptResetTimer);
    aiPromptResetTimer = setTimeout(() => {
      els.bulkCopyAiPromptBtn.textContent = "Copy AI prompt";
      aiPromptResetTimer = null;
    }, 2000);
  } catch (err) {
    showBanner(err.message, "error");
  }
});

els.bulkUploadJsonBtn.addEventListener("click", () => {
  els.importFileInput.value = "";
  els.importFileInput.click();
});

els.importFileInput.addEventListener("change", async () => {
  const file = els.importFileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    setBulkMode("json");
    els.bulkInput.value = text;
    runBulkParseNow();
  } catch (err) {
    showBanner(`Could not read file: ${err.message}`, "error");
  }
});

els.bulkCommitBtn.addEventListener("click", async () => {
  runBulkParseNow();
  if (lastBulkParse.items.length === 0) return;
  els.bulkCommitBtn.disabled = true;
  try {
    const res = await sendQuizMessage("IMPORT_QUIZ_QUESTIONS", {
      items: lastBulkParse.items,
      replace: els.bulkReplaceCheckbox.checked,
    });
    quizState = res.quizState;
    els.bulkInput.value = "";
    els.bulkReplaceCheckbox.checked = false;
    closeBulkModal();
    renderAll();
    if (quizState.questions?.length > 0 && (!editingId || !quizState.questions.some((q) => q.id === editingId))) {
      loadQuestionIntoEditor(quizState.questions[0]);
    }
    const skipNote = res.skippedCount > 0 ? ` (${res.skippedCount} skipped)` : "";
    showBanner(`Added ${res.importedCount} question(s)${skipNote}.`, "success");
  } catch (err) {
    showBanner(err.message, "error");
  } finally {
    els.bulkCommitBtn.disabled = lastBulkParse.items.length === 0;
  }
});

document.addEventListener("keydown", (e) => {
  const bulkOpen = !els.bulkAddModal.classList.contains("hidden");
  if (bulkOpen) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeBulkModal();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && bulkMode !== "ai" && !els.bulkCommitBtn.disabled) {
      e.preventDefault();
      els.bulkCommitBtn.click();
    }
    return;
  }

  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    saveCurrentQuestion();
    return;
  }
  if (!e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target)) {
    const key = e.key.toLowerCase();
    if (key === "n") {
      e.preventDefault();
      els.newQuestionBtn.click();
    } else if (key === "b") {
      e.preventDefault();
      openBulkModal("json");
    } else if (key === "g") {
      e.preventDefault();
      openBulkModal("ai");
    }
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[QUIZ_STORAGE_KEY]?.newValue) {
    quizState = changes[QUIZ_STORAGE_KEY].newValue;
    renderAll();
  }
});

const urlParams = new URLSearchParams(window.location.search);
const openBulkOnLoad = urlParams.get("bulk") === "1";
const openAiOnLoad = urlParams.get("ai") === "1";

sendQuizMessage("GET_QUIZ_STATE")
  .then((res) => {
    quizState = res.quizState || createDefaultQuizState();
    renderAll();
    if (quizState.questions?.length > 0) {
      loadQuestionIntoEditor(quizState.questions[0]);
    } else {
      loadQuestionIntoEditor(null);
    }
    if (openAiOnLoad) {
      openBulkModal("ai");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (openBulkOnLoad) {
      openBulkModal("json");
      window.history.replaceState({}, "", window.location.pathname);
    }
  })
  .catch((err) => showBanner(err.message, "error"));
