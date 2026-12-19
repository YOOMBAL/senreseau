#!/usr/bin/env node
/**
 * Script CLI de provisionnement d'un compte nominatif (utile lorsque RGCS_ALLOW_DEMO_USERS=false).
 * Exemple :
 *   RGCS_USER_PASSWORD='...' node scripts/provision-user.mjs \
 *     --username admin.senelec --name "Admin SIG Senelec" --role ADMIN_SIG --delegation ALL
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from '../server/pgDb.mjs';
import { validateUserAssignment } from '../server/roles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getArg = (flag, fallback = '') => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const username = getArg('--username');
const fullName = getArg('--name', username);
const role = getArg('--role', 'AGENT_DEPART');
const delegation = getArg('--delegation', 'Dakar');
const sd = getArg('--sd', '') || null;
const equipeCode = getArg('--equipe', '') || null;
const organization = getArg('--org', '') || null;
const wave = getArg('--wave', 'MANUAL') || null;
const dbPath = getArg('--db', path.join(__dirname, '..', 'server', 'data', 'rgcs.sqlite'));
const explicitDb = args.includes('--db');
const password = process.env.RGCS_USER_PASSWORD || '';

if (!username || !password) {
  console.error('Usage : RGCS_USER_PASSWORD=... node scripts/provision-user.mjs --username <id> [--name "..."] [--role ...] [--delegation ...] [--sd ...] [--equipe ...] [--org ...] [--wave ...] [--db ...]');
  process.exit(1);
}
const check = validateUserAssignment({ role, delegation });
if (!check.ok) {
  console.error(check.error);
  process.exit(1);
}

process.env.RGCS_ALLOW_DEMO_USERS = 'false';
const db = await createDatabase(explicitDb ? { dbPath, usePostgres: false } : {});
try {
  const created = await db.createUser({ username, fullName, role, delegation, sd, equipeCode, organization, wave, mustChangePassword: true, password });
  console.log(`Compte créé : ${created.username} (${created.role}, délégation ${created.delegation}, vague ${created.wave})`);
} finally {
  if (typeof db.close === 'function') await db.close();
  else if (db.db?.close) db.db.close();
}
