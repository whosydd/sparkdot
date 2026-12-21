# Offline screenshots and R2 storage

SparkDot's offline screenshot generator uses the Playwright Chromium already
used by the test suite. Each screenshot is a 700×600 JPEG of the Site URL. The
script uploads screenshots only to Cloudflare R2 through its S3-compatible API;
`--output-dir` provides a local no-upload mode for development and tests. The
Worker serves stored screenshots from `/api/screenshots/:siteId`; when the
`SCREENSHOT_BUCKET` binding is missing or an object is absent, the route returns
404 and Site previews fall back to their Category illustration.

## Run the screenshot script

Install the Playwright Chromium browser once if it is not present:

```sh
npx playwright install chromium
```

Generate or replace screenshots for every Site in the Catalog (the default):

```sh
node scripts/generate-screenshots.mjs
```

Only generate Sites that do not have a stored screenshot yet:

```sh
node scripts/generate-screenshots.mjs --missing
```

Regenerate one or more specified Sites, even when a screenshot already exists:

```sh
node scripts/generate-screenshots.mjs --site <site-id>
node scripts/generate-screenshots.mjs --site <site-id> --site <another-site-id>
```

Write screenshots to a local directory without uploading to R2:

```sh
node scripts/generate-screenshots.mjs --output-dir ./screenshots
```

Local files are written as `<output-dir>/<site-id>.jpg`, and `--output-dir`
ignores the R2 environment variables.

Use `--input <path>` to point at another Catalog JSON file (default:
`src/data/sites.json`), and `--help` for the full option summary. Unknown
`--site` IDs abort before any screenshot is generated.

## Storage contract

Cloudflare R2 is the only supported remote screenshot store. The script uploads
with an S3 API token. At deployment time, bind the same bucket to the Worker's
screenshot route as `SCREENSHOT_BUCKET`; the binding is a deployment setting and
is not created by the screenshot script.

| Item | Value |
| --- | --- |
| Worker binding | `SCREENSHOT_BUCKET` |
| Object key | `<site-id>.jpg` (Site IDs are used verbatim, so an ID containing `/` produces a nested key) |
| Content type | `image/jpeg` |
| Image format | 700×600 JPEG |
| Upload endpoint | `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com/<R2_BUCKET_NAME>/<site-id>.jpg` |

The screenshot script needs these environment variables for R2 uploads:

| Variable | Purpose |
| --- | --- |
| `R2_ACCOUNT_ID` | Cloudflare account ID used in the R2 S3 API endpoint |
| `R2_ACCESS_KEY_ID` | Access key ID from the R2 S3 API token |
| `R2_SECRET_ACCESS_KEY` | Secret access key from the R2 S3 API token |
| `R2_BUCKET_NAME` | R2 bucket that stores the screenshot objects |

Keep these values in the operator environment or CI secrets, never in the
repository. When R2 upload mode is selected, missing variables abort the script
with a non-zero exit code; there is no fallback to another storage service. The
local `--output-dir` mode is explicitly no-upload and is not used by the Worker.

## Failure behavior and summary

The script captures each screenshot in memory and only calls storage after the
navigation and capture succeed. An HTTP 4xx/5xx response, navigation error,
timeout, or storage failure is reported as a failed Site. Existing stored
screenshots are not deleted or replaced on failure, and local writes use a
temporary file followed by a rename so an interrupted write cannot corrupt an
existing file.

The final summary reports succeeded, failed, and skipped counts. Every failed
Site is listed with its Site ID and reason, and the process exits non-zero when
any Site fails or storage is not configured. In `--missing` mode, Sites with an
existing stored object (checked with an R2 `HEAD` request or a local file check)
are counted as skipped and left untouched.

The Worker screenshot route serves stored screenshots from
`SCREENSHOT_BUCKET` and returns 404 when storage is missing or an object is
absent; the Site preview then falls back to its Category illustration, so an
upload outage does not break the Catalog page.

## Manual R2 setup

These deployment steps use real Cloudflare account resources and are not
required for local tests:

1. Create the R2 bucket that will hold the screenshots.
2. Create an R2 API token with Object Read & Write permission for that bucket,
   then provide `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and
   `R2_BUCKET_NAME` to the machine or job that runs the script.
3. Bind the bucket to the deployment Worker as `SCREENSHOT_BUCKET` when deploying
   the screenshot route so it can read the same objects.
4. Run `node scripts/generate-screenshots.mjs` (or `--missing` / `--site`) and
   verify the summary and the Worker route.

The full deployment variable and binding checklist is consolidated in the
operations documentation.
