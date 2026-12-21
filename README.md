# SparkDot

SparkDot is a searchable directory of curated design and frontend resources.

## Run locally

```sh
npm install
npm run db:local:init
npm run dev
```

Initialize the local D1 Catalog once on a fresh checkout. Open `http://localhost:3000`. The dev server runs the app in the Cloudflare Workers runtime, so behaviour matches a deployed Worker.

## Run integration tests

```sh
npx playwright install chromium
npm test
```

The tests start the Vite dev server against a freshly initialized isolated local D1 Catalog and block remote preview screenshots for deterministic runs.

## Deploy to Cloudflare Workers

The app is built and deployed as a single Cloudflare Worker: the Worker renders the app on the server and serves the client assets.

```sh
npm run build            # build the Worker and client assets into .cloudflare/output
npm run preview          # preview the production build in the local Workers runtime
npm run deploy           # build and deploy the production Worker
npm run deploy:preview   # build and deploy the preview Worker
```

Worker names are selected by build mode in `cloudflare.config.ts`:

| Mode | Worker | How it is built |
| --- | --- | --- |
| `production` | `sparkdot` | `npm run deploy` |
| `preview` | `sparkdot-preview` | `npm run deploy:preview` |
| `development` | `sparkdot-dev` | `npm run dev`, local only |

Sign in once with `npx cf auth login` before deploying. Account-specific configuration and secrets come from the deployment environment, never from the repository: keep them in `.dev.vars` locally (ignored by git) and in the deployment environment or CI secrets when deploying. `.cloudflare/` holds generated build output, local state and Worker types, and is ignored by git as well.

Set `SPARKDOT_D1_DATABASE_ID` to the matching environment's D1 database ID before building or deploying preview and production Workers so the Worker binds its environment's database. To check that a build deploys without uploading anything, run `npx cf deploy --dry-run`.

## Catalog data

The Catalog is served from Cloudflare D1. `src/data/sites.json` is the import seed: each entry includes its name, URL, category, description, suggested use, feature tags, and whether key features are paid. Search queries, category filters, and selected tags are reflected in the page URL.

The initial Catalog was imported from the Spark Skill site collection and deduplicated by URL. Card screenshots are served through the same-origin `/api/screenshots/:siteId` route and loaded lazily; when a screenshot is missing or fails to load, the card falls back to its Category illustration. To add or update an entry, edit the JSON seed, keep the existing field shape, and run `npm run db:local:init`; see `docs/d1.md` for the D1 schema and migration workflow.
