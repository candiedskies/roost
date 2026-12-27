#!/usr/bin/env node
/** Safe host-side update for a Roost Cloud Compose deployment. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function parseEnvText(text) {
  const values = {};
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(trimmed);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

export function readEnvFile(file) {
  if (!file) return {};
  return existsSync(file) ? parseEnvText(readFileSync(file, 'utf8')) : {};
}

function defaultRun(args, cwd) {
  const result = spawnSync('docker', args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(`docker ${args.slice(0, 2).join(' ')} failed${detail ? `: ${detail}` : ''}`);
  }
  return result.stdout || '';
}

function checkReady({ port, host }) {
  return new Promise((resolve) => {
    const request = http.request({
      host: '127.0.0.1', port, path: '/readyz', method: 'GET', timeout: 5000,
      headers: { Host: host, Accept: 'application/json' },
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        try { resolve(response.statusCode === 200 && JSON.parse(body).ready === true); }
        catch { resolve(false); }
      });
    });
    request.on('error', () => resolve(false));
    request.on('timeout', () => { request.destroy(); resolve(false); });
    request.end();
  });
}

function parseTenantSlugs(output) {
  const slugs = [];
  for (const line of String(output).split(/\r?\n/)) {
    const first = line.split('\t')[0].trim();
    if (!first || first === 'No households.') continue;
    if (/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(first)) slugs.push(first);
  }
  return slugs;
}

export async function updateCloud({
  cwd = process.cwd(),
  composeFile = 'docker-compose.cloud.yml',
  envFile = '.env.cloud',
  keep = 14,
  skipBackup = false,
  run = defaultRun,
  readyCheck = checkReady,
  log = (line) => console.log(line),
} = {}) {
  const composePath = path.resolve(cwd, composeFile);
  const envPath = path.resolve(cwd, envFile);
  if (!existsSync(composePath)) throw new Error(`Compose file not found: ${composePath}`);
  if (!existsSync(envPath)) throw new Error(`Environment file not found: ${envPath}. Copy .env.cloud.example to .env.cloud first.`);
  const env = readEnvFile(envPath);
  const domain = String(env.ROOST_CLOUD_DOMAIN || 'localhost').trim().toLowerCase();
  const port = Number(env.ROOST_CLOUD_HTTP_PORT || 8081);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ROOST_CLOUD_HTTP_PORT must be a port number.');
  const baseCompose = ['compose', '-f', composePath, '--env-file', envPath];

  if (!skipBackup) {
    log('Backing up the running cloud…');
    const output = run([...baseCompose, 'exec', '-T', 'roost-cloud', 'node', 'scripts/cloud.js', 'maintenance', '--keep', String(keep)], cwd);
    if (output.trim()) log(output.trim());
    log('Backup verified.');
  }
  log('Building the new image…');
  run([...baseCompose, 'build', 'roost-cloud'], cwd);
  log('Starting the new containers and waiting for health…');
  run([...baseCompose, 'up', '-d', '--wait'], cwd);

  if (!await readyCheck({ port, host: domain || 'localhost' })) {
    throw new Error(`Apex /readyz did not become ready on port ${port}. Check docker compose logs and restore the pre-update backup if needed.`);
  }
  const listing = run([...baseCompose, 'exec', '-T', 'roost-cloud', 'node', 'scripts/cloud.js', 'list'], cwd);
  const slugs = parseTenantSlugs(listing);
  for (const slug of slugs) {
    if (!await readyCheck({ port, host: `${slug}.${domain}` })) {
      throw new Error(`${slug}.${domain} did not become ready after the update. Check docker compose logs before reopening access.`);
    }
  }
  log(`Update ready: apex and ${slugs.length} household(s) responded on port ${port}.`);
  return { ok: true, tenants: slugs.length, port };
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { flags[key] = next; i++; } else flags[key] = true;
  }
  return flags;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.help) {
    console.log(`Update a running Roost Cloud deployment.

Usage: node scripts/update-cloud.js [options]

Options:
  --env-file FILE     Compose env file (default .env.cloud)
  --compose-file FILE Compose file (default docker-compose.cloud.yml)
  --keep N            Backup generations to retain (default 14)
  --skip-backup       Skip the pre-update maintenance pass
  --project-dir DIR   Working directory (default current directory)`);
  } else {
    const keep = flags.keep === undefined ? 14 : Number(flags.keep);
    if (!Number.isInteger(keep) || keep < 1) {
      console.error('Error: --keep must be a whole number of at least 1.');
      process.exitCode = 1;
    } else {
      updateCloud({
        cwd: path.resolve(String(flags['project-dir'] || process.cwd())),
        envFile: String(flags['env-file'] || '.env.cloud'),
        composeFile: String(flags['compose-file'] || 'docker-compose.cloud.yml'),
        keep,
        skipBackup: flags['skip-backup'] === true,
      }).catch((error) => {
        console.error(`Error: ${error.message}`);
        process.exitCode = 1;
      });
    }
  }
}
