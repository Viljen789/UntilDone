import {
  extractCleanText,
  filterTopLevel,
  hasVisibleMatch,
  sortInDocumentOrder,
} from "./dom-utils.js";

export const chatgptAdapter = {
  id: "chatgpt",

  matches(loc = window.location) {
    const host = loc.hostname.toLowerCase();
    return host === "chatgpt.com" || host === "chat.openai.com";
  },

  getConversationId(loc = window.location) {
    const match = loc.pathname.match(/\/c\/([A-Za-z0-9_-]+)/);
    return match ? match[1] : null;
  },

  getMessages(root = document) {
    const isGloballyGenerating = hasVisibleMatch(
      root,
      'button[data-testid="stop-button"], button[aria-label="Stop streaming" i], button[aria-label="Stop generating" i], button[aria-label="Stop response" i], button[aria-label="Stop" i], .result-streaming'
    );

    const nodes = sortInDocumentOrder(
      filterTopLevel(Array.from(root.querySelectorAll("[data-message-author-role]")))
    );

    return nodes
      .map((node) => {
        const roleAttr = node.getAttribute("data-message-author-role");
        if (roleAttr !== "user" && roleAttr !== "assistant") return null;

        const textNode =
          roleAttr === "user"
            ? node.querySelector(".whitespace-pre-wrap") || node
            : node.querySelector(".markdown") || node;

        const text = extractCleanText(textNode);
        if (!text.trim()) return null;

        if (roleAttr === "user") {
          return { role: "user", text, isComplete: true };
        }

        const nodeStreaming = Boolean(
          node.querySelector(".result-streaming") ||
            node.classList?.contains("result-streaming")
        );

        return {
          role: "assistant",
          text,
          isComplete: !isGloballyGenerating && !nodeStreaming,
        };
      })
      .filter(Boolean);
  },
};
