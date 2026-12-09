import type { AgentEvent, AgentState } from '@offivelle/protocol';
import { filesMade, filesVersion, fileToShow, planNow, storySteps } from '../hud/screen/story.ts';

/**
 * What a desk's monitor shows: the thing its agent is making (a small copy of the page, the
 * document or the picture), or the step it is on in plain words, or nothing when nobody works
 * there. The same sources as the agent's Screen, so the office never shows a made-up display.
 */

export type DeskShow =
  | { kind: 'off' }
  /** The current step, with how far the plan is. */
  | { kind: 'step'; text: string; done: number; all: number }
  /** A file the agent made; `version` changes whenever it may have changed. */
  | { kind: 'file'; file: string; version: number; working: boolean };

/** What to put on the monitor of this agent's desk, from its newest events. */
export function deskShow(agent: AgentState | undefined, events: readonly AgentEvent[]): DeskShow {
  if (!agent) return { kind: 'off' };
  const working = agent.status === 'working' || agent.status === 'thinking' || agent.status === 'waiting';
  const made = filesMade(events);
  const file = fileToShow(made);
  if (file) {
    // Fetched again only when a file may really have changed (not for every message).
    return { kind: 'file', file, version: filesVersion(events), working };
  }
  if (!working) return { kind: 'off' };
  const steps = storySteps(events);
  const now = steps.findLast((s) => s.state === 'now' || s.state === 'waiting') ?? steps.at(-1);
  const plan = planNow(events);
  return {
    kind: 'step',
    text: now?.text ?? '',
    done: plan.filter((p) => p.state === 'done').length,
    all: plan.length,
  };
}

/** How a web page looks in a few strokes: its real headline, words and colours, not its layout. */
export interface PageSketch {
  title: string;
  headline: string;
  /** A few of its own sentences, in order. */
  lines: string[];
  /** The words on its first button or call to action. */
  button: string;
  background: string;
  text: string;
  accent: string;
  serif: boolean;
}

const strip = (html: string) =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-z]{3,20})$/i;

/** A colour as the style sheet gives it for one kind of thing (`body`, `h1`, a button…), following one variable. */
function colorOf(css: string, selector: RegExp, property: RegExp): string | null {
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test((rule[1] ?? '').trim())) continue;
    for (const decl of (rule[2] ?? '').split(';')) {
      const at = decl.indexOf(':');
      if (at < 0 || !property.test(decl.slice(0, at).trim())) continue;
      // The first word of the value that is a colour (a background may also name a picture).
      for (const raw of decl
        .slice(at + 1)
        .trim()
        .split(/\s+(?![^(]*\))/)) {
        let value = raw.trim();
        const v = /^var\(\s*(--[\w-]+)/.exec(value);
        if (v) value = new RegExp(`${v[1]}\\s*:\\s*([^;}]+)`).exec(css)?.[1]?.trim() ?? '';
        if (COLOR.test(value) && !/^(none|inherit|initial|url|linear|radial|no|center|cover)/i.test(value))
          return value;
      }
    }
  }
  return null;
}

/** Read a page (and its style sheet, if it has one) into a sketch. Never runs anything in it. */
export function pageSketch(html: string, css = ''): PageSketch {
  const own = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? '').join('\n');
  const styles = `${css}\n${own}`;
  const first = (tag: string) =>
    strip(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(html)?.[1] ?? '');
  const headline = first('h1') || first('h2') || first('title');
  const lines = [...html.matchAll(/<(p|li|h2|h3)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => strip(m[2] ?? ''))
    .filter((line) => line.length > 2 && line !== headline)
    .slice(0, 6);
  const button =
    first('button') ||
    strip(/<a\b[^>]*class="[^"]*(?:btn|button|cta)[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(html)?.[1] ?? '');
  const family = /font-family\s*:\s*([^;}]+)/i.exec(styles)?.[1] ?? '';
  return {
    title: first('title'),
    headline,
    lines,
    button,
    background: colorOf(styles, /(^|,|\s)(body|html|:root)$/i, /^background(-color)?$/i) ?? '#ffffff',
    text: colorOf(styles, /(^|,|\s)(body|html|:root)$/i, /^color$/i) ?? '#1f2328',
    accent:
      colorOf(styles, /(button|\.btn|\.button|\.cta)/i, /^background(-color)?$/i) ??
      colorOf(styles, /(^|,|\s)(h1|header|\.hero|a)$/i, /^(background(-color)?|color)$/i) ??
      '#c8843f',
    serif:
      /georgia|serif|times|garamond|palatino/i.test(family) &&
      !/sans-serif/i.test(family.split(',')[0] ?? ''),
  };
}

/** The style sheet a page names first (a path beside the page), or null. */
export function firstStyleSheet(html: string): string | null {
  const href =
    /<link\b[^>]*rel=["']?stylesheet["']?[^>]*href=["']([^"']+)["']|<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']?stylesheet/i.exec(
      html,
    );
  const path = href?.[1] ?? href?.[2] ?? '';
  return path && !/^([a-z]+:|\/\/)/i.test(path) ? path : null;
}
