import { isExtensionsSettingsUrl } from "../shared/browser-compat.js";
import { BLOCKED_PAGE_PATH } from "../shared/constants.js";
import { buildDnrRules } from "../shared/dnr-rules.js";
import { isUrlAllowedUnderPolicy } from "../shared/domain-utils.js";

export { isExtensionsSettingsUrl };

/**
 * Atomically replace all dynamic declarativeNetRequest rules with rules for the policy.
 */
export async function applyPolicyRules(policy) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  const addRules = buildDnrRules(policy);

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules,
  });
}

/**
 * Remove all active dynamic declarativeNetRequest rules.
 */
export async function clearAllRules() {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  if (existing.length === 0) return;

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    addRules: [],
  });
}

/**
 * Check a single tab URL against the locked state and redirect if disallowed.
 */
export async function enforceTabUrl(tabId, url, policy, guardExtensionsPage) {
  if (!tabId || !url) return false;

  if (guardExtensionsPage && isExtensionsSettingsUrl(url)) {
    const target = `${chrome.runtime.getURL(BLOCKED_PAGE_PATH)}?reason=extensions_locked`;
    await chrome.tabs.update(tabId, { url: target });
    return true;
  }

  if (!isUrlAllowedUnderPolicy(url, policy)) {
    const target = `${chrome.runtime.getURL(BLOCKED_PAGE_PATH)}?url=${encodeURIComponent(url)}`;
    await chrome.tabs.update(tabId, { url: target });
    return true;
  }

  return false;
}

/**
 * Sweep all open tabs when locking or updating an allowlist policy.
 */
export async function sweepOpenTabs(policy, guardExtensionsPage) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map((tab) => enforceTabUrl(tab.id, tab.url, policy, guardExtensionsPage).catch(() => false))
  );
}
