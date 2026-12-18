#!/usr/bin/env node
/**
 * Script CLI de provisionnement d'un compte nominatif (utile lorsque RGCS_ALLOW_DEMO_USERS=false).
 * Exemple :
 *   RGCS_USER_PASSWORD='...' node scripts/provision-user.mjs \
 *     --username admin.senelec --name "Admin SIG Senelec" --role ADMIN_SIG --delegation ALL
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VALID_AUTH_ROLES } from '../server/auth.mjs';
import { RgcsDatabase } from '../server/db.mjs';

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
const equipeCode = getArg('--equipe', '') || null;
const dbPath = getArg('--db', path.join(__dirname, '..', 'server', 'data', 'rgcs.sqlite'));
const password = process.env.RGCS_USER_PASSWORD || '';

if (!username || !password) {
  console.error('Usage : RGCS_USER_PASSWORD=... node scripts/provision-user.mjs --username <id> [--name "..."] [--role ...] [--delegation ...] [--equipe ...] [--db ...]');
  process.exit(1);
}
if (!VALID_AUTH_ROLES.includes(role)) {
  console.error(`Rôle invalide : ${role}. Autorisés : ${VALID_AUTH_ROLES.join(', ')}`);
  process.exit(1);
}

process.env.RGCS_ALLOW_DEMO_USERS = 'false';
const db = new RgcsDatabase(dbPath);
try {
  const created = db.createUser({ username, fullName, role, delegation, equipeCode, password });
  console.log(`Compte créé : ${created.username} (${created.role}, délégation ${created.delegation})`);
} finally {
  db.db.close();
}
