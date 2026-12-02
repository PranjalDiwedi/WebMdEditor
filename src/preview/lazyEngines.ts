/**
 * Lazy Engines for Mandrak:
 * Dynamically loads Mermaid.js and KaTeX ONLY when diagrams or math formulas are detected in preview.
 * Both are bundled and code-split (dynamic import, same origin): no third-party CDN, works offline,
 * versions locked in package-lock.json. Initial cold bundle impact: 0 KB.
 */

import DOMPurify from 'dompurify';
import type { Mermaid } from 'mermaid';
import type katexDefault from 'katex';

type MermaidEngine = Mermaid;
type KaTeXEngine = typeof katexDefault;

let mermaidLoadingPromise: Promise<MermaidEngine | null> | null = null;
let katexLoadingPromise: Promise<KaTeXEngine | null> | null = null;

/**
 * Loads the Mermaid engine on demand. Bundled via dynamic import (Vite code-splits it into
 * separate chunks served from our own origin), so it costs 0 KB at cold start, works offline,
 * and the version is locked in package-lock.json instead of floating on a third-party CDN.
 */
async function getMermaidEngine(): Promise<MermaidEngine | null> {
  if (!mermaidLoadingPromise) {
    mermaidLoadingPromise = import('mermaid')
      .then((mod) => mod.default)
      .catch((err) => {
        console.warn('Could not load Mermaid engine:', err);
        mermaidLoadingPromise = null; // allow a retry on the next render
        return null;
      });
  }
  return mermaidLoadingPromise;
}

/** Reads a design token from the app's active theme (set on <html data-theme>). */
function themeToken(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Mermaid "base" theme driven by Mandrak's CSS tokens, so diagrams match both app themes. */
function buildMermaidTheme(isDark: boolean) {
  const surface = themeToken('--bg-surface', isDark ? '#0b1523' : '#ffffff');
  const text = themeToken('--text-primary', isDark ? '#f0f7ff' : '#07192a');
  const textSecondary = themeToken('--text-secondary', isDark ? '#90adc7' : '#33506a');
  const accent = themeToken('--accent', isDark ? '#00d2f0' : '#0284c7');
  const node = themeToken('--bg-surface-active', isDark ? '#192d48' : '#dbe9f4');
  const nodeAlt = themeToken('--bg-card-active', isDark ? '#15263d' : '#e6f3fa');
  const nodeAlt2 = themeToken('--bg-surface-hover', isDark ? '#122135' : '#e8f2f8');
  const note = themeToken('--accent-light', isDark ? '#082f49' : '#e0f2fe');
  const font = themeToken('--font-sans', 'Inter, sans-serif');

  return {
    theme: 'base' as const,
    themeVariables: {
      darkMode: isDark,
      fontFamily: font,
      background: surface,
      mainBkg: node,
      primaryColor: node,
      primaryTextColor: text,
      primaryBorderColor: accent,
      secondaryColor: nodeAlt,
      secondaryTextColor: text,
      secondaryBorderColor: textSecondary,
      tertiaryColor: nodeAlt2,
      tertiaryTextColor: text,
      tertiaryBorderColor: textSecondary,
      textColor: text,
      lineColor: textSecondary,
      noteBkgColor: note,
      noteTextColor: text,
      noteBorderColor: accent,
      actorBkg: node,
      actorBorder: accent,
      actorTextColor: text,
      signalColor: textSecondary,
      signalTextColor: text,
      labelTextColor: text,
      edgeLabelBackground: surface,
    },
  };
}

/**
 * Loads KaTeX (and its stylesheet + fonts) on demand via code-split dynamic imports, served from
 * our own origin. Shares the single KaTeX copy that Mermaid already depends on.
 */
async function getKaTeXEngine(): Promise<KaTeXEngine | null> {
  if (!katexLoadingPromise) {
    katexLoadingPromise = Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      .then(([mod]) => mod.default)
      .catch((err) => {
        console.warn('Could not load KaTeX engine:', err);
        katexLoadingPromise = null; // allow a retry on the next render
        return null;
      });
  }
  return katexLoadingPromise;
}

// Original diagram source per element. Rendering replaces the element's content with an SVG, so
// the source is captured on first render and reused when re-rendering (e.g. on theme change).
const diagramSources = new WeakMap<HTMLElement, string>();

// Incremented on every render pass; a pass that finds itself superseded (e.g. the theme was toggled
// again mid-render) stops writing, so stale colours can never overwrite a newer render.
let mermaidRenderPass = 0;

function getDiagramSource(el: HTMLElement): string {
  let source = diagramSources.get(el);
  if (source === undefined) {
    source = el.querySelector('.mermaid-source')?.textContent ?? el.textContent ?? '';
    diagramSources.set(el, source);
  }
  return source;
}

/**
 * Renders .mermaid-diagram containers inside a target DOM container.
 * @param rerenderAll - also re-render diagrams that were already drawn (used when the theme changes).
 */
export async function renderMermaidDiagrams(
  container: HTMLElement,
  isDark: boolean,
  rerenderAll = false
): Promise<void> {
  const selector = rerenderAll ? '.mermaid-diagram' : '.mermaid-diagram:not([data-rendered="true"])';
  const elements = Array.from(container.querySelectorAll<HTMLElement>(selector));
  if (elements.length === 0) return;

  const pass = ++mermaidRenderPass;
  const sources = elements.map(getDiagramSource);

  const mermaid = await getMermaidEngine();
  if (!mermaid || pass !== mermaidRenderPass) return;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    // Draw labels as SVG <text> instead of HTML inside <foreignObject>: our DOMPurify SVG pass
    // (correctly) strips foreignObject, which would leave every flowchart node blank.
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    ...buildMermaidTheme(isDark),
  });

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const code = sources[i];
    const id = `mermaid-svg-${pass}-${i}`;

    try {
      // Validate first: a failed render() leaves Mermaid's "bomb" error SVG attached to <body>.
      await mermaid.parse(code);
      const { svg } = await mermaid.render(id, code);
      if (pass !== mermaidRenderPass) return;
      // svgFilters keeps <filter> defs (drop shadows); without them, shapes that reference a
      // missing filter are not painted at all (e.g. sequence-diagram participant boxes).
      el.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } });
    } catch (err) {
      // Remove any temporary/error nodes Mermaid attached to <body> for this render.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
      if (pass !== mermaidRenderPass) return;
      console.error('Mermaid render error:', err);
      el.innerHTML = '<div class="mermaid-error">⚠️ Diagram rendering error</div><pre class="mermaid-error-code"></pre>';
      const preEl = el.querySelector('pre');
      if (preEl) {
        preEl.textContent = code;
      }
    }
    el.setAttribute('data-rendered', 'true');
  }
}

/**
 * Renders all .katex-block and .katex-inline containers inside a target DOM container
 */
export async function renderMathEquations(container: HTMLElement): Promise<void> {
  const elements = container.querySelectorAll<HTMLElement>('.katex-render:not([data-rendered="true"])');
  if (elements.length === 0) return;

  const katex = await getKaTeXEngine();
  if (!katex) return;

  elements.forEach((el) => {
    const math = el.textContent || '';
    const isDisplay = el.classList.contains('katex-block');

    try {
      katex.render(math, el, {
        displayMode: isDisplay,
        throwOnError: false,
      });
      el.setAttribute('data-rendered', 'true');
    } catch (err) {
      console.error('KaTeX render error:', err);
      el.setAttribute('data-rendered', 'true');
    }
  });
}
