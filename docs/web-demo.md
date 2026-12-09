# The web demo: try Offivelle Bots without installing

A static build of the app that plays a sample company's day (Northwind Coffee, a small coffee
roaster) in the browser — no daemon, no sign-in, works on a phone. Everything that needs the
real app (talking to agents, hiring, apps, approvals) invites the visitor to get Offivelle Bots.

## Build it

```sh
pnpm demo:day        # only when the sample day changes: scripts/demo/make-day.ts → apps/web/src/demo/day.json
VITE_DOWNLOAD_URL=https://<your-site>/download pnpm demo:build   # → apps/web/dist-demo/
pnpm demo:dev        # try it locally at http://localhost:7431
```

Without `VITE_DOWNLOAD_URL` the button says "Offivelle Bots — coming soon".

## Publish it

`pnpm demo:deploy` builds the demo and publishes it to https://demo.offivelle.com (a Cloudflare
Worker that serves the files; `apps/web/wrangler.demo.jsonc`). It needs `npx wrangler login` once,
with the Cloudflare account that holds the domain. The website links to the demo when `demo` in
`apps/site/site.config.json` holds its address.

`apps/web/dist-demo/` is plain static files (about 80 MB, mostly people models; a visitor
downloads only the 15 MB or so the office uses), so any other static host works too: every file is
under 6 MB.

## What's in it

- The sample day is made with the daemon's own code (seed, hiring) plus a scripted day of
  work, so it shows exactly what the app would. It is never anyone's real data.
- The day plays about 120× faster than real time, then starts again.
- The demo code is in `apps/web/src/demo/` (`mode.ts` switches it on with `vite --mode demo`).
