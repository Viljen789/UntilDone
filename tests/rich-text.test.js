import test from "node:test";
import assert from "node:assert/strict";
import { renderRichText, stripFormattingForPreview } from "../src/shared/rich-text.js";

test("renderRichText renders inline and display LaTeX via KaTeX", () => {
  const inline = renderRichText("Energy is $E = mc^2$ and also \\(a^2 + b^2 = c^2\\).");
  assert.match(inline, /class="katex"/);
  assert.doesNotMatch(inline, /katex-display/);

  const display = renderRichText(
    "Integrate:\n\n$$\n\\int_0^\\pi \\sin(x)\\,dx = 2\n$$\n\nOr matrix:\n\\[\n\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}\n\\]"
  );
  assert.match(display, /katex-display/);
  assert.match(display, /class="rt-math-block"/);
});

test("renderRichText preserves currency and escaped dollars as literal text", () => {
  const currency = renderRichText("Costs $5 and $10, or ($5-$10).");
  assert.doesNotMatch(currency, /class="katex"/);
  assert.match(currency, /Costs \$5 and \$10/);

  const escaped = renderRichText("Literal \\$x\\$ should stay text.");
  assert.doesNotMatch(escaped, /class="katex"/);
  assert.match(escaped, /Literal \$x\$ should stay text\./);
});

test("renderRichText keeps dollar signs inside inline code and fenced code blocks literal", () => {
  const html = renderRichText(
    "Use `$x$` inline.\n\n```js\nconst price = \"$5\";\nconst math = \"$x^2$\";\n```"
  );
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /<code class="rt-inline-code">\$x\$<\/code>/);
  assert.match(html, /<pre class="rt-code-block"><code>/);
});

test("renderRichText renders Markdown headings, lists, emphasis, and blockquotes safely", () => {
  const md = [
    "# Heading 1",
    "## Heading 2",
    "> Quoted *note*",
    "- **First** item",
    "- ~~Old~~ second",
    "1. Ordered one",
  ].join("\n");
  const html = renderRichText(md);
  assert.match(html, /<h2 class="rt-h1">Heading 1<\/h2>/);
  assert.match(html, /<h3 class="rt-h2">Heading 2<\/h3>/);
  assert.match(html, /<blockquote class="rt-quote">Quoted <em>note<\/em><\/blockquote>/);
  assert.match(html, /<ul class="rt-list"><li><strong>First<\/strong> item<\/li><li><del>Old<\/del> second<\/li><\/ul>/);
  assert.match(html, /<ol class="rt-list"><li>Ordered one<\/li><\/ol>/);
});

test("renderRichText escapes HTML/XSS payloads and handles malformed LaTeX safely", () => {
  const xss = renderRichText('<script>alert(1)</script> <img src=x onerror=alert(1)> $\\href{javascript:alert(1)}{click}$');
  assert.doesNotMatch(xss, /<script>/);
  assert.doesNotMatch(xss, /<img\s/);
  assert.doesNotMatch(xss, /<a\b|href\s*=/i);
  assert.match(xss, /#cc0000/);
  assert.match(xss, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const badLatex = renderRichText("$\\unknowncommand{$");
  assert.equal(typeof badLatex, "string");
  assert.ok(badLatex.length > 0);
});

test("stripFormattingForPreview collapses Markdown and LaTeX into readable summary", () => {
  const summary = stripFormattingForPreview("## **Cauchy** Formula\n\n$$f(z_0) = \\frac{1}{2\\pi i}$$", 50);
  assert.doesNotMatch(summary, /\$\$|\*\*|##/);
  assert.ok(summary.length <= 50);
});
