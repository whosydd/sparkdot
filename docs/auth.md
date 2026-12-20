# Accounts and Reviewer access

SparkDot uses [Better Auth](https://www.better-auth.com/) with Cloudflare D1 for
email/password accounts and server-side sessions. The public Catalog remains
available to Visitors without signing in.

## Schema and configuration

`migrations/0002_create_auth.sql` creates the Better Auth `user`, `account`,
`session` and `verification` tables. `migrations/0003_create_email_outbox.sql`
creates the local/test `email_outbox` table. `npm run db:local:init` applies them
with the Site migrations; remote environments apply `migrations/` through their
D1 migration command (see `docs/d1.md`).

Better Auth reads its runtime settings from the Worker environment:

| Variable | Purpose |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs sessions and cookies. Required in production; use a random value of at least 32 characters. |
| `BETTER_AUTH_URL` | Public base URL of the deployment, such as `https://sparkdot.example.com`. Recommended in preview and production; also used for password reset email links when set. |
| `EMAIL_PROVIDER` | `test` in local development and tests, `resend` in production builds. An explicit value overrides the default. `test` is rejected in production builds. |
| `EMAIL_API_KEY` | Resend API key. Required when `EMAIL_PROVIDER=resend`. |
| `EMAIL_FROM` | Verified sender address for Resend. Required when `EMAIL_PROVIDER=resend`. |

Local development uses a development default when `BETTER_AUTH_SECRET` is not
set; production builds require it with at least 32 characters and fail closed
otherwise. Keep real secrets in `.dev.vars` locally and in the deployment
environment, never in the repository. Production builds set the `Secure`
attribute on session cookies and enable auth rate limiting; passwords are hashed
by Better Auth and session cookies are `HttpOnly` and `SameSite=Lax`.

Better Auth's built-in rate limiter keeps counters in memory per Worker isolate
by default. Pair it with Cloudflare edge rate limiting or shared storage when
global limits across isolates are required.

## Email delivery and password reset

Server code sends mail through the replaceable adapter in
`src/server/email.server.ts`, configured only by the environment variables above.
The production adapter calls the Resend-compatible HTTP API with `fetch`; no
mail SDK is bundled. When production email is not configured or a send fails,
the server logs the error and keeps each flow's safe user-facing prompt instead
of exposing internal details.

Local development and tests use the `test` adapter by default. It writes each
message to the local D1 `email_outbox` table (`to`, `subject`, `text`, `html`,
`createdAt`) without sending mail or making outbound requests, so tests can read
the reset link with local D1 queries. There is no HTTP endpoint for the test
mailbox in any deployment.

`/login` links to `/forgot-password`, which requests a Better Auth password reset
for any well-formed email and always shows the same Chinese success prompt
whether the email exists or delivery fails. Better Auth tokens expire after one
hour, are single-use, and reset links land on `/reset-password?token=...`.
Resetting a password revokes the account's existing sessions
(`revokeSessionsOnPasswordReset`), so the user signs in again with the new
password. Invalid or expired links show a Chinese prompt with a way to request a
new link. `/forgot-password` and `/reset-password` have their own title,
description and `noindex` robots metadata and use the shared route error
boundary.

## Roles and protected entries

Every new account is created as a **Registered user** (`role = "registered"`).
Accounts with reviewer permission have `role = "reviewer"`. The `role` field is
configured with `input: false`, so sign-up and profile update requests cannot
assign or change it from the browser. Only server-side code or the
initialization script below can grant Reviewer permission.

- `/login` and `/register`: email/password authentication.
- `/submit`: requires a signed-in account. Visitors are redirected to the login
  page with a clear login prompt.
- `/moderation`: requires a Reviewer account. A signed-in Registered user sees a
  no-permission page instead of the Moderation queue; Visitors are redirected to
  login.

The access checks for `/submit` and `/moderation` run in server functions
(`src/server/auth.functions.ts`) that read the session from the request and
check its role on the server. Follow the same pattern for any future submission
or moderation server boundary; route guards alone are not a data boundary.

## Initialize or promote a Reviewer

Use `scripts/init-reviewer.mjs` as the controlled maintenance step. It never
stores passwords in source code and does not print passwords or password hashes.
Re-running the command is safe: it leaves one account for the email with
`role = "reviewer"`.

Create the first Reviewer account in local D1 and import the migrations if
needed. The password is read from the environment variable
`SPARKDOT_REVIEWER_PASSWORD`:

```sh
SPARKDOT_REVIEWER_PASSWORD='<strong-password>' \
  node scripts/init-reviewer.mjs --email reviewer@example.com
```

If the account already registered through the site, run the same command
without a password to promote it:

```sh
node scripts/init-reviewer.mjs --email existing@example.com
```

Target an alternate local D1 state directory with `--persist-to <dir>`. Apply
the same operation to a remote D1 database with its database ID (or
`SPARKDOT_D1_DATABASE_ID`):

```sh
SPARKDOT_D1_DATABASE_ID=<database-id> \
SPARKDOT_REVIEWER_PASSWORD='<strong-password>' \
  node scripts/init-reviewer.mjs --email reviewer@example.com
```

The script applies pending migrations, creates or promotes the account, reads
the account back from D1, and verifies the Reviewer role. Optional `--name`
sets the display name for a new account; `--password-env` selects a different
environment variable for the password.
