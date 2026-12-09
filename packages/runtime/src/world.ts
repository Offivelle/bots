/**
 * Several companies on one computer: every project is its own world (its own data folder and
 * daemon), and the desktop app runs them side by side. Each world but the first gets an id
 * (OFFIVELLE_WORLD_ID, six letters and digits) that goes into every name two worlds would
 * otherwise share on this computer: sign-in cookies (a browser sends a host's cookies to every
 * port), bot computers, app containers and git branches.
 *
 * The first world has no id, so all of its names stay exactly as they were before.
 */

/** This world's id, or undefined for the first world (and anything that isn't a valid id). */
export function worldId(): string | undefined {
  const id = process.env.OFFIVELLE_WORLD_ID;
  return id && /^[a-z0-9]{6}$/.test(id) ? id : undefined;
}

/** A sign-in cookie's name in this world: "mw_admin", or "mw_admin_k3v9qa" in another world. */
export function cookieName(base: string): string {
  const id = worldId();
  return id ? `${base}_${id}` : base;
}

/** A name shared on this computer (a container, a box): "offivelle-…", with the world's id after the prefix. */
export function worldScoped(prefix: string, rest: string): string {
  const id = worldId();
  return id ? `${prefix}-${id}-${rest}` : `${prefix}-${rest}`;
}

/** The git branch an agent works on: "offivelle/<agent>", or "offivelle-<world>/<agent>". */
export function agentBranch(agentId: string): string {
  const id = worldId();
  return id ? `offivelle-${id}/${agentId}` : `offivelle/${agentId}`;
}
