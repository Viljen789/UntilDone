import { chatgptAdapter } from "./chatgpt.js";
import { claudeAdapter } from "./claude.js";
import { geminiAdapter } from "./gemini.js";

export const ADAPTERS = [geminiAdapter, claudeAdapter, chatgptAdapter];

export function resolveAdapter(loc = window.location) {
  return ADAPTERS.find((adapter) => adapter.matches(loc)) || null;
}
