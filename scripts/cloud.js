#!/usr/bin/env node
/** Operator commands for a Roost Cloud data directory. */
import path from 'node:path';
import {
  backupControlDatabase, backupTenant, cloudDataDir, listEvents, listTenants, openControlDb,
  removeTenant, requireTenantRow, restoreTenant, setTenantStatus, validateSlug,
} from '../roost/cloud/control.js';
import {
  backupCloud, backupRoot, runMaintenance, runRestoreDrill, verifyBackups,
} from '../roost/cloud/maintenance.js';
import { closeDb } from '../roost/db.js';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { positionals.push(arg); continue; }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { flags[key] = next; i++; }
    else flags[key] = true;
  }
  return { positionals, flags };
}

function usage() {
  console.log(`Roost Cloud operator commands

Usage: node scripts/cloud.js <command> [options]

Commands:
  list                         List households and their status
  events [slug]                Show recent cloud events
  suspend <slug> [--reason]    Make a household read-only
  resume <slug>                Restore write access
  backup <slug> [--out FILE]   Make a consistent SQLite snapshot
  backup-control [--out FILE]  Snapshot tenant metadata and setup secrets
  backup-all [--keep N]        Snapshot control + every household, verify and prune
  verify [--limit N]           Check checksums, integrity and migrations of recent backups
  drill                        Restore the newest backup into a disposable directory
  maintenance [--keep N]       One scheduled backup/verify/prune pass
  restore <slug> --from FILE   Replace a household database (stop gateway first)
  remove <slug> --confirm SLUG Permanently delete a household and its database

Global options:
  --data-dir DIR               Cloud data directory (or ROOST_CLOUD_DATA_DIR)
  --backup-dir DIR             Backup directory (or ROOST_CLOUD_BACKUP_DIR)`);
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const command = positionals[0] || 'help';
  const slugArg = positionals[1];
  const dataDir = path.resolve(String(flags['data-dir'] || cloudDataDir()));
  const backupDir = path.resolve(String(flags['backup-dir'] || backupRoot()));

  if (command === 'help' || flags.help) { usage(); return; }
  if (command === 'list') {
    const db = openControlDb(dataDir);
    try {
      const rows = listTenants(db);
      if (!rows.length) { console.log('No households.'); return; }
      for (const row of rows) {
        console.log(`${row.slug}\t${row.status}\t${row.mode}\t${row.household_name}\t${row.created_at}`);
      }
    } finally { closeDb(db); }
    return;
  }
  if (command === 'events') {
    const db = openControlDb(dataDir);
    try {
      const tenantId = slugArg ? requireTenantRow(db, validateSlug(slugArg)).id : null;
      const events = listEvents(db, tenantId, flags.limit || 100);
      for (const event of events) {
        console.log(`${event.created_at}\t${event.tenant_id}\t${event.action}\t${event.actor}\t${event.detail || ''}`);
      }
    } finally { closeDb(db); }
    return;
  }
  if (command === 'suspend' || command === 'resume') {
    if (!slugArg) throw new Error(`${command} needs a household slug.`);
    const tenant = setTenantStatus({
      dataDir, slug: slugArg, status: command === 'suspend' ? 'suspended' : 'active',
      reason: command === 'suspend' ? flags.reason || 'Paused by operator' : null,
      actor: 'cli',
    });
    console.log(`${tenant.slug} is now ${tenant.status}.`);
    return;
  }
  if (command === 'backup') {
    if (!slugArg) throw new Error('backup needs a household slug.');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outPath = path.resolve(String(flags.out || `backups/cloud-${validateSlug(slugArg)}-${stamp}.db`));
    const written = backupTenant({ dataDir, slug: slugArg, outPath });
    console.log(`Backup written: ${written}`);
    return;
  }
  if (command === 'backup-control') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outPath = path.resolve(String(flags.out || `backups/cloud-control-${stamp}.db`));
    const written = backupControlDatabase({ dataDir, outPath });
    console.log(`Control backup written: ${written}`);
    return;
  }
  if (command === 'backup-all' || command === 'maintenance') {
    const keep = flags.keep === undefined ? 14 : Number(flags.keep);
    if (!Number.isInteger(keep) || keep < 1) throw new Error('--keep must be a whole number of at least 1.');
    const result = command === 'maintenance'
      ? await runMaintenance({ dataDir, backupDir, keep })
      : backupCloud({ dataDir, backupDir, keep });
    if (command === 'maintenance') console.log(`Maintenance OK: ${result.backup} (${result.households} household(s), ${result.pruned} pruned).`);
    else console.log(`Backup generation: ${result.generation} (${Object.keys(result.manifest.files).length} database(s), ${result.pruned.length} pruned)`);
    return;
  }
  if (command === 'verify') {
    const report = verifyBackups({ backupDir, limit: flags.limit === undefined ? 1 : Number(flags.limit) });
    for (const generation of report.generations) {
      console.log(`${generation.ok ? 'OK' : 'FAIL'}\t${generation.generation}\t${generation.created_at}`);
      for (const error of generation.errors) console.error(`  ${error}`);
    }
    if (!report.ok) throw new Error(report.checked ? 'Backup verification failed.' : 'No complete backup generation found.');
    return;
  }
  if (command === 'drill') {
    const result = runRestoreDrill({ backupDir });
    console.log(`Restore drill OK: ${result.generation} (${result.households} household(s) restored into a disposable directory).`);
    return;
  }
  if (command === 'restore') {
    if (!slugArg) throw new Error('restore needs a household slug.');
    if (!flags.from || flags.from === true) throw new Error('restore needs --from FILE.');
    const tenant = restoreTenant({ dataDir, slug: slugArg, snapshotPath: String(flags.from), actor: 'cli' });
    console.log(`Restored ${tenant.slug}. Start the gateway and verify the household before allowing access.`);
    return;
  }
  if (command === 'remove') {
    if (!slugArg) throw new Error('remove needs a household slug.');
    const slug = validateSlug(slugArg);
    if (flags.confirm !== slug) throw new Error(`Type --confirm ${slug} to permanently delete this household.`);
    const removed = removeTenant({ dataDir, slug, actor: 'cli' });
    console.log(`Removed ${removed.slug}.`);
    return;
  }
  throw new Error(`Unknown command: ${command}. Run with --help for usage.`);
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
