/**
 * Where reports go (problems, ideas, crash reports; only ever when the owner sends them): the
 * usage service's own report address, unless one was set by hand.
 */
export function reportUrl(
  usage: string | undefined,
  set: string | undefined = process.env.OFFIVELLE_REPORT_URL,
): string | undefined {
  if (set) return set;
  return usage ? `${usage.replace(/\/+$/, '')}/v1/report` : undefined;
}

/**
 * Whether an address is one of an agent's own files as the daemon serves them for looking at
 * (`/v1/preview/<pass>/…` on this computer, on one of the app's own two ports). Only such an
 * address is ever loaded to make a desk monitor's small picture.
 */
export function previewAddress(url: unknown, ports: { daemon: number; web: number } | null): URL | null {
  if (typeof url !== 'string' || !ports) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' || (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1')) return null;
  if (u.port !== String(ports.daemon) && u.port !== String(ports.web)) return null;
  // The pass, then a file: nothing that walks back out.
  if (!/^\/v1\/preview\/[\w-]{20,}\/.+/.test(u.pathname) || u.pathname.includes('..')) return null;
  return u;
}
