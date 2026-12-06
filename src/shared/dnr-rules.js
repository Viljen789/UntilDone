import { BLOCKED_PAGE_PATH, POLICY_MODES, RULE_IDS } from "./constants.js";

/**
 * Build Chrome declarativeNetRequest dynamic rules for the given policy.
 */
export function buildDnrRules(policy, blockedPagePath = BLOCKED_PAGE_PATH) {
  if (!policy) return [];

  if (policy.mode === POLICY_MODES.BLOCKLIST) {
    const domains = dedupeList(policy.userDomains || []);
    return domains.map((domain, index) => ({
      id: RULE_IDS.DOMAIN_RULE_OFFSET + index,
      priority: 1,
      action: {
        type: "redirect",
        redirect: { extensionPath: blockedPagePath },
      },
      condition: {
        urlFilter: `||${domain}^`,
        resourceTypes: ["main_frame"],
      },
    }));
  }

  if (policy.mode === POLICY_MODES.ALLOWLIST) {
    const catchAllRules = [
      {
        id: RULE_IDS.ALLOWLIST_CATCH_ALL_HTTP,
        priority: 1,
        action: {
          type: "redirect",
          redirect: { extensionPath: blockedPagePath },
        },
        condition: {
          urlFilter: "|http://",
          resourceTypes: ["main_frame"],
        },
      },
      {
        id: RULE_IDS.ALLOWLIST_CATCH_ALL_HTTPS,
        priority: 1,
        action: {
          type: "redirect",
          redirect: { extensionPath: blockedPagePath },
        },
        condition: {
          urlFilter: "|https://",
          resourceTypes: ["main_frame"],
        },
      },
    ];

    const allowedDomains = dedupeList([
      ...(policy.userDomains || []),
      ...(policy.autoIncludedDomains || []),
      ...(policy.tempAllowedDomains || []),
    ]);

    const allowRules = allowedDomains.map((domain, index) => ({
      id: RULE_IDS.DOMAIN_RULE_OFFSET + index,
      priority: 10,
      action: { type: "allow" },
      condition: {
        urlFilter: `||${domain}^`,
        resourceTypes: ["main_frame"],
      },
    }));

    return [...catchAllRules, ...allowRules];
  }

  return [];
}

function dedupeList(items) {
  return [...new Set(items.filter(Boolean))];
}
