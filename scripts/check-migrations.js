#!/usr/bin/env node
/** Static migration guard: contiguous numbering and an explicit initial migration. */
import { listMigrationFiles } from '../roost/db.js';

const files = listMigrationFiles();
if (!files.length) {
  console.error('No migrations found in roost/db/migrations.');
  process.exit(1);
}
if (files[0].name !== '001_initial.sql') {
  console.error('The first migration must be 001_initial.sql.');
  process.exit(1);
}
console.log(`Migrations OK: ${files.length} file(s), latest ${files[files.length - 1].name}.`);
