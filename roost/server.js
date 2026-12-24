#!/usr/bin/env node
/** Roost server entry point. One container, one SQLite file, one household. */
import { createHttpServer } from './app.js';
import { openDb, closeDb, defaultDbPath } from './db.js';

const port = Number(process.env.ROOST_PORT || process.env.PORT || 3000);
const host = process.env.ROOST_HOST || process.env.HOST || '0.0.0.0';
const dbPath = defaultDbPath();
const db = openDb(dbPath);
const server = createHttpServer({ db });

server.listen(port, host, () => {
  console.log(`[Roost] listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(`[Roost] database: ${dbPath}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Roost] ${signal} received, finishing requests...`);
  server.close(() => {
    closeDb(db);
    process.exit(0);
  });
  setTimeout(() => {
    closeDb(db);
    process.exit(0);
  }, 8000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
