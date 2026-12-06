import katex from "../vendor/katex/katex.mjs";

const TOKEN_START = "\uE000";
const TOKEN_END = "\uE001";
const ESCAPED_DOLLAR = "\uE002DOLLAR\uE003";

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderKatexMath(expr, displayMode) {
  const restored = expr.split(ESCAPED_DOLLAR).join("\\$").trim();
  if (!restored) return "";
  try {
    return katex.renderToString(restored, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    const tag = displayMode ? "div" : "span";
    return `<${tag} class="rt-math-fallback">${escapeHtml(restored)}</${tag}>`;
  }
}

function formatInlineText(line, tokens) {
  let out = escapeHtml(line);
  out = out.replace(/\*\*([^\n*]+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/~~([^\n~]+?)~~/g, "<del>$1</del>");
  out = out.replace(/(^|[^*])\*([^\s*][^\n*]*?[^\s*]|[^\s*])\*(?!\*)/g, "$1<em>$2</em>");
  return out.replace(/\uE000(\d+)\uE001/g, (_, idx) => tokens[Number(idx)]?.html ?? "");
}

/**
 * Render Markdown + LaTeX into sanitized HTML suitable for innerHTML in extension pages.
 * Plain text is HTML-escaped before Markdown formatting, and KaTeX runs with trust: false.
 */
export function renderRichText(rawSource) {
  const normalized = String(rawSource ?? "").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return "";

  const tokens = [];
  const addToken = (html, isBlock = false) => {
    const id = tokens.length;
    tokens.push({ html, isBlock });
    return `${TOKEN_START}${id}${TOKEN_END}`;
  };

  let work = normalized;

  // 1. Fenced code blocks first so math delimiters inside code stay literal.
  work = work.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code) => {
    const cleaned = code.replace(/\n$/, "");
    return `\n${addToken(`<pre class="rt-code-block"><code>${escapeHtml(cleaned)}</code></pre>`, true)}\n`;
  });

  // 2. Inline code spans.
  work = work.replace(/`([^`\n]+)`/g, (_, code) => {
    return addToken(`<code class="rt-inline-code">${escapeHtml(code)}</code>`, false);
  });

  // 3. Protect escaped \$ outside code blocks while leaving \\$ (escaped backslash + $) intact.
  work = work.replace(/(^|[^\\])((?:\\\\)*)\\\$/g, `$1$2${ESCAPED_DOLLAR}`);

  // 4. Display math: $$...$$ and \[...\].
  work = work.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
    if (!expr.trim()) return "";
    return `\n${addToken(`<div class="rt-math-block">${renderKatexMath(expr, true)}</div>`, true)}\n`;
  });
  work = work.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => {
    if (!expr.trim()) return "";
    return `\n${addToken(`<div class="rt-math-block">${renderKatexMath(expr, true)}</div>`, true)}\n`;
  });

  // 5. Inline math: \(...\) and $...$ (guarding currency like "$5 and $10").
  work = work.replace(/\\\(([\s\S]+?)\\\)/g, (full, expr) => {
    if (/\n\s*\n/.test(expr) || !expr.trim()) return full;
    return addToken(renderKatexMath(expr, false), false);
  });
  work = work.replace(
    /(?<!\\)\$(?!\s|\$)((?:(?!\n\s*\n)[^$])*?[^\s\\$]|[^\s\\$])\$(?![0-9])/g,
    (_, expr) => {
      if (!expr.trim()) return "";
      return addToken(renderKatexMath(expr, false), false);
    }
  );

  // 6. Unescape \$ outside math back to literal $.
  work = work.split(ESCAPED_DOLLAR).join("$");

  // 7. Block-level Markdown pass.
  const lines = work.split("\n");
  const blocks = [];
  let paragraphLines = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const html = paragraphLines.map((line) => formatInlineText(line, tokens)).join("<br />");
    blocks.push(`<p class="rt-p">${html}</p>`);
    paragraphLines = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      i += 1;
      continue;
    }

    const tokenOnly = trimmed.match(/^\uE000(\d+)\uE001$/);
    if (tokenOnly && tokens[Number(tokenOnly[1])]?.isBlock) {
      flushParagraph();
      blocks.push(tokens[Number(tokenOnly[1])].html);
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      const level = headingMatch[1].length + 1; // h2..h4
      blocks.push(
        `<h${level} class="rt-h${headingMatch[1].length}">${formatInlineText(headingMatch[2], tokens)}</h${level}>`
      );
      i += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      flushParagraph();
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const quoteHtml = quoteLines.map((q) => formatInlineText(q, tokens)).join("<br />");
      blocks.push(`<blockquote class="rt-quote">${quoteHtml}</blockquote>`);
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      flushParagraph();
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(
          `<li>${formatInlineText(lines[i].trim().replace(/^[-*•]\s+/, ""), tokens)}</li>`
        );
        i += 1;
      }
      blocks.push(`<ul class="rt-list">${items.join("")}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      flushParagraph();
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(
          `<li>${formatInlineText(lines[i].trim().replace(/^\d+\.\s+/, ""), tokens)}</li>`
        );
        i += 1;
      }
      blocks.push(`<ol class="rt-list">${items.join("")}</ol>`);
      continue;
    }

    paragraphLines.push(line);
    i += 1;
  }

  flushParagraph();
  return blocks.join("");
}

/**
 * Produce a compact plain-text summary for sidebar list previews.
 */
export function stripFormattingForPreview(rawSource, maxLen = 110) {
  const text = String(rawSource ?? "")
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, "$1")
    .replace(/\$\$([\s\S]*?)\$\$/g, "$1")
    .replace(/\\\[([\s\S]*?)\\\]/g, "$1")
    .replace(/\\\(([\s\S]*?)\\\)/g, "$1")
    .replace(/\\([\\${}])/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/\$([^$\n]+)\$/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}
