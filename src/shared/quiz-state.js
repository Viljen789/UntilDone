import {
  DEFAULT_QUIZ_SETTINGS,
  QUESTION_TYPES,
  QUIZ_LIMITS,
} from "./constants.js";
import { createRandomId } from "./state.js";

const VALID_TYPES = new Set(Object.values(QUESTION_TYPES));
const SPACED_INTERVALS_MS = [
  10 * 60_000,       // streak 1 -> 10m
  60 * 60_000,       // streak 2 -> 1h
  6 * 60 * 60_000,   // streak 3 -> 6h
  24 * 60 * 60_000,  // streak 4 -> 1d
  3 * 24 * 60 * 60_000, // streak 5 -> 3d
  7 * 24 * 60 * 60_000, // streak 6+ -> 7d
];

export const STARTER_QUIZ_QUESTIONS = [
  {
    type: QUESTION_TYPES.FLASHCARD,
    prompt:
      "State **Cauchy's Integral Formula** for a holomorphic function $f$ inside and on a simple closed positively oriented contour $\\gamma$.",
    answer:
      "For any point $z_0$ strictly inside $\\gamma$:\n\n$$f(z_0) = \\frac{1}{2\\pi i} \\oint_{\\gamma} \\frac{f(z)}{z - z_0}\\,dz$$",
    hint: "Relates $f(z_0)$ to a contour integral divided by $2\\pi i$.",
    tags: ["math", "complex-analysis"],
    enabled: true,
  },
  {
    type: QUESTION_TYPES.EXACT,
    prompt:
      "Evaluate the definite integral:\n\n$$\\int_{0}^{\\pi/2} \\cos(x)\\,dx$$",
    acceptedAnswers: ["1", "1.0"],
    answer:
      "Since $\\frac{d}{dx}\\sin(x) = \\cos(x)$, we get $\\sin(\\pi/2) - \\sin(0) = 1 - 0 = 1$.",
    hint: "Find an antiderivative of $\\cos(x)$.",
    tags: ["math", "calculus"],
    enabled: true,
  },
  {
    type: QUESTION_TYPES.MCQ,
    prompt:
      "What is the worst-case time complexity of **Merge Sort** on an array of length $n$?",
    choices: ["$O(n)$", "$O(n \\log n)$", "$O(n^2)$", "$O(\\log n)$"],
    correctChoiceIndex: 1,
    answer:
      "Merge Sort recursively splits the input in half ($\\log_2 n$ levels) and performs $O(n)$ merge work per level.",
    hint: "Think about the recurrence $T(n) = 2T(n/2) + \\Theta(n)$.",
    tags: ["cs", "algorithms"],
    enabled: true,
  },
];

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function normalizeTag(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 32);
}

export function parseTags(raw) {
  const items = Array.isArray(raw) ? raw : String(raw || "").split(/[\n,;]+/);
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const tag = normalizeTag(String(item || ""));
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}

export function createDefaultQuizState() {
  return {
    enabled: DEFAULT_QUIZ_SETTINGS.enabled,
    questionsPerTab: DEFAULT_QUIZ_SETTINGS.questionsPerTab,
    gracePeriodMin: DEFAULT_QUIZ_SETTINGS.gracePeriodMin,
    graceUntil: null,
    activeTags: [],
    questions: [],
    stats: {
      tabsUnlocked: 0,
      totalAnswered: 0,
      totalCorrect: 0,
    },
  };
}

export function sanitizeQuizSettings(raw = {}, fallback = DEFAULT_QUIZ_SETTINGS) {
  const enabled =
    typeof raw.enabled === "boolean" ? raw.enabled : Boolean(fallback.enabled);
  const questionsPerTab = clampInt(
    raw.questionsPerTab,
    QUIZ_LIMITS.MIN_QUESTIONS_PER_TAB,
    QUIZ_LIMITS.MAX_QUESTIONS_PER_TAB,
    fallback.questionsPerTab ?? DEFAULT_QUIZ_SETTINGS.questionsPerTab
  );
  const gracePeriodMin = clampInt(
    raw.gracePeriodMin,
    QUIZ_LIMITS.MIN_GRACE_MIN,
    QUIZ_LIMITS.MAX_GRACE_MIN,
    fallback.gracePeriodMin ?? DEFAULT_QUIZ_SETTINGS.gracePeriodMin
  );
  const activeTags = Array.isArray(raw.activeTags)
    ? parseTags(raw.activeTags)
    : Array.isArray(fallback.activeTags)
      ? parseTags(fallback.activeTags)
      : [];

  return {
    enabled,
    questionsPerTab,
    gracePeriodMin,
    activeTags,
  };
}

function parseAcceptedAnswers(raw) {
  const list = Array.isArray(raw)
    ? raw
    : String(raw || "").split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const cleaned = String(item || "").trim().slice(0, 500);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 20) break;
  }
  return out;
}

export function normalizeQuestionInput(raw, existing = null, now = Date.now()) {
  const type = VALID_TYPES.has(raw?.type) ? raw.type : QUESTION_TYPES.FLASHCARD;
  const prompt = String(raw?.prompt || "").trim().slice(0, 8000);
  if (!prompt) {
    throw new Error("Question prompt cannot be empty.");
  }

  const hint = String(raw?.hint || "").trim().slice(0, 2000);
  const tags = parseTags(raw?.tags ?? existing?.tags ?? []);
  const enabled =
    typeof raw?.enabled === "boolean"
      ? raw.enabled
      : typeof existing?.enabled === "boolean"
        ? existing.enabled
        : true;

  let answer = "";
  let acceptedAnswers = [];
  let choices = [];
  let correctChoiceIndex = 0;

  if (type === QUESTION_TYPES.FLASHCARD) {
    answer = String(raw?.answer || "").trim().slice(0, 8000);
    if (!answer) {
      throw new Error("Flashcards require a reference solution.");
    }
  } else if (type === QUESTION_TYPES.EXACT) {
    acceptedAnswers = parseAcceptedAnswers(raw?.acceptedAnswers);
    if (acceptedAnswers.length === 0) {
      throw new Error("Exact-answer questions require at least one accepted answer.");
    }
    answer = String(raw?.answer || "").trim().slice(0, 8000);
  } else if (type === QUESTION_TYPES.MCQ) {
    const rawChoices = Array.isArray(raw?.choices) ? raw.choices : [];
    choices = rawChoices
      .map((c) => String(c || "").trim().slice(0, 2000))
      .filter(Boolean)
      .slice(0, QUIZ_LIMITS.MAX_MCQ_CHOICES);
    if (choices.length < QUIZ_LIMITS.MIN_MCQ_CHOICES) {
      throw new Error("Multiple choice questions require at least 2 non-empty choices.");
    }
    const idx = Number(raw?.correctChoiceIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= choices.length) {
      throw new Error("Select a valid correct choice.");
    }
    correctChoiceIndex = idx;
    answer = String(raw?.answer || "").trim().slice(0, 8000);
  }

  const prevStats = existing?.stats || {};
  return {
    id: existing?.id || createRandomId("q"),
    type,
    prompt,
    answer,
    acceptedAnswers,
    choices,
    correctChoiceIndex,
    hint,
    tags,
    enabled,
    createdAt: typeof existing?.createdAt === "number" ? existing.createdAt : now,
    updatedAt: now,
    stats: {
      seen: Number(prevStats.seen) || 0,
      correct: Number(prevStats.correct) || 0,
      missed: Number(prevStats.missed) || 0,
      streak: Number(prevStats.streak) || 0,
      lastSeenAt: typeof prevStats.lastSeenAt === "number" ? prevStats.lastSeenAt : null,
      dueAt: typeof prevStats.dueAt === "number" ? prevStats.dueAt : null,
    },
  };
}

export function updateQuizSettingsState(currentState, patch = {}, now = Date.now()) {
  const base = currentState || createDefaultQuizState();
  const merged = sanitizeQuizSettings(
    {
      enabled: patch.enabled ?? base.enabled,
      questionsPerTab: patch.questionsPerTab ?? base.questionsPerTab,
      gracePeriodMin: patch.gracePeriodMin ?? base.gracePeriodMin,
      activeTags: patch.activeTags ?? base.activeTags,
    },
    base
  );

  let graceUntil = base.graceUntil ?? null;
  if (!merged.enabled || merged.gracePeriodMin === 0) {
    graceUntil = null;
  } else if (typeof graceUntil === "number" && graceUntil <= now) {
    graceUntil = null;
  }

  return {
    ...base,
    ...merged,
    graceUntil,
  };
}

export function upsertQuestionState(currentState, rawQuestion, now = Date.now()) {
  const base = currentState || createDefaultQuizState();
  const questions = Array.isArray(base.questions) ? base.questions : [];
  const existingIdx = rawQuestion?.id
    ? questions.findIndex((q) => q.id === rawQuestion.id)
    : -1;
  const existing = existingIdx >= 0 ? questions[existingIdx] : null;

  if (!existing && questions.length >= QUIZ_LIMITS.MAX_QUESTIONS) {
    throw new Error(`Question bank limit (${QUIZ_LIMITS.MAX_QUESTIONS}) reached.`);
  }

  const normalized = normalizeQuestionInput(rawQuestion, existing, now);
  const nextQuestions =
    existingIdx >= 0
      ? questions.map((q, idx) => (idx === existingIdx ? normalized : q))
      : [normalized, ...questions];

  return {
    ...base,
    questions: nextQuestions,
  };
}

export function deleteQuestionState(currentState, questionId) {
  const base = currentState || createDefaultQuizState();
  const questions = (base.questions || []).filter((q) => q.id !== questionId);
  const remainingTags = new Set();
  for (const q of questions) {
    for (const t of q.tags || []) {
      remainingTags.add(t);
    }
  }
  const activeTags = (base.activeTags || []).filter((t) => remainingTags.has(t));
  return {
    ...base,
    questions,
    activeTags,
  };
}

export function toggleQuestionEnabledState(currentState, questionId, enabled) {
  const base = currentState || createDefaultQuizState();
  const questions = (base.questions || []).map((q) => {
    if (q.id !== questionId) return q;
    const nextEnabled = typeof enabled === "boolean" ? enabled : q.enabled === false;
    return { ...q, enabled: nextEnabled };
  });
  return {
    ...base,
    questions,
  };
}

export function importQuestionsState(
  currentState,
  rawInput,
  { replace = false } = {},
  now = Date.now()
) {
  const base = currentState || createDefaultQuizState();
  const rawItems = Array.isArray(rawInput)
    ? rawInput
    : Array.isArray(rawInput?.questions)
      ? rawInput.questions
      : null;
  if (!rawItems) {
    throw new Error("Import payload must be a JSON array or an object with a questions array.");
  }

  const nextQuestions = replace ? [] : [...(base.questions || [])];
  let importedCount = 0;
  let skippedCount = 0;

  for (const item of rawItems) {
    if (nextQuestions.length >= QUIZ_LIMITS.MAX_QUESTIONS) {
      skippedCount += 1;
      continue;
    }
    try {
      const normalized = normalizeQuestionInput(
        { ...item, id: undefined },
        null,
        now
      );
      nextQuestions.push(normalized);
      importedCount += 1;
    } catch {
      skippedCount += 1;
    }
  }

  const remainingTags = new Set();
  for (const q of nextQuestions) {
    for (const t of q.tags || []) {
      remainingTags.add(t);
    }
  }
  const activeTags = (base.activeTags || []).filter((t) => remainingTags.has(t));

  return {
    state: {
      ...base,
      questions: nextQuestions,
      activeTags,
    },
    importedCount,
    skippedCount,
  };
}

export function exportQuestionsPayload(state) {
  const questions = (state?.questions || []).map((q) => ({
    type: q.type,
    prompt: q.prompt,
    answer: q.answer || "",
    acceptedAnswers: Array.isArray(q.acceptedAnswers) ? [...q.acceptedAnswers] : [],
    choices: Array.isArray(q.choices) ? [...q.choices] : [],
    correctChoiceIndex: Number(q.correctChoiceIndex) || 0,
    hint: q.hint || "",
    tags: Array.isArray(q.tags) ? [...q.tags] : [],
    enabled: q.enabled !== false,
  }));

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    questions,
  };
}

export function loadStarterQuestionsState(currentState, now = Date.now()) {
  const base = currentState || createDefaultQuizState();
  const existingPrompts = new Set(
    (base.questions || []).map((q) => String(q.prompt || "").trim())
  );
  const toAdd = [];
  for (const starter of STARTER_QUIZ_QUESTIONS) {
    if (existingPrompts.has(starter.prompt.trim())) continue;
    toAdd.push(normalizeQuestionInput(starter, null, now));
  }
  if (toAdd.length === 0) return base;
  return {
    ...base,
    questions: [...(base.questions || []), ...toAdd].slice(0, QUIZ_LIMITS.MAX_QUESTIONS),
  };
}

export function normalizeExactAnswer(text) {
  let value = String(text ?? "")
    .trim()
    .replace(/\u2212/g, "-");
  if (value.startsWith("$$") && value.endsWith("$$") && value.length > 4) {
    value = value.slice(2, -2);
  } else if (value.startsWith("$") && value.endsWith("$") && value.length > 2) {
    value = value.slice(1, -1);
  } else if (value.startsWith("\\(") && value.endsWith("\\)") && value.length > 4) {
    value = value.slice(2, -2);
  }
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function checkExactAnswer(userInput, acceptedAnswers) {
  const normalizedInput = normalizeExactAnswer(userInput);
  if (!normalizedInput || !Array.isArray(acceptedAnswers)) return false;
  return acceptedAnswers.some((ans) => {
    const normalizedAns = normalizeExactAnswer(ans);
    return normalizedAns.length > 0 && normalizedAns === normalizedInput;
  });
}

export function getAllQuestionTags(state) {
  const counts = new Map();
  for (const q of state?.questions || []) {
    for (const tag of q.tags || []) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, count }));
}

export function getEligibleQuestions(state) {
  const questions = state?.questions || [];
  const activeTags = Array.isArray(state?.activeTags) ? state.activeTags : [];
  return questions.filter((q) => {
    if (q.enabled === false) return false;
    if (activeTags.length === 0) return true;
    const qTags = Array.isArray(q.tags) ? q.tags : [];
    return qTags.some((t) => activeTags.includes(t));
  });
}

export function isQuizGraceActive(state, now = Date.now()) {
  return Boolean(
    state?.enabled &&
      typeof state.graceUntil === "number" &&
      state.graceUntil > now
  );
}

export function shouldGateNewTab(state, now = Date.now()) {
  if (!state?.enabled) return false;
  if (isQuizGraceActive(state, now)) return false;
  return getEligibleQuestions(state).length > 0;
}

function shuffleInPlace(arr, randomFn) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFn() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function selectQuizQuestions(
  state,
  count = state?.questionsPerTab,
  now = Date.now(),
  randomFn = Math.random
) {
  const eligible = getEligibleQuestions(state);
  if (eligible.length === 0) return [];

  const targetCount = Math.max(
    1,
    Math.min(eligible.length, Number(count) || state?.questionsPerTab || 1)
  );

  // Bucket 1: due or never-seen; Bucket 2: not yet due (lowest streak first).
  const dueOrNew = [];
  const upcoming = [];
  for (const q of eligible) {
    const dueAt = q.stats?.dueAt;
    if (typeof dueAt !== "number" || dueAt <= now) {
      dueOrNew.push(q);
    } else {
      upcoming.push(q);
    }
  }

  shuffleInPlace(dueOrNew, randomFn);
  dueOrNew.sort((a, b) => (a.stats?.streak || 0) - (b.stats?.streak || 0));

  shuffleInPlace(upcoming, randomFn);
  upcoming.sort((a, b) => (a.stats?.dueAt || 0) - (b.stats?.dueAt || 0));

  return [...dueOrNew, ...upcoming].slice(0, targetCount);
}

export function recordQuestionAnswerState(
  currentState,
  questionId,
  correct,
  now = Date.now()
) {
  const base = currentState || createDefaultQuizState();
  const isCorrect = Boolean(correct);
  let matched = false;

  const questions = (base.questions || []).map((q) => {
    if (q.id !== questionId) return q;
    matched = true;
    const prev = q.stats || {};
    const seen = (Number(prev.seen) || 0) + 1;
    const nextStreak = isCorrect ? (Number(prev.streak) || 0) + 1 : 0;
    const interval = isCorrect
      ? SPACED_INTERVALS_MS[Math.min(nextStreak - 1, SPACED_INTERVALS_MS.length - 1)]
      : 0;

    return {
      ...q,
      stats: {
        seen,
        correct: (Number(prev.correct) || 0) + (isCorrect ? 1 : 0),
        missed: (Number(prev.missed) || 0) + (isCorrect ? 0 : 1),
        streak: nextStreak,
        lastSeenAt: now,
        dueAt: isCorrect ? now + interval : now,
      },
    };
  });

  if (!matched) return base;

  const prevTotals = base.stats || {};
  return {
    ...base,
    questions,
    stats: {
      tabsUnlocked: Number(prevTotals.tabsUnlocked) || 0,
      totalAnswered: (Number(prevTotals.totalAnswered) || 0) + 1,
      totalCorrect: (Number(prevTotals.totalCorrect) || 0) + (isCorrect ? 1 : 0),
    },
  };
}

export function completeTabQuizState(
  currentState,
  now = Date.now(),
  { practice = false } = {}
) {
  const base = currentState || createDefaultQuizState();
  if (practice) return base;

  const graceMin = Number(base.gracePeriodMin) || 0;
  const graceUntil = graceMin > 0 ? now + graceMin * 60_000 : null;
  const prevTotals = base.stats || {};

  return {
    ...base,
    graceUntil,
    stats: {
      ...prevTotals,
      tabsUnlocked: (Number(prevTotals.tabsUnlocked) || 0) + 1,
    },
  };
}
