import { z } from 'zod';

/**
 * Anonymous usage counts — only when the owner says yes. One small ping a day with counts and
 * versions: never messages, files, names, keys, paths or the IP address (the counter doesn't keep
 * it). The app shows the owner this exact payload before they decide.
 */
export const UsagePing = z
  .object({
    v: z.literal(1),
    /** A random id for this install, made when the owner says yes; replaced if they say no and later yes. */
    id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    version: z.string().regex(/^[\w.+-]{1,32}$/),
    app: z.enum(['desktop', 'source']),
    os: z.enum(['mac', 'windows', 'linux']),
    arch: z.enum(['arm64', 'x64']),
    /** Which AI brains the team uses. */
    brains: z.array(z.enum(['claude', 'codex', 'ollama'])).max(3),
    /** How many agents, in rough bands. */
    agents: z.enum(['1', '2-5', '6-20', '21+']),
    /** Tasks finished in the last 24 hours, in rough bands. */
    jobs: z.enum(['0', '1-2', '3-9', '10+']),
  })
  .strict();
export type UsagePing = z.infer<typeof UsagePing>;

export const bandAgents = (n: number): UsagePing['agents'] =>
  n <= 1 ? '1' : n <= 5 ? '2-5' : n <= 20 ? '6-20' : '21+';
export const bandJobs = (n: number): UsagePing['jobs'] =>
  n <= 0 ? '0' : n <= 2 ? '1-2' : n <= 9 ? '3-9' : '10+';
