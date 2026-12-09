/**
 * Your newest notarization submissions at Apple, and Apple's log for the newest one that wasn't
 * accepted. Talks to Apple's Notary API directly, so it runs on a cheap Linux runner
 * (.github/workflows/notary.yml): no Mac minutes spent waiting on Apple.
 *
 *   APPLE_API_KEY_BASE64 (or APPLE_API_KEY, the .p8 file), APPLE_API_KEY_ID, APPLE_API_ISSUER
 *   node scripts/notary-status.ts
 *
 * Prints only names, dates and statuses: never the key or the token made from it.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const API = 'https://appstoreconnect.apple.com/notary/v2/submissions';

interface Submission {
  id: string;
  attributes: { createdDate: string; name: string; status: string };
}

/** An App Store Connect token, good for 10 minutes. */
function token(): string {
  const { APPLE_API_KEY_BASE64, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env;
  if ((!APPLE_API_KEY_BASE64 && !APPLE_API_KEY) || !APPLE_API_KEY_ID || !APPLE_API_ISSUER)
    throw new Error('Needs APPLE_API_KEY_BASE64 (or APPLE_API_KEY), APPLE_API_KEY_ID and APPLE_API_ISSUER');
  const pem = APPLE_API_KEY_BASE64
    ? Buffer.from(APPLE_API_KEY_BASE64, 'base64').toString('utf8')
    : readFileSync(APPLE_API_KEY as string, 'utf8');
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = part({ alg: 'ES256', kid: APPLE_API_KEY_ID, typ: 'JWT' });
  const body = part({ iss: APPLE_API_ISSUER, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' });
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), {
    key: createPrivateKey(pem),
    dsaEncoding: 'ieee-p1363',
  });
  return `${head}.${body}.${signature.toString('base64url')}`;
}

const auth = { authorization: `Bearer ${token()}` };
async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: auth });
  if (!res.ok)
    throw new Error(`Apple answered ${res.status} for ${url}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

const { data } = await get<{ data: Submission[] }>(API);
if (!data.length) console.log('No notarization submissions yet.');
const minutes = (iso: string) => Math.round((Date.now() - Date.parse(iso)) / 60_000);
for (const s of data.slice(0, 10))
  console.log(
    `${s.attributes.status.padEnd(12)} ${s.attributes.createdDate}  (${minutes(s.attributes.createdDate)} min ago)  ${s.attributes.name}  ${s.id}`,
  );

const failed = data.find((s) => s.attributes.status === 'Invalid' || s.attributes.status === 'Rejected');
if (failed) {
  const logs = await get<{ data: { attributes: { developerLogUrl: string } } }>(`${API}/${failed.id}/logs`);
  const log = await (await fetch(logs.data.attributes.developerLogUrl)).json();
  console.log(`\nApple's log for ${failed.attributes.name} (${failed.id}):`);
  console.log(JSON.stringify(log, null, 2));
}
