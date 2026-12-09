import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SetupProfile } from '@offivelle/protocol';
import { ownBriefPath } from './persona.ts';

/** "es" → "Spanish" (in English, for the agents' instructions); unknown codes stay as given. */
export function languageName(code: string | undefined): string | undefined {
  if (!code) return undefined;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The owner's company brief from the "About you" screen: a fixed template (no model call), so it is
 * instant and says only what the owner said. Every agent reads it; the owner can edit it later.
 */
export function renderBrief(profile: SetupProfile, companyName: string): string {
  const owner = profile.ownerName?.trim() || 'the owner';
  const language = languageName(profile.language);
  const unknown = 'Not said yet — ask the owner when it matters.';
  const lines = [
    `# Company brief — ${companyName}`,
    '',
    `_Written by ${owner} when setting up Offivelle Bots. Every agent reads this; the owner can change it any time._`,
    '',
    profile.personal ? '## Who I am and what I do' : '## Who we are and what we do',
    profile.business.trim(),
    '',
    profile.personal ? '## Who I do it for' : '## Our customers',
    profile.customers?.trim() || unknown,
    '',
    '## Goal for the next 30 days',
    profile.goal?.trim() || unknown,
    '',
  ];
  if (profile.website?.trim()) lines.push('## Website', profile.website.trim(), '');
  lines.push('## How we sound', profile.tone?.trim() || 'Friendly, clear and to the point — no jargon.', '');
  lines.push(
    '## Working with the owner',
    `- The owner is ${owner}.${language ? ` Write to them in ${language}, unless they write in another language — then use theirs.` : ''}`,
    '- Finished, useful work beats plans and questions. Keep answers short and concrete.',
    '- Nothing risky — spending money, sending things to people outside the company, deleting — without the owner’s OK.',
  );
  if (profile.personal)
    lines.push('- This is a personal setup, not a business: help with the owner’s own goals and projects.');
  return `${lines.join('\n')}\n`;
}

/** Save the owner's brief (only they and Offivelle Bots can read it). */
export function writeOwnBrief(text: string): void {
  const path = ownBriefPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
}
