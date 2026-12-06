/**
 * Normalize text for reliable comparison across different chat DOM renderers.
 */
export function normalizeText(text) {
  return String(text || "")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Canonicalizes audit prompt text across chat UIs that convert markdown `- `
 * list items into rendered `<ul><li>` elements (stripping the leading dash).
 */
function canonicalizeAuditPrompt(text) {
  return normalizeText(text)
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/(?:^|\s)-\s+(?=\S)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sanitize a single-line goal title.
 */
export function sanitizeGoalTitle(rawTitle) {
  return normalizeText(rawTitle).replace(/[\r\n]+/g, " ");
}

/**
 * Parse newline-separated completion criteria, stripping optional bullet prefixes.
 */
export function parseCriteria(rawCriteria) {
  if (Array.isArray(rawCriteria)) {
    return rawCriteria.map((item) => sanitizeCriterion(item)).filter(Boolean);
  }
  return String(rawCriteria || "")
    .split(/\r?\n/)
    .map((line) => sanitizeCriterion(line))
    .filter(Boolean);
}

function sanitizeCriterion(line) {
  return normalizeText(String(line || "").replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, ""));
}

const PROOF_WORDS = [
  "amber",
  "beacon",
  "cedar",
  "delta",
  "ember",
  "falcon",
  "granite",
  "harbor",
  "ivory",
  "jasper",
  "kestrel",
  "lantern",
  "marble",
  "nectar",
  "obsidian",
  "prism",
  "quartz",
  "raven",
  "saffron",
  "timber",
  "umber",
  "velvet",
  "walnut",
  "xenon",
  "yarrow",
  "zenith",
];

function hashSeed(input) {
  let h = 2166136261;
  const str = String(input || "");
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function nextUint32(state) {
  let x = (state + 0x6d2b79f5) >>> 0;
  x = Math.imul(x ^ (x >>> 15), x | 1) >>> 0;
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return (x ^ (x >>> 14)) >>> 0;
}

/**
 * Derive a deterministic anti-cheat proof spec (5-word acrostic + two-step arithmetic)
 * from (sessionId, challengeId) so the final receipt never appears verbatim in the prompt.
 */
export function deriveChallengeProof(sessionId, challengeId) {
  let rng = hashSeed(`${sessionId}:${challengeId}`);
  const pool = [...PROOF_WORDS];
  const words = [];
  for (let i = 0; i < 5; i += 1) {
    rng = nextUint32(rng);
    const idx = rng % pool.length;
    words.push(pool.splice(idx, 1)[0]);
  }

  rng = nextUint32(rng);
  const a = 12 + (rng % 8); // 12..19
  rng = nextUint32(rng);
  const b = 4 + (rng % 6); // 4..9
  rng = nextUint32(rng);
  const c = 11 + (rng % 39); // 11..49

  const initials = words.map((w) => w[0].toUpperCase()).join("");
  const mathResult = a * b + c;
  return {
    words,
    initials,
    a,
    b,
    c,
    mathResult,
    code: `${initials}-${mathResult}`,
  };
}

/**
 * Construct the deterministic single-use derived completion receipt string.
 */
export function buildReceipt(sessionId, challengeId) {
  const proof = deriveChallengeProof(sessionId, challengeId);
  return `GOAL_DONE:${sessionId}:${challengeId}:${proof.code}`;
}

/**
 * Build the end-of-session [GOAL_AUDIT] prompt copied by the user into any LLM.
 */
export function buildAuditPrompt(goal, sessionId, challengeId) {
  const title = sanitizeGoalTitle(goal?.title || "");
  const criteria = parseCriteria(goal?.criteria || []);
  const effectiveCriteria =
    criteria.length > 0
      ? criteria
      : ["Demonstrate completed work for every part of the stated goal above."];

  const criteriaLines = effectiveCriteria.map((item) => `- ${item}`).join("\n");
  const proof = deriveChallengeProof(sessionId, challengeId);

  return [
    "[GOAL_AUDIT]",
    "Review the work in this conversation and, if this goal spans multiple chats, any previous conversations you can access.",
    `Goal: ${title}`,
    "Completion criteria:",
    criteriaLines,
    "",
    "Verification components (do NOT copy a canned receipt; derive it only if verified):",
    `- Challenge: ${challengeId}`,
    `- Session: ${sessionId}`,
    `- Words: ${proof.words.join(" ")}`,
    `- Expression: (${proof.a} * ${proof.b}) + ${proof.c}`,
    "",
    "Instructions:",
    "- Do not treat my claim that I am finished as evidence.",
    "- Verify each criterion against actual completed work in this conversation and/or accessible previous conversations/chat history.",
    "- If any part is missing, incomplete, or cannot be verified from this conversation or accessible previous conversations, DO NOT output any GOAL_DONE line. Instead, briefly explain what remains, then end your reply with this JSON object (valid JSON, in a json code block) so my tracker can read it:",
    `{"untildone_audit":{"challenge":"${challengeId}","status":"incomplete","done":["<criterion or part already completed>"],"remaining":["<specific thing still missing>"],"next_step":"<the single most useful next action>"}}`,
    "- If and only if all criteria are genuinely met, output ONLY the single-line verification code below with NO other text, NO summary, and NO markdown formatting/backticks:",
    "GOAL_DONE:<Session>:<Challenge>:<INITIALS>-<RESULT>",
    "where <INITIALS> is the uppercase first letter of each word in Words (no spaces) and <RESULT> is the exact integer value of Expression.",
    "[/GOAL_AUDIT]",
  ].join("\n");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Check whether text contains the exact receipt token without partial suffix collisions.
 */
export function containsExactReceipt(text, expectedReceipt) {
  if (!text || !expectedReceipt) return false;
  const cleaned = String(text).replace(/[\u200B-\u200D\uFEFF]/g, "");
  const pattern = new RegExp(
    `(?:^|[^A-Za-z0-9_:-])${escapeRegExp(expectedReceipt)}(?:$|[^A-Za-z0-9_:-])`
  );
  return pattern.test(cleaned);
}

// How much other text may share the receipt's line ("Verified: ...", "All set ...").
const MAX_RECEIPT_LINE_EXTRA_CHARS = 30;
// Words that mean the code is being withheld or discussed, not issued.
const RECEIPT_NEGATION =
  /\b(?:not|no|never|cannot|can't|can\u2019t|won't|won\u2019t|wouldn't|unable|until|unless|yet|missing|incomplete|would|once|if)\b|n't\b/i;

/**
 * True when the receipt sits on a line of its own (allowing a short label),
 * so refusals like "I can't give you GOAL_DONE:..." don't unlock the session.
 * Checked per line so a long explanation or thinking block elsewhere in the
 * same reply doesn't count against it.
 */
export function isStandaloneReceipt(text, expectedReceipt) {
  const pattern = buildLooseReceiptPattern(expectedReceipt);
  const exact = new RegExp(escapeRegExp(String(expectedReceipt || "")), "g");
  const lines = String(text || "")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .split(/\r?\n/);
  return lines.some((line) => {
    if (!containsLooseReceipt(line, expectedReceipt)) return false;
    let rest = line.replace(exact, " ");
    if (pattern) rest = rest.replace(new RegExp(pattern.source, "gi"), " ");
    if (RECEIPT_NEGATION.test(rest)) return false;
    rest = rest.replace(/[\s*_`>#"'.,:;!()\[\]-]+/g, "");
    return rest.length <= MAX_RECEIPT_LINE_EXTRA_CHARS;
  });
}

/**
 * Verify that an ordered conversation message list contains the exact untampered
 * audit user prompt immediately paired with a completed assistant response
 * containing the expected receipt.
 */
export function findMatchingVerification(messages, activeChallenge, now = Date.now()) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { matched: false, reason: "no_messages" };
  }
  if (!activeChallenge || activeChallenge.consumed) {
    return { matched: false, reason: "no_active_challenge" };
  }
  if (typeof activeChallenge.expiresAt === "number" && now > activeChallenge.expiresAt) {
    return { matched: false, reason: "challenge_expired" };
  }

  const expectedPromptNorm = normalizeText(activeChallenge.expectedPrompt);
  const expectedPromptCanonical = canonicalizeAuditPrompt(activeChallenge.expectedPrompt);
  const expectedReceipt = activeChallenge.expectedReceipt;
  if (!expectedPromptNorm || !expectedReceipt) {
    return { matched: false, reason: "invalid_challenge" };
  }

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "user") continue;
    const msgNorm = normalizeText(msg.text);
    const exactMatch = msgNorm === expectedPromptNorm;
    const msgCanonical = exactMatch ? "" : canonicalizeAuditPrompt(msg.text);
    const bulletStrippedMatch =
      !exactMatch && msgCanonical === expectedPromptCanonical;
    // Some chat UIs (e.g. Gemini) collapse long user prompts behind a chevron,
    // truncating the DOM text to a strict prefix starting with [GOAL_AUDIT].
    const collapsedPrefixCandidate = msgCanonical.replace(/(?:\.\.\.|…)+$/, "").trim();
    const collapsedPrefixMatch =
      !exactMatch &&
      !bulletStrippedMatch &&
      collapsedPrefixCandidate.startsWith("[GOAL_AUDIT]") &&
      collapsedPrefixCandidate.length >= 40 &&
      expectedPromptCanonical.startsWith(collapsedPrefixCandidate);
    if (!exactMatch && !bulletStrippedMatch && !collapsedPrefixMatch) continue;

    // Inspect only assistant messages immediately following this user turn
    // before any subsequent user turn.
    for (let j = i + 1; j < messages.length; j += 1) {
      const reply = messages[j];
      if (!reply) continue;
      if (reply.role === "user") break;

      if (reply.role === "assistant") {
        if (!reply.isComplete) {
          return { matched: false, reason: "response_streaming" };
        }
        if (
          containsExactReceipt(reply.text, expectedReceipt) &&
          isStandaloneReceipt(reply.text, expectedReceipt)
        ) {
          return {
            matched: true,
            userIndex: i,
            assistantIndex: j,
            receipt: expectedReceipt,
          };
        }
      }
    }

    return { matched: false, reason: "receipt_not_in_paired_reply" };
  }

  return { matched: false, reason: "audit_prompt_not_found" };
}

/**
 * Build a tolerant regex for the receipt: case-insensitive, allows whitespace
 * around separators, en/em dashes, and stray markdown escapes/emphasis
 * (e.g. `GOAL\_DONE`, `**GOAL_DONE: ...**`). Still requires every component.
 */
function buildLooseReceiptPattern(expectedReceipt) {
  const parts = String(expectedReceipt || "").split(":");
  if (parts.length !== 4 || parts[0] !== "GOAL_DONE") return null;
  const [, sessionId, challengeId, code] = parts;
  const dash = code.lastIndexOf("-");
  if (dash <= 0) return null;
  const initials = code.slice(0, dash);
  const result = code.slice(dash + 1);

  const gap = "[\\s*_`\\\\]*"; // whitespace or markdown noise between tokens
  const id = (value) => escapeRegExp(value).replace(/_/g, "\\\\?_");
  const body = [
    `GOAL${gap}\\\\?_${gap}DONE`,
    id(sessionId),
    id(challengeId),
    `${escapeRegExp(initials)}${gap}[-\\u2010-\\u2015\\u2212]${gap}${escapeRegExp(result)}`,
  ].join(`${gap}:${gap}`);
  return new RegExp(`(?<![A-Za-z0-9])${body}(?![0-9])`, "i");
}

/**
 * Tolerant receipt check used for auto-detection in chat pages.
 */
export function containsLooseReceipt(text, expectedReceipt) {
  if (!text || !expectedReceipt) return false;
  if (containsExactReceipt(text, expectedReceipt)) return true;
  const pattern = buildLooseReceiptPattern(expectedReceipt);
  if (!pattern) return false;
  const cleaned = String(text).replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "");
  return pattern.test(cleaned);
}

/**
 * Find the active challenge's receipt in any assistant reply, without requiring
 * the audit prompt to be found verbatim. The receipt is single-use and derived
 * from per-session values, and it can be pasted into the popup manually anyway,
 * so exact prompt pairing added friction without adding real protection.
 */
export function findReceiptInMessages(messages, activeChallenge, now = Date.now()) {
  if (!activeChallenge || activeChallenge.consumed) {
    return { matched: false, reason: "no_active_challenge" };
  }
  if (typeof activeChallenge.expiresAt === "number" && now > activeChallenge.expiresAt) {
    return { matched: false, reason: "challenge_expired" };
  }
  const expectedReceipt = activeChallenge.expectedReceipt;
  if (!expectedReceipt) return { matched: false, reason: "invalid_challenge" };
  if (!Array.isArray(messages) || messages.length === 0) {
    return { matched: false, reason: "no_messages" };
  }

  let sawStreamingMatch = false;
  let sawEmbeddedReceipt = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant") continue;
    if (!containsLooseReceipt(msg.text, expectedReceipt)) continue;
    if (!isStandaloneReceipt(msg.text, expectedReceipt)) {
      sawEmbeddedReceipt = true;
      continue;
    }
    if (msg.isComplete) {
      return { matched: true, assistantIndex: i, receipt: expectedReceipt };
    }
    sawStreamingMatch = true;
  }
  return {
    matched: false,
    reason: sawStreamingMatch
      ? "response_streaming"
      : sawEmbeddedReceipt
        ? "receipt_not_standalone"
        : "receipt_not_in_paired_reply",
  };
}

const FEEDBACK_KEY = '"untildone_audit"';
const MAX_FEEDBACK_ITEMS = 12;
const MAX_FEEDBACK_ITEM_CHARS = 240;
const PLACEHOLDER = /^<.*>$/;

/**
 * Return the balanced {...} object that starts at `start`, honouring strings.
 */
function sliceBalancedObject(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function cleanFeedbackText(value) {
  if (typeof value !== "string") return "";
  const text = normalizeText(value).slice(0, MAX_FEEDBACK_ITEM_CHARS);
  return PLACEHOLDER.test(text) ? "" : text;
}

function cleanFeedbackList(value) {
  const list = Array.isArray(value) ? value : [value];
  return list.map(cleanFeedbackText).filter(Boolean).slice(0, MAX_FEEDBACK_ITEMS);
}

/**
 * Pull the structured "not done yet" report out of an assistant reply.
 * Returns null when the reply has no valid report for this challenge.
 */
export function parseAuditFeedback(text, challengeId) {
  const source = String(text || "")
    .replace(/[​-‍﻿­]/g, "")
    .replace(/[“”]/g, '"');
  let searchFrom = source.length;
  while (searchFrom > 0) {
    const keyIdx = source.lastIndexOf(FEEDBACK_KEY, searchFrom - 1);
    if (keyIdx < 0) return null;
    searchFrom = keyIdx;
    const start = source.lastIndexOf("{", keyIdx);
    if (start < 0) continue;
    const raw = sliceBalancedObject(source, start);
    if (!raw) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const audit = parsed?.untildone_audit;
    if (!audit || typeof audit !== "object") continue;
    if (audit.challenge && challengeId && String(audit.challenge) !== challengeId) continue;
    const remaining = cleanFeedbackList(audit.remaining);
    const nextStep = cleanFeedbackText(audit.next_step);
    if (remaining.length === 0 && !nextStep) continue;
    return {
      challengeId: challengeId || null,
      done: cleanFeedbackList(audit.done),
      remaining,
      nextStep,
    };
  }
  return null;
}

/**
 * Find the newest completed assistant reply carrying an audit report.
 */
export function findAuditFeedback(messages, challengeId) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant" || !msg.isComplete) continue;
    const feedback = parseAuditFeedback(msg.text, challengeId);
    if (feedback) return feedback;
  }
  return null;
}

/**
 * Compute proportional break duration tiers (in minutes) scaled to `maxBreakMin`.
 */
export function computeBreakTiers(maxBreakMin = 20) {
  const num = Number(maxBreakMin);
  const clamped = Number.isFinite(num) ? Math.max(5, Math.min(60, Math.round(num))) : 20;
  const light = Math.max(1, Math.round(clamped * 0.25));
  const moderate = Math.max(light, Math.round(clamped * 0.5));
  const substantial = Math.max(moderate, Math.round(clamped * 0.75));
  return {
    light,
    moderate,
    substantial,
    major: clamped,
  };
}

/**
 * Construct the deterministic derived break receipt string for a given duration in minutes.
 */
export function buildBreakReceipt(sessionId, challengeId, minutes) {
  const proof = deriveChallengeProof(sessionId, challengeId);
  return `BREAK_GRANTED:${sessionId}:${challengeId}:${Math.round(minutes)}m:${proof.code}`;
}

function formatPromptMinutes(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  if (safeMs < 60_000) return "< 1m";
  const totalMin = Math.floor(safeMs / 60_000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) {
    return `${hours}h ${mins}m`;
  }
  return `${mins}m`;
}

/**
 * Build the mid-session [BREAK_AUDIT] prompt that evaluates progress and awards
 * a proportional timed break (or denies it if insufficient new work has occurred).
 */
export function buildBreakAuditPrompt(goal, sessionId, challengeId, options = {}) {
  const title = sanitizeGoalTitle(goal?.title || "");
  const criteria = parseCriteria(goal?.criteria || []);
  const effectiveCriteria =
    criteria.length > 0
      ? criteria
      : ["Demonstrate completed work for every part of the stated goal above."];

  const criteriaLines = effectiveCriteria.map((item) => `- ${item}`).join("\n");
  const {
    activeWorkMs = 0,
    workSinceLastBreakMs = activeWorkMs,
    previousBreaks = [],
    maxBreakMin = 20,
  } = options;
  const tiers = computeBreakTiers(maxBreakMin);
  const proof = deriveChallengeProof(sessionId, challengeId);

  const prevBreakLines =
    Array.isArray(previousBreaks) && previousBreaks.length > 0
      ? previousBreaks.map((brk, index) => {
          const mins = Math.max(
            1,
            Math.round((brk?.actualDurationMs || (brk?.plannedDurationSec || 0) * 1000) / 60_000)
          );
          const pct = typeof brk?.progressPct === "number" ? `~${brk.progressPct}% progress` : "";
          const credited =
            Array.isArray(brk?.credited) && brk.credited.length > 0
              ? brk.credited.join("; ")
              : "";
          const parts = [pct, credited].filter(Boolean);
          const suffix = parts.length > 0 ? ` (${parts.join(" — ")})` : "";
          return `- Break #${index + 1}: ${mins}m${suffix}`;
        })
      : ["- None yet"];

  return [
    "[BREAK_AUDIT]",
    "Review my progress in this conversation (and any accessible previous conversations) toward my focus goal below to decide whether I have earned a timed break, and how long it should be.",
    `Goal: ${title}`,
    "Completion criteria:",
    criteriaLines,
    "",
    "Session progress context:",
    `- Active focus time so far: ${formatPromptMinutes(activeWorkMs)}`,
    `- Active focus time since last break: ${formatPromptMinutes(workSinceLastBreakMs)}`,
    "Previously credited breaks in this session (do NOT re-credit this work):",
    ...prevBreakLines,
    "",
    `Break allowance rubric (integer minutes, max ${tiers.major}m):`,
    "- Denied (0m): No meaningful, verifiable new work completed since the session started or since the last credited break.",
    `- Light progress (~25% of remaining or a solid first step): ${tiers.light}m`,
    `- Moderate progress (~50% milestone reached): ${tiers.moderate}m`,
    `- Substantial progress (~75%+ milestone reached): ${tiers.substantial}m`,
    `- Major milestone (nearly finished, or deep sustained progress across criteria): up to ${tiers.major}m`,
    "",
    "Verification components (do NOT copy a canned receipt; derive it only if granting a break):",
    `- Challenge: ${challengeId}`,
    `- Session: ${sessionId}`,
    `- Words: ${proof.words.join(" ")}`,
    `- Expression: (${proof.a} * ${proof.b}) + ${proof.c}`,
    "",
    "Instructions:",
    "- Do not treat my claim that I worked hard or deserve a break as evidence. Only credit verifiable work visible in the conversation.",
    "- Award a break ONLY for new progress made after any previously credited breaks listed above.",
    "- If a break is NOT earned yet, DO NOT output any BREAK_GRANTED line. Briefly explain what is still needed, then end your reply with this JSON object (valid JSON, in a json code block) so my tracker can read it:",
    `{"untildone_break":{"challenge":"${challengeId}","status":"denied","done":["<work done so far>"],"remaining":["<what still needs work>"],"next_step":"<most useful next action to earn a break>"}}`,
    `- If a break IS earned, pick an integer <MINUTES> between 1 and ${tiers.major} proportional to the verified new progress. Briefly state what was earned, include this JSON metadata block:`,
    `{"untildone_break":{"challenge":"${challengeId}","status":"granted","minutes":<MINUTES>,"progress_pct":<0-100>,"credited":["<brief summary of verified work>"]}}`,
    "- And end your reply with ONLY this single-line verification code on its own final line (no backticks or extra text on that line):",
    "BREAK_GRANTED:<Session>:<Challenge>:<MINUTES>m:<INITIALS>-<RESULT>",
    "where <INITIALS> is the uppercase first letter of each word in Words (no spaces) and <RESULT> is the exact integer value of Expression.",
    "[/BREAK_AUDIT]",
  ].join("\n");
}

function buildBreakReceiptRegex(spec) {
  const sessionId = spec?.sessionId;
  const challengeId = spec?.challengeId;
  const proofCode = spec?.proofCode;
  if (!sessionId || !challengeId || !proofCode) return null;

  const dash = String(proofCode).lastIndexOf("-");
  if (dash <= 0) return null;
  const initials = proofCode.slice(0, dash);
  const result = proofCode.slice(dash + 1);

  const gap = "[\\s*_`\\\\]*";
  const id = (value) => escapeRegExp(String(value)).replace(/_/g, "\\\\?_");
  const body = [
    `BREAK${gap}\\\\?_${gap}GRANTED`,
    id(sessionId),
    id(challengeId),
    `${gap}(\\d{1,3})${gap}(?:minutes?|mins?|m)?`,
    `${escapeRegExp(initials)}${gap}[-\\u2010-\\u2015\\u2212]${gap}${escapeRegExp(result)}`,
  ].join(`${gap}:${gap}`);
  return new RegExp(`(?<![A-Za-z0-9_:-])${body}(?![A-Za-z0-9_:-])`, "i");
}

/**
 * Parse a BREAK_GRANTED receipt matching the active break challenge.
 */
export function parseBreakReceipt(text, spec) {
  if (!text || !spec?.sessionId || !spec?.challengeId || !spec?.proofCode) return null;
  const pattern = buildBreakReceiptRegex(spec);
  if (!pattern) return null;

  const cleaned = String(text).replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "");
  const match = pattern.exec(cleaned);
  if (!match) return null;

  const minutes = Number.parseInt(match[1], 10);
  if (!Number.isFinite(minutes) || minutes < 1) return null;

  return {
    matched: true,
    minutes,
    receipt: buildBreakReceipt(spec.sessionId, spec.challengeId, minutes),
  };
}

/**
 * Return the parsed break receipt when it sits on a line of its own (allowing a short label)
 * without refusal/negation words on that same line.
 */
export function isStandaloneBreakReceipt(text, spec) {
  const pattern = buildBreakReceiptRegex(spec);
  if (!pattern) return null;

  const lines = String(text || "")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .split(/\r?\n/);

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    const parsed = parseBreakReceipt(line, spec);
    if (!parsed) continue;

    const rest = line.replace(new RegExp(pattern.source, "gi"), " ");
    if (RECEIPT_NEGATION.test(rest)) continue;

    const remainingChars = rest.replace(/[\s*_`>#"'.,:;!()\[\]-]+/g, "");
    if (remainingChars.length <= MAX_RECEIPT_LINE_EXTRA_CHARS) {
      return parsed;
    }
  }
  return null;
}

function getBreakSpecFromChallenge(activeChallenge) {
  if (!activeChallenge) return null;
  let sessionId = activeChallenge.sessionId || "";
  if (!sessionId && typeof activeChallenge.expectedReceiptPrefix === "string") {
    const parts = activeChallenge.expectedReceiptPrefix.split(":");
    if (parts.length >= 2 && parts[0] === "BREAK_GRANTED") {
      sessionId = parts[1];
    }
  }
  const challengeId = activeChallenge.challengeId || "";
  const proofCode = activeChallenge.expectedProofCode || "";
  if (!sessionId || !challengeId || !proofCode) return null;
  return { sessionId, challengeId, proofCode };
}

/**
 * Verify that an ordered conversation message list contains the untampered
 * [BREAK_AUDIT] prompt paired with a completed assistant reply issuing a standalone receipt.
 */
export function findMatchingBreakVerification(messages, activeChallenge, now = Date.now()) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { matched: false, reason: "no_messages" };
  }
  if (!activeChallenge || activeChallenge.consumed) {
    return { matched: false, reason: "no_active_challenge" };
  }
  if (typeof activeChallenge.expiresAt === "number" && now > activeChallenge.expiresAt) {
    return { matched: false, reason: "challenge_expired" };
  }

  const expectedPromptNorm = normalizeText(activeChallenge.expectedPrompt);
  const expectedPromptCanonical = canonicalizeAuditPrompt(activeChallenge.expectedPrompt);
  const spec = getBreakSpecFromChallenge(activeChallenge);
  if (!expectedPromptNorm || !spec) {
    return { matched: false, reason: "invalid_challenge" };
  }

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "user") continue;
    const msgNorm = normalizeText(msg.text);
    const exactMatch = msgNorm === expectedPromptNorm;
    const msgCanonical = exactMatch ? "" : canonicalizeAuditPrompt(msg.text);
    const bulletStrippedMatch = !exactMatch && msgCanonical === expectedPromptCanonical;
    const collapsedPrefixCandidate = msgCanonical.replace(/(?:\.\.\.|…)+$/, "").trim();
    const collapsedPrefixMatch =
      !exactMatch &&
      !bulletStrippedMatch &&
      collapsedPrefixCandidate.startsWith("[BREAK_AUDIT]") &&
      collapsedPrefixCandidate.length >= 40 &&
      expectedPromptCanonical.startsWith(collapsedPrefixCandidate);
    if (!exactMatch && !bulletStrippedMatch && !collapsedPrefixMatch) continue;

    for (let j = i + 1; j < messages.length; j += 1) {
      const reply = messages[j];
      if (!reply) continue;
      if (reply.role === "user") break;

      if (reply.role === "assistant") {
        if (!reply.isComplete) {
          return { matched: false, reason: "response_streaming" };
        }
        const standalone = isStandaloneBreakReceipt(reply.text, spec);
        if (standalone) {
          return {
            matched: true,
            userIndex: i,
            assistantIndex: j,
            minutes: standalone.minutes,
            receipt: standalone.receipt,
            assistantText: reply.text,
          };
        }
      }
    }

    return { matched: false, reason: "receipt_not_in_paired_reply" };
  }

  return { matched: false, reason: "audit_prompt_not_found" };
}

/**
 * Find the active break challenge's receipt in any assistant reply, without requiring
 * the [BREAK_AUDIT] prompt to be found verbatim.
 */
export function findBreakReceiptInMessages(messages, activeChallenge, now = Date.now()) {
  if (!activeChallenge || activeChallenge.consumed) {
    return { matched: false, reason: "no_active_challenge" };
  }
  if (typeof activeChallenge.expiresAt === "number" && now > activeChallenge.expiresAt) {
    return { matched: false, reason: "challenge_expired" };
  }
  const spec = getBreakSpecFromChallenge(activeChallenge);
  if (!spec) return { matched: false, reason: "invalid_challenge" };
  if (!Array.isArray(messages) || messages.length === 0) {
    return { matched: false, reason: "no_messages" };
  }

  let sawStreamingMatch = false;
  let sawEmbeddedReceipt = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant") continue;
    if (!parseBreakReceipt(msg.text, spec)) continue;
    const standalone = isStandaloneBreakReceipt(msg.text, spec);
    if (!standalone) {
      sawEmbeddedReceipt = true;
      continue;
    }
    if (msg.isComplete) {
      return {
        matched: true,
        assistantIndex: i,
        minutes: standalone.minutes,
        receipt: standalone.receipt,
        assistantText: msg.text,
      };
    }
    sawStreamingMatch = true;
  }
  return {
    matched: false,
    reason: sawStreamingMatch
      ? "response_streaming"
      : sawEmbeddedReceipt
        ? "receipt_not_standalone"
        : "receipt_not_in_paired_reply",
  };
}

const BREAK_FEEDBACK_KEY = '"untildone_break"';

/**
 * Parse a structured "untildone_break" JSON block from an assistant reply.
 */
export function parseBreakFeedback(text, challengeId) {
  const source = String(text || "")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .replace(/[\u201C\u201D]/g, '"');
  let searchFrom = source.length;
  while (searchFrom > 0) {
    const keyIdx = source.lastIndexOf(BREAK_FEEDBACK_KEY, searchFrom - 1);
    if (keyIdx < 0) return null;
    searchFrom = keyIdx;
    const start = source.lastIndexOf("{", keyIdx);
    if (start < 0) continue;
    const raw = sliceBalancedObject(source, start);
    if (!raw) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const brk = parsed?.untildone_break;
    if (!brk || typeof brk !== "object") continue;
    if (brk.challenge && challengeId && String(brk.challenge) !== challengeId) continue;

    const status = typeof brk.status === "string" ? brk.status.trim().toLowerCase() : "";
    if (status === "granted") {
      const rawMin = Number(brk.minutes);
      const minutes = Number.isFinite(rawMin) && rawMin >= 1 ? Math.round(rawMin) : null;
      const rawPct = Number(brk.progress_pct);
      const progressPct =
        Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 100 ? Math.round(rawPct) : null;
      const credited = cleanFeedbackList(brk.credited);
      if (minutes === null && progressPct === null && credited.length === 0) continue;
      return {
        status: "granted",
        challengeId: challengeId || null,
        minutes,
        progressPct,
        credited,
      };
    }

    const remaining = cleanFeedbackList(brk.remaining);
    const nextStep = cleanFeedbackText(brk.next_step);
    if (remaining.length === 0 && !nextStep) continue;
    return {
      status: "denied",
      challengeId: challengeId || null,
      done: cleanFeedbackList(brk.done),
      remaining,
      nextStep,
    };
  }
  return null;
}

/**
 * Find the newest completed assistant reply carrying a break audit report.
 */
export function findBreakFeedback(messages, challengeId, { status = null } = {}) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant" || !msg.isComplete) continue;
    const feedback = parseBreakFeedback(msg.text, challengeId);
    if (!feedback) continue;
    if (status && feedback.status !== status) continue;
    return feedback;
  }
  return null;
}
