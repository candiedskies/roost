#!/usr/bin/env node
/** Roost server entry point. One process serves either one self-hosted household or the cloud gateway. */
import { createHttpServer } from './app.js';
import { openDb, closeDb, defaultDbPath } from './db.js';
import { createCloudHttpServer } from './cloud/gateway.js';
import { cloudDataDir, cloudDomain } from './cloud/control.js';
import { startMaintenance } from './cloud/maintenance.js';

const port = Number(process.env.ROOST_PORT || process.env.PORT || 3000);
const host = process.env.ROOST_HOST || process.env.HOST || '0.0.0.0';
const cloudMode = process.env.ROOST_CLOUD === '1';
let server;
let closeRuntime;
let maintenance = null;

if (cloudMode) {
  server = createCloudHttpServer();
  if (process.env.ROOST_CLOUD_MAINTENANCE === '1') maintenance = startMaintenance();
  closeRuntime = () => {
    maintenance?.stop();
    server.cloud?.close?.();
  };
} else {
  const dbPath = defaultDbPath();
  const db = openDb(dbPath);
  server = createHttpServer({ db });
  closeRuntime = () => closeDb(db);
}

server.listen(port, host, () => {
  console.log(`[Roost] listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  if (cloudMode) {
    console.log(`[Roost Cloud] data: ${cloudDataDir()}`);
    console.log(`[Roost Cloud] household domain: ${cloudDomain()}`);
    if (maintenance) console.log(`[Roost Cloud] scheduled maintenance enabled (every ${process.env.ROOST_CLOUD_MAINTENANCE_MINUTES || 1440} minutes)`);
  } else {
    console.log(`[Roost] database: ${defaultDbPath()}`);
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Roost] ${signal} received, finishing requests...`);
  server.close(() => {
    closeRuntime();
    process.exit(0);
  });
  setTimeout(() => {
    closeRuntime();
    process.exit(0);
  }, 8000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
