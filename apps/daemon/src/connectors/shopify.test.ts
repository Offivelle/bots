import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isMutation, SHOPIFY_API_VERSION, ShopifyDriver, type ShopifySecret, shopDomain } from './shopify.ts';
import { readSecret, writeSecret } from './store.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'offivelle-shopify-'));
  process.env.OFFIVELLE_HOME = dir;
  writeSecret('shop1', {
    shop: 'acme.myshopify.com',
    clientId: 'id-12345678',
    clientSecret: 'secret-12345678',
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A pretend Shopify: hands out day-long keys and answers GraphQL, remembering every call. */
function fakeShopify(opts: { reject?: boolean; expireFirst?: boolean } = {}) {
  const calls: Array<{ url: string; body: string; token?: string }> = [];
  let issued = 0;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = String(init?.body ?? '');
    const token = (init?.headers as Record<string, string> | undefined)?.['x-shopify-access-token'];
    calls.push({ url, body, ...(token ? { token } : {}) });
    if (url.endsWith('/admin/oauth/access_token')) {
      if (opts.reject) return Response.json({ error: 'invalid_client' }, { status: 400 });
      issued++;
      return Response.json({ access_token: `key-${issued}`, scope: 'read_products', expires_in: 86399 });
    }
    if (opts.expireFirst && token === 'key-1') return new Response('{}', { status: 401 });
    if (body.includes('shop {'))
      return Response.json({ data: { shop: { name: 'Acme', myshopifyDomain: 'acme.myshopify.com' } } });
    return Response.json({ data: { echo: JSON.parse(body) } });
  }) as typeof fetch;
  return { calls, fetcher };
}

describe('Shopify connector', () => {
  it('understands the store address however the owner pastes it', () => {
    expect(shopDomain('acme')).toBe('acme.myshopify.com');
    expect(shopDomain('https://Acme.myshopify.com/admin/products')).toBe('acme.myshopify.com');
    expect(shopDomain('https://admin.shopify.com/store/acme-2/orders')).toBe('acme-2.myshopify.com');
    expect(shopDomain('www.acme.com')).toBeNull();
    expect(shopDomain('evil.com/x.myshopify.com')).toBeNull();
  });

  it('tells reads from changes, ignoring the word inside strings and comments', () => {
    expect(isMutation('{ products(first: 3) { nodes { title } } }')).toBe(false);
    expect(isMutation('query { products(query: "title:mutation") { nodes { id } } } # mutation')).toBe(false);
    expect(isMutation('mutation { productDelete(input: {id: "1"}) { deletedProductId } }')).toBe(true);
    expect(isMutation('query a { shop { name } }\nmutation b { x }')).toBe(true);
  });

  it('trades the app keys for a day-long key, keeps it, and reads the store', async () => {
    const { calls, fetcher } = fakeShopify();
    const d = new ShopifyDriver('shop1', fetcher);
    const started = await d.start();
    expect(started.account).toBe('Acme (acme.myshopify.com)');
    expect(started.tools.filter((t) => !t.readOnly).map((t) => t.name)).toEqual([
      'update_product',
      'set_price',
      'admin_mutation',
    ]);
    expect(calls[0]?.url).toBe('https://acme.myshopify.com/admin/oauth/access_token');
    expect(calls[0]?.body).toContain('grant_type=client_credentials');
    expect(calls[1]?.url).toBe(`https://acme.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
    expect(calls[1]?.token).toBe('key-1');
    const saved = readSecret<ShopifySecret>('shop1');
    expect(saved?.token).toBe('key-1');
    expect(saved?.tokenExpires).toBeGreaterThan(Date.now() + 23 * 3600_000);

    // The next call reuses the key.
    const r = await d.call('search_products', { query: 'tag:summer', first: 500 });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(r.text).echo.variables).toEqual({ first: 50, query: 'tag:summer' });
    expect(calls.filter((c) => c.url.endsWith('access_token'))).toHaveLength(1);
  });

  it('gets a new key when Shopify says the old one ran out', async () => {
    const { calls, fetcher } = fakeShopify({ expireFirst: true });
    const d = new ShopifyDriver('shop1', fetcher);
    await d.start();
    expect(calls.filter((c) => c.url.endsWith('access_token'))).toHaveLength(2);
    expect(readSecret<ShopifySecret>('shop1')?.token).toBe('key-2');
  });

  it('says plainly when the app keys are wrong', async () => {
    const d = new ShopifyDriver('shop1', fakeShopify({ reject: true }).fetcher);
    await expect(d.start()).rejects.toThrow(/didn't accept the app keys.*invalid_client/);
  });

  it('keeps changes out of the read tool and checks what a change needs', async () => {
    const d = new ShopifyDriver('shop1', fakeShopify().fetcher);
    const sneaky = await d.call('admin_query', {
      query: 'mutation { productDelete(input: {id: "1"}) { deletedProductId } }',
    });
    expect(sneaky.isError).toBe(true);
    expect(sneaky.text).toMatch(/admin_mutation/);
    expect((await d.call('set_price', { product_id: '1', variant_id: '2', price: 'cheap' })).isError).toBe(
      true,
    );
    const ok = await d.call('set_price', { product_id: '1', variant_id: '2', price: '24.90' });
    expect(JSON.parse(ok.text).echo.variables).toEqual({
      productId: 'gid://shopify/Product/1',
      variants: [{ id: 'gid://shopify/ProductVariant/2', price: '24.90' }],
    });
    expect((await d.call('update_product', { product_id: '1' })).text).toMatch(/nothing to change/);
  });
});
