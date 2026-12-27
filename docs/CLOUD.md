# Roost Cloud

Roost Cloud is an optional multi-household gateway for running a small hosted Roost. One process serves the signup page at your apex domain and routes each household to its own subdomain. Every household gets a separate SQLite database, its own bootstrap secret and its own login sessions. Nothing from one household is mounted into another household’s app.

This is the hosting foundation, not a complete billing system. New households start on the `beta` plan. Operators can make a household read-only with `suspend` and restore access with `resume`. Optional Stripe billing adds subscription checkout, signed webhooks and a customer portal; leave the Stripe settings empty to keep the manual beta flow.

## What it includes

- A signup page at the apex domain that validates the household address, hashes the owner’s password and creates an empty household database.
- A short-lived, household-specific setup link. The owner claims the household once; the link contains the password hash and expires after 30 minutes.
- Subdomain routing: `alder-house.example.com` is one household, `birch-house.example.com` is another, and `example.com` is the signup page.
- Read-only suspension. Reads, exports, sign-in and sign-out still work; mutations return `402 subscription_suspended`.
- Restart-safe tenant metadata in `cloud.db` and isolated household files in `households/<slug>.db`.
- Operator commands for listing, suspending, resuming, snapshotting and restoring.

## Try it locally

Build the cloud image and start it on loopback port `8081`:

```sh
docker compose -f docker-compose.cloud.yml up -d --build --wait
```

Open <http://localhost:8081> and create a household. The page redirects to an address like `http://juniper-flat.localhost:8081`. Most desktop browsers resolve `*.localhost` to loopback. If yours does not, add the generated hostname to `/etc/hosts`, for example `127.0.0.1 juniper-flat.localhost`.

The defaults bind to localhost and use `localhost` as the cloud domain. Keep this setup for local trials only. Stop it without deleting data:

```sh
docker compose -f docker-compose.cloud.yml down
```

The cloud volume is separate from the self-hosted `roost-data` volume. Do not use `down -v` on data you mean to keep.

## Production with wildcard DNS and HTTPS

Use a host with persistent local storage, Docker Engine + Compose v2, a wildcard DNS record for your domain, and a TLS certificate covering both the apex and `*.<domain>`. Point every address at the gateway and preserve the original `Host` header.

Create `.env.cloud` from `.env.cloud.example` and set at least:

```sh
ROOST_CLOUD_DOMAIN=example.com
ROOST_CLOUD_SCHEME=https
ROOST_CLOUD_PUBLIC_PORT=
ROOST_CLOUD_HTTP_PORT=8081
ROOST_CLOUD_SIGNUP=1
ROOST_SECURE_COOKIES=true
ROOST_TRUST_PROXY=1
```

`ROOST_TRUST_PROXY=1` is safe only when every request reaches the gateway through your trusted proxy and the proxy replaces forwarded headers. The container binds to loopback, so keep that binding.

A Caddy example that uses an existing wildcard certificate:

```caddyfile
example.com, *.example.com {
    tls /etc/roost/tls/fullchain.pem /etc/roost/tls/privkey.pem
    reverse_proxy 127.0.0.1:8081
}
```

Start or update the stack:

```sh
docker compose -f docker-compose.cloud.yml --env-file .env.cloud up -d --build --wait
```

Open `https://example.com`, create a household, and verify that its `https://<slug>.example.com` address signs in and survives a restart with `docker compose -f docker-compose.cloud.yml restart roost-cloud`.

### Controlled updates

For a running deployment, use the bundled updater from the project directory instead of a bare rebuild. It snapshots and verifies the current cloud first, then builds, restarts with `--wait` and checks `/readyz` on the apex and every household before reporting success. The existing container keeps serving while the new image builds.

```sh
node scripts/update-cloud.js --env-file .env.cloud
```

If a backup fails, the update stops before rebuilding. If a new container does not become ready, the script names the health failure; the previous generations remain in `/data/backups`. Copy a fresh generation off the host before updating in production.

### Private pilot signup

Set `ROOST_CLOUD_SIGNUP_CODE` to a shared invite code to gate the signup form without turning signup off. The page asks for the code when configured, the API returns `403 signup_code_invalid` for a missing or wrong code, and existing households continue signing in normally. The code is checked with a constant-time comparison and is never exposed by `/api/v1/cloud/config`. Rotate it by changing the variable and restarting the stack.

### Environment settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `ROOST_CLOUD_DOMAIN` | `localhost` | Hostname used for generated household addresses. Do not include a scheme or path. |
| `ROOST_CLOUD_SCHEME` | `https` for non-localhost domains, `http` for localhost | Scheme used in setup and household links. |
| `ROOST_CLOUD_PUBLIC_PORT` | none | Optional public port included in generated links. Leave empty behind an HTTPS proxy on 443. |
| `ROOST_CLOUD_HTTP_PORT` | `8081` | Host loopback port mapped to container port 8080. |
| `ROOST_CLOUD_SIGNUP` | `1` | Set to `0` to pause new signup while existing households can still sign in. |
| `ROOST_CLOUD_SIGNUP_CODE` | none | Optional shared invite code required by the signup form. Leave empty for open signup. |
| `ROOST_CLOUD_DATA_DIR` | `/data/cloud` in Compose | Control database and household database directory. |
| `ROOST_CLOUD_BACKUP_DIR` | `/data/backups` in Compose | Snapshot generations and manifests. Keep it on persistent storage and copy it off the host separately. |
| `ROOST_CLOUD_MAINTENANCE` | `1` in Compose | Run the scheduled snapshot, verification and pruning loop inside the gateway. Set `0` to disable it. |
| `ROOST_CLOUD_MAINTENANCE_MINUTES` | `1440` | Minutes between maintenance passes. Minimum 5. The first pass runs shortly after startup. |
| `ROOST_CLOUD_ALERT_WEBHOOK` | none | HTTPS endpoint receives `cloud.maintenance_failed` JSON when a scheduled pass fails. It never receives household contents. |
| `STRIPE_SECRET_KEY` | none | Stripe secret API key. Enables billing together with the webhook secret and at least one price. |
| `STRIPE_WEBHOOK_SECRET` | none | Signing secret for the Stripe webhook endpoint. |
| `STRIPE_PRICE_MONTHLY` | none | Stripe Price ID for the monthly subscription. |
| `STRIPE_PRICE_YEARLY` | none | Stripe Price ID for the yearly subscription. |
| `ROOST_CLOUD_TRIAL_DAYS` | `14` | Trial days added on first Stripe Checkout. Set `0` for no trial. |
| `ROOST_CLOUD_OPERATOR` | fallback text | Legal name of the person or company operating this Cloud instance, shown on Privacy and Terms pages. |
| `ROOST_CLOUD_CONTACT_EMAIL` | `hello@<domain>` | Privacy and support contact shown on policy pages. |
| `ROOST_CLOUD_JURISDICTION` | fallback text | Governing-law jurisdiction shown in the Terms of Service. |
| `ROOST_SECURE_COOKIES` | automatic | Set to `true` when everyone uses HTTPS. |
| `ROOST_TRUST_PROXY` | `0` | Set only behind a proxy that replaces forwarded headers. |

## Data layout and backups

`/data/cloud/cloud.db` holds tenant metadata, routes, statuses, owner contact details and each household’s bootstrap secret. `/data/cloud/households/<slug>.db` is the household database, created from the same migrations as a self-hosted Roost. Both contain sensitive data: password hashes, sessions, journals and house details. Treat the whole volume as private and encrypt backups.

### Scheduled snapshots

With `ROOST_CLOUD_MAINTENANCE=1`, the gateway runs a maintenance pass shortly after startup and then every 24 hours by default. Each pass creates one new generation directory under `/data/backups`, containing a consistent snapshot of the control database and every household, a SHA-256 manifest, and a record of the run. It verifies the new generation with isolated migration tests and removes generations older than the newest 14. A failed pass keeps the previous generations and posts a small JSON event to `ROOST_CLOUD_ALERT_WEBHOOK` if configured.

The backup directory is inside the same persistent volume as the live databases. **Copy complete generations off the host and encrypt them there.** Losing the volume loses both the household databases and their local snapshots. A pass that exits before a complete manifest is written is never treated as a backup and is never pruned as one.

Run a pass or inspect backups from the running container:

```sh
# One maintenance pass now: snapshot, verify and prune.
docker compose -f docker-compose.cloud.yml exec -T roost-cloud \
  node scripts/cloud.js maintenance

# Verify the newest generation without changing it.
docker compose -f docker-compose.cloud.yml exec -T roost-cloud \
  node scripts/cloud.js verify --limit 1

# Restore the newest generation into a disposable directory and check every household.
docker compose -f docker-compose.cloud.yml exec -T roost-cloud \
  node scripts/cloud.js drill
```

`verify` checks checksums, SQLite integrity and applies pending migrations to copies only. `drill` restores the latest generation through the same restore path into a temporary directory and removes it afterwards. Keep a copy of generations outside `/data/backups` and run a drill on the real host before relying on the schedule.

### Single-household and control snapshots

Take an ad-hoc consistent snapshot of one household while the gateway is running:

```sh
(
  set -eu
  umask 077
  mkdir -p backups
  snapshot="cloud-alder-house-$(date -u +%Y%m%dT%H%M%SZ).db"
  docker compose -f docker-compose.cloud.yml exec -T roost-cloud \
    node scripts/cloud.js backup alder-house --out "/tmp/$snapshot"
  docker compose -f docker-compose.cloud.yml cp "roost-cloud:/tmp/$snapshot" "backups/$snapshot"
  docker compose -f docker-compose.cloud.yml exec -T roost-cloud rm "/tmp/$snapshot"
  echo "Saved backups/$snapshot"
)
```

Also snapshot the control database before changing tenant metadata or restoring a volume:

```sh
docker compose -f docker-compose.cloud.yml exec -T roost-cloud \
  node scripts/cloud.js backup-control --out /tmp/cloud-control.db
docker compose -f docker-compose.cloud.yml cp roost-cloud:/tmp/cloud-control.db ./backups/cloud-control.db
docker compose -f docker-compose.cloud.yml exec -T roost-cloud rm /tmp/cloud-control.db
```

A full-volume copy of `/data` is also valid when the gateway is stopped; include `cloud.db`, every file in `households/`, and any `.env.cloud` secrets separately.

### Monitoring and alerts

Point an external uptime monitor at `https://example.com/readyz` (control database and household storage accessible) and `https://example.com/healthz` (process alive). A `503` on `/readyz` means the gateway cannot verify its storage. Per-household readiness is at `https://<slug>.example.com/readyz`. Set `ROOST_CLOUD_ALERT_WEBHOOK` to an HTTPS relay or chat webhook that accepts JSON; a failed scheduled maintenance pass sends `service`, `event`, `message` and `at`. It is a notification only, not an auto-heal. Keep the endpoint secret out of logs and rotate it if it leaks.

## Restore a household

Stop the gateway before replacing a household database. Keep a fresh snapshot of both the household and the control database first. The restore validates SQLite integrity, swaps the database file and applies pending household migrations.

```sh
docker compose -f docker-compose.cloud.yml stop roost-cloud
docker compose -f docker-compose.cloud.yml run --rm \
  -v "$PWD/backups:/restore:ro" \
  roost-cloud node scripts/cloud.js restore alder-house --from /restore/cloud-alder-house-YYYYMMDDTHHMMSSZ.db
docker compose -f docker-compose.cloud.yml up -d --wait
```

Check `https://<slug>.example.com/readyz`, then sign in and verify the expected household name, members and recent records before reopening access. Restoring in place overwrites the current household file, so keep the pre-restore snapshot. To recover an entire host, restore the volume from a full backup, start the gateway, and check each household listed by `node scripts/cloud.js list`.

## Operator commands

Run these inside the running container or with `docker compose -f docker-compose.cloud.yml run --rm roost-cloud …`:

```sh
node scripts/cloud.js list
node scripts/cloud.js events alder-house
node scripts/cloud.js suspend alder-house --reason "Pilot pause"
node scripts/cloud.js resume alder-house
node scripts/cloud.js backup alder-house --out /tmp/alder.db
node scripts/cloud.js backup-control --out /tmp/cloud-control.db
node scripts/cloud.js backup-all --keep 14
node scripts/cloud.js verify
node scripts/cloud.js drill
node scripts/cloud.js restore alder-house --from /tmp/alder.db
node scripts/cloud.js remove alder-house --confirm alder-house
```

`remove` deletes the household database and its route. Stop the gateway before removing a household so no cached connection writes to the old file. `restore` and `remove` should not run while the gateway is serving.

## Subscription billing with Stripe

Billing is optional and stays disabled until `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and at least one of `STRIPE_PRICE_MONTHLY` or `STRIPE_PRICE_YEARLY` are set. With billing enabled, the household owner sees a **Cloud billing** card in Settings with **Subscribe monthly**, **Subscribe yearly** and **Manage billing** actions. Only the owner or a household administrator can open Checkout or the billing portal. Roost never stores card details.

Configure the Stripe webhook endpoint as `https://<apex>/api/v1/cloud/stripe/webhook` with events:

- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `customer.subscription.paused`
- `customer.subscription.resumed`
- `invoice.payment_failed`
- `invoice.paid`

Webhook signatures are checked with the raw request body and rejected when older than five minutes. Duplicate event IDs are acknowledged without repeating side effects. `invoice.payment_failed` makes the household read-only with a `Billing:` reason; a later active or trialing subscription restores access. Manual operator suspensions with other reasons are never overwritten by billing webhooks. A cancelled subscription also suspends the household. Billing suspension still allows sign-in, reads, JSON export and opening the billing portal, so an owner can fix a failed payment.

If no Stripe settings are present, `/api/v1/cloud/config` reports `billing_enabled: false` and the Settings card is hidden. Existing beta households keep working exactly as before. The billing event log is in `cloud.db` (`billing_events`); no card data is stored there.

## Public site and policies

The apex domain serves a small public site alongside the signup page: `/pricing` compares self-hosting with Cloud, `/privacy` describes data handling, `/terms` covers hosted use and subscriptions, and `/status` gives a read-only live check of `/healthz` and `/readyz`. The status page never lists household names or records and is not a replacement for independent uptime monitoring.

Set `ROOST_CLOUD_OPERATOR`, `ROOST_CLOUD_CONTACT_EMAIL`, and `ROOST_CLOUD_JURISDICTION` before opening a commercial service. The Privacy and Terms pages insert those values into their templates; operator values are HTML-escaped. The bundled policies are practical launch templates, not legal advice: review them against your business, hosting provider, Stripe setup and local law before charging households, and keep prices, refund terms and any required company/address disclosures accurate.

## Current limits

- One Node process manages all households on local disk. There is no horizontal scaling, shared database or object storage. This is sized for a small pilot on one VPS.
- Live billing requires a Stripe account, products/prices and webhook delivery configured outside Roost. `plan` is `beta` until Checkout completes; suspend and resume remain available to operators. A future billing webhook should call the same status lifecycle.
- Signup is public when enabled unless the optional shared invite code is set. There is rate limiting, but no per-email verification or CAPTCHA yet. Set `ROOST_CLOUD_SIGNUP=0` for a private pilot or use `ROOST_CLOUD_SIGNUP_CODE` to share a gate code.
- Scheduled snapshots, verification and restore drills run in the gateway. Off-site copying, retention outside the host, alert delivery and monitoring are still operator responsibilities. A restore drill on the real host is still required before inviting households.
- Each tenant database is snapshotted individually. Backups across households are not one global transaction.
