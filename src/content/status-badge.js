// Small status pill shown on supported chat pages while a session is locked,
// so you can see what the verifier is doing without opening the popup.
// Rendered in a shadow root so the chat site's CSS can't restyle it.

const HOST_ID = "untildone-status-badge";
const COLLAPSED_KEY = "untildoneBadgeCollapsed";
const MAX_DETAIL_ITEMS = 3;

const TONE_COLORS = {
  idle: "#8e93a4",
  busy: "#60a5fa",
  warn: "#f59e0b",
  ok: "#34d399",
};

const STYLE = `
  :host { all: initial; }
  .badge {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483646;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 300px;
    padding: 7px 11px;
    background: #0d0e12;
    color: #ededef;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    font: 12px/1.35 -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif;
    cursor: pointer;
    user-select: none;
  }
  .row { display: flex; align-items: center; gap: 7px; }
  .dot { flex-shrink: 0; width: 7px; height: 7px; border-radius: 999px; background: var(--tone); }
  .brand { font: 600 10px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.06em; color: #8e93a4; }
  .text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  ul { margin: 0; padding: 0 0 0 14px; color: #a1a6b3; font-size: 11.5px; }
  li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge.collapsed { padding: 7px; border-radius: 999px; }
  .badge.collapsed .brand, .badge.collapsed .text, .badge.collapsed ul { display: none; }
`;

let host = null;
let parts = null;
let lastSignature = null;

function readCollapsed() {
  try {
    return sessionStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(value) {
  try {
    sessionStorage.setItem(COLLAPSED_KEY, value ? "1" : "0");
  } catch {
    // Storage blocked; the badge just won't remember being collapsed.
  }
}

function ensureBadge() {
  if (host?.isConnected) return parts;
  if (!document.body) return null;

  host = document.createElement("div");
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = STYLE;

  const badge = document.createElement("div");
  badge.className = "badge";
  badge.setAttribute("role", "status");
  badge.title = "UntilDone · click to collapse";
  if (readCollapsed()) badge.classList.add("collapsed");

  const row = document.createElement("div");
  row.className = "row";
  const dot = document.createElement("span");
  dot.className = "dot";
  const brand = document.createElement("span");
  brand.className = "brand";
  brand.textContent = "UNTILDONE";
  const text = document.createElement("span");
  text.className = "text";
  row.append(dot, brand, text);

  const list = document.createElement("ul");

  badge.append(row, list);
  badge.addEventListener("click", () => {
    const collapsed = !badge.classList.contains("collapsed");
    badge.classList.toggle("collapsed", collapsed);
    badge.title = collapsed ? "UntilDone · click to expand" : "UntilDone · click to collapse";
    writeCollapsed(collapsed);
  });

  root.append(style, badge);
  document.body.appendChild(host);
  parts = { badge, text, list };
  lastSignature = null;
  return parts;
}

/**
 * @param {{ tone?: "idle"|"busy"|"warn"|"ok", text: string, detail?: string[] }} status
 */
export function updateStatusBadge(status) {
  const signature = JSON.stringify(status);
  if (signature === lastSignature && host?.isConnected) return;
  const els = ensureBadge();
  if (!els) return;
  lastSignature = signature;

  els.badge.style.setProperty("--tone", TONE_COLORS[status.tone] || TONE_COLORS.idle);
  els.text.textContent = status.text;
  els.list.replaceChildren(
    ...(status.detail || []).slice(0, MAX_DETAIL_ITEMS).map((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      li.title = item;
      return li;
    })
  );
  els.list.style.display = els.list.childElementCount > 0 ? "" : "none";
}

export function removeStatusBadge() {
  host?.remove();
  host = null;
  parts = null;
  lastSignature = null;
}
