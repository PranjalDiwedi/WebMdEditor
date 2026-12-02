import DOMPurify from 'dompurify';
import { marked, type Token, type Tokens } from 'marked';
import { highlightCode, escapeHtml } from './codeHighlighter';
import { BLOCK_MATH_RE, matchInlineMath } from './mathSyntax';

const purifyConfig = {
  ALLOWED_TAGS: [
    'p', 'br', 'strong', 'em', 'u', 's', 'code', 'pre',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'blockquote', 'a', 'hr',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'span', 'div', 'button', 'svg', 'path',
    'input', 'label'
  ],
  ALLOWED_ATTR: [
    'href', 'title', 'class', 'target', 'rel', 'data-target', 'data-relation',
    'data-copy-target', 'data-language', 'data-rendered',
    'type', 'checked', 'disabled', 'data-checked', 'data-type',
    'aria-label', 'viewBox', 'd', 'fill', 'stroke'
  ],
  ALLOW_DATA_ATTR: true,
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
  FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onmouseout', 'onfocus', 'onblur'],
  ADD_ATTR: ['target', 'rel'],
};

// Security hook: ensure <input> elements can ONLY ever be checkbox inputs (preventing form hijack / text injection)
DOMPurify.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'input') {
    const input = node as HTMLInputElement;
    if (input.getAttribute('type') !== 'checkbox') {
      node.parentNode?.removeChild(node);
    }
  }
});

// Configure custom marked renderer for macOS Code Cards, Diagrams, and GFM Task Lists
const renderer = new marked.Renderer();

// Task items: [checkbox][own content wrapped in .task-list-body][nested lists].
// Wrapping the item's own content lets "checked" styling (strikethrough) skip nested sub-tasks.
renderer.listitem = function (item: Tokens.ListItem): string {
  if (!item.task) {
    return `<li>${this.parser.parse(item.tokens)}</li>\n`;
  }
  // Tight lists put the checkbox token at the top level; loose lists put it inline at the start
  // of the first paragraph. Strip it from both places so we render exactly one checkbox.
  const rest = item.tokens
    .filter((t) => t.type !== 'checkbox')
    .map((t, i) =>
      i === 0 && 'tokens' in t && t.tokens?.[0]?.type === 'checkbox'
        ? ({ ...t, tokens: t.tokens.slice(1) } as Token)
        : t
    );
  const firstList = rest.findIndex((t) => t.type === 'list');
  const own = firstList === -1 ? rest : rest.slice(0, firstList);
  const nested = firstList === -1 ? [] : rest.slice(firstList);
  const checked = !!item.checked;
  return (
    `<li class="task-list-item${checked ? ' task-item-checked' : ''}" data-checked="${checked}">` +
    this.checkbox({ type: 'checkbox', raw: '', checked }) +
    `<div class="task-list-body">${this.parser.parse(own)}</div>` +
    this.parser.parse(nested) +
    `</li>\n`
  );
};

// Interactive (not disabled) so preview clicks reach the toggle handler in TipTapEditor.
renderer.checkbox = function ({ checked }: Tokens.Checkbox): string {
  return `<input type="checkbox" class="task-list-checkbox"${checked ? ' checked' : ''} aria-label="Toggle task">`;
};

renderer.code = function ({ text, lang }: { text: string; lang?: string }) {
  const cleanLang = (lang || '').trim().toLowerCase();

  // 1. Mermaid diagram block
  // Source is kept as escaped text content, NOT an attribute: DOMPurify (SAFE_FOR_XML) strips any
  // attribute containing "-->", which is the most common flowchart arrow. The <pre> also doubles as
  // a readable fallback until the lazy Mermaid engine renders (or if rendering fails).
  if (cleanLang === 'mermaid') {
    return `<div class="mermaid-diagram"><pre class="mermaid-source">${escapeHtml(text)}</pre></div>`;
  }

  // 2. Syntax highlighting for common languages
  const highlighted = highlightCode(text, cleanLang);
  const displayLang = cleanLang || 'text';
  const encodedRaw = encodeURIComponent(text);

  return `
<div class="code-block-card" data-language="${displayLang}">
  <div class="code-block-header">
    <div class="mac-dots">
      <span class="mac-dot dot-red"></span>
      <span class="mac-dot dot-yellow"></span>
      <span class="mac-dot dot-green"></span>
    </div>
    <span class="code-block-lang">${displayLang}</span>
    <button class="code-block-copy-btn" title="Copy code" data-copy-target="${encodedRaw}">
      <span class="copy-icon">📋</span>
      <span class="copy-text">Copy</span>
    </button>
  </div>
  <pre><code class="language-${displayLang}">${highlighted}</code></pre>
</div>`;
};

marked.use({ renderer });

// KaTeX math as real marked tokens (same rules as the editor, see mathSyntax.ts). Being proper
// tokenizers, they never fire inside code spans / fenced code. The LaTeX is emitted as escaped
// element text (read back via textContent), never as an attribute: DOMPurify strips attributes
// containing "]>" or "-->", which would silently blank formulas like $[a,b]>0$.
interface MathToken extends Tokens.Generic {
  latex: string;
  display: boolean;
}

marked.use({
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start(src: string) {
        const match = /(^|\n) {0,3}\$\$/.exec(src);
        return match ? match.index + match[1].length : undefined;
      },
      tokenizer(src: string): MathToken | undefined {
        const match = BLOCK_MATH_RE.exec(src);
        if (!match) return undefined;
        return { type: 'mathBlock', raw: match[0], latex: match[1], display: true };
      },
      renderer(token) {
        return `<div class="katex-render katex-block">${escapeHtml((token as MathToken).latex.trim())}</div>\n`;
      },
    },
    {
      name: 'mathInline',
      level: 'inline',
      start(src: string) {
        const index = src.indexOf('$');
        return index === -1 ? undefined : index;
      },
      tokenizer(src: string): MathToken | undefined {
        const match = matchInlineMath(src);
        if (!match) return undefined;
        return { type: 'mathInline', raw: match.raw, latex: match.latex, display: match.display };
      },
      renderer(token) {
        const { latex, display } = token as MathToken;
        const cls = display ? 'katex-block' : 'katex-inline';
        return `<span class="katex-render ${cls}">${escapeHtml(latex.trim())}</span>`;
      },
    },
  ],
});

/**
 * Transforms [[wikilinks]] and [[relation:Target]] into preview spans
 */
export function transformWikilinksToHtml(markdown: string): string {
  if (!markdown) return '';

  // 1. Typed links with alias: [[relation:Target|Alias]]
  let transformed = markdown.replace(
    /\[\[(?!https?:\/\/)([a-zA-Z0-9_\-]+):([^\]|\r\n]+)\|([^\]\r\n]+)\]\]/g,
    (_match, relation, target, alias) => {
      const cleanRel = relation.trim();
      const cleanTarget = target.trim();
      const cleanAlias = alias.trim();
      const badgeClass = `relation-badge badge-${cleanRel.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      return `<span class="wikilink-preview typed-link" data-relation="${cleanRel}" data-target="${cleanTarget}"><span class="${badgeClass}">${cleanRel}</span> <span class="wikilink-name">${cleanAlias}</span></span>`;
    }
  );

  // 2. Typed links without alias: [[relation:Target]]
  transformed = transformed.replace(
    /\[\[(?!https?:\/\/)([a-zA-Z0-9_\-]+):([^\]|\r\n]+)\]\]/g,
    (_match, relation, target) => {
      const cleanRel = relation.trim();
      const cleanTarget = target.trim();
      const badgeClass = `relation-badge badge-${cleanRel.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      return `<span class="wikilink-preview typed-link" data-relation="${cleanRel}" data-target="${cleanTarget}"><span class="${badgeClass}">${cleanRel}</span> <span class="wikilink-name">${cleanTarget}</span></span>`;
    }
  );

  // 3. Standard wikilinks with alias: [[Target|Alias]]
  transformed = transformed.replace(
    /\[\[([^\]|\r\n]+)\|([^\]\r\n]+)\]\]/g,
    (_match, target, alias) => {
      const cleanTarget = target.trim();
      const cleanAlias = alias.trim();
      return `<span class="wikilink-preview" data-target="${cleanTarget}"><span class="wikilink-name">${cleanAlias}</span></span>`;
    }
  );

  // 4. Standard wikilinks without alias: [[Target]]
  transformed = transformed.replace(
    /\[\[([^\]\r\n]+)\]\]/g,
    (_match, target) => {
      const cleanTarget = target.trim();
      return `<span class="wikilink-preview" data-target="${cleanTarget}"><span class="wikilink-name">${cleanTarget}</span></span>`;
    }
  );

  // Math ($…$ / $$…$$) is handled by the marked extensions below, not here, so that `$` inside
  // code spans and fenced code blocks is left alone.
  return transformed;
}

/**
 * Sanitizes HTML content to prevent XSS attacks
 */
export function sanitizeHTML(html: string): string {
  try {
    const clean = String(DOMPurify.sanitize(html, purifyConfig));
    // Ensure external links open safely
    return clean.replace(
      /<a\b([^>]*\btarget=(["'])_blank\2[^>]*)>/gi,
      (match) => {
        if (/\brel=/i.test(match)) {
          return match.replace(/\brel=(["'])[^"']*\1/i, 'rel="noopener noreferrer"');
        }
        return match.replace(/>$/, ' rel="noopener noreferrer">');
      }
    );
  } catch (error) {
    console.error('HTML sanitization failed:', error);
    return '';
  }
}

/**
 * Converts markdown to HTML and sanitizes the result
 */
export function sanitizeMarkdown(markdown: string): string {
  try {
    const preprocessed = transformWikilinksToHtml(markdown);
    const html = marked.parse(preprocessed) as string;
    return sanitizeHTML(html);
  } catch (error) {
    console.error('Markdown sanitization failed:', error);
    return '';
  }
}

/**
 * Sanitizes a URL to prevent XSS through href attributes.
 * Only http, https, mailto, and relative URLs are allowed (no data:).
 */
export function sanitizeURL(url: string): string {
  try {
    if (!url) return '';

    const trimmed = url.trim();
    if (/^(javascript|vbscript|data):/i.test(trimmed)) {
      return '';
    }

    const urlObj = new URL(trimmed, window.location.origin);

    if (
      urlObj.protocol !== 'http:' &&
      urlObj.protocol !== 'https:' &&
      urlObj.protocol !== 'mailto:'
    ) {
      return '';
    }

    return trimmed;
  } catch (error) {
    console.error('URL sanitization failed:', error);
    return '';
  }
}

export function sanitizeLinks(html: string): string {
  return sanitizeHTML(html);
}

/**
 * Validates if content contains potentially dangerous patterns
 */
export function isContentSafe(content: string): boolean {
  if (!content) return true;
  const dangerousPatterns = [
    /<script[\s\S]*?>/i,
    /javascript:\s*/i,
    /<iframe[\s\S]*?>/i,
    /<object[\s\S]*?>/i,
    /<embed[\s\S]*?>/i,
    /data:text\/html/i,
    /vbscript:/i,
    /expression\s*\(/i
  ];

  return !dangerousPatterns.some(pattern => pattern.test(content));
}

/**
 * Sanitize file content before loading into the editor.
 * If content looks like HTML, sanitize as HTML; otherwise treat as markdown source.
 */
export function sanitizeFileContent(content: string): string {
  if (!content) return '';

  // Clean null bytes and dangerous executable script tags from raw source
  let sanitized = content
    .replace(/\u0000/g, '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');

  const looksLikeFullHtmlDoc = /^\s*<!DOCTYPE|^\s*<html\b/i.test(sanitized);
  if (looksLikeFullHtmlDoc) {
    sanitized = sanitizeHTML(sanitized);
  }

  return sanitized;
}

export function sanitizeUserInput(input: string): string {
  try {
    let sanitized = input.replace(/<[^>]*>/g, '');
    sanitized = sanitized.replace(/[<>:"/\\|?*\x00-\x1F]/g, '');
    return sanitized.trim();
  } catch (error) {
    console.error('User input sanitization failed:', error);
    return '';
  }
}
