# Self-host Roost

One running instance serves one household. The same image supports both modes. It needs local, persistent storage for SQLite, not a separate database service. Use the private preview only for disposable data. To serve several households from one host and domain, see the [Roost Cloud guide](CLOUD.md).

## Install with Docker Compose

Use Docker Engine with a recent Compose v2 plugin (`docker compose up --wait`), Git and a shell. From a checkout of the version you want to run, execute the commands below. If you already have the source, skip the first two lines.

```sh
git clone https://github.com/candiedskies/roost.git
cd roost
cp .env.example .env  # optional; don't replace an existing .env
docker compose up -d --build --wait
docker compose ps
```

The build runs the migration checks and test suite before packaging the server. The service is ready when `docker compose ps` reports `healthy`. Open <http://127.0.0.1:3000> **on the host**. If the server is elsewhere, forward its local port over SSH, e.g. `ssh -L 3000:127.0.0.1:3000 user@server`, then use the same address on your computer.

Create the first account before making the app reachable by others. Choose **roommates** for an owner and residents or **couple** for two equal partners. Once the shared HTTPS address works, access it yourself and use **Settings → Invite someone → Create invite link**. A link is tied to the address you used, expires in seven days and works once. A localhost link won't work on someone else's phone.

## Try a demo without touching the household

From the repository root, build the image and run a disposable container. This deliberately uses `docker run` without the Compose volume. It can't read or write your real household's database. Use a different browser profile from the real household; cookies are shared across ports on the same host.

```sh
docker compose build roost
docker run --rm -it -p 127.0.0.1:3001:8080 roost:local \
  sh -c 'node scripts/seed-demo.js --mode roommates && exec node roost/server.js'
```

Visit <http://127.0.0.1:3001> and sign in as `alex` with password `roostdemo`. Open Money and Chores to see a four-person statement and recent completions. Press Ctrl+C to remove the container and its data. Run again with `--mode couple` for two partners, an anniversary, memories and a shared journal. Never expose demo accounts publicly or run the seed command in the production service.

## Configuration and HTTPS

Compose reads `.env` in the project directory, not inside the container. All settings are optional. After editing, run `docker compose up -d --wait` again.

| Setting | Default | Purpose |
| --- | --- | --- |
| `ROOST_HTTP_PORT` | `3000` | Loopback port on the host. The container still listens on 8080. |
| `ROOST_SECURE_COOKIES` | empty | Detect HTTPS automatically. Set to `true` when serving only over HTTPS. |
| `ROOST_TRUST_PROXY` | `0` | Set to `1` only if all requests come from a trusted proxy that replaces both `X-Forwarded-For` and `X-Forwarded-Proto`. |

For shared access, keep the loopback binding and use an HTTPS reverse proxy on the host. Forward the entire origin, including `/api/`, to `127.0.0.1:3000` (or your chosen port). Use a dedicated hostname, not a subpath. For example, with a host-installed Caddy, replace the hostname below with a domain pointing to your host and let Caddy serve ports 80 and 443:

```caddyfile
home.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Set `ROOST_SECURE_COOKIES=true` and use the HTTPS address for signing in. Leave proxy trust off unless the proxy meets the conditions above. No cloud provisioning secret or subscription is required. Protect the machine and use encrypted storage: the database and snapshots are not encrypted by Roost.

### Without Docker

Use Node.js 24 with built-in SQLite. From the repository root, `ROOST_HOST=127.0.0.1 npm start` starts a local instance on port 3000. No `npm install` is needed. Node does **not** automatically read the Compose `.env` file. Set environment variables in the shell: `ROOST_PORT` overrides `PORT`, and `ROOST_DB_PATH` overrides `ROOST_DATA_DIR` (default `./data`). Bare Node listens on all interfaces unless you set `ROOST_HOST`. Don't run two servers against the same database.

## Back up a running household

Compose stores `/data/roost.db` in the project's `roost-data` named volume. Keep the same project directory and Compose project name across restarts. `docker compose down` keeps the volume; **do not use `down -v`**. Don't copy just the live database file: recent writes can still be in SQLite's write-ahead log. The Settings JSON export is for reading the records, not restoring accounts.

Run this in the project directory to make a consistent snapshot outside the volume. Each command must succeed before the next one runs:

```sh
(
  set -eu
  umask 077
  mkdir -p backups
  snapshot="roost-$(date -u +%Y%m%dT%H%M%SZ).db"
  test ! -e "backups/$snapshot"
  docker compose exec -T roost node scripts/backup.js --out "/tmp/$snapshot"
  docker compose cp "roost:/tmp/$snapshot" "backups/$snapshot"
  docker compose exec -T roost rm "/tmp/$snapshot"
  echo "Saved backups/$snapshot"
)
```

With bare Node use `npm run backup` from the same directory with the same database environment as the server. The backup script refuses missing sources and existing destinations. Keep encrypted copies off the host. Back up before updates and regularly between them. Snapshots include private notes, account hashes, invites and sessions; restoring one brings the household back to that point in time.

## Restore into a fresh volume

Use a separate project so you can go back to the original. Choose a **new**, unused Compose project name and an unused port. Start with the version that wrote the snapshot. Only restore files you trust. Replace the example filename with your actual backup. Keep the original household offline during a real cutover.

```sh
(
  set -eu
  export COMPOSE_PROJECT_NAME=roost-recovery
  export ROOST_HTTP_PORT=3002
  snapshot=backups/roost-YYYYMMDDTHHMMSSZ.db
  test -s "$snapshot"
  docker compose build roost
  docker compose run --rm -T roost sh -ec \
    'test ! -e /data/roost.db; umask 077; cat > /data/roost.db' < "$snapshot"
  docker compose run --rm -T roost node -e '
    const db = new (require("node:sqlite").DatabaseSync)("/data/roost.db", {readOnly:true});
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
        !db.prepare("SELECT id FROM households WHERE id = 1").get()) process.exit(1);
    db.close();'
  docker compose up -d --wait
)
```

Check `http://127.0.0.1:3002/readyz`. For a local drill with secure cookies enabled, use a separate HTTPS hostname to sign in. Verify the expected household name, members and recent records before redirecting traffic. If setup appears unexpectedly, stop and check the volume. To stop the recovery instance without deleting its data, run `ROOST_HTTP_PORT=3002 docker compose -p roost-recovery down`. To keep it instead, use that project name and port for all future commands and point the proxy there. The original project is untouched.

For bare Node, copy the snapshot to a **new** directory as `roost.db` with owner-only permissions. Start with `ROOST_HOST=127.0.0.1 ROOST_PORT=3002 ROOST_DB_PATH=/absolute/path/to/restored/roost.db npm start`. Never mix a restored file with a previous database's `-wal` or `-shm` files.

## Updates and troubleshooting

1. Make a snapshot and note the current revision (`git rev-parse HEAD`). Check out the desired source revision, then run `docker compose up -d --build --wait`. New migrations apply on startup.
2. Check `/healthz` for a listening process and `/readyz` for a working database. For failures, inspect `docker compose ps` and `docker compose logs --tail=80 roost`.
3. If startup fails after an update, keep the volume. Restore the pre-update snapshot into a fresh project using the previous source revision. Do not edit applied migration files or downgrade a migrated database in place.
4. A port conflict means another process is listening there. Set `ROOST_HTTP_PORT` to a free port. If login fails only behind a proxy, verify the public URL is HTTPS and requests reach the same instance. If using a custom data mount, make sure the image's `node` user can write to the directory, not just the database file.
