import test from "node:test";
import assert from "node:assert/strict";
import { hasVisibleMatch, isElementVisible } from "../src/content/adapters/dom-utils.js";

function makeMockEl({
  hidden = false,
  ariaHidden = null,
  disabled = false,
  tagName = "DIV",
  display = "block",
  visibility = "visible",
  opacity = "1",
  width = 20,
  height = 20,
  hiddenAncestor = false,
} = {}) {
  return {
    tagName,
    disabled,
    hasAttribute(name) {
      return name === "hidden" && hidden;
    },
    getAttribute(name) {
      return name === "aria-hidden" ? ariaHidden : null;
    },
    closest() {
      return hiddenAncestor ? {} : null;
    },
    getBoundingClientRect() {
      return { width, height };
    },
    ownerDocument: {
      defaultView: {
        getComputedStyle() {
          return { display, visibility, opacity };
        },
      },
    },
  };
}

test("isElementVisible rejects hidden, aria-hidden, zero-size, and disabled template nodes", () => {
  assert.equal(isElementVisible(makeMockEl()), true);
  assert.equal(isElementVisible(makeMockEl({ hidden: true })), false);
  assert.equal(isElementVisible(makeMockEl({ ariaHidden: "true" })), false);
  assert.equal(isElementVisible(makeMockEl({ hiddenAncestor: true })), false);
  assert.equal(isElementVisible(makeMockEl({ tagName: "BUTTON", disabled: true })), false);
  assert.equal(isElementVisible(makeMockEl({ display: "none" })), false);
  assert.equal(isElementVisible(makeMockEl({ visibility: "hidden" })), false);
  assert.equal(isElementVisible(makeMockEl({ opacity: "0" })), false);
  assert.equal(isElementVisible(makeMockEl({ width: 0, height: 0 })), false);
  assert.equal(isElementVisible(makeMockEl({ width: 240, height: 0 })), false);
});

test("hasVisibleMatch returns false when matching nodes are all hidden", () => {
  const root = {
    querySelectorAll() {
      return [makeMockEl({ display: "none" }), makeMockEl({ hidden: true })];
    },
  };
  assert.equal(hasVisibleMatch(root, ".stop-button"), false);

  const activeRoot = {
    querySelectorAll() {
      return [makeMockEl({ display: "none" }), makeMockEl()];
    },
  };
  assert.equal(hasVisibleMatch(activeRoot, ".stop-button"), true);
});
