import {
  AUTO_SEND_STORAGE_KEY,
  CHALLENGE_KINDS,
  PREFILL_STORAGE_KEY,
  STATUS,
  STORAGE_KEY,
  VERIFIER_DEBUG_KEY,
} from "../shared/constants.js";
import {
  containsLooseReceipt,
  findAuditFeedback,
  findBreakFeedback,
  findBreakReceiptInMessages,
  findMatchingBreakVerification,
  findMatchingVerification,
  findReceiptInMessages,
  isStandaloneBreakReceipt,
  isStandaloneReceipt,
  parseBreakFeedback,
  parseBreakReceipt,
} from "../shared/prompt-builder.js";
import { isOnBreak } from "../shared/state.js";
import { resolveAdapter } from "./adapters/index.js";
import { extractCleanText } from "./adapters/dom-utils.js";
import { removeStatusBadge, updateStatusBadge } from "./status-badge.js";

const DEBOUNCE_MS = 400;
// A receipt seen outside a "complete" reply (streaming flag stuck, or found by
// the page-wide fallback) must stay unchanged this long before we trust it.
const STABLE_MATCH_MS = 2500;
const INPUT_SELECTOR = [
  "textarea#prompt-textarea",
  'div.ProseMirror[contenteditable="true"]',
  '[contenteditable="true"][role="textbox"]',
  "rich-textarea [contenteditable='true']",
  "textarea",
].join(", ");

export function initVerifier() {
  const adapter = resolveAdapter(window.location);
  if (!adapter) return;

  let debounceTimer = null;
  let isChecking = false;
  let submittedChallengeId = null;
  let pendingFallback = null; // { challengeId, signature, since }

  async function tryConsumePrefill() {
    try {
      const stored = await chrome.storage.local.get(PREFILL_STORAGE_KEY);
      const prefill = stored[PREFILL_STORAGE_KEY];
      if (!prefill || prefill.providerId !== adapter.id) return;
      if (typeof prefill.expiresAt === "number" && Date.now() > prefill.expiresAt) {
        await chrome.storage.local.remove(PREFILL_STORAGE_KEY);
        return;
      }

      await chrome.storage.local.remove(PREFILL_STORAGE_KEY);
      const prefs = await chrome.storage.local.get(AUTO_SEND_STORAGE_KEY);
      const autoSend =
        prefill.autoSend === false ? false : prefs[AUTO_SEND_STORAGE_KEY] === true;
      insertIntoChatInputWithRetry(prefill.prompt, {
        onInserted: autoSend ? (inputEl) => clickSendWhenReady(inputEl, prefill.prompt) : null,
      });
    } catch {
      // Ignore prefill errors; clipboard copy is already guaranteed as fallback.
    }
  }

  async function runVerificationCheck() {
    if (isChecking) return;
    isChecking = true;

    try {
      const stored = await chrome.storage.local.get(STORAGE_KEY);
      const state = stored[STORAGE_KEY];
      if (!state || state.status !== STATUS.LOCKED || isOnBreak(state, Date.now())) {
        removeStatusBadge();
        return;
      }
      if (!state.activeChallenge) {
        updateStatusBadge({ tone: "idle", text: "Locked · get the audit prompt from UntilDone when done" });
        return;
      }

      const challenge = state.activeChallenge;
      if (challenge.challengeId === submittedChallengeId) {
        return;
      }

      const isBreakChallenge = challenge.kind === CHALLENGE_KINDS.BREAK;
      const messages = adapter.getMessages(document);
      const now = Date.now();
      let match = isBreakChallenge
        ? findMatchingBreakVerification(messages, challenge, now)
        : findMatchingVerification(messages, challenge, now);
      if (!match.matched) {
        // The exact-prompt check failed (edited prompt, changed site markup,
        // collapsed message...). Look for the receipt in any reply instead.
        match = isBreakChallenge
          ? findBreakReceiptInMessages(messages, challenge, now)
          : findReceiptInMessages(messages, challenge, now);
      }
      if (!match.matched && match.reason !== "challenge_expired") {
        const fallback = isBreakChallenge
          ? checkStableBreakFallback(challenge, messages, now)
          : checkStableFallback(challenge, messages, now);
        if (fallback) match = fallback;
      }
      if (match.matched) pendingFallback = null;
      if (!match.matched) {
        const feedback = isBreakChallenge
          ? findBreakFeedback(messages, challenge.challengeId, { status: "denied" })
          : findAuditFeedback(messages, challenge.challengeId);
        if (feedback) {
          reportFeedback(
            state,
            isBreakChallenge ? { ...feedback, kind: CHALLENGE_KINDS.BREAK } : feedback
          );
        }
        updateStatusBadge(
          describeStatus(match.reason, feedback || matchingStoredFeedback(state), isBreakChallenge)
        );

        const signalTag = isBreakChallenge ? "[BREAK_AUDIT]" : "[GOAL_AUDIT]";
        const signalToken = isBreakChallenge
          ? challenge.expectedReceiptPrefix
          : challenge.expectedReceipt;
        const hasAuditSignals =
          messages.some(
            (m) =>
              m.text?.includes(signalTag) ||
              (signalToken && m.text?.includes(signalToken))
          ) ||
          match.reason === "response_streaming" ||
          (messages.length === 0 && Boolean(adapter.getConversationId(window.location)));
        if (hasAuditSignals) {
          chrome.storage.local
            .set({
              [VERIFIER_DEBUG_KEY]: {
                adapterId: adapter.id,
                challengeId: challenge.challengeId,
                reason: match.reason,
                messageCount: messages.length,
                updatedAt: Date.now(),
              },
            })
            .catch(() => {});
        }
        if (match.reason === "response_streaming") {
          setTimeout(scheduleCheck, 900);
        }
        return;
      }

      submittedChallengeId = challenge.challengeId;
      if (isBreakChallenge) {
        const meta =
          (match.assistantText
            ? parseBreakFeedback(match.assistantText, challenge.challengeId)
            : null) || findBreakFeedback(messages, challenge.challengeId, { status: "granted" });
        const response = await chrome.runtime.sendMessage({
          type: "SUBMIT_BREAK_VERIFICATION",
          receipt: match.receipt,
          progressPct: meta?.progressPct ?? null,
          credited: meta?.credited ?? [],
          adapterId: adapter.id,
          conversationId: adapter.getConversationId(window.location),
        });

        if (response?.ok) {
          removeStatusBadge();
          chrome.storage.local.remove(VERIFIER_DEBUG_KEY).catch(() => {});
          const durationSec = response.breakInfo?.durationSec || match.minutes * 60;
          showBreakToast({
            minutes: Math.max(1, Math.round(durationSec / 60)),
            progressPct: response.breakInfo?.progressPct ?? meta?.progressPct ?? null,
            goalTitle: state.goal?.title || "",
          });
        } else {
          console.warn("[UntilDone] Break verification rejected:", response?.error);
          chrome.storage.local
            .set({
              [VERIFIER_DEBUG_KEY]: {
                adapterId: adapter.id,
                challengeId: challenge.challengeId,
                reason: "submit_rejected",
                error: response?.error || "Break verification rejected",
                updatedAt: Date.now(),
              },
            })
            .catch(() => {});
          submittedChallengeId = null;
        }
        return;
      }

      const response = await chrome.runtime.sendMessage({
        type: "SUBMIT_VERIFICATION",
        receipt: match.receipt,
        adapterId: adapter.id,
        conversationId: adapter.getConversationId(window.location),
      });

      if (response?.ok) {
        removeStatusBadge();
        chrome.storage.local.remove(VERIFIER_DEBUG_KEY).catch(() => {});
        showUnlockToast(state.goal?.title || "Goal completed");
      } else {
        console.warn("[UntilDone] Verification rejected:", response?.error);
        chrome.storage.local
          .set({
            [VERIFIER_DEBUG_KEY]: {
              adapterId: adapter.id,
              challengeId: challenge.challengeId,
              reason: "submit_rejected",
              error: response?.error || "Verification rejected",
              updatedAt: Date.now(),
            },
          })
          .catch(() => {});
        submittedChallengeId = null;
      }
    } catch (err) {
      console.warn("[UntilDone] Verification check failed:", err?.message || err);
      submittedChallengeId = null;
    } finally {
      isChecking = false;
    }
  }

  /**
   * Shared stability gate for fallback receipt detection (handles streaming flags
   * that never clear or DOM markup changes).
   */
  function trackStableSignature(challengeId, signature, now, payload) {
    if (!signature) {
      pendingFallback = null;
      return null;
    }
    if (
      !pendingFallback ||
      pendingFallback.challengeId !== challengeId ||
      pendingFallback.signature !== signature
    ) {
      pendingFallback = { challengeId, signature, since: now };
      setTimeout(scheduleCheck, STABLE_MATCH_MS + 100);
      return { matched: false, reason: "response_streaming" };
    }
    if (now - pendingFallback.since < STABLE_MATCH_MS) {
      setTimeout(scheduleCheck, STABLE_MATCH_MS - (now - pendingFallback.since) + 100);
      return { matched: false, reason: "response_streaming" };
    }
    return { matched: true, ...payload };
  }

  function checkStableFallback(challenge, messages, now) {
    const receipt = challenge.expectedReceipt;
    let signature = null;

    const assistantHit = messages.find(
      (m) =>
        m.role === "assistant" &&
        containsLooseReceipt(m.text, receipt) &&
        isStandaloneReceipt(m.text, receipt)
    );
    if (assistantHit) {
      signature = `a:${assistantHit.text.length}`;
    } else if (containsLooseReceipt(document.body?.textContent || "", receipt)) {
      const root = document.querySelector("main") || document.body;
      const pageText = extractPageText(root);
      if (isStandaloneReceipt(pageText, receipt)) {
        signature = `p:${pageText.length}`;
      }
    }

    return trackStableSignature(challenge.challengeId, signature, now, { receipt });
  }

  function checkStableBreakFallback(challenge, messages, now) {
    let sessionId = challenge.sessionId || "";
    if (!sessionId && typeof challenge.expectedReceiptPrefix === "string") {
      const parts = challenge.expectedReceiptPrefix.split(":");
      if (parts.length >= 2 && parts[0] === "BREAK_GRANTED") {
        sessionId = parts[1];
      }
    }
    const spec = {
      sessionId,
      challengeId: challenge.challengeId,
      proofCode: challenge.expectedProofCode,
    };
    if (!spec.sessionId || !spec.challengeId || !spec.proofCode) return null;

    let signature = null;
    let parsed = null;
    let assistantText = null;

    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (msg?.role !== "assistant") continue;
      const hit = isStandaloneBreakReceipt(msg.text, spec);
      if (hit) {
        parsed = hit;
        assistantText = msg.text;
        signature = `ab:${msg.text.length}:${hit.minutes}`;
        break;
      }
    }

    if (!signature && parseBreakReceipt(document.body?.textContent || "", spec)) {
      const root = document.querySelector("main") || document.body;
      const pageText = extractPageText(root);
      const hit = isStandaloneBreakReceipt(pageText, spec);
      if (hit) {
        parsed = hit;
        assistantText = pageText;
        signature = `pb:${pageText.length}:${hit.minutes}`;
      }
    }

    return trackStableSignature(
      challenge.challengeId,
      signature,
      now,
      parsed ? { receipt: parsed.receipt, minutes: parsed.minutes, assistantText } : {}
    );
  }

  let lastReportedFeedbackKey = null;

  function feedbackKey(feedback) {
    return JSON.stringify([
      feedback.kind || CHALLENGE_KINDS.GOAL,
      feedback.challengeId,
      feedback.remaining,
      feedback.nextStep,
    ]);
  }

  function matchingStoredFeedback(state) {
    const stored = state.auditFeedback;
    return stored && stored.challengeId === state.activeChallenge?.challengeId ? stored : null;
  }

  function reportFeedback(state, feedback) {
    const key = feedbackKey(feedback);
    const stored = matchingStoredFeedback(state);
    if (key === lastReportedFeedbackKey || (stored && feedbackKey(stored) === key)) return;
    lastReportedFeedbackKey = key;
    chrome.runtime
      .sendMessage({ type: "RECORD_AUDIT_FEEDBACK", feedback })
      .then((res) => {
        if (!res?.ok) lastReportedFeedbackKey = null;
      })
      .catch(() => {
        lastReportedFeedbackKey = null;
      });
  }

  function scheduleCheck() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      runVerificationCheck();
    }, DEBOUNCE_MS);
  }

  const observer = new MutationObserver(() => {
    scheduleCheck();
  });

  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-is-streaming", "aria-busy", "disabled", "aria-label"],
    });
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[STORAGE_KEY]) {
      submittedChallengeId = null;
      scheduleCheck();
    }
    if (changes[PREFILL_STORAGE_KEY]?.newValue) {
      tryConsumePrefill();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      scheduleCheck();
    }
  });

  setInterval(() => {
    if (document.visibilityState === "visible") {
      runVerificationCheck();
    }
  }, 2000);

  tryConsumePrefill();
  scheduleCheck();
}

function extractPageText(root) {
  if (!root) return "";
  const clone = root.cloneNode(true);
  clone.querySelectorAll("script, style, noscript, template").forEach((el) => el.remove());
  const host = document.createElement("div");
  host.appendChild(clone);
  // extractCleanText strips inputs/contenteditable so text you are still
  // typing in the composer never counts.
  return extractCleanText(host);
}

function findVisibleChatInput() {
  const candidates = Array.from(document.querySelectorAll(INPUT_SELECTOR));
  return (
    candidates.find((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }) || null
  );
}

function describeStatus(reason, feedback, isBreak = false) {
  if (reason === "challenge_expired") {
    return {
      tone: "warn",
      text: isBreak
        ? "Break prompt expired · copy a fresh one"
        : "Audit prompt expired · copy a fresh one",
    };
  }
  if (reason === "receipt_not_standalone") {
    return { tone: "warn", text: "Code is mixed into other text · not accepted" };
  }
  if (reason === "response_streaming") {
    return { tone: "busy", text: "Reading the reply…" };
  }
  const left = feedback?.remaining?.length || 0;
  if (feedback && left > 0) {
    return {
      tone: "warn",
      text: isBreak
        ? `Break not earned yet · ${left} item${left === 1 ? "" : "s"} left`
        : `Not done yet · ${left} item${left === 1 ? "" : "s"} left`,
      detail: feedback.remaining,
    };
  }
  if (feedback) {
    return {
      tone: "warn",
      text: isBreak ? "Break not earned yet" : "Not done yet",
      detail: feedback.nextStep ? [feedback.nextStep] : [],
    };
  }
  return {
    tone: "idle",
    text: isBreak
      ? "Watching this chat for your break code"
      : "Watching this chat for your code",
  };
}

const SEND_BUTTON_SELECTOR = [
  'button[data-testid="send-button"]',
  "button#composer-submit-button",
  'button[aria-label="Send message" i]',
  'button[aria-label="Send prompt" i]',
  'button[aria-label="Send" i]',
  "button.send-button",
].join(", ");

function readInputText(inputEl) {
  return inputEl.tagName === "TEXTAREA" ? inputEl.value : inputEl.textContent || "";
}

/**
 * Press the chat's send button once the editor has registered the pasted
 * prompt. Gives up quietly if the user edits the text or nothing is found.
 */
function clickSendWhenReady(inputEl, prompt, attemptsLeft = 20) {
  const expected = prompt.replace(/\s+/g, "");
  const current = readInputText(inputEl).replace(/\s+/g, "");
  if (!inputEl.isConnected || current.length === 0) return; // already sent or cleared
  if (current !== expected) return; // user changed it; leave it to them

  const form = inputEl.closest("form");
  const candidates = [
    ...document.querySelectorAll(SEND_BUTTON_SELECTOR),
    ...(form ? form.querySelectorAll('button[type="submit"]') : []),
  ];
  const button = candidates.find((btn) => {
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return false;
    const rect = btn.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });

  if (button) {
    button.click();
    return;
  }
  if (attemptsLeft > 0) {
    setTimeout(() => clickSendWhenReady(inputEl, prompt, attemptsLeft - 1), 250);
    return;
  }
  // Last resort: most chat composers send on a plain Enter.
  inputEl.focus();
  inputEl.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })
  );
}

function insertIntoChatInputWithRetry(prompt, { onInserted = null, attemptsLeft = 16 } = {}) {
  const inputEl = findVisibleChatInput();
  if (!inputEl) {
    if (attemptsLeft > 0) {
      setTimeout(
        () => insertIntoChatInputWithRetry(prompt, { onInserted, attemptsLeft: attemptsLeft - 1 }),
        300
      );
    }
    return;
  }
  const done = () => {
    if (typeof onInserted === "function") setTimeout(() => onInserted(inputEl), 400);
  };

  const currentText =
    inputEl.tagName === "TEXTAREA" ? inputEl.value : inputEl.textContent || "";
  if (currentText.trim().length > 0) {
    return;
  }

  inputEl.focus();
  if (inputEl.tagName === "TEXTAREA") {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value"
    )?.set;
    if (setter) {
      setter.call(inputEl, prompt);
    } else {
      inputEl.value = prompt;
    }
    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    done();
    return;
  }

  const inserted = document.execCommand?.("insertText", false, prompt);
  if (!inserted || !(inputEl.textContent || "").trim()) {
    inputEl.textContent = prompt;
    inputEl.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: prompt,
      })
    );
  }
  done();
}

function showUnlockToast(goalTitle) {
  showStatusToast({
    title: "Session unlocked",
    tag: "VERIFIED",
    body: goalTitle || "Goal complete",
    iconText: "✓",
    accentColor: "#34d399",
    accentBg: "rgba(16, 185, 129, 0.14)",
    accentBorder: "rgba(16, 185, 129, 0.36)",
    tagBg: "rgba(16, 185, 129, 0.12)",
    tagBorder: "rgba(16, 185, 129, 0.28)",
    glowColor: "rgba(16, 185, 129, 0.14)",
  });
}

function showBreakToast({ minutes, progressPct, goalTitle }) {
  const parts = [];
  if (typeof progressPct === "number") {
    parts.push(`~${progressPct}% progress`);
  }
  parts.push("Sites re-lock automatically");
  if (goalTitle) {
    parts.push(goalTitle);
  }
  showStatusToast({
    title: "Break started",
    tag: `BREAK · ${minutes}M`,
    body: parts.join(" · "),
    iconText: "◔",
    accentColor: "#38bdf8",
    accentBg: "rgba(56, 189, 248, 0.14)",
    accentBorder: "rgba(56, 189, 248, 0.36)",
    tagBg: "rgba(56, 189, 248, 0.12)",
    tagBorder: "rgba(56, 189, 248, 0.28)",
    glowColor: "rgba(56, 189, 248, 0.16)",
  });
}

function showStatusToast({
  title,
  tag,
  body,
  iconText,
  accentColor,
  accentBg,
  accentBorder,
  tagBg,
  tagBorder,
  glowColor,
}) {
  const existing = document.getElementById("untildone-unlock-toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.id = "untildone-unlock-toast";
  toast.setAttribute("role", "status");
  Object.assign(toast.style, {
    position: "fixed",
    top: "16px",
    right: "16px",
    zIndex: "2147483647",
    display: "flex",
    alignItems: "flex-start",
    gap: "10px",
    background: "#0d0e12",
    color: "#ededef",
    border: "1px solid rgba(255, 255, 255, 0.12)",
    borderRadius: "8px",
    padding: "11px 13px",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Inter', system-ui, sans-serif",
    fontSize: "12.5px",
    lineHeight: "1.4",
    boxShadow: `0 12px 32px rgba(0, 0, 0, 0.55), 0 0 0 1px ${glowColor}`,
    maxWidth: "330px",
    cursor: "pointer",
    opacity: "0",
    transform: "translateY(-6px)",
    transition: "opacity 160ms ease, transform 180ms cubic-bezier(0.16, 1, 0.3, 1)",
  });

  const badge = document.createElement("span");
  Object.assign(badge.style, {
    flexShrink: "0",
    width: "18px",
    height: "18px",
    marginTop: "1px",
    borderRadius: "999px",
    background: accentBg,
    border: `1px solid ${accentBorder}`,
    color: accentColor,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "11px",
    fontWeight: "600",
  });
  badge.textContent = iconText;

  const copy = document.createElement("div");
  Object.assign(copy.style, {
    minWidth: "0",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  });

  const headerRow = document.createElement("div");
  Object.assign(headerRow.style, {
    display: "flex",
    alignItems: "center",
    gap: "6px",
  });

  const titleEl = document.createElement("span");
  titleEl.textContent = title;
  Object.assign(titleEl.style, {
    fontWeight: "550",
    color: "#f4f4f6",
    letterSpacing: "-0.01em",
  });

  const tagEl = document.createElement("span");
  tagEl.textContent = tag;
  Object.assign(tagEl.style, {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "9.5px",
    letterSpacing: "0.06em",
    color: accentColor,
    background: tagBg,
    border: `1px solid ${tagBorder}`,
    borderRadius: "4px",
    padding: "1px 5px",
  });

  headerRow.appendChild(titleEl);
  headerRow.appendChild(tagEl);

  const bodyEl = document.createElement("div");
  bodyEl.textContent = body;
  Object.assign(bodyEl.style, {
    color: "#8e93a4",
    fontSize: "12px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  });

  copy.appendChild(headerRow);
  copy.appendChild(bodyEl);
  toast.appendChild(badge);
  toast.appendChild(copy);
  document.body?.appendChild(toast);

  const dismiss = () => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-4px)";
    setTimeout(() => toast.remove(), 180);
  };

  toast.addEventListener("click", dismiss, { once: true });

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateY(0)";
  });

  setTimeout(dismiss, 6500);
}
