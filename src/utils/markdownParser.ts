import { marked } from 'marked';

export async function parseMarkdown(markdown: string): Promise<string> {
  const result = await marked(markdown);
  return result as string;
}

// Matches a GFM task marker the same way marked does (`[ ]`/`[x]` followed by spaces and content),
// including inside blockquotes and ordered lists. Group 1 = everything up to the check character.
const TASK_LINE_RE = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])\] +\S/;
const FENCE_RE = /^(?:[ \t]*>)*[ \t]*(`{3,}|~{3,})/;

/**
 * Toggles the Nth task checkbox (0-based, document order) in a markdown string.
 * Skips fenced code blocks so the index lines up with the rendered preview's task items.
 * Returns null if no task exists at that index.
 */
export function toggleTaskInMarkdown(markdown: string, taskIndex: number): string | null {
  const lines = markdown.split('\n');
  let openFence: string | null = null;
  let count = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(FENCE_RE)?.[1];

    if (openFence) {
      if (fence && fence[0] === openFence[0] && fence.length >= openFence.length) openFence = null;
      continue;
    }
    if (fence) {
      openFence = fence;
      continue;
    }

    const match = line.match(TASK_LINE_RE);
    if (!match) continue;
    if (count === taskIndex) {
      const pos = match[1].length;
      const next = match[2] === ' ' ? 'x' : ' ';
      lines[i] = line.slice(0, pos) + next + line.slice(pos + 1);
      return lines.join('\n');
    }
    count++;
  }
  return null;
}

export function normalizeMarkdown(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

export function stripMarkdown(markdown: string): string {
  // Remove markdown syntax for preview text
  return markdown
    .replace(/#{1,6}\s+/g, '') // Headers
    .replace(/\*\*/g, '') // Bold
    .replace(/\*/g, '') // Italic
    .replace(/`{1,3}/g, '') // Code
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Links
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1') // Images
    .replace(/^\s*[-*+]\s+/gm, '') // Lists
    .replace(/^\s*\d+\.\s+/gm, '') // Numbered lists
    .replace(/\n+/g, ' ') // Multiple newlines to single space
    .trim()
    .substring(0, 200); // Limit preview length
}

export function getWordCount(markdown: string): number {
  const text = stripMarkdown(markdown);
  return text.split(/\s+/).filter(word => word.length > 0).length;
}

export function getCharacterCount(markdown: string): number {
  return markdown.length;
}

export function getLineCount(markdown: string): number {
  return markdown.split('\n').length;
}