import test from "node:test";
import assert from "node:assert/strict";
import { QUESTION_TYPES } from "../src/shared/constants.js";
import {
  AI_QUESTION_GENERATOR_PROMPT,
  BULK_JSON_TEMPLATE,
  BULK_TEXT_TEMPLATE,
  buildAiQuestionGeneratorPrompt,
  parseBulkJson,
  parseBulkText,
  repairLatexEscapesInJson,
} from "../src/shared/quiz-bulk-parser.js";

test("BULK_JSON_TEMPLATE and BULK_TEXT_TEMPLATE parse cleanly with zero errors", () => {
  const jsonRes = parseBulkJson(BULK_JSON_TEMPLATE);
  assert.equal(jsonRes.errors.length, 0);
  assert.equal(jsonRes.items.length, 3);
  assert.deepEqual(
    jsonRes.items.map((q) => q.type),
    [QUESTION_TYPES.FLASHCARD, QUESTION_TYPES.EXACT, QUESTION_TYPES.MCQ]
  );

  const textRes = parseBulkText(BULK_TEXT_TEMPLATE);
  assert.equal(textRes.errors.length, 0);
  assert.equal(textRes.items.length, 3);
  assert.deepEqual(
    textRes.items.map((q) => q.type),
    [QUESTION_TYPES.FLASHCARD, QUESTION_TYPES.EXACT, QUESTION_TYPES.MCQ]
  );
  assert.equal(textRes.items[2].correctChoiceIndex, 1);
});

test("parseBulkJson supports markdown fences, envelopes, single objects, aliases, and defaultTags", () => {
  const llmReply = [
    "Here are your study questions:",
    "```json",
    JSON.stringify({
      questions: [
        {
          question: "Define a **ring**.",
          solution: "A set with $+$ and $\\cdot$ operations.",
          tags: "algebra",
        },
        {
          front: "Derivative of $e^{2x}$?",
          answers: ["2e^{2x}", "2*e^(2x)"],
        },
        {
          prompt: "Complexity of binary search?",
          options: ["$O(1)$", "$O(\\log n)$", "$O(n)$"],
          correct: "B",
        },
      ],
    }),
    "```",
    "Hope this helps!",
  ].join("\n");

  const res = parseBulkJson(llmReply, { defaultTags: ["exam-2", "stem"] });
  assert.equal(res.errors.length, 0);
  assert.equal(res.items.length, 3);
  assert.equal(res.items[0].type, QUESTION_TYPES.FLASHCARD);
  assert.deepEqual(res.items[0].tags, ["algebra", "exam-2", "stem"]);
  assert.equal(res.items[1].type, QUESTION_TYPES.EXACT);
  assert.deepEqual(res.items[1].acceptedAnswers, ["2e^{2x}", "2*e^(2x)"]);
  assert.equal(res.items[2].type, QUESTION_TYPES.MCQ);
  assert.equal(res.items[2].correctChoiceIndex, 1);

  // Single object wrapped automatically and string choice match works
  const single = parseBulkJson(
    JSON.stringify({
      prompt: "Pick two",
      choices: ["1", "2", "3"],
      correct: "2",
    })
  );
  assert.equal(single.items.length, 1);
  assert.equal(single.items[0].correctChoiceIndex, 1);
});

test("parseBulkJson auto-repairs unescaped LaTeX backslashes without corrupting real newlines", () => {
  // Raw unescaped LaTeX like \int, \pi, \sum, \frac, \theta, \begin, \rho inside JSON strings
  const unescaped = `[
    {
      "type": "flashcard",
      "prompt": "Line 1\\nCompute $\\int_0^\\pi \\sin(\\theta)\\,d\\theta$ and $\\sum_{k=1}^n k$.",
      "answer": "$$\\frac{1}{2\\pi i}\\oint_\\gamma \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}\\,dz$$ where $\\rho > 0$"
    }
  ]`;

  const repaired = repairLatexEscapesInJson(unescaped);
  assert.equal(repaired.repaired, true);

  const res = parseBulkJson(unescaped);
  assert.equal(res.errors.length, 0);
  assert.equal(res.repairedLatex, true);
  assert.equal(res.items.length, 1);
  assert.match(res.items[0].prompt, /^Line 1\nCompute \$\\int_0\^\\pi \\sin\(\\theta\)\\,d\\theta\$/);
  assert.match(res.items[0].answer, /\\frac\{1\}\{2\\pi i\}\\oint_\\gamma \\begin\{pmatrix\}/);
  assert.match(res.items[0].answer, /\\rho > 0/);
});

test("parseBulkJson reports per-item validation errors while keeping valid items", () => {
  const mixed = JSON.stringify([
    { type: "flashcard", prompt: "Valid card", answer: "Valid answer" },
    { type: "exact", prompt: "Missing answers", acceptedAnswers: [] },
    { type: "mcq", prompt: "Too few choices", choices: ["Only A"], correctChoiceIndex: 0 },
  ]);

  const res = parseBulkJson(mixed);
  assert.equal(res.items.length, 1);
  assert.equal(res.errors.length, 2);
  assert.equal(res.errors[0].index, 2);
  assert.equal(res.errors[1].index, 3);

  const syntaxErr = parseBulkJson("{not json at all");
  assert.equal(syntaxErr.items.length, 0);
  assert.equal(syntaxErr.errors.length, 1);
});

test("parseBulkText supports multi-line LaTeX, blank-line-separated Q blocks, markdown bullets in prompts, and errors", () => {
  const text = [
    "Q: Verify the two properties:",
    "- Linearity",
    "- Boundedness",
    "A: Use the integral norm $$\\|f\\|_1 = \\int |f(x)|\\,dx$$.",
    "H: Think about $L^1$.",
    "",
    "Q: Pick $\\alpha$ when $2\\alpha = \\pi$.",
    "- $\\pi$",
    "- $\\pi/2$",
    "Correct: B",
    "T: trig",
    "---",
    "Q: Broken card missing answer",
  ].join("\n");

  const res = parseBulkText(text, { defaultTags: ["week1"] });
  assert.equal(res.items.length, 2);
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].index, 3);

  // First block retained markdown bullets inside prompt!
  assert.equal(res.items[0].type, QUESTION_TYPES.FLASHCARD);
  assert.match(res.items[0].prompt, /- Linearity\n- Boundedness/);
  assert.deepEqual(res.items[0].tags, ["week1"]);

  // Second block parsed MCQ via Correct: B
  assert.equal(res.items[1].type, QUESTION_TYPES.MCQ);
  assert.equal(res.items[1].correctChoiceIndex, 1);
  assert.deepEqual(res.items[1].tags, ["trig", "week1"]);
});

test("buildAiQuestionGeneratorPrompt builds schema-safe prompts with clamping, types, tags, and topic", () => {
  const def = buildAiQuestionGeneratorPrompt();
  assert.equal(def, AI_QUESTION_GENERATOR_PROMPT);
  assert.match(def, /10 high-quality practice questions/);
  assert.match(def, /<PASTE YOUR NOTES OR TOPIC HERE>/);
  assert.match(def, /double-escape EVERY LaTeX backslash/);

  const customMin = buildAiQuestionGeneratorPrompt({
    topic: "Eigenvalues and eigenvectors",
    count: 0,
    focusType: QUESTION_TYPES.FLASHCARD,
    tags: "linear-algebra, exam-1",
  });
  assert.match(customMin, /1 high-quality practice questions/);
  assert.match(customMin, /Make all questions type "flashcard"\./);
  assert.match(customMin, /Include these tags on every item: \["linear-algebra","exam-1"\]\./);
  assert.match(customMin, /Eigenvalues and eigenvectors/);
  assert.ok(!customMin.includes("<PASTE YOUR NOTES OR TOPIC HERE>"));

  const customMaxExact = buildAiQuestionGeneratorPrompt({
    count: 999,
    focusType: QUESTION_TYPES.EXACT,
  });
  assert.match(customMaxExact, /50 high-quality practice questions/);
  assert.match(customMaxExact, /Make all questions type "exact"/);

  const customMcq = buildAiQuestionGeneratorPrompt({
    count: 15,
    focusType: QUESTION_TYPES.MCQ,
    tags: ["algo", "graphs"],
  });
  assert.match(customMcq, /15 high-quality practice questions/);
  assert.match(customMcq, /Make all questions type "mcq" with 4 plausible choices\./);
  assert.match(customMcq, /\["algo","graphs"\]/);
});
