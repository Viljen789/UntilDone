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
      '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"/></svg>';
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
