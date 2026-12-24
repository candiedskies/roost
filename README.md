# Roost

Roost is a self-hosted household planner for roommates and couples. Each instance serves one household. Share bills, assign and swap chores, maintain a shopping list, and keep notes and a calendar together. Couple mode also includes shared goals, memories and a journal.

## Start a household

With Docker Compose v2, run these commands from the repository root:

```sh
# Optional: copy .env.example to .env to customize the host port or HTTPS settings.
docker compose up -d --build --wait
```

Open <http://localhost:3000>, select a mode and create the first account before sharing access. Compose binds to localhost by default. See the [self-host guide](docs/SELF-HOST.md) to try a disposable demo, set up remote access, back up data, restore a household or update Roost.

Alternatively, use Node.js 24 with built-in SQLite. No dependency installation or frontend build is required.

```sh
ROOST_HOST=127.0.0.1 npm start
```

The server defaults to all interfaces on port 3000. Set `PORT` to use a different port. The Docker image listens on port 8080 by default.

## Household data

Roost creates `data/roost.db` at startup, or uses `ROOST_DB_PATH` if set. Compose stores the database in a named volume at `/data`. Use persistent storage for real households: a container with only temporary storage, including a cloud preview, can lose all data on restart. Don't point Roost at a Yuvomi database.

With Node, run `npm run backup` to write a snapshot to `backups/`. For Docker, follow the [backup and restore instructions](docs/SELF-HOST.md#back-up-a-running-household). Keep snapshots private. They contain household data and account information.

## Development

- `npm run dev` starts the server with file watching.
- `npm run test:migrations` checks migration numbering.
- `npm test` runs the Node test suite.
- `npm run seed:demo -- --mode roommates` or `--mode couple` populates a fresh local demo database. Use only on an isolated development instance: the demo passwords are public.

## Attribution

Derived from [Yuvomi](https://github.com/ulsklyc/yuvomi) under the MIT license. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for attribution and font licenses.
