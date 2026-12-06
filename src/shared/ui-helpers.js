import { hasChromeFaviconApi } from "./browser-compat.js";
import { PREFILL_STORAGE_KEY } from "./constants.js";

export async function sendAction(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) {
    throw new Error(response?.error || "Action failed.");
  }
  return response.state;
}

export function isStaleWorkerError(err) {
  return /Unknown message type/i.test(err?.message || String(err || ""));
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

export function formatCompactDuration(ms) {
  const totalMin = Math.floor(Math.max(0, ms) / 60000);
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return "< 1m";
}

export function formatShortDate(ts, now = Date.now()) {
  const target = new Date(ts);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const targetDay = new Date(target);
  targetDay.setHours(0, 0, 0, 0);

  const diffDays = Math.round((today.getTime() - targetDay.getTime()) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return target.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  textarea.remove();
}

export function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

export function renderDomainChips(container, domains, optionsOrAccent = false) {
  const options =
    typeof optionsOrAccent === "boolean"
      ? { accent: optionsOrAccent }
      : optionsOrAccent || {};
  const { accent = false, onRemove = null, removeLabel = "Remove" } = options;

  clearElement(container);
  if (!domains || domains.length === 0) {
    const empty = document.createElement("span");
    empty.className = "pill-tag pill-tag-muted";
    empty.textContent = "None";
    container.appendChild(empty);
    return;
  }

  for (const domain of domains) {
    const chip = document.createElement("span");
    chip.className = accent ? "pill-tag pill-tag-accent" : "pill-tag";
    const text = document.createElement("span");
    text.textContent = domain;
    chip.appendChild(text);

    if (typeof onRemove === "function") {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "pill-tag-remove";
      removeBtn.textContent = "×";
      removeBtn.title = `${removeLabel} ${domain}`;
      removeBtn.setAttribute("aria-label", `${removeLabel} ${domain}`);
      removeBtn.addEventListener("click", () => onRemove(domain));
      chip.appendChild(removeBtn);
    }

    container.appendChild(chip);
  }
}

export const THEME_STORAGE_KEY = "untildone_theme";

export function getSavedThemePreference() {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    return val === "light" || val === "dark" ? val : "auto";
  } catch {
    return "auto";
  }
}

export function applyThemePreference(mode = getSavedThemePreference()) {
  try {
    if (mode === "light" || mode === "dark") {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
      document.documentElement.setAttribute("data-theme", mode);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, "auto");
      document.documentElement.removeAttribute("data-theme");
    }
  } catch {
    document.documentElement.removeAttribute("data-theme");
  }
}

export function formatChallengeSeed(state) {
  const raw =
    state?.activeChallenge?.challengeId || state?.sessionId || "";
  const cleaned = String(raw).replace(/^[sc]_/i, "").toUpperCase();
  return cleaned ? `SEED · ${cleaned.slice(0, 6)}` : "SEALED";
}

export function renderFaviconStack(container, domains = [], max = 4) {
  clearElement(container);
  const subset = (domains || []).slice(0, max);
  if (subset.length === 0) return;

  for (const domain of subset) {
    const slot = document.createElement("span");
    slot.className = "fav-slot";
    slot.title = domain;

    const fallback = document.createElement("span");
    fallback.className = "fav-fallback";
    fallback.textContent = domain.charAt(0).toUpperCase();

    if (hasChromeFaviconApi()) {
      const img = document.createElement("img");
      img.className = "fav-img";
      img.alt = "";
      img.src = chrome.runtime.getURL(
        `/_favicon/?pageUrl=${encodeURIComponent(`https://${domain}`)}&size=32`
      );
      img.addEventListener("error", () => {
        img.remove();
        slot.appendChild(fallback);
      });
      slot.appendChild(img);
    } else {
      slot.appendChild(fallback);
    }

    container.appendChild(slot);
  }
}

/**
 * Render an interactive local progress checklist for the active session's criteria.
 * Check state is stored in localStorage under the active sessionId (visual aid only).
 */
export function renderCriteriaChecklist(
  container,
  criteria,
  sessionId,
  onCountChange = null
) {
  clearElement(container);
  const effective =
    criteria && criteria.length > 0
      ? criteria
      : ["Demonstrate completed work for every part of the stated goal."];

  const storageKey = sessionId ? `untildone_checks_${sessionId}` : null;
  let checkedSet = new Set();
  if (storageKey) {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(raw)) {
        checkedSet = new Set(
          raw.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < effective.length)
        );
      }
    } catch {
      checkedSet = new Set();
    }
  }

  const notifyCount = () => {
    if (typeof onCountChange === "function") {
      onCountChange(checkedSet.size, effective.length);
    }
  };

  effective.forEach((text, index) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "check-row";
    if (checkedSet.has(index)) item.classList.add("is-done");

    const box = document.createElement("span");
    box.className = "check-box";
    box.innerHTML =
      '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5 6.5 5 9 9.5 3.5"/></svg>';

    const label = document.createElement("span");
    label.className = "check-text";
    label.textContent = text;

    item.appendChild(box);
    item.appendChild(label);

    item.addEventListener("click", () => {
      if (checkedSet.has(index)) {
        checkedSet.delete(index);
        item.classList.remove("is-done");
      } else {
        checkedSet.add(index);
        item.classList.add("is-done");
      }
      if (storageKey) {
        localStorage.setItem(storageKey, JSON.stringify([...checkedSet]));
      }
      notifyCount();
    });

    container.appendChild(item);
  });

  notifyCount();
}

/**
 * Monochrome SVG icon per supported LLM provider.
 */
export function createProviderIcon(providerId) {
  const wrapper = document.createElement("span");
  wrapper.className = "provider-icon";
  wrapper.setAttribute("aria-hidden", "true");

  if (providerId === "gemini") {
    wrapper.innerHTML =
      '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 1.2c.4 3.4 2.4 5.4 5.8 5.8-3.4.4-5.4 2.4-5.8 5.8-.4-3.4-2.4-5.4-5.8-5.8 3.4-.4 5.4-2.4 5.8-5.8Z"/></svg>';
  } else if (providerId === "claude") {
    wrapper.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 2v12M2.8 5l10.4 6M13.2 5 2.8 11"/></svg>';
  } else {
    wrapper.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M9.6 2.3a2.6 2.6 0 0 1 3.7 2.4 2.6 2.6 0 0 1 1.4 3.6 2.6 2.6 0 0 1-1.3 4.3 2.6 2.6 0 0 1-3.6 1.5 2.6 2.6 0 0 1-4-.8 2.6 2.6 0 0 1-3.5-2.6 2.6 2.6 0 0 1-1-3.7A2.6 2.6 0 0 1 2.8 2.9a2.6 2.6 0 0 1 3.6-1.4 2.6 2.6 0 0 1 3.2.8Z"/><path d="M6.2 6.9 8 5.8l1.8 1.1v2.2L8 10.2 6.2 9.1Z"/></svg>';
  }

  return wrapper;
}

export function isMacPlatform() {
  return /(Mac|iPhone|iPod|iPad)/i.test(
    navigator.platform || navigator.userAgent || ""
  );
}

export function isTypingTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(
    target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")
  );
}

export function flashKeyTrigger(el, durationMs = 150) {
  if (!el) return;
  el.classList.remove("kbd-triggered");
  void el.offsetWidth;
  el.classList.add("kbd-triggered");
  window.setTimeout(() => {
    el.classList.remove("kbd-triggered");
  }, durationMs);
}

export function bindModifierHighlight() {
  const update = (e) => {
    document.body.classList.toggle(
      "kbd-mod-active",
      Boolean(e.metaKey || e.ctrlKey || e.altKey)
    );
  };
  document.addEventListener("keydown", update);
  document.addEventListener("keyup", update);
  window.addEventListener("blur", () => {
    document.body.classList.remove("kbd-mod-active");
  });
}

/**
 * Renders model verifier quick-open buttons with inline numeric shortcuts (1, 2, 3).
 */
export function renderVerifierButtons(container, providers, onSelect) {
  clearElement(container);
  container.style.gridTemplateColumns = `repeat(${Math.max(1, providers.length)}, 1fr)`;

  providers.forEach((provider, index) => {
    const shortcutKey = index < 9 ? String(index + 1) : "";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "verifier-grid-btn";
    btn.dataset.providerId = provider.id;
    if (shortcutKey) {
      btn.dataset.shortcutKey = shortcutKey;
    }
    btn.title = shortcutKey
      ? `Copy prompt & open ${provider.name} (${shortcutKey})`
      : `Copy prompt & open ${provider.name}`;

    btn.appendChild(createProviderIcon(provider.id));

    const nameSpan = document.createElement("span");
    nameSpan.className = "verifier-name";
    nameSpan.textContent = provider.name;
    btn.appendChild(nameSpan);

    if (shortcutKey) {
      const kbd = document.createElement("kbd");
      kbd.className = "kbd-inline";
      kbd.textContent = shortcutKey;
      btn.appendChild(kbd);
    }

    btn.addEventListener("click", () => onSelect(provider, btn));
    container.appendChild(btn);
  });
}

/**
 * Triggers a verifier button when 1-9 (or Cmd/Ctrl+1-9) matches an enabled provider.
 */
export function handleVerifierShortcutKey(e, container) {
  if (!container || container.closest(".hidden")) return false;
  if (!/^[1-9]$/.test(e.key)) return false;

  const isMod = e.metaKey || e.ctrlKey;
  if (isTypingTarget(e.target) && !isMod) return false;
  if (e.altKey) return false;

  const btn = container.querySelector(`.verifier-grid-btn[data-shortcut-key="${e.key}"]`);
  if (!btn || btn.disabled) return false;

  e.preventDefault();
  flashKeyTrigger(btn);
  btn.click();
  return true;
}

/**
 * Opens or focuses a verifier tab via the service worker, with a direct client fallback
 * if an older background worker hasn't been reloaded yet.
 */
export async function openVerifierTab(provider, prompt) {
  try {
    await sendAction("OPEN_VERIFIER_TAB", {
      providerId: provider.id,
      prompt,
    });
  } catch (err) {
    if (!/Unknown message type/i.test(err?.message || "")) {
      throw err;
    }
    if (prompt) {
      await chrome.storage.local.set({
        [PREFILL_STORAGE_KEY]: {
          providerId: provider.id,
          prompt: String(prompt),
          expiresAt: Date.now() + 25_000,
        },
      });
    }
    await chrome.tabs.create({ url: provider.url });
  }
}
