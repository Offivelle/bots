import { describe, expect, it } from 'vitest';
import { previewAddress, reportUrl } from './service.ts';

describe('where the packaged app sends reports', () => {
  it('is the usage service’s report address', () => {
    expect(reportUrl('https://usage.offivelle.com', undefined)).toBe('https://usage.offivelle.com/v1/report');
    expect(reportUrl('https://usage.offivelle.com/', undefined)).toBe(
      'https://usage.offivelle.com/v1/report',
    );
  });
  it('is nowhere when the app was built without a service, and an address set by hand wins', () => {
    expect(reportUrl(undefined, undefined)).toBeUndefined();
    expect(reportUrl('https://usage.offivelle.com', 'http://127.0.0.1:9/r')).toBe('http://127.0.0.1:9/r');
  });
});

describe('which addresses a desk monitor’s small picture may be made from', () => {
  const ports = { daemon: 7420, web: 7421 };
  const pass = 'a'.repeat(32);
  it('only an agent’s own files on this computer, on the app’s own ports', () => {
    expect(
      previewAddress(`http://localhost:7421/v1/preview/${pass}/site/index.html?v=3`, ports)?.pathname,
    ).toBe(`/v1/preview/${pass}/site/index.html`);
    expect(previewAddress(`http://127.0.0.1:7420/v1/preview/${pass}/a.html`, ports)).not.toBeNull();
    for (const bad of [
      `https://localhost:7421/v1/preview/${pass}/a.html`,
      `http://example.com:7421/v1/preview/${pass}/a.html`,
      `http://localhost:9999/v1/preview/${pass}/a.html`,
      'http://localhost:7421/v1/state',
      `http://localhost:7421/v1/preview/${pass}/`,
      'http://localhost:7421/v1/preview/short/a.html',
      `http://localhost:7421/v1/preview/${pass}/%2e%2e/x`,
      'file:///etc/passwd',
      'not an address',
      42,
    ]) {
      expect(previewAddress(bad, ports), String(bad)).toBeNull();
    }
    expect(previewAddress(`http://localhost:7421/v1/preview/${pass}/a.html`, null)).toBeNull();
  });
});
