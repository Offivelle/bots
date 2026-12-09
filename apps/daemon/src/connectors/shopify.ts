import type { CallResult, Driver, DriverTool } from './driver.ts';
import { patchSecret, readSecret } from './store.ts';

/**
 * Shopify, for the owner's own store. Shopify's own MCP server only lets pre-approved apps sign
 * in, so this talks to the Admin API directly, the way Shopify allows for a store's own app:
 * the owner makes an app in Shopify's Dev Dashboard, installs it on their store, and gives
 * Offivelle Bots its Client ID and secret. Offivelle Bots trades them for an access key that lasts a day
 * (client credentials grant) and gets a new one when it runs out.
 */
export const SHOPIFY_API_VERSION = '2026-07';

export interface ShopifySecret {
  /** mystore.myshopify.com */
  shop: string;
  clientId: string;
  clientSecret: string;
  token?: string;
  /** When the access key stops working (ms). */
  tokenExpires?: number;
}

/** The store's address as the API wants it: "mystore", a full URL or the admin link all work. */
export function shopDomain(input: string): string | null {
  let s = input.trim().toLowerCase();
  const admin = /admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/.exec(s);
  if (admin) return `${admin[1]}.myshopify.com`;
  s = s.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  if (/^[a-z0-9][a-z0-9-]*$/.test(s)) s = `${s}.myshopify.com`;
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s) ? s : null;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const count = (v: unknown, max = 50) => Math.max(1, Math.min(max, Math.round(Number(v)) || 10));
const gid = (kind: string, v: unknown) => {
  const s = str(v);
  return /^gid:\/\//.test(s) ? s : /^\d+$/.test(s) ? `gid://shopify/${kind}/${s}` : '';
};

/** True when a GraphQL document changes something (a mutation anywhere outside strings and comments). */
export function isMutation(doc: string): boolean {
  const bare = doc
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/#[^\n]*/g, '');
  return /(^|[\s{}])mutation\b/.test(bare) || /(^|[\s{}])subscription\b/.test(bare);
}

const LIMIT = 20_000;
const show = (data: unknown) => {
  const text = JSON.stringify(data, null, 1);
  return text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… (cut: ask for fewer or narrower results)` : text;
};

const TOOLS: DriverTool[] = [
  {
    name: 'shop',
    title: 'About the store',
    description: 'The store: name, address, currency and plan.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
  },
  {
    name: 'search_products',
    title: 'Find products',
    description:
      'Products with their variants, prices and stock. `query` uses Shopify search, e.g. "status:active tag:summer" or "title:mug*". Empty = newest first.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        first: { type: 'number', description: 'How many (1–50, default 10).' },
      },
    },
    readOnly: true,
  },
  {
    name: 'list_orders',
    title: 'Find orders',
    description:
      'Orders, newest first, with totals, payment and fulfillment status and items. `query` uses Shopify search, e.g. "financial_status:paid created_at:>2026-10-01" or "fulfillment_status:unfulfilled".',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        first: { type: 'number', description: 'How many (1–50, default 10).' },
      },
    },
    readOnly: true,
  },
  {
    name: 'search_customers',
    title: 'Find customers',
    description:
      'Customers with their order count and total spent. `query` e.g. "email:ana@example.com" or "tag:vip".',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        first: { type: 'number', description: 'How many (1–50, default 10).' },
      },
    },
    readOnly: true,
  },
  {
    name: 'admin_query',
    title: 'Read anything (Admin API)',
    description: `Any read-only GraphQL query on the Shopify Admin API (${SHOPIFY_API_VERSION}), for what the other tools don't cover. Mutations are refused here.`,
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, variables: { type: 'object' } },
      required: ['query'],
    },
    readOnly: true,
  },
  {
    name: 'update_product',
    title: 'Change a product',
    description:
      "Change a product's title, description (HTML), status (ACTIVE, DRAFT, ARCHIVED), tags, type or vendor. Only the fields given change.",
    inputSchema: {
      type: 'object',
      properties: {
        product_id: { type: 'string', description: 'gid://shopify/Product/… or its number' },
        title: { type: 'string' },
        description_html: { type: 'string' },
        status: { type: 'string', enum: ['ACTIVE', 'DRAFT', 'ARCHIVED'] },
        tags: { type: 'array', items: { type: 'string' } },
        product_type: { type: 'string' },
        vendor: { type: 'string' },
      },
      required: ['product_id'],
    },
    readOnly: false,
  },
  {
    name: 'set_price',
    title: 'Change a price',
    description: 'Set the price (and optionally the compare-at price) of one variant of a product.',
    inputSchema: {
      type: 'object',
      properties: {
        product_id: { type: 'string' },
        variant_id: { type: 'string' },
        price: { type: 'string', description: 'e.g. "24.90"' },
        compare_at_price: { type: 'string' },
      },
      required: ['product_id', 'variant_id', 'price'],
    },
    readOnly: false,
  },
  {
    name: 'admin_mutation',
    title: 'Change anything (Admin API)',
    description:
      'Any GraphQL mutation on the Shopify Admin API, for changes the other tools do not cover (discounts, inventory, fulfillments…). The owner sees the exact mutation before it runs.',
    inputSchema: {
      type: 'object',
      properties: { mutation: { type: 'string' }, variables: { type: 'object' } },
      required: ['mutation'],
    },
    readOnly: false,
    destructive: true,
  },
];

export class ShopifyDriver implements Driver {
  constructor(
    private readonly id: string,
    private readonly fetcher: typeof fetch = (...a) => fetch(...a),
  ) {}

  private get secret(): ShopifySecret {
    const s = readSecret<ShopifySecret>(this.id);
    if (!s?.shop || !s.clientId || !s.clientSecret)
      throw new Error('This store has no app keys saved — connect it again');
    return s;
  }

  /** The day's access key, fetched again when it is (nearly) out. */
  private async token(fresh = false): Promise<string> {
    const s = this.secret;
    if (!fresh && s.token && (s.tokenExpires ?? 0) > Date.now() + 5 * 60_000) return s.token;
    const res = await this.fetcher(`https://${s.shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: s.clientId,
        client_secret: s.clientSecret,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
      errors?: string;
    };
    if (!res.ok || !body.access_token) {
      const why = body.error_description ?? body.error ?? body.errors ?? `HTTP ${res.status}`;
      throw new Error(
        `Shopify didn't accept the app keys for ${s.shop} (${why}). Check the Client ID and secret, and that the app is installed on this store.`,
      );
    }
    patchSecret<ShopifySecret>(this.id, {
      token: body.access_token,
      tokenExpires: Date.now() + (body.expires_in ?? 86_399) * 1000,
    });
    return body.access_token;
  }

  private async graphql(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const s = this.secret;
    const send = async (token: string) =>
      this.fetcher(`https://${s.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
        body: JSON.stringify({ query, ...(variables ? { variables } : {}) }),
        signal: AbortSignal.timeout(30_000),
      });
    let res = await send(await this.token());
    if (res.status === 401) res = await send(await this.token(true));
    const body = (await res.json().catch(() => ({}))) as {
      data?: Record<string, unknown>;
      errors?: Array<{ message?: string; extensions?: { code?: string } }> | string;
    };
    if (!res.ok && !body.data) {
      const why = typeof body.errors === 'string' ? body.errors : `HTTP ${res.status}`;
      throw new Error(
        res.status === 403
          ? `Shopify refused: the app isn't allowed to do this (${why}). Add the access it needs in the Dev Dashboard, release a new version and install it again.`
          : `Shopify answered ${why}`,
      );
    }
    if (Array.isArray(body.errors) && body.errors.length) {
      const msgs = body.errors.map((e) =>
        e.extensions?.code === 'THROTTLED'
          ? 'Shopify is busy (rate limit) — try again in a moment'
          : e.message,
      );
      if (!body.data) throw new Error(msgs.join('; '));
      return { ...body.data, errors: msgs };
    }
    return body.data ?? {};
  }

  async start(): Promise<{ tools: DriverTool[]; account?: string }> {
    const data = await this.graphql('{ shop { name myshopifyDomain } }');
    const shop = data.shop as { name?: string; myshopifyDomain?: string } | undefined;
    return { tools: TOOLS, account: shop?.name ? `${shop.name} (${this.secret.shop})` : this.secret.shop };
  }

  async call(tool: string, args: Record<string, unknown>): Promise<CallResult> {
    try {
      return { text: show(await this.run(tool, args)) };
    } catch (err) {
      return { text: (err as Error).message, isError: true };
    }
  }

  private async run(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const vars = (v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
    switch (tool) {
      case 'shop':
        return this.graphql(
          '{ shop { name email myshopifyDomain primaryDomain { url } currencyCode plan { displayName } ianaTimezone } }',
        );
      case 'search_products':
        return this.graphql(
          `query($first: Int!, $query: String) { products(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) { nodes {
            id title handle status vendor productType tags totalInventory updatedAt
            variants(first: 20) { nodes { id title sku price compareAtPrice inventoryQuantity } }
          } } }`,
          { first: count(args.first), query: str(args.query) || null },
        );
      case 'list_orders':
        return this.graphql(
          `query($first: Int!, $query: String) { orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) { nodes {
            id name createdAt displayFinancialStatus displayFulfillmentStatus
            totalPriceSet { shopMoney { amount currencyCode } }
            customer { displayName }
            lineItems(first: 20) { nodes { title quantity } }
          } } }`,
          { first: count(args.first), query: str(args.query) || null },
        );
      case 'search_customers':
        return this.graphql(
          `query($first: Int!, $query: String) { customers(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) { nodes {
            id displayName defaultEmailAddress { emailAddress } numberOfOrders amountSpent { amount currencyCode } tags createdAt
          } } }`,
          { first: count(args.first), query: str(args.query) || null },
        );
      case 'admin_query': {
        const q = str(args.query);
        if (!q) throw new Error('give a GraphQL query');
        if (isMutation(q)) throw new Error('that changes the store — use admin_mutation instead');
        return this.graphql(q, vars(args.variables));
      }
      case 'update_product': {
        const id = gid('Product', args.product_id);
        if (!id) throw new Error('give the product_id (gid://shopify/Product/… or its number)');
        const product: Record<string, unknown> = { id };
        if (str(args.title)) product.title = str(args.title);
        if (typeof args.description_html === 'string') product.descriptionHtml = args.description_html;
        if (['ACTIVE', 'DRAFT', 'ARCHIVED'].includes(str(args.status))) product.status = str(args.status);
        if (Array.isArray(args.tags)) product.tags = args.tags.map(String);
        if (typeof args.product_type === 'string') product.productType = args.product_type;
        if (typeof args.vendor === 'string') product.vendor = args.vendor;
        if (Object.keys(product).length === 1) throw new Error('nothing to change');
        return this.graphql(
          `mutation($product: ProductUpdateInput!) { productUpdate(product: $product) {
            product { id title status tags } userErrors { field message } } }`,
          { product },
        );
      }
      case 'set_price': {
        const productId = gid('Product', args.product_id);
        const variantId = gid('ProductVariant', args.variant_id);
        const price = str(args.price);
        if (!productId || !variantId || !/^\d+(\.\d{1,4})?$/.test(price))
          throw new Error('give product_id, variant_id and a price like "24.90"');
        const variant: Record<string, unknown> = { id: variantId, price };
        if (str(args.compare_at_price)) variant.compareAtPrice = str(args.compare_at_price);
        return this.graphql(
          `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
            productVariantsBulkUpdate(productId: $productId, variants: $variants) {
              productVariants { id title price compareAtPrice } userErrors { field message } } }`,
          { productId, variants: [variant] },
        );
      }
      case 'admin_mutation': {
        const m = str(args.mutation);
        if (!/^mutation\b/.test(m)) throw new Error('give a GraphQL mutation (starting with "mutation")');
        return this.graphql(m, vars(args.variables));
      }
      default:
        throw new Error(`unknown tool "${tool}"`);
    }
  }

  async close(): Promise<void> {}
}
