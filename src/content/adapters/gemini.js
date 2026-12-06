import {
  extractCleanText,
  filterTopLevel,
  hasVisibleMatch,
  sortInDocumentOrder,
} from "./dom-utils.js";

export const geminiAdapter = {
  id: "gemini",

  matches(loc = window.location) {
    return loc.hostname.toLowerCase() === "gemini.google.com";
  },

  getConversationId(loc = window.location) {
    const appMatch = loc.pathname.match(/\/app\/([A-Za-z0-9_-]+)/);
    if (appMatch) return appMatch[1];
    const gemMatch = loc.pathname.match(/\/gem\/[^/]+\/([A-Za-z0-9_-]+)/);
    return gemMatch ? gemMatch[1] : null;
  },

  getMessages(root = document) {
    const isGloballyGenerating = hasVisibleMatch(
      root,
      'button[aria-label="Stop response" i], button[aria-label="Stop generating" i], button[aria-label="Stop streaming" i], button[aria-label="Stop" i], button.stop-button, [data-test-id="stop-button"]'
    );

    const rawUserNodes = filterTopLevel(
      Array.from(root.querySelectorAll('user-query, .user-query-container, [data-message-author-role="user"]'))
    );
    const rawAssistantNodes = filterTopLevel(
      Array.from(
        root.querySelectorAll('model-response, [data-test-id="model-response"], [data-message-author-role="model"]')
      )
    );

    const tagged = [
      ...rawUserNodes.map((node) => {
        const lineNodes = Array.from(node.querySelectorAll(".query-text-line"));
        const textNodes =
          lineNodes.length > 0
            ? lineNodes
            : [
                node.querySelector(".query-text, .user-query-text, user-query-content") ||
                  node,
              ];
        return {
          role: "user",
          node,
          textNodes,
        };
      }),
      ...rawAssistantNodes.map((node) => {
        const messageContents = Array.from(node.querySelectorAll("message-content"));
        const textNodes =
          messageContents.length > 0
            ? messageContents
            : [node.querySelector(".markdown") || node];
        return {
          role: "assistant",
          node,
          textNodes,
        };
      }),
    ];

    const orderedNodes = sortInDocumentOrder(tagged.map((item) => item.node));
    const byNode = new Map(tagged.map((item) => [item.node, item]));

    return orderedNodes
      .map((node) => {
        const entry = byNode.get(node);
        let text = entry.textNodes.map((tn) => extractCleanText(tn)).join("\n");
        if (entry.role === "user") {
          text = text.replace(/^\s*You said(?:\s*:|\s+)?/i, "");
        }
        if (!text.trim()) return null;

        if (entry.role === "user") {
          return { role: "user", text, isComplete: true };
        }

        const nodeGenerating =
          node.getAttribute("aria-busy") === "true" ||
          hasVisibleMatch(
            node,
            '[aria-busy="true"], .loading, mat-progress-bar, .response-streaming'
          );

        return {
          role: "assistant",
          text,
          isComplete: !isGloballyGenerating && !nodeGenerating,
        };
      })
      .filter(Boolean);
  },
};
