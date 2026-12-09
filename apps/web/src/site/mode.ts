/**
 * The website's live office (`vite build --mode site`, run by `pnpm site:build`): the same world as
 * the app, in offivelle.com's home page. In this mode the app never saves settings in the
 * visitor's browser and never fetches people the page doesn't show.
 */
export const SITE = import.meta.env.MODE === 'site';
