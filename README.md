<div align="center">
  <img src="roost/public/icons/icon.svg" width="84" height="84" alt="">
  <h1>Roost</h1>
  <p><strong>A shared home for roommates and couples, on your own server.</strong></p>
  <p>See who owes what, whose turn it is, and what you’ve planned together.</p>
  <p>
    <a href="https://github.com/candiedskies/roost/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/candiedskies/roost/actions/workflows/ci.yml/badge.svg?branch=main"></a>
    <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-4c6147?style=flat-square">
    <img alt="Storage: SQLite" src="https://img.shields.io/badge/storage-SQLite-ad7b31?style=flat-square">
    <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-b5533c?style=flat-square"></a>
  </p>
  <p><a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp; <a href="#try-a-demo">Try a demo</a> &nbsp;·&nbsp; <a href="docs/SELF-HOST.md">Self-hosting</a> &nbsp;·&nbsp; <a href="#privacy-and-backups">Privacy &amp; backups</a></p>
</div>

---

## Two ways to share a home

Choose a mode when you create a household. Each person signs in separately. Both modes include a shared calendar, pinned notes, house information, bills, chores, groceries and a supplies list that feeds straight into shopping.

| Roommates | Couples |
| :--- | :--- |
| **One owner and up to 11 other residents.** Invite people as they move in and keep past records when they leave. | **Two equal partners.** Each can invite the other and manage their own membership. |
| **Monthly statements.** See each person’s balance, expand the line items and record repayments against a specific month. | **A shared journal.** Add moods and photos, or choose *Only me* for a personal entry. Only the author edits an entry. |
| **Chore rotation.** Pick who starts, turn on rotation and pass the task along automatically after each completion. | **A memory timeline.** Save a picture and a story. Revisit past moments on the same date and count down to important days. |
| **Fair shares.** Request a swap or compare weighted contributions over 30 and 90 days without ranking people. | **Time together.** Vote on ideas, schedule one on the calendar, track goals and opt into weekly check-ins with separate replies. |

### How settling up works

Suppose Alex pays €90 for groceries, Sam pays €30 for supplies and Lee pays nothing. With equal shares, each owes €40. Roost suggests **Lee pays Alex €40** and **Sam pays Alex €10**. Select **Record** to review a suggestion after payment. Partial payments update the remaining balances.

- Equal splits use membership on the due date, without day-by-day proration. *Everyone present this month* includes anyone who lived there during the month. Percentage and custom splits use the shares you enter.
- Statements use whole cents. Generated charges keep their recorded amounts, bill names and payers. Corrections to settlement history are new records, not edits.
- **Roost tracks repayments. It never transfers money.**

## Quick start

Use Docker Engine, a recent Docker Compose v2 and Git. The default setup binds to localhost and keeps one household in a named volume.

```sh
git clone https://github.com/candiedskies/roost.git
cd roost
docker compose up -d --build --wait
```

1. Open **[localhost:3000](http://localhost:3000)** on the host and create the first account before allowing remote access.
2. Follow the [HTTPS setup](docs/SELF-HOST.md#configuration-and-https) to make Roost reachable from other devices. The optional [environment template](.env.example) documents the host port and proxy settings.
3. From that shared address, open **Settings → Invite someone**. Each link works once and expires after seven days.

<details>
<summary><strong>Run directly with Node.js 24</strong></summary>

No package installation or frontend build is required. From the checkout, run:

```sh
ROOST_HOST=127.0.0.1 npm start
```

Node defaults to port `3000` and `data/roost.db`. Use `ROOST_DB_PATH` for a different database. The container instead listens on `8080` and stores its database at `/data/roost.db`.

</details>

## Try a demo

Build a local image, then start an isolated household on port 3001. This command does not mount the real data volume.

```sh
docker compose build roost
docker run --rm -it -p 127.0.0.1:3001:8080 roost:local \
  sh -c 'node scripts/seed-demo.js --mode roommates && exec node roost/server.js'
```

Open [127.0.0.1:3001](http://127.0.0.1:3001) in a separate browser profile and sign in as `alex` / `roostdemo`. Stop with Ctrl+C. Substitute `--mode couple` to explore the relationship features. Demo credentials are public; never publish this container or seed a real household.

## Run a multi-household cloud gateway

Roost Cloud is an optional mode of the same image. One gateway serves a signup page at your apex domain, gives each household its own subdomain and isolated SQLite database, runs scheduled verified snapshots, and supports read-only suspension plus operator backup, restore drill and verification commands. Optional Stripe billing adds subscription checkout, signed webhooks and a billing portal. It needs wildcard DNS, a wildcard TLS certificate and persistent disk. See the [cloud guide](docs/CLOUD.md) for setup, recovery and current limits. Live payment billing is off until Stripe settings are configured; new households otherwise start on the `beta` plan and operators manage status from the CLI.

```sh
docker compose -f docker-compose.cloud.yml up -d --build --wait
```

## Privacy and backups

> [!IMPORTANT]
> **Only me** is an account-level setting, not encryption. Private journal text and photos stay out of other members’ feeds and JSON exports. Anyone with direct database or backup access can read them. Changing an entry to private cannot recall copies already seen or exported.

| What you need | Where to find it |
| --- | --- |
| A readable copy of your household records | **Settings → Export household data**. Includes shared data and your own private entries, not login credentials. |
| A restorable snapshot | [Back up a live household](docs/SELF-HOST.md#back-up-a-running-household). With bare Node, use `npm run backup`. Protect snapshots like the database itself. |
| Recovery or an upgrade | [Restore into a fresh volume](docs/SELF-HOST.md#restore-into-a-fresh-volume). Back up before updating. Never run `docker compose down -v` on data you intend to keep. |

Use persistent, encrypted storage for real households. Temporary previews can reset on restart. The installable web app caches its shell; household data requires a connection to your server.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the server with file watching. |
| `npm run test:migrations` | Validate migration names and numbering. |
| `npm test` | Run the Node test suite, including membership changes, billing, journal visibility and backup recovery. |

The [HTTP server](roost/app.js) serves `/api/v1` and the [browser client](roost/public/). [Household rules](roost/mode.js) select default modules, permissions and dashboard cards. Schema changes are [append-only migrations](roost/db/migrations/). Health probes: `/healthz` for the process, `/readyz` for SQLite.

---

**Roost** is derived from [Yuvomi](https://github.com/ulsklyc/yuvomi) under the [MIT license](LICENSE). Roost uses its own schema; do not open a Yuvomi database with it. [Module audit](docs/MODULE-AUDIT.md) · [Upstream maintenance](docs/UPSTREAM.md) · [Attribution and font licenses](NOTICE)
