# Roost

Roost is a self-hosted household planner for roommates and couples. Each instance serves one household. Share bills, rotate chores, maintain a shopping list, and keep notes and a calendar together. Couple mode also includes shared goals, memories and a journal.

## Start a household

With Docker Compose, run `docker compose up -d --build` and open <http://localhost:3000>. Choose a household mode and create the first account before granting other people access. Compose binds to localhost by default. Use an HTTPS reverse proxy for remote access.

Alternatively, use Node.js 24 with built-in SQLite. No dependency installation or frontend build is required.

```sh
ROOST_HOST=127.0.0.1 npm start
```

The server defaults to all interfaces on port 3000. Set `PORT` to use a different port. The Docker image listens on port 8080 by default.

## Household data

Roost creates `data/roost.db` at startup, or uses `ROOST_DB_PATH` if set. Compose stores the database in a named volume at `/data`. Use persistent storage for real households: a container with only temporary storage, including a cloud preview, can lose all data on restart. Don't point Roost at a Yuvomi database.

With Node, run `npm run backup` to write a snapshot to `backups/`. With Compose, use a unique filename and copy the snapshot off the volume:

```sh
snapshot="roost-$(date +%Y%m%d-%H%M%S).db"
docker compose exec roost node scripts/backup.js --out "/data/$snapshot"
docker compose cp "roost:/data/$snapshot" "./$snapshot"
```

Keep snapshots private. They contain household data and account information.

## Development

- `npm run dev` starts the server with file watching.
- `npm run test:migrations` checks migration numbering.
- `npm test` runs the Node test suite.
- `npm run seed:demo -- --mode roommates` or `--mode couple` populates a fresh local demo database. Use only on an isolated development instance: the demo passwords are public.

## Attribution

Derived from [Yuvomi](https://github.com/ulsklyc/yuvomi) under the MIT license. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for attribution and font licenses.
