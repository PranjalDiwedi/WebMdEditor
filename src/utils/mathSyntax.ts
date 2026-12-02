/**
 * Shared `$…$` / `$$…$$` math syntax, used by BOTH the preview (marked) and the editor
 * (markdown-it via tiptap-markdown) so they always agree on what is math.
 *
 * Inline math follows Pandoc's rules so currency isn't mistaken for math ("costs $5 and $10"):
 * the opening `$` must be followed by a non-space, the closing `$` must be preceded by a
 * non-space that isn't a backslash, and must not be followed by a digit.
 *
 * All patterns are anchored (`^`) and meant to be run against the source at the position of a `$`.
 */

/** `$$…$$` anywhere inside a paragraph (rendered in display mode). */
export const DISPLAY_MATH_RE = /^\$\$([\s\S]+?)\$\$/;

/** `$…$` inline math, Pandoc rules. */
export const INLINE_MATH_RE = /^\$(?=[^\s$])([^$\n]*?[^\s\\$])\$(?!\d)/;

/** A `$$…$$` block that starts a block (≤3 spaces indent) and ends its line. */
export const BLOCK_MATH_RE = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/;

export interface MathMatch {
  /** Full matched source, including delimiters. */
  raw: string;
  /** LaTeX between the delimiters, exactly as written. */
  latex: string;
  /** `$$…$$` (display) vs `$…$` (inline). */
  display: boolean;
}

/** Matches inline-level math (`$$…$$` or `$…$`) at the start of `src`. */
export function matchInlineMath(src: string): MathMatch | null {
  const display = DISPLAY_MATH_RE.exec(src);
  if (display) return { raw: display[0], latex: display[1], display: true };
  const inline = INLINE_MATH_RE.exec(src);
  if (inline) return { raw: inline[0], latex: inline[1], display: false };
  return null;
}

/**
 * Escapes only the `$` delimiters in serialized plain text that would otherwise be re-read as
 * math, e.g. literal "$x$" → "\$x\$", while "costs $5 and $10" stays untouched.
 */
export function escapeMathDelimiters(markdownText: string): string {
  let out = '';
  let i = 0;
  while (i < markdownText.length) {
    const next = markdownText.indexOf('$', i);
    if (next === -1) break;
    out += markdownText.slice(i, next);
    const match = markdownText[next - 1] === '\\' ? null : matchInlineMath(markdownText.slice(next));
    if (!match) {
      out += '$';
      i = next + 1;
      continue;
    }
    const fence = match.display ? '\\$\\$' : '\\$';
    out += fence + match.latex + fence;
    i = next + match.raw.length;
  }
  return out + markdownText.slice(i);
}
