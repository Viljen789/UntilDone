import { getExtensionsSettingsLabel } from "../shared/browser-compat.js";
import { AUTO_SEND_STORAGE_KEY } from "../shared/constants.js";
import { isMacPlatform } from "../shared/ui-helpers.js";

const els = {
  versionPill: document.getElementById("versionPill"),
  openBankTopBtn: document.getElementById("openBankTopBtn"),
  statusBanner: document.getElementById("statusBanner"),
  welcomePermCard: document.getElementById("welcomePermCard"),
  permTitle: document.getElementById("permTitle"),
  permDesc: document.getElementById("permDesc"),
  grantSiteAccessBtn: document.getElementById("grantSiteAccessBtn"),
  openShortcutKbd: document.getElementById("openShortcutKbd"),
  chipOpenKbd: document.getElementById("chipOpenKbd"),
  chipActionKbd: document.getElementById("chipActionKbd"),
  extSettingsCode: document.getElementById("extSettingsCode"),
  openBankBtn: document.getElementById("openBankBtn"),
  openAiGeneratorBtn: document.getElementById("openAiGeneratorBtn"),
  loadStartersBtn: document.getElementById("loadStartersBtn"),
  autoSendCheckbox: document.getElementById("autoSendCheckbox"),
};

function showStatus(text, isError = false) {
  if (!els.statusBanner) return;
  els.statusBanner.textContent = text;
  els.statusBanner.classList.toggle("banner-error", isError);
  els.statusBanner.classList.remove("hidden");
}

function initLabelsAndShortcuts() {
  const version = chrome.runtime?.getManifest?.()?.version || "0.1.0";
  if (els.versionPill) {
    els.versionPill.textContent = `v${version}`;
  }

  const mac = isMacPlatform();
  const openCombo = mac ? "⌘⇧U" : "Alt+U";
  const actionCombo = mac ? "⌘↵" : "Ctrl+↵";
  if (els.openShortcutKbd) els.openShortcutKbd.textContent = openCombo;
  if (els.chipOpenKbd) els.chipOpenKbd.textContent = openCombo;
  if (els.chipActionKbd) els.chipActionKbd.textContent = actionCombo;

  if (els.extSettingsCode) {
    els.extSettingsCode.textContent = getExtensionsSettingsLabel();
  }
}

async function syncSiteAccessCard() {
  if (!els.welcomePermCard || !chrome.permissions?.contains) return;
  try {
    const granted = await chrome.permissions.contains({ origins: ["<all_urls>"] });
    if (granted) {
      els.welcomePermCard.classList.add("hidden");
    } else {
      els.welcomePermCard.classList.remove("hidden", "is-granted");
    }
  } catch {
    els.welcomePermCard.classList.add("hidden");
  }
}

if (els.grantSiteAccessBtn) {
  els.grantSiteAccessBtn.addEventListener("click", async () => {
    if (!chrome.permissions?.request) return;
    try {
      const granted = await chrome.permissions.request({ origins: ["<all_urls>"] });
      if (granted) {
        els.welcomePermCard.classList.add("is-granted");
        els.permTitle.textContent = "Site access granted ✓";
        els.permDesc.textContent =
          "UntilDone can now enforce focus rules and monitor AI verifier chats.";
        els.grantSiteAccessBtn.textContent = "Granted";
        els.grantSiteAccessBtn.disabled = true;
      }
    } catch {
      showStatus("Could not request site access. You can grant it in add-on permissions.", true);
    }
  });
}

function openQuestionsPage(ai = false) {
  chrome.runtime.sendMessage({ type: "OPEN_QUESTIONS_PAGE", ai }).catch((err) => {
    showStatus(err?.message || "Could not open Question Bank.", true);
  });
}

els.openBankTopBtn?.addEventListener("click", () => openQuestionsPage(false));
els.openBankBtn?.addEventListener("click", () => openQuestionsPage(false));
els.openAiGeneratorBtn?.addEventListener("click", () => openQuestionsPage(true));

els.loadStartersBtn?.addEventListener("click", async () => {
  els.loadStartersBtn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: "LOAD_STARTER_QUESTIONS" });
    if (!res?.ok) {
      throw new Error(res?.error || "Could not load starter examples.");
    }
    const total = res.quizState?.questions?.length || 3;
    showStatus(`Starter LaTeX examples loaded (${total} total questions in your bank).`);
    els.loadStartersBtn.textContent = "Examples loaded ✓";
  } catch (err) {
    showStatus(err?.message || "Could not load starter examples.", true);
    els.loadStartersBtn.disabled = false;
  }
});

if (els.autoSendCheckbox && chrome.storage?.local) {
  chrome.storage.local
    .get(AUTO_SEND_STORAGE_KEY)
    .then((stored) => {
      els.autoSendCheckbox.checked = stored[AUTO_SEND_STORAGE_KEY] === true;
    })
    .catch(() => {});

  els.autoSendCheckbox.addEventListener("change", () => {
    chrome.storage.local
      .set({ [AUTO_SEND_STORAGE_KEY]: els.autoSendCheckbox.checked })
      .catch(() => {});
  });
}

initLabelsAndShortcuts();
syncSiteAccessCard();
