import test from "node:test";
import assert from "node:assert/strict";
import { POLICY_MODES } from "../src/shared/constants.js";
import {
  domainMatchesHost,
  findMatchingDomain,
  hasDomainOverlap,
  isUrlAllowedUnderPolicy,
  normalizeDomain,
  parseDomainList,
} from "../src/shared/domain-utils.js";

test("normalizeDomain strips schemes, paths, ports, and leading www.", () => {
  assert.equal(normalizeDomain("YouTube.com"), "youtube.com");
  assert.equal(normalizeDomain("https://www.reddit.com/r/programming?sort=top"), "reddit.com");
  assert.equal(normalizeDomain("http://docs.python.org:8080/3/"), "docs.python.org");
  assert.equal(normalizeDomain("localhost:3000"), "localhost");
  assert.equal(normalizeDomain("x.com."), "x.com");
});

test("normalizeDomain rejects invalid inputs and wildcards", () => {
  assert.equal(normalizeDomain(""), null);
  assert.equal(normalizeDomain("*.youtube.com"), null);
  assert.equal(normalizeDomain("not a domain"), null);
  assert.equal(normalizeDomain("chrome://extensions"), null);
  assert.equal(normalizeDomain("justoneword"), null);
});

test("parseDomainList deduplicates valid domains and reports invalid entries", () => {
  const result = parseDomainList("youtube.com, https://www.youtube.com/\nreddit.com; bad_token");
  assert.deepEqual(result.valid, ["youtube.com", "reddit.com"]);
  assert.deepEqual(result.invalid, ["bad_token"]);
});

test("domainMatchesHost handles exact and subdomain matches", () => {
  assert.equal(domainMatchesHost("youtube.com", "youtube.com"), true);
  assert.equal(domainMatchesHost("youtube.com", "www.youtube.com"), true);
  assert.equal(domainMatchesHost("youtube.com", "m.youtube.com"), true);
  assert.equal(domainMatchesHost("youtube.com", "notyoutube.com"), false);
});

test("isUrlAllowedUnderPolicy enforces blocklist and allowlist modes", () => {
  const blockPolicy = {
    mode: POLICY_MODES.BLOCKLIST,
    userDomains: ["youtube.com", "reddit.com"],
    autoIncludedDomains: ["gemini.google.com"],
  };
  assert.equal(isUrlAllowedUnderPolicy("https://www.youtube.com/watch?v=1", blockPolicy), false);
  assert.equal(isUrlAllowedUnderPolicy("https://docs.python.org", blockPolicy), true);
  assert.equal(isUrlAllowedUnderPolicy("chrome://settings", blockPolicy), true);

  const allowPolicy = {
    mode: POLICY_MODES.ALLOWLIST,
    userDomains: ["ntnu.no"],
    autoIncludedDomains: ["gemini.google.com", "claude.ai"],
  };
  assert.equal(isUrlAllowedUnderPolicy("https://innsida.ntnu.no/home", allowPolicy), true);
  assert.equal(isUrlAllowedUnderPolicy("https://gemini.google.com/app", allowPolicy), true);
  assert.equal(isUrlAllowedUnderPolicy("https://reddit.com", allowPolicy), false);
});

test("findMatchingDomain and hasDomainOverlap detect exact, subdomain, and parent collisions", () => {
  assert.equal(findMatchingDomain("old.reddit.com", ["youtube.com", "reddit.com"]), "reddit.com");
  assert.equal(findMatchingDomain("news.ycombinator.com", ["youtube.com", "reddit.com"]), null);

  assert.equal(hasDomainOverlap("gemini.google.com", ["gemini.google.com", "claude.ai"]), true);
  assert.equal(hasDomainOverlap("google.com", ["gemini.google.com"]), true);
  assert.equal(hasDomainOverlap("docs.google.com", ["gemini.google.com"]), false);
});
