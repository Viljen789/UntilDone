import test from "node:test";
import assert from "node:assert/strict";
import { QUESTION_TYPES, QUIZ_LIMITS } from "../src/shared/constants.js";
import {
  checkExactAnswer,
  completeTabQuizState,
  createDefaultQuizState,
  deleteQuestionState,
  exportQuestionsPayload,
  getEligibleQuestions,
  importQuestionsState,
  isQuizGraceActive,
  loadStarterQuestionsState,
  recordQuestionAnswerState,
  sanitizeQuizSettings,
  selectQuizQuestions,
  shouldGateNewTab,
  toggleQuestionEnabledState,
  updateQuizSettingsState,
  upsertQuestionState,
} from "../src/shared/quiz-state.js";

test("sanitizeQuizSettings and updateQuizSettingsState clamp ranges and clear grace when disabled or 0m", () => {
  const clamped = sanitizeQuizSettings({
    enabled: true,
    questionsPerTab: 99,
    gracePeriodMin: -5,
    activeTags: [" Math ", "math", "CS"],
  });
  assert.equal(clamped.enabled, true);
  assert.equal(clamped.questionsPerTab, QUIZ_LIMITS.MAX_QUESTIONS_PER_TAB);
  assert.equal(clamped.gracePeriodMin, QUIZ_LIMITS.MIN_GRACE_MIN);
  assert.deepEqual(clamped.activeTags, ["math", "cs"]);

  const withGrace = { ...createDefaultQuizState(), enabled: true, gracePeriodMin: 10, graceUntil: 500_000 };
  const zeroGrace = updateQuizSettingsState(withGrace, { gracePeriodMin: 0 }, 100_000);
  assert.equal(zeroGrace.graceUntil, null);

  const disabled = updateQuizSettingsState(withGrace, { enabled: false }, 100_000);
  assert.equal(disabled.graceUntil, null);
});

test("upsertQuestionState, toggleQuestionEnabledState, and deleteQuestionState validate and prune tags", () => {
  let state = createDefaultQuizState();

  assert.throws(
    () => upsertQuestionState(state, { type: QUESTION_TYPES.FLASHCARD, prompt: "", answer: "42" }),
    /cannot be empty/
  );
  assert.throws(
    () => upsertQuestionState(state, { type: QUESTION_TYPES.EXACT, prompt: "2+2?", acceptedAnswers: "" }),
    /at least one accepted answer/
  );
  assert.throws(
    () =>
      upsertQuestionState(state, {
        type: QUESTION_TYPES.MCQ,
        prompt: "Pick",
        choices: ["Only one"],
        correctChoiceIndex: 0,
      }),
    /at least 2/
  );

  state = upsertQuestionState(
    state,
    {
      type: QUESTION_TYPES.FLASHCARD,
      prompt: "Define derivative",
      answer: "$$f'(x) = \\lim_{h\\to 0} \\frac{f(x+h)-f(x)}{h}$$",
      tags: ["calculus", "math"],
    },
    1000
  );
  const qId = state.questions[0].id;
  state = updateQuizSettingsState(state, { activeTags: ["calculus", "math"] });

  // Toggle paused
  state = toggleQuestionEnabledState(state, qId, false);
  assert.equal(state.questions[0].enabled, false);
  assert.equal(getEligibleQuestions(state).length, 0);

  // Update existing preserves stats and id
  state = upsertQuestionState(
    state,
    {
      id: qId,
      type: QUESTION_TYPES.FLASHCARD,
      prompt: "Define derivative updated",
      answer: "Rate of change",
      tags: ["math"],
      enabled: true,
    },
    2000
  );
  assert.equal(state.questions.length, 1);
  assert.equal(state.questions[0].id, qId);

  // Delete prunes orphaned activeTags
  state = deleteQuestionState(state, qId);
  assert.equal(state.questions.length, 0);
  assert.deepEqual(state.activeTags, []);
});

test("checkExactAnswer normalizes case, whitespace, Unicode minus, and surrounding math delimiters", () => {
  const accepted = ["\\pi/2", "-3", "O(n log n)"];
  assert.equal(checkExactAnswer("  $\\pi/2$ ", accepted), true);
  assert.equal(checkExactAnswer("$$\\pi/2$$", accepted), true);
  assert.equal(checkExactAnswer("\\(\\pi/2\\)", accepted), true);
  assert.equal(checkExactAnswer("\u22123", accepted), true);
  assert.equal(checkExactAnswer("o(n   log   n)", accepted), true);
  assert.equal(checkExactAnswer("pi/4", accepted), false);
  assert.equal(checkExactAnswer("   ", accepted), false);
});

test("selectQuizQuestions prioritizes due/unseen questions and respects activeTags and spaced intervals", () => {
  let state = loadStarterQuestionsState(createDefaultQuizState(), 1000);
  state = updateQuizSettingsState(state, { enabled: true, questionsPerTab: 2 });

  const q0 = state.questions[0];
  const q1 = state.questions[1];

  // Mark q0 correct -> pushed into future dueAt
  state = recordQuestionAnswerState(state, q0.id, true, 10_000);
  assert.equal(state.questions[0].stats.streak, 1);
  assert.ok(state.questions[0].stats.dueAt > 10_000);

  // Mark q1 missed -> due immediately
  state = recordQuestionAnswerState(state, q1.id, false, 10_000);
  assert.equal(state.questions[1].stats.streak, 0);
  assert.equal(state.questions[1].stats.dueAt, 10_000);
  assert.equal(state.stats.totalAnswered, 2);
  assert.equal(state.stats.totalCorrect, 1);

  // Selecting 2 questions should return the 2 due/unseen questions (not q0 which is due in future)
  const picked = selectQuizQuestions(state, 2, 11_000, () => 0.5);
  assert.equal(picked.length, 2);
  assert.equal(picked.some((q) => q.id === q0.id), false);

  // Tag filtering restricts eligible pool
  state = updateQuizSettingsState(state, { activeTags: ["algorithms"] });
  const tagged = selectQuizQuestions(state, 5, 11_000);
  assert.equal(tagged.length, 1);
  assert.ok(tagged[0].tags.includes("algorithms"));
});

test("shouldGateNewTab, grace period, and completeTabQuizState handle 0m vs timed grace and practice mode", () => {
  let state = loadStarterQuestionsState(createDefaultQuizState(), 1000);
  assert.equal(shouldGateNewTab(state, 2000), false);

  state = updateQuizSettingsState(state, { enabled: true, gracePeriodMin: 0 });
  assert.equal(shouldGateNewTab(state, 2000), true);

  const unlockedZero = completeTabQuizState(state, 5000);
  assert.equal(unlockedZero.stats.tabsUnlocked, 1);
  assert.equal(unlockedZero.graceUntil, null);
  assert.equal(shouldGateNewTab(unlockedZero, 6000), true);

  // With 10 min grace period
  const withGraceSetting = updateQuizSettingsState(unlockedZero, { gracePeriodMin: 10 }, 6000);
  const practiceRes = completeTabQuizState(withGraceSetting, 7000, { practice: true });
  assert.equal(practiceRes.stats.tabsUnlocked, 1);
  assert.equal(practiceRes.graceUntil, null);

  const unlockedGrace = completeTabQuizState(withGraceSetting, 10_000);
  assert.equal(unlockedGrace.stats.tabsUnlocked, 2);
  assert.equal(isQuizGraceActive(unlockedGrace, 10_000 + 60_000), true);
  assert.equal(shouldGateNewTab(unlockedGrace, 10_000 + 60_000), false);
  assert.equal(shouldGateNewTab(unlockedGrace, 10_000 + 10 * 60_000), true);
});

test("exportQuestionsPayload, importQuestionsState, and loadStarterQuestionsState round-trip cleanly", () => {
  const initial = loadStarterQuestionsState(createDefaultQuizState(), 1000);
  // Idempotent starter load
  assert.equal(loadStarterQuestionsState(initial, 2000).questions.length, 3);

  const exported = exportQuestionsPayload(initial);
  assert.equal(exported.questions.length, 3);

  const badAndGood = {
    questions: [
      ...exported.questions,
      { type: "exact", prompt: "", acceptedAnswers: ["x"] }, // invalid -> skipped
    ],
  };

  const imported = importQuestionsState(createDefaultQuizState(), badAndGood, { replace: true }, 3000);
  assert.equal(imported.importedCount, 3);
  assert.equal(imported.skippedCount, 1);
  assert.equal(imported.state.questions.length, 3);
});
