/**
 * Math support for the editor: `$…$` / `$$…$$` LaTeX that round-trips through markdown EXACTLY.
 *
 * Without this, math is ordinary paragraph text, so tiptap-markdown escapes it on load and save
 * (`\pi` → `\\pi`, `*` → `\*`, `>` → `&gt;`, `\,` → `,`) and permanently corrupts formulas in the
 * user's files. Here:
 *  - `inlineMath` is a code-like mark (like inline code) serialized raw, with `escape: false`.
 *  - `mathBlock` is a code-like block (like a code block) serialized raw between `$$` fences.
 *  - A markdown-it plugin parses math using the SAME rules as the preview (utils/mathSyntax.ts).
 *  - `MathAwareText` escapes `$` in plain text only when it would otherwise re-parse as math.
 *
 * Math is edited as plain monospace LaTeX in the editor and rendered by KaTeX in the preview, so
 * KaTeX never loads for typing (0 KB cold start, no typing latency).
 */
import { Mark, Node, mergeAttributes, markInputRule, textblockTypeInputRule } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import Text from '@tiptap/extension-text';
// The block rule implements the preview's BLOCK_MATH_RE contract line-by-line (markdown-it is
// line-based; marked matches the raw string).
import { escapeMathDelimiters, matchInlineMath } from '../../utils/mathSyntax';

// ---------------------------------------------------------------------------------------------
// markdown-it plugin (parsing). Minimal structural types; markdown-it ships without TS types here.
// ---------------------------------------------------------------------------------------------

interface MdToken {
  content: string;
  meta: Record<string, unknown> | null;
  map: [number, number] | null;
  block: boolean;
}

interface MdInlineState {
  src: string;
  pos: number;
  push(type: string, tag: string, nesting: number): MdToken;
}

interface MdBlockState {
  src: string;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  sCount: number[];
  blkIndent: number;
  line: number;
  push(type: string, tag: string, nesting: number): MdToken;
  getLines(begin: number, end: number, indent: number, keepLastLF: boolean): string;
}

interface MarkdownIt {
  inline: { ruler: { after(name: string, rule: string, fn: (s: MdInlineState, silent: boolean) => boolean): void } };
  block: {
    ruler: {
      before(
        name: string,
        rule: string,
        fn: (s: MdBlockState, start: number, end: number, silent: boolean) => boolean,
        options?: { alt: string[] }
      ): void;
    };
  };
  renderer: { rules: Record<string, (tokens: MdToken[], idx: number) => string> };
  utils: { escapeHtml(s: string): string };
  __mandrakMath?: boolean;
}

function mathInlineRule(state: MdInlineState, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x24 /* $ */) return false;
  const match = matchInlineMath(state.src.slice(state.pos));
  if (!match) return false;
  if (!silent) {
    const token = state.push('math_inline', 'span', 0);
    token.content = match.latex;
    token.meta = { display: match.display };
  }
  state.pos += match.raw.length;
  return true;
}

function mathBlockRule(state: MdBlockState, startLine: number, endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const start = state.bMarks[startLine] + state.tShift[startLine];
  if (state.src.slice(start, start + 2) !== '$$') return false;

  // Same contract as the preview's BLOCK_MATH_RE: the closing $$ must end its line.
  const firstRest = state.src.slice(start + 2, state.eMarks[startLine]);
  const lineText = (line: number) => state.getLines(line, line + 1, state.blkIndent, false);

  let closeLine = -1;
  if (/\$\$[ \t]*$/.test(firstRest) && firstRest.trim().length > 2) {
    closeLine = startLine;
  } else {
    for (let line = startLine + 1; line < endLine; line++) {
      if (state.sCount[line] < state.blkIndent) break; // left the enclosing container
      if (/\$\$[ \t]*$/.test(lineText(line))) {
        closeLine = line;
        break;
      }
    }
  }
  if (closeLine === -1) return false;
  if (silent) return true;

  let latex: string;
  let multiline: boolean;
  if (closeLine === startLine) {
    latex = firstRest.replace(/\$\$[ \t]*$/, '');
    multiline = false;
  } else {
    multiline = firstRest.trim() === '';
    const lines = [firstRest];
    for (let line = startLine + 1; line <= closeLine; line++) lines.push(lineText(line));
    lines[lines.length - 1] = lines[lines.length - 1].replace(/\$\$[ \t]*$/, '');
    if (multiline) lines.shift(); // "$$" alone on the opening line
    if (multiline && lines[lines.length - 1].trim() === '') lines.pop(); // "$$" alone on the closing line
    latex = lines.join('\n');
  }

  const token = state.push('math_block', 'pre', 0);
  token.content = latex;
  token.meta = { multiline };
  token.map = [startLine, closeLine + 1];
  token.block = true;
  state.line = closeLine + 1;
  return true;
}

export function markdownItMath(md: MarkdownIt): void {
  // tiptap-markdown calls parse.setup() on every parse; register the rules only once.
  if (md.__mandrakMath) return;
  md.__mandrakMath = true;

  md.inline.ruler.after('escape', 'math_inline', mathInlineRule);
  md.block.ruler.before('fence', 'math_block', mathBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  md.renderer.rules.math_inline = (tokens, idx) => {
    const { content, meta } = tokens[idx];
    const display = meta?.display ? ' data-display="true"' : '';
    return `<span data-math-inline${display}>${md.utils.escapeHtml(content)}</span>`;
  };
  md.renderer.rules.math_block = (tokens, idx) => {
    const { content, meta } = tokens[idx];
    const multiline = meta?.multiline ? 'true' : 'false';
    return `<pre data-math-block data-multiline="${multiline}">${md.utils.escapeHtml(content)}</pre>\n`;
  };
}

// ---------------------------------------------------------------------------------------------
// Inline math mark: $…$ (and $$…$$ written inside a paragraph)
// ---------------------------------------------------------------------------------------------

// Lookbehind (not a capture group) so the match starts exactly at the `$`; markInputRule deletes
// from the first non-space character of the match, which would otherwise eat the preceding char.
const INLINE_MATH_INPUT = /(?<![$\\])\$([^\s$](?:[^$]*[^\s\\$])?)\$$/;
const DISPLAY_MATH_INPUT = /(?<![$\\])\$\$([^$]+)\$\$$/;

export const InlineMath = Mark.create({
  name: 'inlineMath',
  excludes: '_',
  code: true,
  exitable: true,

  addAttributes() {
    return {
      display: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-display') === 'true',
        renderHTML: (attributes) => (attributes.display ? { 'data-display': 'true' } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-math-inline]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes({ 'data-math-inline': '', class: 'math-inline', spellcheck: 'false' }, HTMLAttributes),
      0,
    ];
  },

  addInputRules() {
    return [
      markInputRule({ find: DISPLAY_MATH_INPUT, type: this.type, getAttributes: { display: true } }),
      markInputRule({ find: INLINE_MATH_INPUT, type: this.type }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize: {
          open: (_state: unknown, mark: { attrs: { display?: boolean } }) => (mark.attrs.display ? '$$' : '$'),
          close: (_state: unknown, mark: { attrs: { display?: boolean } }) => (mark.attrs.display ? '$$' : '$'),
          escape: false,
        },
        parse: {
          setup(md: MarkdownIt) {
            markdownItMath(md);
          },
        },
      },
    };
  },
});

// ---------------------------------------------------------------------------------------------
// Math block: $$ … $$ on its own lines (or `$$…$$` alone on one line)
// ---------------------------------------------------------------------------------------------

interface MarkdownSerializerState {
  write(content: string): void;
  text(text: string, escape?: boolean): void;
  ensureNewLine(): void;
  closeBlock(node: unknown): void;
  out: string;
}

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,

  addAttributes() {
    return {
      // Preserves the author's layout on save: "$$\n…\n$$" (true) vs "$$…$$" on one line (false).
      multiline: {
        default: true,
        parseHTML: (element) => element.getAttribute('data-multiline') !== 'false',
        renderHTML: (attributes) => ({ 'data-multiline': attributes.multiline ? 'true' : 'false' }),
      },
    };
  },

  parseHTML() {
    // Higher priority than the code block's generic `pre` rule.
    return [{ tag: 'pre[data-math-block]', preserveWhitespace: 'full', priority: 60 }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'pre',
      mergeAttributes({ 'data-math-block': '', class: 'math-block', spellcheck: 'false' }, HTMLAttributes),
      ['code', 0],
    ];
  },

  addInputRules() {
    // Typing "$$" + space/enter at the start of an empty paragraph starts a math block.
    return [textblockTypeInputRule({ find: /^\$\$[\s\n]$/, type: this.type, getAttributes: { multiline: true } })];
  },

  addKeyboardShortcuts() {
    return {
      // Backspace in an empty math block turns it back into a paragraph.
      Backspace: ({ editor }) => {
        const { empty, $anchor } = editor.state.selection;
        if (!empty || $anchor.parent.type !== this.type) return false;
        if ($anchor.parentOffset !== 0 || $anchor.parent.textContent.length) return false;
        return editor.commands.clearNodes();
      },
      // ArrowDown at the very end leaves the block (adds a paragraph if it's the last node).
      ArrowDown: ({ editor }) => {
        const { state } = editor;
        const { selection, doc } = state;
        const { $from, empty } = selection;
        if (!empty || $from.parent.type !== this.type) return false;
        if ($from.parentOffset !== $from.parent.nodeSize - 2) return false;
        const after = $from.after();
        if (doc.nodeAt(after)) {
          return editor.commands.command(({ tr }) => {
            tr.setSelection(Selection.near(doc.resolve(after)));
            return true;
          });
        }
        return editor.commands.exitCode();
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: { textContent: string; attrs: { multiline?: boolean } }) {
          if (node.attrs.multiline) {
            state.write('$$\n');
            state.text(node.textContent, false);
            state.ensureNewLine();
            state.write('$$');
          } else {
            state.write('$$');
            state.text(node.textContent, false);
            state.write('$$');
          }
          state.closeBlock(node);
        },
        parse: {
          setup(md: MarkdownIt) {
            markdownItMath(md);
          },
        },
      },
    };
  },
});

// ---------------------------------------------------------------------------------------------
// Plain text: escape `$` only when the text would otherwise re-parse as math
// ---------------------------------------------------------------------------------------------

const escapeAngleBrackets = (value: string) => value.replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Replaces StarterKit's Text node. Same serialization as tiptap-markdown's default text handling,
 * plus: literal `$x$` text (e.g. written as `\$x\$` in the file) is saved as `\$x\$`, so it
 * doesn't turn into math on the next load. Text like "costs $5 and $10" is left untouched.
 */
export const MathAwareText = Text.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: { text: string }) {
          const start = state.out.length;
          state.text(escapeAngleBrackets(node.text));
          if (node.text.includes('$')) {
            state.out = state.out.slice(0, start) + escapeMathDelimiters(state.out.slice(start));
          }
        },
      },
    };
  },
});
