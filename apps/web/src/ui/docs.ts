/**
 * The documentation on the website (docs/site, built into /docs/bots/<page>.html). The "?" beside
 * a panel's title opens its page in the browser; the page names are those of
 * docs/site/bots/toc.json (the site's build checks that each exists).
 */
export const DOCS_BASE = 'https://offivelle.com/docs/bots/';

/** A docs page's address: `docsUrl('claude-plan')`, or a part of it: `docsUrl('troubleshooting', 'slow-office')`. */
export function docsUrl(page: string, part?: string): string {
  return `${DOCS_BASE}${encodeURIComponent(page)}.html${part ? `#${encodeURIComponent(part)}` : ''}`;
}
