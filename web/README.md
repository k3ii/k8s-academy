# The site

Astro renders the repo's Markdown (`labs/`, `phases/`, `strands/`, `research/`,
`blogwalk/`, plus `home.md`) into the academy site. The Markdown stays the source of truth:
`scripts/convert.mjs` turns it into `src/content/docs/` at build time (git-ignored).

```sh
npm ci
npm run dev           # http://127.0.0.1:4321/k8s-academy/ (no search in dev)
npm run build         # dist/, with the Pagefind search index
npm run check-links   # every internal link and #anchor in dist/
```

Live checks on challenge pages need the lab API: `bin/lab serve` from the repo root, or
`bin/lab serve --site web/dist` to serve the built site and the API together, as hopper does
(`deploy/hopper/`). CI builds on every push and publishes to GitHub Pages and the
`gh-pages` branch.
