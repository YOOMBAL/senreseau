import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SerialBloomFilter } from '../src/domain/bloomFilter';
import { OBJECT_TYPES } from '../src/domain/constants';
import {
  averageCoordinates,
  buildEntityIndexes,
  generateGlobalId,
  haversineMeters,
  snapPointToEntities,
  splitPolylineAtPoint,
} from '../src/domain/engineering';
import { buildNormalizedCsvH2MC } from '../src/domain/exports';
import { formatGnggaSentence, parseNmeaSentence, verifyNmeaChecksum } from '../src/domain/nmea';
import { evaluateQualityReport } from '../src/domain/qualityRules';
import { createSeedWorkspace } from '../src/domain/seed';
import { DEFAULT_SMART_FORMS, evaluateArcadeCondition, mergeArcGisLayerDomains } from '../src/domain/smartForms';
import type { NetworkEntity } from '../src/domain/types';
import { buildGnssMetadata } from '../src/native/androidBridge';

// @ts-expect-error ESM server module tested directly
import { createApiServer } from '../server/index.mjs';

describe('LOT C — GNSS NMEA-0183, Topologie (Snapping/Scission/Moyennage) & Smart Forms Arcade', () => {
  it('parse et valide les trames NMEA-0183 $GNGGA / $GNRMC / $GNGSA avec checksum XOR', () => {
    const sentence = formatGnggaSentence(14.6842, -17.4508, 0.85, 16, 24.5);
    expect(verifyNmeaChecksum(sentence).valid).toBe(true);
    const fix = parseNmeaSentence(sentence)!;
    expect(fix.sentenceType).toBe('GGA');
    expect(fix.talker).toBe('GN');
    expect(fix.validChecksum).toBe(true);
    expect(Math.abs(fix.lat! - 14.6842)).toBeLessThan(0.0001);
    expect(Math.abs(fix.lon! - -17.4508)).toBeLessThan(0.0001);
    expect(fix.satellites).toBe(16);
    expect(fix.dualBandLikely).toBe(true);
    expect(fix.estimatedPrecisionM!).toBeLessThan(3);

    // Checksum corrompu
    const tampered = `${sentence.slice(0, -2)}00`;
    expect(verifyNmeaChecksum(tampered).valid).toBe(false);

    // Contrôle anti-saisie à distance
    const meta = buildGnssMetadata({
      clickedLat: 14.6890,
      clickedLon: -17.4508,
      fallbackPrecisionM: 2,
      liveGps: { lat: 14.6842, lon: -17.4508, precisionM: 1.8, source: 'NMEA_INTERNE', timestampIso: new Date().toISOString() },
    });
    expect(meta.offsetFromGpsM!).toBeGreaterThan(400);
  });

  it('effectue l’accrochage topologique (snapping), la scission de tronçon et le moyennage GPS', () => {
    const ws = createSeedWorkspace();
    const target = ws.entities.find((e) => e.id === 'SUP-DKR-101')!;
    const snapped = snapPointToEntities(target.lat + 0.00003, target.lon + 0.00002, ws.entities, 15);
    expect(snapped.snappedTo?.id).toBe('SUP-DKR-101');
    expect(snapped.lat).toBe(target.lat);

    const line: [number, number][] = [[14.6835, -17.4512], [14.6845, -17.4512]];
    const split = splitPolylineAtPoint(line, 14.6840, -17.4512, 20)!;
    expect(split).not.toBeNull();
    expect(split.first).toHaveLength(2);
    expect(split.second).toHaveLength(2);
    const totalBefore = haversineMeters(line[0][0], line[0][1], line[1][0], line[1][1]);
    const totalAfter =
      haversineMeters(split.first[0][0], split.first[0][1], split.first[1][0], split.first[1][1]) +
      haversineMeters(split.second[0][0], split.second[0][1], split.second[1][0], split.second[1][1]);
    expect(Math.abs(totalBefore - totalAfter)).toBeLessThan(0.5);

    const avg = averageCoordinates([
      { lat: 14.6840, lon: -17.4510, precisionM: 1.0 },
      { lat: 14.6844, lon: -17.4514, precisionM: 4.0 },
    ])!;
    // Pondéré par 1/sigma^2 : beaucoup plus proche du point précis 1 m
    expect(avg.lat).toBeLessThan(14.6841);
    expect(avg.precisionM).toBeLessThan(1.0);
  });

  it('couvre les 12 Smart Forms, évalue les conditions Arcade et fusionne les domaines ArcGIS', () => {
    for (const t of OBJECT_TYPES) {
      expect(DEFAULT_SMART_FORMS[t.key]).toBeDefined();
      expect(DEFAULT_SMART_FORMS[t.key].fields.length).toBeGreaterThanOrEqual(3);
    }
    expect(evaluateArcadeCondition("modePose == 'souterrain'", { modePose: 'souterrain' })).toBe(true);
    expect(evaluateArcadeCondition("modePose == 'souterrain'", { modePose: 'aérien' })).toBe(false);
    expect(evaluateArcadeCondition("$feature.puissanceKw >= 50 && modePose != 'aérien'", { puissanceKw: 100, modePose: 'souterrain' })).toBe(true);

    const merged = mergeArcGisLayerDomains(DEFAULT_SMART_FORMS.POSTE_HTA_BT, {
      fields: [{ name: 'typePoste', alias: 'Type Officiel SIG', nullable: false, domain: { type: 'codedValue', codedValues: [{ name: 'En loge', code: 'LOGE' }] } }],
    });
    const f = merged.fields.find((x) => x.name === 'typePoste')!;
    expect(f.label).toBe('Type Officiel SIG');
    expect(f.options).toEqual([{ value: 'LOGE', label: 'En loge' }]);
  });
});

describe('LOT C — Tests de charge (10 000 entités, filtre de Bloom 2,3 M, 148 tablettes) & zéro donnée financière', () => {
  it('indexe, évalue N1 et exporte CSV H2MC sur 10 000 entités en < 2 secondes (complexité O(n))', () => {
    const now = new Date().toISOString();
    const entities: NetworkEntity[] = [];
    const basePoste: NetworkEntity = {
      id: 'PST-LOAD-1', globalId: generateGlobalId(), code: 'PST-LOAD-1', type: 'POSTE_HTA_BT',
      label: 'Poste Charge', delegation: 'Dakar', sd: 'SD Dakar Centre', parentId: null,
      attachmentStatus: 'CONFIRME', lat: 14.68, lon: -17.45, precisionGps: 1.5, photoId: null,
      createdAt: now, createdBy: 'bench', updatedAt: now, updatedBy: 'bench', reviewStatus: 'VALIDE', version: 1, attrs: {},
    };
    const baseDep: NetworkEntity = {
      ...basePoste, id: 'DEP-LOAD-1', globalId: generateGlobalId(), code: 'DEP-LOAD-1', type: 'DEPART_BT',
      parentId: 'PST-LOAD-1', attrs: { statut: 'Relevé terminé', numeroEtiquette: 'ETQ-1', methodeIdentification: 'LCI' },
    };
    entities.push(basePoste, baseDep);
    for (let i = 0; i < 10000; i += 1) {
      entities.push({
        id: `CPT-L-${i}`, globalId: `{00000000-0000-4000-8000-${String(i).padStart(12, '0')}}`,
        code: `CPT-L-${i}`, type: 'COMPTEUR', label: `Cpt ${i}`, delegation: 'Dakar',
        parentId: 'DEP-LOAD-1', attachmentStatus: 'CONFIRME',
        lat: 14.68 + (i % 100) * 0.00001, lon: -17.45 + Math.floor(i / 100) * 0.00001,
        precisionGps: 2.0, photoId: null, createdAt: now, createdBy: 'bench', updatedAt: now, updatedBy: 'bench',
        reviewStatus: 'VALIDE', version: 1,
        attrs: { numeroSerie: `041${String(10000000 + i)}`, phase: i % 3 === 0 ? 'L1' : i % 3 === 1 ? 'L2' : 'L3' },
      });
    }

    const t0 = performance.now();
    const indexes = buildEntityIndexes(entities);
    const rep = evaluateQualityReport({ delegation: 'Dakar', posteId: 'PST-LOAD-1', entities, photos: {}, indexes });
    const csv = buildNormalizedCsvH2MC(entities, {});
    const elapsed = performance.now() - t0;

    expect(rep.totalEntities).toBe(10002);
    expect(csv.split('\n').length).toBe(10001);
    expect(elapsed).toBeLessThan(2000);
  });

  it('dimensionne le filtre de Bloom pour 2 300 000 compteurs (~2,75 Mo) et garde < 2 % de faux positifs', () => {
    const bf23 = SerialBloomFilter.createOptimal(2_300_000, 0.01);
    expect(bf23.bytes.byteLength).toBeLessThan(3_000_000); // < 3 Mo téléchargeable en 4G !

    const bf = SerialBloomFilter.createOptimal(20_000, 0.01);
    for (let i = 0; i < 20_000; i += 1) bf.add(`041${String(10000000 + i)}`);
    for (let i = 0; i < 1000; i += 1) expect(bf.mightContain(`041${String(10000000 + i)}`)).toBe(true);

    let fp = 0;
    for (let i = 0; i < 5000; i += 1) {
      if (bf.mightContain(`999${String(10000000 + i)}`)) fp += 1;
    }
    expect(fp / 5000).toBeLessThan(0.02);

    const rt = SerialBloomFilter.deserialize(bf.serialize());
    expect(rt.mightContain('04110000123')).toBe(true);
  });

  it('simule 148 tablettes synchronisant en concurrence sur le backend API', async () => {
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = 'LoadPassword2026!';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-load-'));
    const api = createApiServer({ dataDir: tmpDir, dbPath: path.join(tmpDir, 'load.sqlite'), photosDir: path.join(tmpDir, 'photos') });
    await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', () => r()));
    const { port } = api.server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'agent.dakar', password: 'LoadPassword2026!' }),
      });
      const { token } = (await loginRes.json()) as { token: string };
      await fetch(`${base}/api/auth/charter`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const now = new Date().toISOString();

      const tasks = Array.from({ length: 148 }, (_, i) =>
        fetch(`${base}/api/sync/push`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId: `TAB-${String(i + 1).padStart(3, '0')}`,
            entities: [{
              id: `CPT-T-${i}`, globalId: generateGlobalId(), code: `CPT-T-${i}`, type: 'COMPTEUR',
              label: `Compteur Tab ${i}`, delegation: 'Dakar', parentId: null,
              lat: 14.68 + i * 0.0001, lon: -17.45, precisionGps: 2.0,
              createdAt: now, createdBy: 'agent.dakar', updatedAt: now, updatedBy: 'agent.dakar',
              attrs: { numeroSerie: `072${String(20000000 + i)}`, phase: 'L1' },
            }],
          }),
        }).then((r) => r.status)
      );
      const statuses = await Promise.all(tasks);
      expect(statuses.every((s) => s === 200)).toBe(true);
      const health = await (await fetch(`${base}/api/health`)).json();
      expect(health.entities).toBe(148);
    } finally {
      await api.closeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('garantit zéro donnée financière dans tout src/ et server/', () => {
    const forbidden = /\b(fcfa|xof|prix\s*unitaire|marge|salaire|budget|chiffrage|facturation|tarif)\b/i;
    const scanDir = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scanDir(full);
        else if (/\.(ts|tsx|mjs|js|css|html)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          const match = content.match(forbidden);
          expect(match, `Terme financier interdit "${match?.[0]}" dans ${full}`).toBeNull();
        }
      }
    };
    scanDir(path.resolve('src'));
    scanDir(path.resolve('server'));
  });
});
