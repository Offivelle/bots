import type { ReactNode } from 'react';
import { t } from '../i18n/index.ts';
import { tr } from '../i18n/rich.tsx';

/**
 * Making an app password, step by step, for the mail services most people have. The steps
 * and the names of the menus are each service's own (their help pages, read 2026-11-16):
 * support.google.com/accounts/answer/185833, support.apple.com/en-us/102654,
 * fastmail.help "App passwords".
 */

export type MailService = 'gmail' | 'icloud' | 'fastmail';

const DOMAINS: Record<string, MailService> = {
  'gmail.com': 'gmail',
  'googlemail.com': 'gmail',
  'icloud.com': 'icloud',
  'me.com': 'icloud',
  'mac.com': 'icloud',
  'fastmail.com': 'fastmail',
  'fastmail.fm': 'fastmail',
};

/** The service behind an address's ending, when it is one with a guide. */
export const mailService = (domain: string): MailService | undefined => DOMAINS[domain.toLowerCase()];

/**
 * Does this look like the service's app password? Only a hint for the owner (a normal password
 * typed by mistake would be refused by the service anyway). Null when it looks right or can't be told.
 */
export function looksWrong(service: MailService | undefined, typed: string): string | null {
  const plain = typed.replace(/[\s-]+/g, '');
  if (!plain || !service) return null;
  if (service === 'gmail' && !/^[a-z]{16}$/i.test(plain))
    return t(
      'A Google app password is 16 letters. This looks like something else, maybe your normal password.',
    );
  if (service === 'fastmail' && !/^[a-z0-9]{16}$/i.test(plain))
    return t(
      'A Fastmail app password is 16 letters and numbers. This looks like something else, maybe your normal password.',
    );
  return null;
}

const link = (href: string, text: string): ReactNode => (
  <a href={href} target="_blank" rel="noreferrer">
    {text}
  </a>
);

const NAME = 'Offivelle Bots';

function steps(service: MailService): { open: [string, string]; steps: ReactNode[]; notes: string[] } {
  switch (service) {
    case 'gmail':
      return {
        open: ['https://myaccount.google.com/apppasswords', t('Open Google’s app passwords page')],
        steps: [
          tr('Open {link} and sign in to your Google Account.', {
            link: link('https://myaccount.google.com/apppasswords', 'myaccount.google.com/apppasswords'),
          }),
          tr(
            'If Google says the page is not there: turn on 2-Step Verification first ({link}, under “How you sign in to Google”), then open the page again.',
            { link: link('https://myaccount.google.com/security', 'myaccount.google.com/security') },
          ),
          t('Give the app password a name, for example “{name}”, and create it.', { name: NAME }),
          t('Google shows 16 letters. Copy them and paste them below. The spaces do not matter.'),
        ],
        notes: [
          t(
            'A work or school account, or an account with Advanced Protection, may not offer app passwords. Use Composio for those.',
          ),
          t('To take the access away later: the same page, then Remove.'),
        ],
      };
    case 'icloud':
      return {
        open: ['https://account.apple.com', t('Open your Apple Account page')],
        steps: [
          tr('Open {link} and sign in to your Apple Account.', {
            link: link('https://account.apple.com', 'account.apple.com'),
          }),
          t('In “Sign-In and Security”, choose “App-Specific Passwords”.'),
          t('Choose “Generate an app-specific password” and name it, for example “{name}”.', { name: NAME }),
          t('Copy the password Apple shows and paste it below.'),
        ],
        notes: [
          t('Your Apple Account needs two-factor authentication for this.'),
          t('To take the access away later: the same place, then Remove next to the password.'),
        ],
      };
    case 'fastmail':
      return {
        open: ['https://app.fastmail.com/settings/', t('Open Fastmail’s settings')],
        steps: [
          t('In Fastmail, open Settings, then “Privacy & Security”.'),
          t(
            'Under “Connected apps & API tokens”, choose “Manage app passwords and access”, then “New app password”.',
          ),
          t(
            'Name it, for example “{name}”, leave the access on “Mail, Contacts & Calendars”, and press “Generate password”.',
            {
              name: NAME,
            },
          ),
          t('Copy the 16 letters and numbers and paste them below, before you press Done there.'),
        ],
        notes: [
          t('Fastmail’s Basic plan does not include this.'),
          t(
            'To take the access away later: “Manage app passwords and access”, tick the password, then Remove.',
          ),
        ],
      };
  }
}

/** The steps for one service, with a button that opens the right page. */
export function AppPasswordGuide({ service }: { service: MailService }) {
  const g = steps(service);
  return (
    <section className="app-password-guide" aria-label={t('How to get an app password')}>
      <p className="hint">
        {t(
          'An app password is a separate password made only for Offivelle Bots. Your normal password is never typed here, and you can delete the app password at any time: your agents lose the access at once.',
        )}
      </p>
      <ol className="hint steps">
        {g.steps.map((s, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of steps
          <li key={i}>{s}</li>
        ))}
      </ol>
      <a className="btn small" href={g.open[0]} target="_blank" rel="noreferrer">
        {g.open[1]}
      </a>
      {g.notes.map((n) => (
        <p key={n} className="hint">
          {n}
        </p>
      ))}
    </section>
  );
}
