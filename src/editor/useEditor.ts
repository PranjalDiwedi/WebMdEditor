import { useEditor as useTipTapEditor } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import Link from '@tiptap/extension-link';
import TextAlign from '@tiptap/extension-text-align';
import { Markdown } from 'tiptap-markdown';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { SmartPasteExtension } from './extensions/smartPaste';
import { InlineMath, MathBlock, MathAwareText } from './extensions/math';
import { sanitizeFileContent, sanitizeURL } from '../utils/htmlSanitizer';
import { normalizeMarkdown } from '../utils/markdownParser';
import { useEffect, useRef } from 'react';

/**
 * Custom TipTap extension for universal markdown shortcuts (Headings, Strikethrough, Code blocks, Lists, Links, and Direct Save).
 */
const createMarkdownShortcutsExtension = (
  getOnSave: () => (() => void) | undefined,
  getOnTriggerAI?: () => (() => void) | undefined
) =>
  Extension.create({
    name: 'markdownShortcuts',
    addKeyboardShortcuts() {
      return {
        // Direct Save (Mod-S)
        'Mod-s': () => {
          const onSave = getOnSave();
          if (onSave) {
            onSave();
          }
          return true;
        },
        'Mod-S': () => {
          const onSave = getOnSave();
          if (onSave) {
            onSave();
          }
          return true;
        },

        // Trigger AI Assistant (Mod-J)
        'Mod-j': () => {
          const onTriggerAI = getOnTriggerAI?.();
          if (onTriggerAI) {
            onTriggerAI();
          }
          return true;
        },
        'Mod-J': () => {
          const onTriggerAI = getOnTriggerAI?.();
          if (onTriggerAI) {
            onTriggerAI();
          }
          return true;
        },

        // Insert / Edit Link (Mod-K)
        'Mod-k': () => {
          const { from, to } = this.editor.state.selection;
          const selectedText = this.editor.state.doc.textBetween(from, to, ' ').trim();
          const previousUrl = this.editor.getAttributes('link').href;

          // 1. Check if selected text is a raw markdown link: [anchor text](https://...)
          const mdLinkMatch = selectedText.match(/^\[(.*?)\]\((.*?)\)$/);
          if (mdLinkMatch) {
            const linkText = mdLinkMatch[1];
            const linkUrl = mdLinkMatch[2];
            const url = window.prompt('Enter or edit URL:', linkUrl || previousUrl || '');
            if (url === null) return true;
            if (url === '') {
              this.editor.chain().focus().insertContentAt({ from, to }, linkText).run();
              return true;
            }
            const safeUrl = sanitizeURL(url);
            if (!safeUrl) return true;
            this.editor
              .chain()
              .focus()
              .insertContentAt({ from, to }, linkText)
              .setTextSelection({ from, to: from + linkText.length })
              .setLink({ href: safeUrl })
              .run();
            return true;
          }

          // 2. Check if selected text is wrapped in brackets e.g. [anchor text]
          const bracketMatch = selectedText.match(/^\[(.*?)\]$/);
          if (bracketMatch) {
            const linkText = bracketMatch[1];
            const url = window.prompt('Enter URL:', previousUrl || '');
            if (url === null) return true;
            if (url === '') {
              this.editor.chain().focus().insertContentAt({ from, to }, linkText).run();
              return true;
            }
            const safeUrl = sanitizeURL(url);
            if (!safeUrl) return true;
            this.editor
              .chain()
              .focus()
              .insertContentAt({ from, to }, linkText)
              .setTextSelection({ from, to: from + linkText.length })
              .setLink({ href: safeUrl })
              .run();
            return true;
          }

          // 3. Check if selected text is already a bare URL
          const isUrl = /^https?:\/\/[^\s]+$/i.test(selectedText);
          const defaultUrl = isUrl ? selectedText : (previousUrl || '');
          const url = window.prompt('Enter URL:', defaultUrl);

          if (url === null) return true;
          if (url === '') {
            this.editor.chain().focus().extendMarkRange('link').unsetLink().run();
            return true;
          }

          const safeUrl = sanitizeURL(url);
          if (!safeUrl) return true;

          if (from === to) {
            this.editor
              .chain()
              .focus()
              .insertContent({
                type: 'text',
                text: safeUrl,
                marks: [{ type: 'link', attrs: { href: safeUrl } }],
              })
              .run();
          } else {
            this.editor.chain().focus().extendMarkRange('link').setLink({ href: safeUrl }).run();
          }
          return true;
        },

        // List Indentation / Outdent (Tab / Shift-Tab)
        Tab: () => {
          if (this.editor.can().sinkListItem('taskItem')) {
            return this.editor.chain().focus().sinkListItem('taskItem').run();
          }
          if (this.editor.can().sinkListItem('listItem')) {
            return this.editor.chain().focus().sinkListItem('listItem').run();
          }
          return false;
        },
        'Shift-Tab': () => {
          if (this.editor.can().liftListItem('taskItem')) {
            return this.editor.chain().focus().liftListItem('taskItem').run();
          }
          if (this.editor.can().liftListItem('listItem')) {
            return this.editor.chain().focus().liftListItem('listItem').run();
          }
          return false;
        },

        // Headings (Mod-Alt-1..3 or Mod-1..3)
        'Mod-Alt-1': () => this.editor.chain().focus().toggleHeading({ level: 1 }).run(),
        'Mod-Alt-2': () => this.editor.chain().focus().toggleHeading({ level: 2 }).run(),
        'Mod-Alt-3': () => this.editor.chain().focus().toggleHeading({ level: 3 }).run(),
        'Mod-Alt-0': () => this.editor.chain().focus().setParagraph().run(),
        'Mod-1': () => this.editor.chain().focus().toggleHeading({ level: 1 }).run(),
        'Mod-2': () => this.editor.chain().focus().toggleHeading({ level: 2 }).run(),
        'Mod-3': () => this.editor.chain().focus().toggleHeading({ level: 3 }).run(),
        'Mod-0': () => this.editor.chain().focus().setParagraph().run(),

        // Strikethrough (Mod-Shift-X or Mod-Alt-S)
        'Mod-Shift-x': () => this.editor.chain().focus().toggleStrike().run(),
        'Mod-Shift-X': () => this.editor.chain().focus().toggleStrike().run(),
        'Mod-Alt-s': () => this.editor.chain().focus().toggleStrike().run(),

        // Code Block (Mod-Alt-C or Mod-Shift-C)
        'Mod-Alt-c': () => this.editor.chain().focus().toggleCodeBlock().run(),
        'Mod-Shift-c': () => this.editor.chain().focus().toggleCodeBlock().run(),
        'Mod-Shift-C': () => this.editor.chain().focus().toggleCodeBlock().run(),

        // Bullet List (Mod-Shift-8 or Mod-Alt-U)
        'Mod-Shift-8': () => this.editor.chain().focus().toggleBulletList().run(),
        'Mod-Alt-u': () => this.editor.chain().focus().toggleBulletList().run(),

        // Numbered List (Mod-Shift-7 or Mod-Alt-O)
        'Mod-Shift-7': () => this.editor.chain().focus().toggleOrderedList().run(),
        'Mod-Alt-o': () => this.editor.chain().focus().toggleOrderedList().run(),

        // Task List (Mod-Shift-9 or Mod-Alt-T)
        'Mod-Shift-9': () => this.editor.chain().focus().toggleTaskList().run(),
        'Mod-Alt-t': () => this.editor.chain().focus().toggleTaskList().run(),
        'Mod-Alt-T': () => this.editor.chain().focus().toggleTaskList().run(),

        // Blockquote (Mod-Shift-. or Mod-Alt-Q)
        'Mod-Shift-.': () => this.editor.chain().focus().toggleBlockquote().run(),
        'Mod-Alt-q': () => this.editor.chain().focus().toggleBlockquote().run(),

        // Horizontal Rule (Mod-Shift-H or Mod-Shift--)
        'Mod-Shift-h': () => this.editor.chain().focus().setHorizontalRule().run(),
        'Mod-Shift-H': () => this.editor.chain().focus().setHorizontalRule().run(),
        'Mod-Shift--': () => this.editor.chain().focus().setHorizontalRule().run(),
      };
    },
  });

/**
 * Extracts formatted markdown string from TipTap editor instance.
 */
function extractMarkdown(editor: unknown): string {
  if (!editor || typeof editor !== 'object') return '';
  const ed = editor as {
    getMarkdown?: () => string;
    storage?: { markdown?: { getMarkdown?: () => string } };
    getHTML?: () => string;
  };

  if (typeof ed.getMarkdown === 'function') {
    return ed.getMarkdown();
  }
  if (ed.storage?.markdown && typeof ed.storage.markdown.getMarkdown === 'function') {
    return ed.storage.markdown.getMarkdown();
  }
  if (typeof ed.getHTML === 'function') {
    return ed.getHTML();
  }
  return '';
}

export interface WikilinkQueryState {
  isOpen: boolean;
  query: string;
  range: { from: number; to: number };
  coords: { x: number; y: number };
}

export function useEditor(
  content: string,
  onUpdate: (content: string) => void,
  onSave?: () => void,
  onInit?: (initialMarkdown: string) => void,
  onWikilinkQueryChange?: (state: WikilinkQueryState | null) => void,
  onKeyDownInterceptor?: (event: KeyboardEvent) => boolean,
  onTriggerAI?: () => void
) {
  const isUpdatingFromExternal = useRef(false);
  // The last markdown this editor itself reported via onUpdate. When that value comes back down as
  // the `content` prop it's our own echo, not an external change, even if the editor has moved on
  // since (fast typing, input rules). Re-applying it would revert the user's newest keystrokes and,
  // with pending DOM input, can loop (editor update → setState → setContent → update …).
  const lastEmittedMarkdownRef = useRef<string | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onTriggerAIRef = useRef(onTriggerAI);
  onTriggerAIRef.current = onTriggerAI;
  const onInitRef = useRef(onInit);
  onInitRef.current = onInit;
  const onWikilinkQueryChangeRef = useRef(onWikilinkQueryChange);
  onWikilinkQueryChangeRef.current = onWikilinkQueryChange;
  const onKeyDownInterceptorRef = useRef(onKeyDownInterceptor);
  onKeyDownInterceptorRef.current = onKeyDownInterceptor;

  const detectWikilinkQuery = (ed: any) => {
    if (!onWikilinkQueryChangeRef.current) return;
    try {
      const { selection, doc } = ed.state;
      const { from } = selection;
      if (!selection.empty) {
        onWikilinkQueryChangeRef.current(null);
        return;
      }
      const textBefore = doc.textBetween(Math.max(0, from - 60), from, '\n', '\0');
      const match = textBefore.match(/\[\[([^\]\r\n]*)$/);
      if (match) {
        const query = match[1];
        const range = { from: from - match[0].length, to: from };
        const coords = ed.view.coordsAtPos(from);
        onWikilinkQueryChangeRef.current({
          isOpen: true,
          query,
          range,
          coords: { x: coords.left, y: coords.bottom + 4 },
        });
      } else {
        onWikilinkQueryChangeRef.current(null);
      }
    } catch {
      onWikilinkQueryChangeRef.current(null);
    }
  };

  const editor = useTipTapEditor({
    extensions: [
      StarterKit.configure({
        // Replaced by MathAwareText (escapes `$` only where it would re-parse as math).
        text: false,
        // StarterKit v3 bundles Link; we configure our own below (openOnClick, URL validation).
        // Leaving both enabled registers two 'link' extensions and logs a duplicate warning.
        link: false,
        heading: {
          levels: [1, 2, 3, 4, 5, 6],
        },
        bulletList: {
          keepMarks: true,
          keepAttributes: false,
        },
        orderedList: {
          keepMarks: true,
          keepAttributes: false,
        },
      }),
      // tiptap-markdown only adds the `tight` attribute to bullet/ordered lists, so task lists would
      // otherwise serialize "loose" (a blank line between every item). Mirror its tight-list logic here.
      TaskList.extend({
        addAttributes() {
          return {
            ...this.parent?.(),
            tight: {
              default: true,
              parseHTML: (element: HTMLElement) =>
                element.getAttribute('data-tight') === 'true' || !element.querySelector('p'),
              renderHTML: (attributes: { tight?: boolean }) =>
                attributes.tight ? { 'data-tight': 'true' } : {},
            },
          };
        },
      }).configure({
        HTMLAttributes: {
          class: 'task-list',
        },
      }),
      TaskItem.configure({
        nested: true,
        HTMLAttributes: {
          class: 'task-item',
        },
      }),
      Link.configure({
        openOnClick: false,
        HTMLAttributes: {
          class: 'text-blue-500 underline cursor-pointer',
          rel: 'noopener noreferrer',
          target: '_blank',
        },
        validate: (href) => {
          // Basic URL validation
          try {
            const url = new URL(href, window.location.origin);
            return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:';
          } catch {
            return false;
          }
        },
      }),
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      Placeholder.configure({
        placeholder: 'Start writing your markdown...',
      }),
      Markdown.configure({
        html: true,
        tightLists: true,
        bulletListMarker: '-',
        transformPastedText: true,
        transformCopiedText: true,
      }),
      MathAwareText,
      InlineMath,
      MathBlock,
      SmartPasteExtension,
      createMarkdownShortcutsExtension(
        () => onSaveRef.current,
        () => onTriggerAIRef.current
      ),
    ],
    content: sanitizeFileContent(content),
    editorProps: {
      attributes: {
        class: 'tiptap-editor',
      },
      handleKeyDown: (_view, event) => {
        if (onKeyDownInterceptorRef.current) {
          const handled = onKeyDownInterceptorRef.current(event);
          if (handled) return true;
        }
        return false;
      },
    },
    onCreate: ({ editor }) => {
      try {
        const initialMarkdown = extractMarkdown(editor);
        if (initialMarkdown) {
          onInitRef.current?.(initialMarkdown);
        }
      } catch {}
    },
    onSelectionUpdate: ({ editor }) => {
      detectWikilinkQuery(editor);
    },
    onUpdate: ({ editor }) => {
      if (isUpdatingFromExternal.current) return;
      let markdown: string;
      try {
        markdown = extractMarkdown(editor);
      } catch (error) {
        // Serialization itself failed: plain text is the best we can do.
        console.error('Error serializing editor content:', error);
        markdown = editor.getText() || '';
      }
      try {
        lastEmittedMarkdownRef.current = markdown;
        onUpdate(markdown);
        detectWikilinkQuery(editor);
      } catch (error) {
        // The parent's state update failed (e.g. React's nested-update limit under machine-speed
        // input). Don't resend a lossy plain-text version: the next update re-sends full markdown.
        console.error('Error updating editor content:', error);
      }
    },
  });

  // Update editor content when external content changes (e.g. file selection)
  useEffect(() => {
    if (!editor) return;
    // Our own (possibly stale) onUpdate output echoing back: never re-apply it.
    if (content === lastEmittedMarkdownRef.current) return;

    const currentMarkdown = extractMarkdown(editor);
    if (normalizeMarkdown(content) !== normalizeMarkdown(currentMarkdown)) {
      isUpdatingFromExternal.current = true;
      try {
        const safeContent = sanitizeFileContent(content);
        (editor.commands as any).setContent(safeContent, {
          contentType: 'markdown',
          emitUpdate: false,
        });
        const newMarkdown = extractMarkdown(editor);
        if (newMarkdown) {
          onInitRef.current?.(newMarkdown);
        }
      } catch (error) {
        console.error('Error setting editor content:', error);
        (editor.commands as any).setContent(content || '', {
          contentType: 'markdown',
          emitUpdate: false,
        });
      } finally {
        isUpdatingFromExternal.current = false;
      }
    }
  }, [content, editor]);

  return editor;
}