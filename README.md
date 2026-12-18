# RGCS Field Collector — Senelec (Lot 2)

Application terrain hors-ligne de cartographie du réseau BT Senelec (**9 789 postes HTA/BT**, **34 000 départs BT**, **~2 300 000 clients**), conçue comme **alternative industrielle à ArcGIS Field Maps** et **pleinement compatible avec Esri ArcGIS & OGC**.

> **Confidentialité & périmètre (§6.4 CDP Sénégal) :** aucune donnée financière dans le code/UI/exports, interdiction stricte de collecte des numéros de téléphone clients (client + serveur), mode constat strict sur les anomalies et interdiction de manœuvrer les ouvrages (appel du point focal réseau Senelec).

## Architecture (Lots A, B & C)

| Lot | Fonctionnalités implémentées |
|---|---|
| **Lot A — Conformité Lot 2** | Chiffres officiels §7.2 (Dakar 2 210 / DRCO 2 830 / DRCE 2 402 / DRN 1 407 / DRS 940), planning **M1–M13**, cible **A01 = 13 %/mois**, **A02–A07** (`A03 = objets/agent/jour`), validation **N1 par Poste HTA/BT** (*un poste à la fois*), revue quotidienne N1 (rejet photo), **cycle N2/N3** (3 issues, échantillon **10 % pilote / 5 % croisière**, **contrôle 100 % au 2e rejet N3**), **ouverture glissante Lot 1 (ANSD)**, 12 objets complets (`En loge`, `Regard BT`, `Boîte de jonction`, compteur `BT/HTA`, `Groupe générateur`, statut `« à confirmer »`), HSE complet (8 EPI + chaîne d'escalade 5 niveaux), **Q01–Q08 JSON paramétrables**, découpage **SD**, registre risques, suppression en cascade, **5 rapports Annexe C.2** (`.md` / `.html`). |
| **Lot B — Backend & ArcGIS REST** | Frontend modulaire **TypeScript**, stockage **IndexedDB v2 normalisé** (`entities`, `photo_blobs` binaires compressés JPEG, `audit_logs`, `sync_queue`, `tiles`), **chiffrement AES-GCM 256** (Web Crypto), purge post-synchro, backend **Node 22 ESM** (`server/`, SQLite 3.51 embarqué + schéma **PostGIS** `infra/postgis/schema.sql`), **JWT + RBAC** (5 rôles, agents terrain bloqués sur exports), signature charte **CDP**, **journal d'audit chaîné SHA-256**, **MDM remote wipe**, **OGC API Features**, **connecteur ArcGIS REST réel** (OAuth 2.0 PKCE, `/query` paginé, `/applyEdits`, `/addAttachment`, `GlobalID`, `gdbVersion`, `createReplica`, serveur Esri mock local inclus), projection **`EPSG:4326` ↔ `EPSG:32628` (UTM 28N)**, exports **GeoJSON RFC 7946**, **Shapefile `.zip`**, **GeoPackage 1.3 `.gpkg`**, **FileGDB `.gdb`** (script GDAL), **CSV H2MC / Lot 1**, **Manifeste photos**. |
| **Lot C — Android 10" & Scalabilité** | Carte **MapLibre GL JS** (WebGL, clustering WebGL, protocole **PMTiles**, repli automatique **Leaflet 2D** sans WebGL), **tuiles hors-ligne MBTiles/PMTiles**, **accrochage topologique (snapping)**, **scission de tronçon**, **tracé GPS continu (streaming)**, **Smart Forms dynamiques** (évaluateur Arcade sécurisé + fusion domaines ArcGIS), **scanner code-barres/QR caméra** (`BarcodeDetector` → `@zxing/browser` → manuel), **parseur NMEA-0183** (checksum XOR, GNSS L1/L5), **filtre de Bloom** inter-équipes (< 3 Mo pour 2,3 M compteurs), **PWA** (`manifest.webmanifest` + `sw.js`), **Capacitor 6** (`capacitor.config.ts` + plugins Kotlin `android-native/NmeaGnssPlugin.kt`, `MdmPolicyPlugin.kt`, `app_restrictions.xml`), pipeline CI GitHub Actions (`.github/workflows/ci.yml`), tests de charge (10 000 entités & 148 tablettes). |

## Démarrage rapide

```bash
npm install
npm run server   # API backend sur http://0.0.0.0:8787
npm run dev      # Frontend Vite sur http://0.0.0.0:5173 (proxy /api -> 8787)
```

Comptes de démonstration locaux (désactivables via `RGCS_ALLOW_DEMO_USERS=false`, mot de passe configurable via `RGCS_DEMO_PASSWORD`) : `agent.dakar`, `agent.poste.dkr`, `sup.n1`, `controleur.senelec`, `admin.sig`.

## Vérification & tests

```bash
npm run check    # typecheck (tsc) + vitest (Lots A, B, C) + vite build
```

## Déploiement production (PostGIS + MinIO + Martin + GDAL)

```bash
cp .env.example .env   # Renseigner RGCS_JWT_SECRET et mots de passe
docker compose up -d
```

## Packaging Android 10" (Capacitor)

```bash
npm run build
npx cap add android
# Copier android-native/*.kt dans android/app/src/main/java/sn/senelec/rgcs/fieldcollector/plugins/
npx cap sync android
```

## Limites matérielles / externes (hors sandbox)
- La compilation de l'APK/AAB Android, l'accès radio réel GNSS L1/L5 Bluetooth et les droits *Device Owner* MDM requièrent Android Studio / Gradle et une tablette Android 13+ physique (les plugins Kotlin et le pont TypeScript sont fournis prêts à compiler).
- L'export **FileGDB (`.gdb`)** requiert `ogr2ogr` (fourni via le service `gdal` dans `docker-compose.yml` ; sur hôte sans GDAL, utiliser le **GeoPackage `.gpkg`** directement compatible ArcGIS Pro).
- Les tuiles raster Esri `World_Street_Map` nécessitent une licence ArcGIS en usage commercial/production (et sont prévues en retraite en décembre 2029) ; pour le terrain, déployer des packs **MBTiles/PMTiles** ou tuiles vectorielles **Martin** depuis PostGIS.
