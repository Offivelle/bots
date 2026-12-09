import type { CatalogConnector } from '@offivelle/protocol';
import { here } from '@offivelle/runtime';
import { oauthRedirectUrl } from './mcp-driver.ts';

/**
 * Slack's "create an app from a manifest" link, filled in: Offivelle Bots' sign-in address and the
 * user scopes Slack's MCP server offers (from its OAuth metadata, checked 2026-10-08).
 */
function slackAppLink(): string {
  const manifest = {
    display_information: {
      name: 'Offivelle Bots',
      description: 'Your Offivelle Bots team, in this workspace.',
    },
    oauth_config: {
      redirect_urls: [oauthRedirectUrl()],
      scopes: {
        user: [
          'search:read.public',
          'search:read.private',
          'search:read.im',
          'search:read.mpim',
          'search:read.files',
          'search:read.users',
          'channels:history',
          'channels:read',
          'groups:history',
          'groups:read',
          'im:history',
          'im:read',
          'mpim:history',
          'mpim:read',
          'users:read',
          'users:read.email',
          'chat:write',
          'canvases:read',
          'canvases:write',
          'files:read',
          'reactions:read',
          'reactions:write',
        ],
      },
    },
    settings: { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false },
  };
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`;
}

/**
 * What the owner can link in one step. Remote MCP servers below are vendor-hosted and were
 * checked on 2026-10-06 (each answers an unauthenticated call with OAuth metadata that lets
 * any app register itself). Anything else — any MCP server at all — is added under "Custom".
 * Adding a service is one entry here; the community can send more.
 */
/**
 * What the bots' own browser may never open: Offivelle Cluster (7420) and Offivelle Bots itself —
 * the first world's ports and the next nine worlds' (one pair every 10 from 7430).
 */
const BLOCKED_LOCAL = [7420, ...Array.from({ length: 10 }, (_, n) => [7430 + 10 * n, 7431 + 10 * n]).flat()]
  .flatMap((port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  .join(';');

export const CONNECTOR_CATALOG: CatalogConnector[] = [
  // ── Built into Offivelle Bots ──
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'Your phone',
    blurb:
      'Approvals with Approve/Decline buttons, questions from agents, status and the kill switch — on your phone.',
    kind: 'telegram',
    auth: 'form',
    help: 'https://core.telegram.org/bots/features#botfather',
    ownData: true,
  },
  {
    id: 'email',
    name: 'Email (any provider)',
    category: 'Email & calendar',
    blurb: 'Read, search and draft replies in your mailbox (IMAP). Sending always waits for your OK.',
    kind: 'email',
    auth: 'form',
    note: 'Use an app password (Gmail, iCloud, Fastmail, Yahoo…). Outlook.com no longer allows them.',
  },
  {
    id: 'calendar',
    name: 'Calendar (CalDAV)',
    category: 'Email & calendar',
    blurb:
      'See your schedule and propose events (iCloud, Fastmail, Nextcloud…). New events wait for your OK.',
    kind: 'calendar',
    auth: 'form',
  },

  // ── Docs, projects and support ──
  {
    id: 'notion',
    name: 'Notion',
    category: 'Docs & projects',
    blurb: 'Search, read and write pages and databases in your workspace.',
    kind: 'mcp',
    url: 'https://mcp.notion.com/mcp',
    auth: 'oauth',
    help: 'https://developers.notion.com/guides/mcp/build-mcp-client',
    ownData: true,
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'Docs & projects',
    blurb: 'Read and update issues, projects and cycles.',
    kind: 'mcp',
    url: 'https://mcp.linear.app/mcp',
    auth: 'oauth',
    help: 'https://linear.app/docs/mcp',
  },
  {
    id: 'atlassian',
    name: 'Jira & Confluence',
    category: 'Docs & projects',
    blurb: 'Atlassian: Jira issues and Confluence pages.',
    kind: 'mcp',
    url: 'https://mcp.atlassian.com/v2/mcp',
    auth: 'oauth',
    help: 'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/',
    note: 'Uses Rovo credits. Your Atlassian admin can limit which apps may connect.',
  },
  {
    id: 'airtable',
    name: 'Airtable',
    category: 'Docs & projects',
    blurb: 'Bases, tables and records.',
    kind: 'mcp',
    url: 'https://mcp.airtable.com/mcp',
    auth: 'oauth',
    help: 'https://airtable.com/developers/agents/mcp/getting-started',
    ownData: true,
  },
  {
    id: 'todoist',
    name: 'Todoist',
    category: 'Docs & projects',
    blurb: 'Your tasks and projects.',
    kind: 'mcp',
    url: 'https://ai.todoist.net/mcp',
    auth: 'oauth',
    help: 'https://www.todoist.com/help/todoist/todoist-and-ai/connect-todoist-to-an-ai-assistant-xMSzFfHng',
    ownData: true,
  },
  {
    id: 'calendly',
    name: 'Calendly',
    category: 'Email & calendar',
    blurb: 'Event types, bookings and availability.',
    kind: 'mcp',
    url: 'https://mcp.calendly.com',
    auth: 'oauth',
    help: 'https://developer.calendly.com/calendly-mcp-server',
    note: 'Calendly may refuse sign-in from apps on your own computer.',
  },
  {
    id: 'monday',
    name: 'monday.com',
    category: 'Docs & projects',
    blurb: 'Boards, items and updates.',
    kind: 'mcp',
    url: 'https://mcp.monday.com/mcp',
    auth: 'oauth',
    help: 'https://developer.monday.com/api-reference/docs/control-mcp-access-with-oauth-app',
    note: 'Your monday.com admin can turn this off for the account.',
  },
  // ── Team chat ──
  {
    id: 'slack',
    name: 'Slack',
    category: 'Team chat',
    blurb: 'Search and read channels and messages, and post (posting waits for your OK).',
    kind: 'mcp',
    url: 'https://mcp.slack.com/mcp',
    auth: 'oauth',
    ownApp: true,
    help: slackAppLink(),
    note: 'Slack lets only its listed apps or your workspace\u2019s own app connect: make your own in one step with the link (your workspace admin may need to approve it), then paste its Client ID and secret.',
  },
  {
    id: 'intercom',
    name: 'Intercom',
    category: 'Customers & support',
    blurb: 'Search conversations, contacts and help articles (US workspaces; EU below).',
    kind: 'mcp',
    url: 'https://mcp.intercom.com/mcp',
    auth: 'oauth',
    help: 'https://developers.intercom.com/docs/guides/mcp',
  },
  {
    id: 'intercom_eu',
    name: 'Intercom (EU)',
    category: 'Customers & support',
    blurb: 'Intercom for workspaces hosted in Europe.',
    kind: 'mcp',
    url: 'https://mcp.eu.intercom.com/mcp',
    auth: 'oauth',
    help: 'https://developers.intercom.com/docs/guides/mcp',
  },

  // ── Money and commerce ──
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'Payments & shop',
    blurb:
      'Customers, payments, invoices and products. Refunds and payouts also need Stripe’s own confirmation.',
    kind: 'mcp',
    url: 'https://mcp.stripe.com',
    auth: 'oauth',
    help: 'https://docs.stripe.com/mcp',
  },
  {
    id: 'paypal',
    name: 'PayPal',
    category: 'Payments & shop',
    blurb: 'Invoices, orders, disputes and reports.',
    kind: 'mcp',
    url: 'https://mcp.paypal.com/mcp',
    auth: 'oauth',
    help: 'https://developer.paypal.com/tools/mcp-server/',
  },
  {
    id: 'square',
    name: 'Square',
    category: 'Payments & shop',
    blurb: 'Orders, catalog, customers and payments.',
    kind: 'mcp',
    url: 'https://mcp.squareup.com/mcp',
    auth: 'oauth',
    help: 'https://developer.squareup.com/docs/mcp',
  },
  {
    id: 'shopify',
    name: 'Shopify',
    category: 'Payments & shop',
    blurb: 'Your store: products, prices, stock, orders and customers. Changes wait for your OK.',
    kind: 'shopify',
    auth: 'form',
    help: 'https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard',
    note: "Uses your store's own app (Shopify only lets approved apps sign in directly).",
  },
  // ── Marketing and design ──
  {
    id: 'klaviyo',
    name: 'Klaviyo',
    category: 'Marketing & design',
    blurb:
      'Email and SMS marketing: campaigns, flows, lists, profiles and results. Sending waits for your OK.',
    kind: 'mcp',
    url: 'https://mcp.klaviyo.com/mcp',
    auth: 'oauth',
    help: 'https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server',
  },
  {
    id: 'canva',
    name: 'Canva',
    category: 'Marketing & design',
    blurb: 'Make and edit designs, export them, and find your brand assets.',
    kind: 'mcp',
    url: 'https://mcp.canva.com/mcp',
    auth: 'oauth',
    help: 'https://www.canva.dev/docs/apps/mcp/',
    note: 'Some features (autofill, resize, brand templates) need Canva Pro or above.',
    ownData: true,
  },
  {
    id: 'wix',
    name: 'Wix',
    category: 'Websites',
    blurb: 'Manage your Wix sites, store and bookings.',
    kind: 'mcp',
    url: 'https://mcp.wix.com/mcp',
    auth: 'oauth',
    help: 'https://dev.wix.com/docs/sdk/articles/use-the-wix-mcp/about-the-wix-mcp',
  },
  {
    id: 'webflow',
    name: 'Webflow',
    category: 'Websites',
    blurb: 'Sites, pages, CMS collections (one workspace per sign-in).',
    kind: 'mcp',
    url: 'https://mcp.webflow.com/mcp',
    auth: 'oauth',
    help: 'https://developers.webflow.com/mcp/reference/getting-started',
  },

  // ── Building software ──
  {
    id: 'github',
    name: 'GitHub',
    category: 'Developers',
    blurb: 'Repositories, issues, pull requests and Actions.',
    kind: 'mcp',
    url: 'https://api.githubcopilot.com/mcp/',
    auth: 'token',
    tokenLabel: 'Fine-grained personal access token',
    help: 'https://github.com/settings/personal-access-tokens/new',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    category: 'Developers',
    blurb: 'Errors, issues and releases from your apps.',
    kind: 'mcp',
    url: 'https://mcp.sentry.dev/mcp',
    auth: 'oauth',
    help: 'https://mcp.sentry.dev/',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare',
    category: 'Developers',
    blurb: 'Your Cloudflare account: Workers, DNS, storage and more.',
    kind: 'mcp',
    url: 'https://mcp.cloudflare.com/mcp',
    auth: 'oauth',
    help: 'https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'Developers',
    blurb: 'Databases, tables, functions and logs of your projects.',
    kind: 'mcp',
    url: 'https://mcp.supabase.com/mcp',
    auth: 'oauth',
    help: 'https://supabase.com/docs/guides/getting-started/mcp',
  },
  {
    id: 'netlify',
    name: 'Netlify',
    category: 'Developers',
    blurb: 'Sites, deploys and environment settings.',
    kind: 'mcp',
    url: 'https://netlify-mcp.netlify.app/mcp',
    auth: 'oauth',
    help: 'https://docs.netlify.com/build/build-with-ai/netlify-mcp-server/',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    category: 'Developers',
    blurb: 'Search models, datasets, papers and Spaces.',
    kind: 'mcp',
    url: 'https://huggingface.co/mcp',
    auth: 'oauth',
    help: 'https://huggingface.co/docs/hub/hf-mcp-server',
  },

  // ── Thousands more through one link ──
  {
    id: 'zapier',
    name: 'Zapier',
    category: 'Thousands of apps',
    blurb:
      '8,000+ apps through your Zapier account (Gmail, Sheets, Slack, HubSpot…), the actions you pick there.',
    kind: 'mcp',
    url: 'https://mcp.zapier.com/api/v1/connect',
    auth: 'token',
    tokenLabel: 'Connection token from mcp.zapier.com',
    help: 'https://docs.zapier.com/mcp/overview/how-connections-work',
    note: 'Each call uses 2 Zapier tasks from your plan.',
  },
  {
    id: 'composio',
    name: 'Composio',
    category: 'Thousands of apps',
    blurb:
      'Gmail, Google Calendar, Slack, Notion, GitHub and hundreds more, each with one click. Uses your own free Composio account; what your agents send to and read from these apps passes through Composio.',
    kind: 'composio',
    auth: 'form',
    help: 'https://docs.composio.dev/docs/quickstart',
    note: 'Free for up to 10,000 actions a month (Composio’s own limit, checked 2026-11-16).',
  },

  // ── On this Mac ──
  {
    id: 'browser',
    name: 'Web browser (Playwright)',
    category: 'Web',
    blurb:
      'A private, headless browser for pages that need JavaScript (Microsoft’s Playwright MCP). Every visit starts with no logins or cookies.',
    kind: 'mcp',
    command: `npx -y @playwright/mcp@0.0.83 --headless --isolated --block-service-workers --blocked-origins "${BLOCKED_LOCAL}"`,
    auth: 'none',
    help: 'https://github.com/microsoft/playwright-mcp',
    note: 'Downloads the browser the first time (a few minutes). Clicking and typing on websites wait for your OK.',
  },

  // ── Anything else ──
  {
    id: 'mcp',
    name: 'MCP server (web address)',
    category: 'MCP servers',
    blurb: 'Any remote MCP server: paste its address. Sign-in, a key, or none.',
    kind: 'mcp',
    auth: 'oauth',
    help: 'https://modelcontextprotocol.io/',
  },
  {
    id: 'mcp_local',
    name: here('MCP server (program on this Mac)'),
    category: 'MCP servers',
    blurb:
      'Run an MCP server as a program here, e.g. "npx -y @modelcontextprotocol/server-filesystem ~/Documents".',
    kind: 'mcp',
    auth: 'none',
    note: here('It runs with your user’s rights on this Mac — only add programs you trust.'),
  },
];

export function catalogEntry(id: string): CatalogConnector | undefined {
  return CONNECTOR_CATALOG.find((c) => c.id === id);
}
