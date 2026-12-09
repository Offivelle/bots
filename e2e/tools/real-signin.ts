/**
 * Saved logins in a real bot computer: builds the computer (Docker or Apple's container tool),
 * opens a public practice sign-in page made for automated tests, and signs in through the safe,
 * exactly as a bot's computer__sign_in does. Checks that it worked, that what the bot would see
 * holds no password, and that a lookalike site and a visible box are refused.
 *
 *   pnpm exec tsx e2e/tools/real-signin.ts <out folder>
 *
 * The login is the practice site's own published test account (the-internet.herokuapp.com/login
 * shows it on the page), never anyone's real one. The first run downloads and builds the image.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? join(tmpdir(), 'offivelle-real-signin');
mkdirSync(out, { recursive: true });
process.env.OFFIVELLE_HOME = mkdtempSync(join(tmpdir(), 'offivelle-real-signin-home-'));

const { Computers } = await import('../../apps/daemon/src/computer/computers.ts');
const { Safe } = await import('../../apps/daemon/src/safe/store.ts');
const { signIn, hide } = await import('../../apps/daemon/src/safe/signin.ts');

const SITE = 'https://the-internet.herokuapp.com';
const USER = 'tomsmith';
const PASS = 'SuperSecretPassword!';
const agent = 'tester';
const results: string[] = [];
const ok = (what: string, good: boolean) => {
  results.push(`${good ? 'PASS' : 'FAIL'} ${what}`);
  console.log(`${good ? '✓' : '✗'} ${what}`);
};

const computers = new Computers();
const safe = new Safe(join(process.env.OFFIVELLE_HOME, 'safe.json'));
safe.unlock(randomBytes(32));
const login = safe.add({
  site: SITE,
  username: USER,
  password: PASS,
  agents: [agent],
  label: 'Practice site',
});
const call = (tool: string, args: Record<string, unknown>) => computers.call(agent, tool, args);
const inspect = (ref: string) => computers.inspectField(agent, ref);
const refOf = (snapshot: string, name: RegExp) =>
  snapshot
    .split('\n')
    .find((l) => /textbox/.test(l) && name.test(l))
    ?.match(/\[ref=(e\d+)\]/)?.[1];

try {
  const t0 = Date.now();
  console.log('Starting the computer (the first time builds the image; this can take several minutes)…');
  await call('browser_navigate', { url: `${SITE}/login` });
  console.log(`  ready after ${Math.round((Date.now() - t0) / 1000)} s`);
  // Opening a page saves its description to a file; a look returns it (as a bot does).
  const page = await call('browser_snapshot', {});
  const user = refOf(page.text, /username/i);
  const pass = refOf(page.text, /password/i);
  ok(`the sign-in page has both boxes (${user}, ${pass})`, !!user && !!pass);

  // A visible box for the password: refused (a screenshot would show it).
  const wrong = await signIn(
    safe,
    agent,
    { login: login.id, password_ref: user ?? 'e1' },
    call,
    inspect,
  ).then(
    () => 'typed',
    (e: Error) => e.message,
  );
  ok('the password is not typed into a visible text box', /not a password box/.test(wrong));

  const done = await signIn(
    safe,
    agent,
    { login: login.id, username_ref: user ?? '', password_ref: pass ?? '', submit: true },
    call,
    inspect,
  );
  writeFileSync(join(out, 'after-sign-in.txt'), done);
  ok('signed in (the page says so)', /secure area|logged into/i.test(done));
  ok('what the bot sees holds no password', !done.includes(PASS) && !done.includes(encodeURIComponent(PASS)));

  const shot = await call('browser_take_screenshot', {});
  ok('a screenshot can still be taken afterwards', !!shot.images?.length);
  if (shot.images?.[0])
    writeFileSync(join(out, 'after-sign-in.png'), Buffer.from(shot.images[0].data, 'base64'));

  // Another site: nothing is typed.
  await call('browser_navigate', { url: 'https://example.com/' });
  const elsewhere = await signIn(safe, agent, { login: login.id, password_ref: 'e1' }, call, inspect).then(
    () => 'typed',
    (e: Error) => hide(e.message, [PASS]),
  );
  ok('another site gets nothing', /only typed on its own site/.test(elsewhere));
} catch (err) {
  ok(`ran to the end (${(err as Error).message.slice(0, 300)})`, false);
} finally {
  await computers.stopAll();
  writeFileSync(join(out, 'results.txt'), `${results.join('\n')}\n`);
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed; ${out}`);
  process.exit(results.every((r) => r.startsWith('PASS')) ? 0 : 1);
}
