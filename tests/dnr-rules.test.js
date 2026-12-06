import test from "node:test";
import assert from "node:assert/strict";
import { BLOCKED_PAGE_PATH, POLICY_MODES, RULE_IDS } from "../src/shared/constants.js";
import { buildDnrRules } from "../src/shared/dnr-rules.js";

test("buildDnrRules generates main_frame redirect rules in blocklist mode", () => {
  const rules = buildDnrRules({
    mode: POLICY_MODES.BLOCKLIST,
    userDomains: ["youtube.com", "reddit.com", "youtube.com"],
    autoIncludedDomains: ["gemini.google.com"],
  });

  assert.equal(rules.length, 2);
  assert.deepEqual(
    rules.map((r) => ({ id: r.id, urlFilter: r.condition.urlFilter, type: r.action.type })),
    [
      { id: RULE_IDS.DOMAIN_RULE_OFFSET, urlFilter: "||youtube.com^", type: "redirect" },
      { id: RULE_IDS.DOMAIN_RULE_OFFSET + 1, urlFilter: "||reddit.com^", type: "redirect" },
    ]
  );
  assert.equal(rules[0].action.redirect.extensionPath, BLOCKED_PAGE_PATH);
  assert.deepEqual(rules[0].condition.resourceTypes, ["main_frame"]);
});

test("buildDnrRules generates catch-all redirects and higher-priority allow rules in allowlist mode", () => {
  const rules = buildDnrRules({
    mode: POLICY_MODES.ALLOWLIST,
    userDomains: ["ntnu.no", "gemini.google.com"],
    autoIncludedDomains: ["gemini.google.com", "claude.ai"],
    tempAllowedDomains: ["accounts.google.com"],
  });

  // 2 catch-all rules + 4 deduplicated allow rules
  assert.equal(rules.length, 6);

  const catchAlls = rules.filter((r) => r.action.type === "redirect");
  assert.equal(catchAlls.length, 2);
  assert.equal(catchAlls[0].priority, 1);
  assert.equal(catchAlls[1].priority, 1);

  const allows = rules.filter((r) => r.action.type === "allow");
  assert.equal(allows.length, 4);
  assert.ok(allows.every((r) => r.priority === 10));
  assert.deepEqual(
    allows.map((r) => r.condition.urlFilter),
    ["||ntnu.no^", "||gemini.google.com^", "||claude.ai^", "||accounts.google.com^"]
  );
});
