import { QUESTION_TYPES } from "./constants.js";
import { normalizeQuestionInput, parseTags } from "./quiz-state.js";

export const BULK_JSON_TEMPLATE = JSON.stringify(
  [
    {
      type: "flashcard",
      prompt:
        "State **Cauchy's Integral Formula** for a holomorphic function $f$ inside and on a positively oriented contour $\\gamma$.",
      answer:
        "$$f(z_0) = \\frac{1}{2\\pi i} \\oint_{\\gamma} \\frac{f(z)}{z - z_0}\\,dz$$",
      hint: "Contour integral over $z - z_0$.",
      tags: ["math", "complex-analysis"],
    },
    {
      type: "exact",
      prompt: "Evaluate:\n\n$$\\int_{0}^{\\pi/2} \\cos(x)\\,dx$$",
      acceptedAnswers: ["1", "1.0"],
      answer: "$\\sin(\\pi/2) - \\sin(0) = 1$.",
      tags: ["math", "calculus"],
    },
    {
      type: "mcq",
      prompt: "What is the worst-case time complexity of **Merge Sort**?",
      choices: ["$O(n)$", "$O(n \\log n)$", "$O(n^2)$", "$O(\\log n)$"],
      correctChoiceIndex: 1,
      answer: "Recurrences satisfy $T(n) = 2T(n/2) + \\Theta(n)$.",
      tags: ["cs", "algorithms"],
    },
  ],
  null,
  2
);

export const BULK_TEXT_TEMPLATE = [
  "Q: State **Euler's identity**.",
  "A: $$e^{i\\pi} + 1 = 0$$",
  "H: Evaluate $e^{i\\theta} = \\cos\\theta + i\\sin\\theta$ at $\\theta = \\pi$.",
  "T: math, complex-analysis",
  "---",
  "Q: Evaluate $$\\int_0^1 3x^2\\,dx$$",
  "Exact: 1 | 1.0",
  "A: Antiderivative is $x^3$, so $1^3 - 0^3 = 1$.",
  "T: math, calculus",
  "---",
  "Q: Which data structure gives $O(1)$ amortized push and pop from either end?",
  "- [ ] Singly linked list",
  "- [x] Double-ended queue (deque)",
  "- [ ] Binary min-heap",
  "- [ ] Binary search tree",
  "A: A circular-buffer or doubly-linked deque supports $O(1)$ operations at both ends.",
  "T: cs, data-structures",
].join("\n");

export function buildAiQuestionGeneratorPrompt({
  topic = "",
  count = 10,
  focusType = "mix",
  tags = [],
} = {}) {
  const parsedCount = Number(count);
  const safeCount = Number.isFinite(parsedCount)
    ? Math.min(50, Math.max(1, Math.round(parsedCount)))
    : 10;

  const cleanTopic = String(topic || "").trim();
  const normalizedTags = Array.isArray(tags) ? parseTags(tags) : parseTags(String(tags || ""));

  let typeInstruction =
    'Include a balanced mix of "flashcard", "exact", and "mcq" questions where appropriate.';
  if (focusType === QUESTION_TYPES.FLASHCARD) {
    typeInstruction = 'Make all questions type "flashcard".';
  } else if (focusType === QUESTION_TYPES.EXACT) {
    typeInstruction = 'Make all questions type "exact" with concise "acceptedAnswers".';
  } else if (focusType === QUESTION_TYPES.MCQ) {
    typeInstruction = 'Make all questions type "mcq" with 4 plausible choices.';
  }

  const lines = [
    `Convert the topic or study notes below into ${safeCount} high-quality practice questions as a valid JSON array for UntilDone.`,
    "",
    "Rules:",
    "- Output ONLY a raw JSON array inside a ```json code block.",
    `- ${typeInstruction}`,
    "- Use Markdown and KaTeX LaTeX ($...$ for inline math, $$...$$ for display math).",
    "- CRITICAL: Because this is JSON, double-escape EVERY LaTeX backslash inside JSON strings (for example: \\\\frac{a}{b}, \\\\int_{0}^{1}, \\\\pi, \\\\theta, \\\\alpha, \\\\sum, \\\\begin{pmatrix}).",
    "- Supported question types:",
    '  1. "flashcard": requires "prompt", "answer" (reference solution), optional "hint", "tags".',
    '  2. "exact": requires "prompt", "acceptedAnswers" (array of accepted answer strings), optional "answer" (explanation), "hint", "tags".',
    '  3. "mcq": requires "prompt", "choices" (2 to 6 strings), "correctChoiceIndex" (0-based integer), optional "answer" (explanation), "hint", "tags".',
  ];

  if (normalizedTags.length > 0) {
    lines.push(`- Include these tags on every item: ${JSON.stringify(normalizedTags)}.`);
  }

  lines.push(
    "",
    "Example item:",
    '{"type":"flashcard","prompt":"Compute $\\\\frac{d}{dx}(\\\\sin x^2)$.","answer":"$2x\\\\cos(x^2)$","tags":["calculus"]}',
    "",
    "Study notes / topic to turn into questions:",
    cleanTopic || "<PASTE YOUR NOTES OR TOPIC HERE>"
  );

  return lines.join("\n");
}

export const AI_QUESTION_GENERATOR_PROMPT = buildAiQuestionGeneratorPrompt();

const VALID_TYPES = new Set(Object.values(QUESTION_TYPES));
const HEX_4 = /^[0-9a-fA-F]{4}$/;

/**
 * Repair invalid JSON backslash escapes (such as unescaped LaTeX like \pi, \int, \sum)
 * inside JSON string literals while leaving valid JSON escapes intact.
 */
export function repairLatexEscapesInJson(rawJson) {
  const input = String(rawJson ?? "");
  let out = "";
  let inString = false;
  let repaired = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }

    if (ch === "\\") {
      const next = input[i + 1];
      if (next === undefined) {
        out += "\\\\";
        repaired = true;
        break;
      }
      const isSimpleValid =
        next === '"' ||
        next === "\\" ||
        next === "/" ||
        next === "b" ||
        next === "f" ||
        next === "n" ||
        next === "r" ||
        next === "t";
      const isUnicodeValid = next === "u" && HEX_4.test(input.slice(i + 2, i + 6));

      if (isSimpleValid || isUnicodeValid) {
        out += ch + next;
        i += 1;
      } else {
        out += "\\\\" + next;
        repaired = true;
        i += 1;
      }
      continue;
    }

    out += ch;
  }

  return { text: out, repaired };
}

function restoreAccidentalLatexControls(value) {
  if (typeof value !== "string" || !value) {
    return { value, repaired: false };
  }
  let repaired = false;
  let out = value;

  // \f (form feed) -> \frac, \forall, etc.
  if (out.includes("\f")) {
    out = out.replace(/\f/g, "\\f");
    repaired = true;
  }
  // \b (backspace) -> \beta, \begin, \binom, \bar, etc.
  if (out.includes("\b")) {
    out = out.replace(/\x08/g, "\\b");
    repaired = true;
  }
  // \r before an ASCII letter (and not followed by \n) -> \rho, \right, \rangle
  if (/\r(?=[A-Za-z])/.test(out)) {
    out = out.replace(/\r(?=[A-Za-z])/g, "\\r");
    repaired = true;
  }
  // \t before common LaTeX command tails -> \theta, \times, \text, \tau, \tan, \to
  const tabLatexRe = /\t(?=(?:heta|imes|ext|au|an|riangle|ilde|op|o\b))/g;
  if (tabLatexRe.test(out)) {
    out = out.replace(tabLatexRe, "\\t");
    repaired = true;
  }

  return { value: out, repaired };
}

function resolveTypeAlias(rawType, hasChoices, hasAccepted) {
  const normalized = String(rawType || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (VALID_TYPES.has(normalized)) return normalized;
  if (["card", "flashcards", "qa", "q_a"].includes(normalized)) {
    return QUESTION_TYPES.FLASHCARD;
  }
  if (["short", "short_answer", "text", "numeric", "fill"].includes(normalized)) {
    return QUESTION_TYPES.EXACT;
  }
  if (["multiple_choice", "choice", "choices", "quiz"].includes(normalized)) {
    return QUESTION_TYPES.MCQ;
  }
  if (hasChoices) return QUESTION_TYPES.MCQ;
  if (hasAccepted) return QUESTION_TYPES.EXACT;
  return QUESTION_TYPES.FLASHCARD;
}

/**
 * Coerce a user- or LLM-provided JSON question object into UntilDone's canonical schema.
 */
export function coerceQuestionObject(raw, defaultTags = []) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Question entry must be a JSON object.");
  }

  let repaired = false;
  const fixStr = (val) => {
    if (val === undefined || val === null) return "";
    const res = restoreAccidentalLatexControls(String(val));
    if (res.repaired) repaired = true;
    return res.value;
  };

  const rawPrompt = raw.prompt ?? raw.question ?? raw.front ?? raw.q ?? "";
  const rawAnswer =
    raw.answer ?? raw.solution ?? raw.back ?? raw.explanation ?? raw.a ?? "";
  const rawHint = raw.hint ?? raw.clue ?? "";

  const rawAccepted =
    raw.acceptedAnswers ?? raw.accepted ?? raw.accepted_answers ?? raw.answers;
  const acceptedAnswers = Array.isArray(rawAccepted)
    ? rawAccepted.map((item) => fixStr(item))
    : typeof rawAccepted === "string"
      ? fixStr(rawAccepted)
      : undefined;

  const rawChoices = raw.choices ?? raw.options;
  const choices = Array.isArray(rawChoices)
    ? rawChoices.map((item) => fixStr(item))
    : undefined;

  const hasChoices = Array.isArray(choices) && choices.length > 0;
  const hasAccepted =
    (Array.isArray(acceptedAnswers) && acceptedAnswers.length > 0) ||
    (typeof acceptedAnswers === "string" && acceptedAnswers.trim().length > 0);

  const type = resolveTypeAlias(raw.type, hasChoices, hasAccepted);

  const hasExplicitIndexKey =
    raw.correctChoiceIndex !== undefined ||
    raw.correct_choice_index !== undefined ||
    raw.correctIndex !== undefined ||
    raw.correct_index !== undefined;

  let correctChoiceIndex =
    raw.correctChoiceIndex ??
    raw.correct_choice_index ??
    raw.correctIndex ??
    raw.correct_index ??
    raw.correctChoice ??
    raw.correct;

  if (typeof correctChoiceIndex === "string") {
    const trimmed = fixStr(correctChoiceIndex).trim();
    const matchedIdx =
      !hasExplicitIndexKey && Array.isArray(choices)
        ? choices.findIndex((c) => c.trim() === trimmed)
        : -1;
    if (matchedIdx >= 0) {
      correctChoiceIndex = matchedIdx;
    } else if (/^\d+$/.test(trimmed)) {
      correctChoiceIndex = Number(trimmed);
    } else if (/^[A-Za-z]$/.test(trimmed)) {
      correctChoiceIndex = trimmed.toUpperCase().charCodeAt(0) - 65;
    } else if (Array.isArray(choices)) {
      const idx = choices.findIndex((c) => c.trim() === trimmed);
      if (idx >= 0) correctChoiceIndex = idx;
    }
  }

  const rawTags = raw.tags ?? raw.tag ?? raw.topics ?? [];
  const tags = parseTags([
    ...(Array.isArray(rawTags) ? rawTags : parseTags(rawTags)),
    ...parseTags(defaultTags),
  ]);

  return {
    coerced: {
      type,
      prompt: fixStr(rawPrompt),
      answer: fixStr(rawAnswer),
      acceptedAnswers,
      choices,
      correctChoiceIndex,
      hint: fixStr(rawHint),
      tags,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    },
    repaired,
  };
}

function stripCodeFences(rawText) {
  const trimmed = String(rawText ?? "").trim();
  const fenced = trimmed.match(/```(?:json|jsonc)?[ \t]*\r?\n([\s\S]*?)```/i);
  if (fenced) {
    return fenced[1].trim();
  }
  return trimmed;
}

/**
 * Parse bulk JSON (array, `{ questions: [...] }` envelope, single object, or fenced LLM output)
 * with LaTeX escape repair and per-item validation.
 */
export function parseBulkJson(rawText, { defaultTags = [] } = {}) {
  const source = stripCodeFences(rawText);
  if (!source) {
    return { items: [], errors: [], repairedLatex: false };
  }

  let parsed;
  let repairedLatex = false;

  try {
    parsed = JSON.parse(source);
  } catch (firstErr) {
    const repaired = repairLatexEscapesInJson(source);
    if (!repaired.repaired) {
      return {
        items: [],
        errors: [{ index: 0, message: `Invalid JSON: ${firstErr.message}` }],
        repairedLatex: false,
      };
    }
    try {
      parsed = JSON.parse(repaired.text);
      repairedLatex = true;
    } catch (secondErr) {
      return {
        items: [],
        errors: [{ index: 0, message: `Invalid JSON: ${secondErr.message}` }],
        repairedLatex: false,
      };
    }
  }

  let rawList;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === "object") {
    if (Array.isArray(parsed.questions)) {
      rawList = parsed.questions;
    } else if (Array.isArray(parsed.cards)) {
      rawList = parsed.cards;
    } else if (Array.isArray(parsed.items)) {
      rawList = parsed.items;
    } else {
      rawList = [parsed];
    }
  } else {
    return {
      items: [],
      errors: [{ index: 0, message: "JSON must be an array of questions or an object." }],
      repairedLatex,
    };
  }

  const items = [];
  const errors = [];

  rawList.forEach((entry, idx) => {
    try {
      const { coerced, repaired } = coerceQuestionObject(entry, defaultTags);
      if (repaired) repairedLatex = true;
      const normalized = normalizeQuestionInput(coerced);
      items.push(normalized);
    } catch (err) {
      const preview =
        entry && typeof entry === "object"
          ? String(entry.prompt || entry.question || entry.front || "").slice(0, 48)
          : "";
      errors.push({
        index: idx + 1,
        message: err?.message || "Invalid question entry.",
        preview,
      });
    }
  });

  return { items, errors, repairedLatex };
}

function parseSingleTextBlock(blockText, defaultTags = []) {
  const lines = blockText.split("\n");
  let section = null;
  const promptLines = [];
  const answerLines = [];
  const exactItems = [];
  const hintLines = [];
  const tagsList = [];
  const choiceCandidates = [];
  let explicitCorrect = null;
  let hasExplicitMcqMarker = false;

  const pushExactLine = (raw) => {
    for (const part of String(raw || "").split("|")) {
      const cleaned = part.trim();
      if (cleaned) exactItems.push(cleaned);
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    const qMatch = line.match(/^\s*(?:Q|Question|Prompt)\s*:\s*(.*)$/i);
    if (qMatch) {
      section = "prompt";
      if (qMatch[1].trim()) promptLines.push(qMatch[1]);
      continue;
    }

    const aMatch = line.match(/^\s*(?:A|Answer|Solution|Explanation)\s*:\s*(.*)$/i);
    if (aMatch) {
      section = "answer";
      if (aMatch[1].trim()) answerLines.push(aMatch[1]);
      continue;
    }

    const exactMatch = line.match(/^\s*(?:Exact|Accept|Accepted)\s*:\s*(.*)$/i);
    if (exactMatch) {
      section = "exact";
      pushExactLine(exactMatch[1]);
      continue;
    }

    const hMatch = line.match(/^\s*(?:H|Hint)\s*:\s*(.*)$/i);
    if (hMatch) {
      section = "hint";
      if (hMatch[1].trim()) hintLines.push(hMatch[1]);
      continue;
    }

    const tMatch = line.match(/^\s*(?:T|Tag|Tags)\s*:\s*(.*)$/i);
    if (tMatch) {
      section = "tags";
      tagsList.push(...parseTags(tMatch[1]));
      continue;
    }

    const correctMatch = line.match(/^\s*Correct\s*:\s*(.+)$/i);
    if (correctMatch) {
      const val = correctMatch[1].trim();
      if (/^\d+$/.test(val)) {
        explicitCorrect = Number(val) - 1;
        hasExplicitMcqMarker = true;
        continue;
      }
      if (/^[A-Fa-f]$/.test(val)) {
        explicitCorrect = val.toUpperCase().charCodeAt(0) - 65;
        hasExplicitMcqMarker = true;
        continue;
      }
    }

    // Potential MCQ choice when prompt is already started and not in answer/hint/exact section.
    if (
      promptLines.length > 0 &&
      (section === "prompt" || section === null) &&
      /^[-*•]\s+/.test(trimmed)
    ) {
      const checkboxMatch = trimmed.match(/^[-*•]\s*\[(x|X|\s)\]\s+(.+)$/);
      const starMatch = !checkboxMatch && trimmed.match(/^[-•]\s*\*\s+(.+)$/);

      if (checkboxMatch) {
        hasExplicitMcqMarker = true;
        const promptIdx = promptLines.length;
        promptLines.push(line);
        choiceCandidates.push({
          text: checkboxMatch[2].trim(),
          isCorrect: checkboxMatch[1].toLowerCase() === "x",
          promptIdx,
        });
        continue;
      }

      if (starMatch) {
        hasExplicitMcqMarker = true;
        const promptIdx = promptLines.length;
        promptLines.push(line);
        choiceCandidates.push({
          text: starMatch[1].trim(),
          isCorrect: true,
          promptIdx,
        });
        continue;
      }

      const plainBullet = trimmed.match(/^[-*•]\s+(.+)$/);
      if (plainBullet) {
        let choiceText = plainBullet[1].trim();
        let isCorrect = false;
        if (/\(correct\)\s*$/i.test(choiceText)) {
          choiceText = choiceText.replace(/\(correct\)\s*$/i, "").trim();
          isCorrect = true;
          hasExplicitMcqMarker = true;
        }
        const promptIdx = promptLines.length;
        promptLines.push(line);
        choiceCandidates.push({
          text: choiceText,
          isCorrect,
          promptIdx,
        });
        continue;
      }
    }

    if (section === "prompt" || section === null) {
      section = "prompt";
      promptLines.push(line);
    } else if (section === "answer") {
      answerLines.push(line);
    } else if (section === "exact") {
      pushExactLine(line);
    } else if (section === "hint") {
      hintLines.push(line);
    } else if (section === "tags") {
      tagsList.push(...parseTags(line));
    }
  }

  let effectivePromptLines = promptLines;
  const isMcq = choiceCandidates.length >= 2 && hasExplicitMcqMarker;
  if (isMcq) {
    const excludeIndices = new Set(choiceCandidates.map((c) => c.promptIdx));
    effectivePromptLines = promptLines.filter((_, idx) => !excludeIndices.has(idx));
  }

  const prompt = effectivePromptLines.join("\n").trim();
  const answer = answerLines.join("\n").trim();
  const hint = hintLines.join("\n").trim();
  const tags = parseTags([...tagsList, ...parseTags(defaultTags)]);

  if (isMcq) {
    const choices = choiceCandidates.map((c) => c.text);
    const markedIdx = choiceCandidates.findIndex((c) => c.isCorrect);
    const correctChoiceIndex =
      explicitCorrect !== null ? explicitCorrect : markedIdx >= 0 ? markedIdx : -1;
    return normalizeQuestionInput({
      type: QUESTION_TYPES.MCQ,
      prompt,
      choices,
      correctChoiceIndex,
      answer,
      hint,
      tags,
    });
  }

  if (exactItems.length > 0) {
    return normalizeQuestionInput({
      type: QUESTION_TYPES.EXACT,
      prompt,
      acceptedAnswers: exactItems,
      answer,
      hint,
      tags,
    });
  }

  return normalizeQuestionInput({
    type: QUESTION_TYPES.FLASHCARD,
    prompt,
    answer,
    hint,
    tags,
  });
}

/**
 * Parse human-friendly Quick Text blocks separated by `---` (or blank lines before `Q:`).
 * Supports Markdown + LaTeX directly with zero JSON escaping required.
 */
export function parseBulkText(rawText, { defaultTags = [] } = {}) {
  const normalized = String(rawText ?? "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    return { items: [], errors: [] };
  }

  const ruleChunks = normalized.split(/^\s*-{3,}\s*$/m);
  const blocks = [];
  for (const chunk of ruleChunks) {
    const sub = chunk.split(/\n[ \t]*\n(?=[ \t]*(?:Q|Question|Prompt)\s*:)/i);
    for (const part of sub) {
      if (part.trim()) blocks.push(part.trim());
    }
  }

  const items = [];
  const errors = [];

  blocks.forEach((block, idx) => {
    try {
      items.push(parseSingleTextBlock(block, defaultTags));
    } catch (err) {
      const preview = block.split("\n")[0]?.slice(0, 48) || "";
      errors.push({
        index: idx + 1,
        message: err?.message || "Invalid question block.",
        preview,
      });
    }
  });

  return { items, errors };
}
