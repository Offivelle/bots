/**
 * The web demo (`pnpm demo:build`): Offivelle Bots in the browser with no install and no daemon — a
 * sample company's day plays back. Panels that need the app (chat, hiring, settings of the
 * company…) invite the visitor to download it instead.
 */
export const DEMO = import.meta.env.MODE === 'demo';

/** Where "Get Offivelle Bots" goes: set VITE_DOWNLOAD_URL when building the demo for the website. */
export const DOWNLOAD_URL: string = import.meta.env.VITE_DOWNLOAD_URL ?? '';
