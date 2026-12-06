const STRIP_SELECTOR = [
  "textarea",
  "input",
  '[contenteditable="true"]',
  '[role="textbox"]',
  "button",
  '[role="button"]',
  "mat-icon",
  ".mat-icon",
  ".sr-only",
  ".visually-hidden",
  ".cdk-visually-hidden",
].join(", ");

const EDITABLE_ANCESTOR_SELECTOR =
  'textarea, input, [contenteditable="true"], [role="textbox"]';

const BLOCK_TAGS_SELECTOR =
  "br, p, div, li, tr, h1, h2, h3, h4, h5, h6, pre, blockquote";

/**
 * Extract clean text from a rendered message element while ignoring buttons,
 * inputs, and visually-hidden labels, and preserving whitespace at block boundaries.
 */
export function extractCleanText(element) {
  if (!element || typeof element.cloneNode !== "function") return "";
  if (typeof element.closest === "function" && element.closest(EDITABLE_ANCESTOR_SELECTOR)) {
    return "";
  }

  const clone = element.cloneNode(true);
  clone.querySelectorAll(STRIP_SELECTOR).forEach((el) => el.remove());

  const doc = element.ownerDocument || document;
  clone.querySelectorAll(BLOCK_TAGS_SELECTOR).forEach((el) => {
    el.appendChild(doc.createTextNode("\n"));
  });

  return clone.textContent || "";
}

/**
 * Deduplicate and sort DOM elements in document order.
 */
export function sortInDocumentOrder(elements) {
  const unique = [...new Set(elements.filter(Boolean))];
  unique.sort((a, b) => {
    if (a === b) return 0;
    const pos = a.compareDocumentPosition(b);
    if (pos & 4) return -1; // DOCUMENT_POSITION_FOLLOWING
    if (pos & 2) return 1;  // DOCUMENT_POSITION_PRECEDING
    return 0;
  });
  return unique;
}

/**
 * Filter out any element that is a descendant of another element in the list.
 */
export function filterTopLevel(elements) {
  const unique = [...new Set(elements.filter(Boolean))];
  return unique.filter(
    (el) => !unique.some((other) => other !== el && other.contains(el))
  );
}

/**
 * Returns true when an element appears visibly rendered rather than hidden/disabled in template DOM.
 */
export function isElementVisible(el) {
  if (!el) return false;
  if (el.hasAttribute?.("hidden") || el.getAttribute?.("aria-hidden") === "true") {
    return false;
  }
  if (typeof el.closest === "function" && el.closest("[hidden], [aria-hidden='true']")) {
    return false;
  }
  if (el.tagName === "BUTTON" && el.disabled) {
    return false;
  }

  if (
    typeof el.checkVisibility === "function" &&
    !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  ) {
    return false;
  }

  const win = el.ownerDocument?.defaultView;
  if (win && typeof win.getComputedStyle === "function") {
    const style = win.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number.parseFloat(style.opacity) === 0
    ) {
      return false;
    }
    if (style.display !== "contents" && typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        return false;
      }
    }
  }
  return true;
}

export function hasVisibleMatch(root, selector) {
  if (!root || typeof root.querySelectorAll !== "function") return false;
  const matches = root.querySelectorAll(selector);
  for (const el of matches) {
    if (isElementVisible(el)) return true;
  }
  return false;
}
