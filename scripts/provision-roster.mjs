#!/usr/bin/env node
/**
 * Provisionnement déclaratif, idempotent et extensible des comptes nominatifs RGCS Lot 2.
 * Compatible SQLite local (server/data/rgcs.sqlite) et PostgreSQL/PostGIS (DATABASE_URL).
 *
 * Exemples :
 *   1. Provisionner le référentiel officiel §7.2 (338 comptes = 302 actifs + 36 renfort M10-M12) :
 *      node scripts/provision-roster.mjs
 *
 *   2. Exporter le catalogue complet SANS mot de passe (pour édition RH/Excel) :
 *      node scripts/provision-roster.mjs --export-catalog config/accounts-catalog.csv --dry-run
 *
 *   3. Importer les noms réels / ajouts depuis un CSV (sans réinitialiser les mots de passe existants) :
 *      node scripts/provision-roster.mjs --csv rh-agents.csv --update-meta
 *
 *   4. Ajouter 3 nouvelles équipes Départ sur Dakar en numérotation continue :
 *      node scripts/provision-roster.mjs --add-team --type DEPART --delegation Dakar --count 3 --wave M11-EXT --active
 *
 *   5. Activer la vague de renfort M10–M12 (36 comptes) :
 *      node scripts/provision-roster.mjs --activate-wave M10-M12-RENFORT
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findPhoneInObject } from '../server/auth.mjs';
import { createDatabase } from '../server/pgDb.mjs';
import { validateUserAssignment } from '../server/roles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_ROSTER = path.join(REPO_ROOT, 'config', 'accounts-roster.json');
const DEFAULT_DB = path.join(REPO_ROOT, 'server', 'data', 'rgcs.sqlite');
const DEFAULT_CREDS = path.join(REPO_ROOT, 'server', 'data', 'initial-credentials.csv');

const PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_';

export function generateStrongPassword(length = 16) {
  const bytes = crypto.randomBytes(length * 2);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < length; i += 1) {
    const idx = bytes[i] % PW_ALPHABET.length;
    out += PW_ALPHABET[idx];
  }
  return out;
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function parseCsvLine(line, sep = ',') {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function parseCsvAccounts(csvText) {
  const lines = String(csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const headers = parseCsvLine(lines[0], sep).map((h) => h.trim());
  const idx = (name) => headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const get = (cols, ...names) => {
    for (const n of names) {
      const i = idx(n);
      if (i >= 0 && cols[i] !== undefined) return cols[i].trim();
    }
    return '';
  };
  const parseList = (s) => (s ? s.split(/[|,]/).map((x) => x.trim()).filter(Boolean) : []);
  const rows = [];
  for (let r = 1; r < lines.length; r += 1) {
    const cols = parseCsvLine(lines[r], sep);
    const username = get(cols, 'username', 'identifiant', 'login');
    if (!username) continue;
    const revRaw = get(cols, 'revoked', 'desactive', 'statut').toLowerCase();
    const revoked = revRaw === 'true' || revRaw === '1' || revRaw === 'oui' || revRaw === 'reserve' || revRaw === 'revoque';
    rows.push({
      username,
      fullName: get(cols, 'fullName', 'full_name', 'nom', 'nom_complet') || username,
      role: get(cols, 'role'),
      delegation: get(cols, 'delegation'),
      sd: get(cols, 'sd', 'secteur') || null,
      equipeCode: get(cols, 'equipeCode', 'equipe_code', 'equipe') || null,
      organization: get(cols, 'organization', 'organisation') || 'PROQUELEC',
      jobTitle: get(cols, 'jobTitle', 'job_title', 'fonction') || null,
      wave: get(cols, 'wave', 'vague') || 'IMPORT-CSV',
      revoked,
      extraPermissions: parseList(get(cols, 'extraPermissions', 'extra_permissions')),
      deniedPermissions: parseList(get(cols, 'deniedPermissions', 'denied_permissions')),
    });
  }
  return rows;
}

export function expandRoster(roster) {
  const accounts = [];
  const aliases = roster.delegationAliases || {};
  const sdsByDel = roster.sdsByDelegation || {};

  for (const a of roster.namedAccounts || []) {
    accounts.push({
      username: String(a.username).trim(),
      fullName: String(a.fullName || a.username).trim(),
      role: a.role,
      delegation: a.delegation,
      sd: a.sd || null,
      equipeCode: a.equipeCode || null,
      organization: a.organization || 'PROQUELEC',
      jobTitle: a.jobTitle || null,
      wave: a.wave || 'M5-M9-BASE',
      revoked: Boolean(a.revoked),
      extraPermissions: Array.isArray(a.extraPermissions) ? a.extraPermissions : [],
      deniedPermissions: Array.isArray(a.deniedPermissions) ? a.deniedPermissions : [],
    });
  }

  for (const gen of roster.teamGenerators || []) {
    const kind = String(gen.kind || 'DEPART').toUpperCase();
    const prefix = kind === 'POSTE' ? 'pst' : 'dep';
    const eqPrefix = kind === 'POSTE' ? 'EQ-PST' : 'EQ-DEP';
    const kindLabel = kind === 'POSTE' ? 'Poste' : 'Départ';
    const members = Array.isArray(gen.members) && gen.members.length
      ? gen.members
      : [{ suffix: 'a', jobTitle: `Chef d'équipe ${kindLabel}` }, { suffix: 'b', jobTitle: `Opérateur ${kindLabel}` }];

    for (const [delegation, spec] of Object.entries(gen.teamsByDelegation || {})) {
      const alias = aliases[delegation] || { slug: delegation.toLowerCase(), code: delegation.toUpperCase(), label: delegation };
      const sds = Array.isArray(sdsByDel[delegation]) && sdsByDel[delegation].length ? sdsByDel[delegation] : [null];
      const start = Number(spec.start || 1);
      const count = Number(spec.count || 0);
      for (let i = 0; i < count; i += 1) {
        const eqNum = start + i;
        const eqPad = String(eqNum).padStart(3, '0');
        const sd = spec.sd ?? sds[(eqNum - 1) % sds.length];
        const equipeCode = `${eqPrefix}-${alias.code}-${eqPad}`;
        for (const m of members) {
          const suf = String(m.suffix).toLowerCase();
          const username = `${prefix}.${alias.slug}.${eqPad}.${suf}`;
          const fullName = `Agent ${kindLabel} ${alias.code} Éq.${eqPad} (${suf.toUpperCase()})${sd ? ` — ${sd}` : ''}`;
          accounts.push({
            username,
            fullName,
            role: gen.role,
            delegation,
            sd,
            equipeCode,
            organization: gen.organization || 'PROQUELEC',
            jobTitle: m.jobTitle || null,
            wave: gen.wave || 'M5-M9-BASE',
            revoked: Boolean(gen.revoked),
            extraPermissions: Array.isArray(gen.extraPermissions) ? gen.extraPermissions : [],
            deniedPermissions: Array.isArray(gen.deniedPermissions) ? gen.deniedPermissions : [],
          });
        }
      }
    }
  }
  return accounts;
}

export function buildCatalogCsv(accounts) {
  const header = ['username', 'fullName', 'role', 'delegation', 'sd', 'equipeCode', 'organization', 'jobTitle', 'wave', 'revoked', 'extraPermissions', 'deniedPermissions'];
  const lines = [header.join(',')];
  const sorted = [...accounts].sort((a, b) =>
    String(a.wave || '').localeCompare(String(b.wave || '')) ||
    String(a.role).localeCompare(String(b.role)) ||
    String(a.delegation).localeCompare(String(b.delegation)) ||
    String(a.username).localeCompare(String(b.username))
  );
  for (const a of sorted) {
    lines.push([
      a.username,
      a.fullName,
      a.role,
      a.delegation,
      a.sd || '',
      a.equipeCode || '',
      a.organization || '',
      a.jobTitle || '',
      a.wave || '',
      a.revoked ? 'true' : 'false',
      (a.extraPermissions || []).join('|'),
      (a.deniedPermissions || []).join('|'),
    ].map(csvEscape).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function isSafeCredentialsPath(targetPath) {
  const resolved = path.resolve(targetPath);
  const safeRoots = [path.resolve(REPO_ROOT, 'server', 'data'), '/tmp'];
  return safeRoots.some((r) => resolved === r || resolved.startsWith(`${r}${path.sep}`));
}

export async function provisionAccounts(db, accounts, opts = {}) {
  const { updateMeta = false, dryRun = false, actor = 'cli:provision-roster' } = opts;
  const created = [];
  const updated = [];
  const skipped = [];
  const errors = [];
  const credentials = [];

  for (const acc of accounts) {
    const check = validateUserAssignment({
      role: acc.role,
      delegation: acc.delegation,
      extraPermissions: acc.extraPermissions,
      deniedPermissions: acc.deniedPermissions,
    });
    if (!check.ok) {
      errors.push({ username: acc.username, error: check.error });
      continue;
    }
    const phone = findPhoneInObject({ fullName: acc.fullName, jobTitle: acc.jobTitle, equipeCode: acc.equipeCode });
    if (phone) {
      errors.push({ username: acc.username, error: `Numéro de téléphone interdit (${phone}).` });
      continue;
    }

    const existing = await db.getUser(acc.username);
    if (!existing) {
      const password = generateStrongPassword(16);
      if (!dryRun) {
        await db.createUser({
          ...acc,
          password,
          mustChangePassword: true,
        });
      }
      created.push(acc.username);
      credentials.push({ ...acc, initialPassword: password });
    } else if (updateMeta) {
      if (!dryRun) {
        await db.updateUser(acc.username, {
          fullName: acc.fullName,
          role: acc.role,
          delegation: acc.delegation,
          sd: acc.sd,
          equipeCode: acc.equipeCode,
          organization: acc.organization,
          jobTitle: acc.jobTitle,
          wave: acc.wave,
          extraPermissions: acc.extraPermissions,
          deniedPermissions: acc.deniedPermissions,
        });
      }
      updated.push(acc.username);
    } else {
      skipped.push(acc.username);
    }
  }

  if (!dryRun && (created.length > 0 || updated.length > 0) && db.appendAudit) {
    await db.appendAudit({
      actor,
      role: 'ADMIN_SIG',
      action: 'ROSTER_PROVISIONED',
      targetType: 'USERS',
      targetId: `${created.length}c/${updated.length}u`,
      summary: `Provisionnement référentiel : ${created.length} créé(s), ${updated.length} mis à jour, ${skipped.length} inchangé(s).`,
    });
  }

  return { created, updated, skipped, errors, credentials };
}

function summarize(accounts) {
  const byRole = {};
  const byWave = {};
  const byDelegation = {};
  let active = 0;
  let standby = 0;
  for (const a of accounts) {
    byRole[a.role] = (byRole[a.role] || 0) + 1;
    byWave[a.wave || 'NONE'] = (byWave[a.wave || 'NONE'] || 0) + 1;
    byDelegation[a.delegation] = (byDelegation[a.delegation] || 0) + 1;
    if (a.revoked) standby += 1;
    else active += 1;
  }
  return { total: accounts.length, active, standby, byRole, byWave, byDelegation };
}

async function main() {
  const args = process.argv.slice(2);
  const hasFlag = (f) => args.includes(f);
  const getArg = (f, fb = '') => {
    const i = args.indexOf(f);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : fb;
  };

  if (hasFlag('--help') || hasFlag('-h')) {
    console.log([
      'Usage : node scripts/provision-roster.mjs [options]',
      '  --roster <path>           Fichier JSON déclaratif (défaut: config/accounts-roster.json)',
      '  --csv <path>              Importer des comptes/noms réels depuis un CSV (sans mot de passe)',
      '  --add-team                Ajouter de nouvelles équipes en numérotation continue :',
      '      --type POSTE|DEPART   Type d’équipe',
      '      --delegation <DEL>    Dakar|DRCO|DRCE|DRN|DRS',
      '      --count <N>           Nombre d’équipes (2 agents/équipe)',
      '      --wave <CODE>         Code vague (ex: M11-EXT)',
      '      --sd <NOM>            Secteur de distribution (optionnel)',
      '      --active              Activer immédiatement (sinon réserve revoked=true)',
      '  --activate-wave <CODE>    Activer tous les comptes d’une vague (ex: M10-M12-RENFORT)',
      '  --deactivate-wave <CODE>  Désactiver tous les comptes d’une vague',
      '  --purge-demo              Révoquer les comptes de démonstration (wave=DEMO)',
      '  --update-meta             Mettre à jour les métadonnées des comptes existants (sans toucher aux MDP)',
      '  --credentials-out <path>  Fichier CSV des mots de passe initiaux (défaut: server/data/initial-credentials.csv, chmod 600)',
      '  --export-catalog <path>   Exporter le catalogue complet SANS mot de passe (CSV)',
      '  --db <path>               Chemin SQLite (défaut: server/data/rgcs.sqlite ; ignoré si DATABASE_URL défini sans --db)',
      '  --dry-run                 Simuler sans écrire en base ni sur disque (hors --export-catalog)',
    ].join('\n'));
    return;
  }

  const dryRun = hasFlag('--dry-run');
  const updateMeta = hasFlag('--update-meta');
  const rosterPath = getArg('--roster', DEFAULT_ROSTER);
  const csvPath = getArg('--csv', '');
  const credsOut = getArg('--credentials-out', DEFAULT_CREDS);
  const catalogOut = getArg('--export-catalog', '');
  const explicitDb = args.includes('--db') ? getArg('--db') : '';

  if (!dryRun && !hasFlag('--activate-wave') && !hasFlag('--deactivate-wave') && !hasFlag('--purge-demo')) {
    if (!isSafeCredentialsPath(credsOut) && !hasFlag('--allow-external-credentials')) {
      console.error(`Refus d'écrire les mots de passe dans ${credsOut} (doit être sous server/data/ ou /tmp/ pour éviter tout commit Git).`);
      process.exit(2);
    }
  }

  const roster = JSON.parse(fs.readFileSync(rosterPath, 'utf8'));
  let accounts = [];

  process.env.RGCS_ALLOW_DEMO_USERS = 'false';
  const db = await createDatabase(explicitDb ? { dbPath: explicitDb, usePostgres: false } : {});

  try {
    if (hasFlag('--activate-wave')) {
      const wave = getArg('--activate-wave');
      const n = dryRun ? 0 : await db.setWaveRevoked(wave, false);
      if (!dryRun && db.appendAudit) {
        await db.appendAudit({ actor: 'cli:provision-roster', role: 'ADMIN_SIG', action: 'WAVE_ACTIVATED', targetType: 'WAVE', targetId: wave, summary: `Activation vague ${wave} (${n} comptes).` });
      }
      console.log(`Vague ${wave} activée : ${n} compte(s) mis à jour${dryRun ? ' (dry-run)' : ''}.`);
      return;
    }

    if (hasFlag('--deactivate-wave')) {
      const wave = getArg('--deactivate-wave');
      const n = dryRun ? 0 : await db.setWaveRevoked(wave, true);
      if (!dryRun && db.appendAudit) {
        await db.appendAudit({ actor: 'cli:provision-roster', role: 'ADMIN_SIG', action: 'WAVE_REVOKED', targetType: 'WAVE', targetId: wave, summary: `Désactivation vague ${wave} (${n} comptes).` });
      }
      console.log(`Vague ${wave} désactivée : ${n} compte(s) mis à jour${dryRun ? ' (dry-run)' : ''}.`);
      return;
    }

    if (hasFlag('--purge-demo')) {
      const n = dryRun ? 0 : await db.setWaveRevoked('DEMO', true);
      console.log(`Comptes DEMO révoqués : ${n}${dryRun ? ' (dry-run)' : ''}.`);
      return;
    }

    if (hasFlag('--add-team')) {
      const kind = getArg('--type', 'DEPART').toUpperCase();
      const delegation = getArg('--delegation', 'Dakar');
      const count = Math.max(1, Number(getArg('--count', '1')));
      const wave = getArg('--wave', 'EXT');
      const active = hasFlag('--active');
      const forcedSd = getArg('--sd', '') || undefined;
      const alias = roster.delegationAliases?.[delegation];
      if (!alias) throw new Error(`Délégation inconnue : ${delegation}`);
      const prefix = kind === 'POSTE' ? 'pst' : 'dep';
      const existingUsers = await db.listUsers();
      const re = new RegExp(`^${prefix}\\.${alias.slug}\\.(\\d{3})\\.`);
      let maxEq = 0;
      for (const u of existingUsers) {
        const m = u.username.match(re);
        if (m) maxEq = Math.max(maxEq, Number(m[1]));
      }
      accounts = expandRoster({
        delegationAliases: roster.delegationAliases,
        sdsByDelegation: roster.sdsByDelegation,
        namedAccounts: [],
        teamGenerators: [{
          kind,
          role: kind === 'POSTE' ? 'AGENT_POSTE' : 'AGENT_DEPART',
          organization: 'PROQUELEC',
          wave,
          revoked: !active,
          teamsByDelegation: { [delegation]: { start: maxEq + 1, count, sd: forcedSd } },
        }],
      });
    } else if (csvPath) {
      accounts = parseCsvAccounts(fs.readFileSync(csvPath, 'utf8'));
    } else {
      accounts = expandRoster(roster);
    }

    if (catalogOut) {
      fs.mkdirSync(path.dirname(path.resolve(catalogOut)), { recursive: true });
      fs.writeFileSync(catalogOut, buildCatalogCsv(accounts), 'utf8');
      console.log(`Catalogue sans mot de passe exporté : ${catalogOut} (${accounts.length} comptes).`);
    }

    const res = await provisionAccounts(db, accounts, { updateMeta, dryRun });
    const stats = summarize(accounts);

    if (!dryRun && res.credentials.length > 0) {
      fs.mkdirSync(path.dirname(path.resolve(credsOut)), { recursive: true });
      const exists = fs.existsSync(credsOut);
      const header = 'username,initial_password,role,delegation,sd,equipe_code,wave,status,must_change_password,full_name\n';
      const body = res.credentials.map((c) => [
        c.username,
        c.initialPassword,
        c.role,
        c.delegation,
        c.sd || '',
        c.equipeCode || '',
        c.wave || '',
        c.revoked ? 'STANDBY_REVOKED' : 'ACTIVE',
        'true',
        c.fullName,
      ].map(csvEscape).join(',')).join('\n') + '\n';
      if (!exists) fs.writeFileSync(credsOut, header + body, { encoding: 'utf8', mode: 0o600 });
      else fs.appendFileSync(credsOut, body, { encoding: 'utf8' });
      try { fs.chmodSync(credsOut, 0o600); } catch { /* ignore */ }
      console.log(`Mots de passe initiaux écrits (chmod 600, ignoré par Git) : ${credsOut} (+${res.credentials.length} ligne(s)).`);
    }

    console.log(JSON.stringify({
      engine: db.engine || 'sqlite',
      dryRun,
      stats,
      created: res.created.length,
      updated: res.updated.length,
      skipped: res.skipped.length,
      errors: res.errors,
    }, null, 2));

    if (res.errors.length > 0) process.exitCode = 1;
  } finally {
    if (typeof db.close === 'function') await db.close();
    else if (db.db?.close) db.db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[provision-roster] Erreur :', err.message);
    process.exit(1);
  });
}
