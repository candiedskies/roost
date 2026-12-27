<div align="center">
  <img src="roost/public/icons/icon.svg" width="88" height="88" alt="Roost app icon">
  <h1>Roost</h1>
  <p><strong>One calm home for roommates and couples.</strong><br>Bills, chores, plans and shared life — private, self-hosted, yours to keep.</p>
  <p>
    <a href="https://github.com/candiedskies/roost/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/candiedskies/roost/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-4c6147?style=flat-square">
    <img alt="SQLite" src="https://img.shields.io/badge/storage-SQLite-ad7b31?style=flat-square">
    <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-b5533c?style=flat-square"></a>
  </p>
  <p>
    <a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp;
    <a href="#try-the-demo">Demo</a> &nbsp;·&nbsp;
    <a href="#roost-cloud">Roost Cloud</a> &nbsp;·&nbsp;
    <a href="docs/SELF-HOST.md">Self-hosting</a> &nbsp;·&nbsp;
    <a href="docs/CLOUD.md">Cloud guide</a>
  </p>
</div>

---

## A shared home without the group-chat archaeology

Roost replaces the scattered notes, spreadsheets, payment requests and “whose turn was it?” messages with one quiet app for the people who share your address. It runs on your own server, stores everything in one SQLite database and ships with no ads, feeds or telemetry.

Choose how your household works when you create it:

| | **Roommates** | **Couples** |
| :--- | :--- | :--- |
| **People** | One owner and up to 11 residents, with history preserved when someone moves out. | Two equal partners. Each can invite the other and manage their own membership. |
| **Money** | Recurring bills with shares, a monthly statement, suggested repayments and an immutable settlement history. | Shared bills and balances alongside the rest of your life together. |
| **Chores** | Weighted chores, automatic rotation, swap requests and fair-share views over 30 and 90 days — no rankings. | Shared chores without a leaderboard. |
| **Shared life** | A shared calendar, pinned notes, house information, groceries and a supplies list that feeds straight into shopping. | A private journal with photos and *Only me* entries, important dates, a memory timeline, date ideas, goals and an opt-in weekly check-in. |

### How settling up works

Alex pays €90 for groceries, Sam pays €30 for supplies, and Lee pays nothing. With equal shares, each person owes €40. Roost suggests **Lee pays Alex €40** and **Sam pays Alex €10**. After a payment, select **Record** to log it; partial payments update the remaining balances.

- Equal splits use household membership on the due date, without day-by-day proration. *Everyone present this month* includes anyone who lived there during the month.
- Percentage and custom splits use the shares you enter. All arithmetic stays in whole cents.
- Statements keep the original bill names, amounts and payers even after a bill is edited.
- **Roost tracks repayments. It never moves money.**

## Quick start

Use Docker Engine, a recent Docker Compose v2 and Git. The default setup binds to localhost and stores the household in a persistent named volume.

```sh
git clone https://github.com/candiedskies/roost.git
cd roost
docker compose up -d --build --wait
```

1. Open **[http://localhost:3000](http://localhost:3000)** on the host and create the first account before exposing the app remotely.
2. Choose **Roommates** or **Couples** and name the household. The first account is the owner.
3. Follow the [HTTPS setup](docs/SELF-HOST.md#configuration-and-https) before sharing the address. Copy [`.env.example`](.env.example) to `.env` if you need a different host port or proxy setting.
4. From the shared HTTPS address, open **Settings → Invite someone**. Each link works once, expires after seven days, and lets the recipient choose their own password.

<details>
<summary><strong>Run directly with Node.js 24</strong></summary>

No package installation or frontend build is required. Node 24 includes the built-in SQLite module Roost uses.

```sh
ROOST_HOST=127.0.0.1 npm start
```

Node defaults to port `3000` and `data/roost.db`. Set `ROOST_PORT`, `ROOST_DB_PATH` or `ROOST_DATA_DIR` for a different setup. The Docker container listens on `8080` and stores its database at `/data/roost.db`.

</details>

## Try the demo

Build a local image and start an isolated demo household on port `3001`. The demo container does not mount your real data volume.

```sh
docker compose build roost
docker run --rm -it -p 127.0.0.1:3001:8080 roost:local \
  sh -c 'node scripts/seed-demo.js --mode roommates && exec node roost/server.js'
```

Open **[http://127.0.0.1:3001](http://127.0.0.1:3001)** in a separate browser profile and sign in as `alex` with password `roostdemo`. The seeded household includes bills, chores, history, notes, shopping and house information. Use `--mode couple` to explore journal entries, memories, dates, goals and date ideas. Demo credentials are public — never expose this container publicly or seed a real household.

## Roost Cloud

Roost Cloud is an optional multi-household mode of the same image, intended for a small hosted service or a private pilot. One gateway serves the signup page at your apex domain and routes each household to its own isolated in-process app instance with a separate SQLite database.

- **Isolated households:** separate databases under `households/<slug>.db`, per-household setup links and per-household bootstrap secrets.
- **Private signup:** pause signup with `ROOST_CLOUD_SIGNUP=0` or share a code with `ROOST_CLOUD_SIGNUP_CODE`.
- **Public pages:** pricing, privacy, terms and a read-only service status page at the apex domain, with configurable operator details.
- **Scheduled backups:** daily checksummed snapshots of the control database and every household, automatic pruning, isolated verification and disposable restore drills.
- **Optional Stripe billing:** household-admin Checkout and billing portal, signed webhook processing, trial periods and automatic read-only suspension on failed payment. Billing stays off unless configured.
- **Safe updates:** `node scripts/update-cloud.js --env-file .env.cloud` safely backs up, rebuilds, restarts with a health wait and verifies the apex and every household.
- **Operator controls:** suspend, resume, list, inspect events, snapshot, restore and remove from the CLI.

It needs wildcard DNS, a wildcard TLS certificate, persistent local storage and a reverse proxy. See the [Roost Cloud guide](docs/CLOUD.md) for production setup, Stripe webhook configuration, backup generations and recovery.

```sh
# Local gateway trial at http://localhost:8081
docker compose -f docker-compose.cloud.yml up -d --build --wait
```

## Privacy and backups

> [!IMPORTANT]
> ***Only me* is an account-level visibility setting, not encryption.** Private journal text and photos stay out of other members’ feeds and JSON exports. Anyone with direct database or backup access can read them. Changing an entry to private cannot recall copies already seen or exported.

| What you need | Where to find it |
| :--- | :--- |
| A readable copy of your household records | **Settings → Export household data**. Includes shared data and your own private entries; excludes login credentials and sessions. |
| A restorable snapshot | [Back up a live household](docs/SELF-HOST.md#back-up-a-running-household). With bare Node, use `npm run backup`. Protect snapshots like the database itself. |
| Recovery or an upgrade | [Restore into a fresh volume](docs/SELF-HOST.md#restore-into-a-fresh-volume). Back up before updating. Never run `docker compose down -v` on data you intend to keep. |
| Cloud household recovery | [Cloud backups and restore](docs/CLOUD.md#data-layout-and-backups). Restore drills run inside the gateway and never touch the live snapshot files. |

Use persistent, encrypted storage for real households. Temporary previews can reset on restart. The installable web app caches its shell; household data requires a connection to your server.

## Security model

Roost is built for a small household server, not a multi-tenant public host without a proxy.

- Passwords are hashed with scrypt; sessions use HttpOnly cookies with CSRF protection on mutations.
- Household writes use SQLite transactions and append-only migrations. Migration history is checked on startup.
- The app sends strict security headers (CSP, frame denial, no-referrer, permissions policy) and never loads third-party scripts or fonts from a CDN.
- The default Compose port binds to `127.0.0.1`. Put HTTPS in front before sharing it with other people, and enable `ROOST_SECURE_COOKIES=true` when everyone connects over HTTPS.
- Database files, backups and JSON exports contain private household data. Encrypt storage and snapshots, restrict file permissions and rotate any leaked proxy or Stripe secret.

## Development

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Run the server with file watching. |
| `npm run test:migrations` | Validate migration names, numbering and append-only rules. |
| `npm test` | Run the full Node test suite: modes, billing, chores, shared life, backups, cloud operations, billing and updates. |
| `npm run seed:demo -- --mode roommates` | Populate a fresh demo database locally. |
| `npm run cloud:ops -- list` | Use the cloud operator CLI against a local data directory. |
| `npm run cloud:update` | Run the safe host-side cloud updater. |

The [HTTP server](roost/app.js) serves `/api/v1` and the [browser client](roost/public/). [Household rules](roost/mode.js) select defaults, permissions and dashboard cards. Schema changes are [append-only migrations](roost/db/migrations/). Health probes: `/healthz` for the process and `/readyz` for SQLite readiness.

## Documentation

- **Run it** — [Self-host guide](docs/SELF-HOST.md) · [Cloud guide](docs/CLOUD.md) · [Environment templates](.env.example)
- **Understand it** — [Module audit](docs/MODULE-AUDIT.md) · [Upstream maintenance](docs/UPSTREAM.md) · [Attribution and font licenses](NOTICE)

---

<div align="center">
  <p><strong>Roost</strong> is derived from <a href="https://github.com/ulsklyc/yuvomi">Yuvomi</a> under the <a href="LICENSE">MIT license</a>. Roost uses its own schema; do not open a Yuvomi database with it.</p>
  <p>Free to self-host. Yours to keep.</p>
</div>
