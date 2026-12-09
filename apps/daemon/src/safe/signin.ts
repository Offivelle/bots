import type { Safe } from './store.ts';

/**
 * Signing a bot in with a saved login, in its own computer's browser, without the bot ever
 * seeing the username or password.
 *
 * The bot only names the login and the two fields (the refs from its last look at the page).
 * The daemon then:
 *  1. looks at the page itself and reads its real address: the login is typed only on its own
 *     site (www. and the bare name count as the same; any other address, subdomain or http://
 *     page is refused),
 *  2. checks that both refs are text boxes on that page,
 *  3. types the values with the browser's own typing action, which the bot never sees the
 *     answer of (it repeats what was typed),
 *  4. looks at the page once more and gives the bot that, cleaned of the values.
 * The values also join the list every output, log and outgoing message is cleaned of, so a page
 * that shows them back (a "welcome dana@…" banner) shows them hidden.
 */

type Call = (tool: string, args: Record<string, unknown>) => Promise<{ text: string; isError?: boolean }>;
/** The daemon's own look at one box: its input type, whether it is in the page itself, its origin. */
export type Inspect = (
  ref: string,
) => Promise<{ type: string; tag: string; top: boolean; origin: string } | null>;

export interface SignInRequest {
  login: string;
  username_ref?: string;
  password_ref: string;
  submit?: boolean;
}

/**
 * The address the page is at, from the browser's own description of it: only its own line
 * ("- Page URL: …" at the start of a line, which page content cannot write: the page's words
 * come as "- text: …", "- heading …" and so on). Two such lines, or more than one open tab, and
 * nothing is trusted.
 */
export function pageAddress(snapshot: string): URL | null {
  // Only the browser's own header part counts, never the page's own description below it.
  const header = snapshot.split(/^### Snapshot$/m)[0] ?? '';
  const lines = [...header.matchAll(/^- Page URL: (\S+)$/gm)];
  if (lines.length !== 1) return null;
  const tabs = snapshot.match(/^### Open tabs\n((?:- .*\n?)*)/m)?.[1];
  if (tabs && tabs.trim().split('\n').length > 1) return null;
  try {
    return new URL(lines[0]?.[1] as string);
  } catch {
    return null;
  }
}

/** Whether a page belongs to a saved login's site. */
export function sameSite(page: URL, site: string): boolean {
  const want = new URL(site);
  const host = page.hostname.toLowerCase();
  const bare = want.hostname.toLowerCase();
  if (page.protocol !== want.protocol || page.port !== want.port) return false;
  return host === bare || host === `www.${bare}`;
}

/** The line of the snapshot that holds a ref, and whether it is a box one can type in. */
function field(snapshot: string, ref: string): 'textbox' | 'other' | 'missing' {
  // A box inside an embedded frame (refs like f1e3) may belong to another site: never typed into.
  if (!/^e\d{1,8}$/.test(ref)) return 'missing';
  const line = snapshot.split('\n').find((l) => l.includes(`[ref=${ref}]`));
  if (!line) return 'missing';
  return /\b(textbox|searchbox|combobox)\b/.test(line) ? 'textbox' : 'other';
}

/** A value as it may appear in a page, an address or JSON: as typed, URL-encoded, JSON-escaped. */
function forms(v: string): string[] {
  const all = new Set([
    v,
    encodeURIComponent(v),
    encodeURI(v),
    JSON.stringify(v).slice(1, -1),
    v.replace(/ /g, '+'),
  ]);
  return [...all].filter(Boolean);
}

export function hide(text: string, values: readonly string[]): string {
  let out = text;
  const every = values.flatMap(forms).sort((a, b) => b.length - a.length);
  for (const v of every) if (v) out = out.split(v).join('••••••');
  return out;
}

export async function signIn(
  safe: Safe,
  agentId: string,
  req: SignInRequest,
  call: Call,
  inspect: Inspect,
): Promise<string> {
  const info = safe.forAgent(agentId).find((l) => l.id === req.login);
  if (!info) throw new Error(`There is no saved login “${req.login}” you may use.`);
  const before = await call('browser_snapshot', {});
  const page = pageAddress(before.text);
  if (!page)
    throw new Error(
      'Open the sign-in page first (computer__browser_navigate) in a single tab (close the others), then try again.',
    );
  if (!sameSite(page, info.site))
    throw new Error(
      `This page is ${page.origin}, not ${info.site}. The login “${info.label}” is only typed on its own site.`,
    );
  if (field(before.text, req.password_ref) !== 'textbox')
    throw new Error(
      `There is no password box with ref ${req.password_ref} on this page. Look again (browser_snapshot).`,
    );
  if (req.username_ref && field(before.text, req.username_ref) !== 'textbox')
    throw new Error(
      `There is no username box with ref ${req.username_ref} on this page. Look again (browser_snapshot).`,
    );

  // The boxes themselves, as the page has them: the password only into a real password box (it
  // shows dots, also in a screenshot), the username only into a plain text box, both in the page
  // itself (not an embedded frame) and on the login's own site.
  const own = (o: string) => {
    try {
      return sameSite(new URL(o), info.site);
    } catch {
      return false;
    }
  };
  const pw = await inspect(req.password_ref);
  if (!pw || pw.tag !== 'input' || pw.type !== 'password' || !pw.top || !own(pw.origin))
    throw new Error(
      `The box ${req.password_ref} is not a password box of ${info.site}. Look again (browser_snapshot).`,
    );
  if (req.username_ref) {
    const un = await inspect(req.username_ref);
    if (
      !un ||
      un.tag !== 'input' ||
      !['text', 'email', 'tel', ''].includes(un.type) ||
      !un.top ||
      !own(un.origin)
    )
      throw new Error(
        `The box ${req.username_ref} is not a username box of ${info.site}. Look again (browser_snapshot).`,
      );
  }

  const saved = safe.reveal(info.id);
  const values = [saved.password, saved.username].filter(Boolean);
  try {
    // The answers of these two actions repeat the typed text: they stay here.
    if (req.username_ref && saved.username) {
      const r = await call('browser_type', {
        element: 'Username',
        target: req.username_ref,
        text: saved.username,
      });
      if (r.isError) throw new Error('typing the username did not work');
    }
    // Still the same site right before the password goes in (a page may have moved on).
    const now = pageAddress((await call('browser_snapshot', {})).text);
    if (!now || !sameSite(now, info.site)) throw new Error('the page changed before the password was typed');
    const r = await call('browser_type', {
      element: 'Password',
      target: req.password_ref,
      text: saved.password,
      ...(req.submit ? { submit: true } : {}),
    });
    if (r.isError) throw new Error('typing the password did not work');
  } catch (err) {
    throw new Error(
      `The sign-in on ${info.site} did not go through: ${hide((err as Error).message, values)}.`,
    );
  }
  safe.used(info.id);
  const after = await call('browser_snapshot', {});
  return [
    `Signed in with the saved login “${info.label}” on ${info.site}: the username and password were typed for you${
      req.submit ? ' and the form was sent' : ''
    } (you never see them). Check below whether it worked.`,
    '',
    hide(after.text, values),
  ].join('\n');
}
