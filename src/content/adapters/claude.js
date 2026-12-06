import {
  extractCleanText,
  filterTopLevel,
  hasVisibleMatch,
  sortInDocumentOrder,
} from "./dom-utils.js";

export const claudeAdapter = {
  id: "claude",

  matches(loc = window.location) {
    const host = loc.hostname.toLowerCase();
    return host === "claude.ai" || host.endsWith(".claude.ai");
  },

  getConversationId(loc = window.location) {
    const match = loc.pathname.match(/\/chat\/([A-Za-z0-9_-]+)/);
    return match ? match[1] : null;
  },

  getMessages(root = document) {
    const isGloballyGenerating = hasVisibleMatch(
      root,
      'button[aria-label="Stop response" i], button[aria-label="Stop generating" i], button[aria-label="Stop streaming" i], button[aria-label="Stop" i], [data-is-streaming="true"]'
    );

    const rawUserNodes = filterTopLevel(
      Array.from(root.querySelectorAll('[data-testid="user-message"]'))
    );
    const rawAssistantNodes = filterTopLevel(
      Array.from(
        root.querySelectorAll(
          '[data-testid="assistant-message"], .font-claude-response, .font-claude-message'
        )
      )
    );

    const tagged = [
      ...rawUserNodes.map((node) => ({ role: "user", node })),
      ...rawAssistantNodes.map((node) => ({ role: "assistant", node })),
    ];

    const orderedNodes = sortInDocumentOrder(tagged.map((item) => item.node));
    const byNode = new Map(tagged.map((item) => [item.node, item]));

    return orderedNodes
      .map((node) => {
        const entry = byNode.get(node);
        const text = extractCleanText(node);
        if (!text.trim()) return null;

        if (entry.role === "user") {
          return { role: "user", text, isComplete: true };
        }

        const nodeStreaming =
          node.getAttribute("data-is-streaming") === "true" ||
          Boolean(node.closest('[data-is-streaming="true"]'));

        return {
          role: "assistant",
          text,
          isComplete: !isGloballyGenerating && !nodeStreaming,
        };
      })
      .filter(Boolean);
  },
};
