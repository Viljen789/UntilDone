import { CHATBOT_PROVIDERS, POLICY_MODES } from "./constants.js";

const HOSTNAME_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Normalize a user-provided domain or URL into a bare lowercase hostname
 * (with leading "www." stripped), or return null if invalid.
 */
export function normalizeDomain(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim().toLowerCase();
  if (!value || /\s/.test(value) || value.includes("*")) return null;

  // Allow users to paste full URLs or bare domains with paths/ports.
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) {
    value = `https://${value}`;
  }

  let hostname;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    hostname = parsed.hostname;
  } catch {
    return null;
  }

  hostname = hostname.replace(/\.+$/, "");
  if (hostname.startsWith("www.") && hostname.length > 4) {
    hostname = hostname.slice(4);
  }

  if (!isValidHostname(hostname)) {
    return null;
  }

  return hostname;
}

/**
 * Validate that a hostname is either localhost or a multi-label DNS name.
 */
export function isValidHostname(hostname) {
  if (!hostname || hostname.length > 253) return false;
  if (hostname === "localhost") return true;

  const labels = hostname.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((label) => HOSTNAME_LABEL_RE.test(label))) return false;

  const tld = labels[labels.length - 1];
  return /[a-z]/.test(tld) && tld.length >= 2;
}

/**
 * Parse comma, whitespace, or newline-separated domain inputs into deduplicated
 * valid and invalid lists.
 */
export function parseDomainList(input) {
  const rawTokens = Array.isArray(input)
    ? input
    : String(input || "").split(/[\s,;]+/);

  const valid = [];
  const invalid = [];
  const seen = new Set();

  for (const token of rawTokens) {
    const trimmed = String(token || "").trim();
    if (!trimmed) continue;

    const normalized = normalizeDomain(trimmed);
    if (!normalized) {
      invalid.push(trimmed);
      continue;
    }

    if (!seen.has(normalized)) {
      seen.add(normalized);
      valid.push(normalized);
    }
  }

  return { valid, invalid };
}

/**
 * Check whether a hostname matches a normalized domain (exact or subdomain).
 */
export function domainMatchesHost(domain, hostname) {
  if (!domain || !hostname) return false;
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  const target = domain.toLowerCase().replace(/\.+$/, "");
  return host === target || host.endsWith(`.${target}`);
}

/**
 * Return the first domain in domainList that matches hostname (exact or subdomain),
 * or null if none match.
 */
export function findMatchingDomain(hostname, domainList) {
  if (!hostname || !Array.isArray(domainList)) return null;
  for (const domain of domainList) {
    if (domainMatchesHost(domain, hostname)) {
      return domain;
    }
  }
  return null;
}

/**
 * Check whether blocking `domain` would match or cover any protected domain.
 */
export function hasDomainOverlap(domain, protectedDomains) {
  if (!domain || !Array.isArray(protectedDomains)) return false;
  return protectedDomains.some(
    (target) => domainMatchesHost(target, domain) || domainMatchesHost(domain, target)
  );
}

/**
 * Collect all domains associated with the selected chatbot provider IDs.
 */
export function getChatbotDomains(enabledProviderIds) {
  const enabledSet = new Set(enabledProviderIds || []);
  const domains = [];
  const seen = new Set();

  for (const provider of CHATBOT_PROVIDERS) {
    if (!enabledSet.has(provider.id)) continue;
    for (const domain of [provider.domain, ...(provider.extraDomains || [])]) {
      if (!seen.has(domain)) {
        seen.add(domain);
        domains.push(domain);
      }
    }
  }

  return domains;
}

/**
 * Determine whether a tab URL is allowed under the active policy.
 * Non-HTTP(S) URLs return true here (internal browser guards are handled separately).
 */
export function isUrlAllowedUnderPolicy(urlString, policy) {
  if (!urlString || !policy) return true;

  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return true;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return true;
  }

  const hostname = parsed.hostname.toLowerCase();
  const userDomains = policy.userDomains || [];

  if (policy.mode === POLICY_MODES.BLOCKLIST) {
    return !userDomains.some((domain) => domainMatchesHost(domain, hostname));
  }

  if (policy.mode === POLICY_MODES.ALLOWLIST) {
    const allowedDomains = [
      ...userDomains,
      ...(policy.autoIncludedDomains || []),
      ...(policy.tempAllowedDomains || []),
    ];
    return allowedDomains.some((domain) => domainMatchesHost(domain, hostname));
  }

  return true;
}
