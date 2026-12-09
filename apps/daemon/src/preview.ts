import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import type { AgentState } from '@offivelle/protocol';
import { agentFile } from './agent-files.ts';

/**
 * Looking at what an agent is making: its files, shown in the owner's window while it works —
 * a document, a picture, or the web page it is building, with the page's own styles and scripts.
 *
 * A page an agent wrote is not trusted: it is shown in a frame that has no connection to
 * Offivelle Bots (no cookies, no access to the app around it). Such a frame can't sign in, so
 * the files are reached through a pass instead: a long random name the owner's window asks for,
 * good for one agent's own files, for reading only, for a few hours.
 */
const PASS_HOURS = 6;
const MAX_BYTES = 20 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.pdf': 'application/pdf',
};

/** How a file is best shown in the Screen. */
export type PreviewKind = 'page' | 'text' | 'picture' | 'other';
export function previewKind(file: string): PreviewKind {
  const ext = extname(file).toLowerCase();
  if (ext === '.html' || ext === '.htm') return 'page';
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) return 'picture';
  if (
    ['.md', '.txt', '.csv', '.json', '.css', '.js', '.ts', '.tsx', '.py', '.yaml', '.yml', '.toml'].includes(
      ext,
    )
  )
    return 'text';
  return 'other';
}

interface Pass {
  agentId: string;
  until: number;
}

export class Previews {
  private readonly passes = new Map<string, Pass>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A pass to read one agent's files; an earlier, still good one for the same agent is reused. */
  passFor(agentId: string): string {
    const now = this.now();
    for (const [token, pass] of this.passes) {
      if (pass.until <= now) this.passes.delete(token);
      else if (pass.agentId === agentId && pass.until - now > 3_600_000) return token;
    }
    const token = randomBytes(24).toString('base64url');
    this.passes.set(token, { agentId, until: now + PASS_HOURS * 3_600_000 });
    return token;
  }

  /** The agent a pass is for, or null (unknown or run out). */
  agentOf(token: string): string | null {
    const pass = this.passes.get(token);
    if (!pass) return null;
    if (pass.until <= this.now()) {
      this.passes.delete(token);
      return null;
    }
    return pass.agentId;
  }

  /** All passes for an agent end (it was removed, or the owner pulled the kill switch). */
  revoke(agentId?: string): void {
    for (const [token, pass] of this.passes)
      if (!agentId || pass.agentId === agentId) this.passes.delete(token);
  }
}

export interface PreviewFile {
  body: Buffer;
  type: string;
}

/**
 * One of the agent's own files, ready to send; null if it isn't one (outside its folders, a link
 * that leads out, a folder, missing, or too big to show).
 */
export function previewFile(agent: Pick<AgentState, 'id' | 'project'>, path: string): PreviewFile | null {
  const real = agentFile(agent, path === '' || path.endsWith('/') ? `${path}index.html` : path);
  if (!real) return null;
  try {
    if (statSync(real).size > MAX_BYTES) return null;
    return {
      body: readFileSync(real),
      type: TYPES[extname(real).toLowerCase()] ?? 'application/octet-stream',
    };
  } catch {
    return null;
  }
}

/** Headers for a previewed file: it may run its own page, and nothing else. */
export const PREVIEW_HEADERS = {
  // An origin of its own: no cookies, no storage shared with the app, no reaching the frame around it.
  'content-security-policy': "sandbox allow-scripts allow-forms; frame-ancestors 'self'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
} as const;
