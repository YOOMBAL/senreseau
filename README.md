# RGCS Field Collector — Senelec (Lot 2)

Application terrain hors-ligne de cartographie du réseau BT Senelec (**9 789 postes HTA/BT**, **34 000 départs BT**, **~2 300 000 clients**), conçue comme **alternative industrielle à ArcGIS Field Maps** et **pleinement compatible avec Esri ArcGIS & OGC**.

> **Confidentialité & périmètre (§6.4 CDP Sénégal) :** aucune donnée financière dans le code/UI/exports, interdiction stricte de collecte des numéros de téléphone clients (client + serveur), mode constat strict sur les anomalies et interdiction de manœuvrer les ouvrages (appel du point focal réseau Senelec).

## Architecture (Lots A à G — v2.3)

| Lot | Fonctionnalités implémentées |
|---|---|
| **Lot A — Conformité Lot 2** | Chiffres officiels §7.2 (Dakar 2 210 / DRCO 2 830 / DRCE 2 402 / DRN 1 407 / DRS 940), planning **M1–M13**, cible **A01 = 13 %/mois**, **A02–A07** (`A03 = objets/agent/jour`), validation **N1 par Poste HTA/BT** (*un poste à la fois*), revue quotidienne N1 (rejet photo), **cycle N2/N3** (3 issues, échantillon **10 % pilote / 5 % croisière**, **contrôle 100 % au 2e rejet N3**), **ouverture glissante Lot 1 (ANSD)**, 12 objets complets (`En loge`, `Regard BT`, `Boîte de jonction`, compteur `BT/HTA`, `Groupe générateur`, statut `« à confirmer »`), HSE complet (8 EPI + chaîne d'escalade 5 niveaux), **Q01–Q08 JSON paramétrables**, découpage **SD**, registre risques, suppression en cascade, **5 rapports Annexe C.2** (`.md` / `.html`). |
| **Lot B — Backend & ArcGIS REST** | Frontend modulaire **TypeScript**, stockage **IndexedDB v2 normalisé** (`entities`, `photo_blobs` binaires compressés JPEG, `audit_logs`, `sync_queue`, `tiles`), **chiffrement AES-GCM 256** (Web Crypto), purge post-synchro, backend **Node 22 ESM** (`server/`, SQLite 3.51 embarqué + schéma **PostGIS** `infra/postgis/schema.sql`), **JWT + RBAC** (5 rôles, agents terrain bloqués sur exports), signature charte **CDP**, **journal d'audit chaîné SHA-256**, **MDM remote wipe**, **OGC API Features**, **connecteur ArcGIS REST réel** (OAuth 2.0 PKCE, `/query` paginé, `/applyEdits`, `/addAttachment`, `GlobalID`, `gdbVersion`, `createReplica`, serveur Esri mock local inclus), projection **`EPSG:4326` ↔ `EPSG:32628` (UTM 28N)**, exports **GeoJSON RFC 7946**, **Shapefile `.zip`**, **GeoPackage 1.3 `.gpkg`**, **FileGDB `.gdb`** (script GDAL), **CSV H2MC / Lot 1**, **Manifeste photos**. |
| **Lot C — Android 10" & Scalabilité** | Carte **MapLibre GL JS** (WebGL, clustering WebGL, protocole **PMTiles**, repli automatique **Leaflet 2D** sans WebGL), **tuiles hors-ligne MBTiles/PMTiles**, **accrochage topologique (snapping)**, **scission de tronçon**, **tracé GPS continu (streaming)**, **Smart Forms dynamiques** (évaluateur Arcade sécurisé + fusion domaines ArcGIS), **scanner code-barres/QR caméra** (`BarcodeDetector` → `@zxing/browser` → manuel), **parseur NMEA-0183** (checksum XOR, GNSS L1/L5), **filtre de Bloom** inter-équipes (< 3 Mo pour 2,3 M compteurs), **PWA** (`manifest.webmanifest` + `sw.js`), **Capacitor 6** (`capacitor.config.ts` + plugins Kotlin `android-native/NmeaGnssPlugin.kt`, `MdmPolicyPlugin.kt`, `app_restrictions.xml`), pipeline CI GitHub Actions (`.github/workflows/ci.yml`), tests de charge (10 000 entités & 148 tablettes). |
| **Lot D — Durcissement & Sécurité** | Upload/réhydratation photos binaires bout en bout, sync bidirectionnelle delta + verrouillage optimiste par `version`, HSE journalière bloquante et synchronisée, workspace vide en production, RBAC strict réceptions + isolation délégation + charte CDP obligatoire côté serveur, CORS/anti-SSRF/rate-limit/logout JWT, CLI `scripts/provision-user.mjs`, chiffrement AES-GCM 256 effectif par fiche dans IndexedDB v2. |
| **Lot E — Évolutions v2.1** | **Multi-photos** par objet (`photoIds[]`) + ré-injection **EXIF JPEG APP1** en pur TypeScript (`src/domain/exif.ts`), exports bureautiques natifs **`.pdf`**, **`.docx`** et **`.xlsx`** (`src/domain/officeExports.ts`), édition interactive de sommets (*vertex editing*), **polygones** (emprises), **altitude 3D Z**, moteur **Utility Network** (traçage amont/aval avec barrières — constat strict), **Arcade** étendu sécurisé, **Workforce** (assignation de tournées), réconciliation **CRM H2MC** (sans téléphone ni donnée financière). |
| **Lot F — Montée en charge nationale (v2.2)** | Adaptateur **PostgreSQL / PostGIS** (`server/pgDb.mjs`, `pg.Pool`, `BIGINT`, `ST_Intersects`, `pg_advisory_xact_lock`, streaming keyset `iterateEntities`/`iterateSerials`), SQLite WAL optimisé + 6 tables SQL indexées migrées depuis `kv_state` + `entity_photos` O(1) + `revoked_jtis` persisté + transactions `BEGIN IMMEDIATE` (8× retry), clustering multi-cœurs (`server/cluster.mjs`), compression `gzip`, **Bloom en cache avec `ETag` / `304`** (streaming O(1) RAM, filtrable par `?delegation=`), `/api/postes`, `/api/entities/summary`, `/api/workspace` paginé par curseur / delta `?since=` / scopé `?posteId=`/`?bbox=`, `/api/exports/geojson` en streaming O(1) RAM, OGC API Features paginé, sharding photos 2 niveaux + **client S3 / MinIO AWS SigV4 natif** (sans SDK), ArcGIS `applyArcGisEdits` par lots de 500 & pagination sans plafond (`maxPages: 0`), client **IDs sans plafond** (`generateEntityId` O(1) + `deviceTag`), **IndexedDB incrémental** + clé PBKDF2 en cache, upload photos parallèle ×5, push par lots de 500, pull paginé/delta, purge auto blobs photo (> 200), culling viewport Leaflet 2D, réconciliation CRM SQL paginée. |
| **Lot G — RBAC strict & comptes (v2.3)** | Registre centralisé `server/roles.mjs` + `src/domain/roles.ts` (**6 rôles** incluant `LECTEUR_COPIL` en lecture seule stricte, **25 permissions atomiques**, `GET /api/auth/roles`), cloisonnement serveur par type d'objet (`POSTE` vs `DEPART`, contrôleur Senelec bloqué sur écriture entités & photos), séparation `crm:read`/`crm:import` et `arcgis:read`/`arcgis:push`, `delegation: 'ALL'` interdit aux agents terrain, extensibilité via `extraPermissions`/`deniedPermissions` et `RGCS_EXTRA_ROLES_FILE` (`config/extra-roles.example.json`), rotation MDP (`POST /api/auth/change-password`), console admin paginée/filtrable + matrice RBAC, référentiel déclaratif `config/accounts-roster.json` (338 comptes = 302 actifs M5–M9 + 36 renfort M10–M12 en réserve), catalogue sans secret `config/accounts-catalog.csv`, CLI idempotent `scripts/provision-roster.mjs` (SQLite/PostGIS, CSV RH, `--add-team`, `--activate-wave`). |

## Capacité & scalabilité
- **Côté serveur (PostgreSQL/PostGIS + S3/MinIO + cluster Node)** : **dépasse 2 300 000 clients sans plafond logiciel dur** (IDs illimités, compteurs `BIGINT`, streaming O(1) RAM, pagination par curseur). La capacité croît avec l’infrastructure (10 M, 50 M, 100 M+ avec dimensionnement/partitionnement).
- **Côté tablette** : travail par poste/départ/emprise (`?posteId=`, delta `?since=`, garde-fou mémoire `500 000` objets/pull, confort recommandé 5 000–30 000 objets ouverts simultanément).
- Tableau complet par composant dans **[`docs/FINALISATION_LOCALE_REFERENCE.md` §6](docs/FINALISATION_LOCALE_REFERENCE.md)**.

## Démarrage rapide

```bash
npm install
npm run server           # API backend mono-processus sur http://0.0.0.0:8787
npm run server:cluster   # API backend multi-cœurs (RGCS_WORKERS)
npm run dev              # Frontend Vite sur http://0.0.0.0:5173 (proxy /api -> 8787)
```

Comptes de démonstration locaux (désactivables via `RGCS_ALLOW_DEMO_USERS=false` ou `--purge-demo`, mot de passe configurable via `RGCS_DEMO_PASSWORD`) : `agent.dakar`, `agent.poste.dkr`, `sup.n1`, `controleur.senelec`, `lecteur.copil`, `admin.sig`.

## Provisionnement & extensibilité des comptes (338 comptes §7.2)

```bash
npm run roster:provision          # Crée les 338 comptes (302 actifs + 36 renfort M10–M12 en réserve), mots de passe CSPRNG -> server/data/initial-credentials.csv (chmod 600, ignoré par Git)
npm run roster:catalog            # Régénère config/accounts-catalog.csv (sans mot de passe, éditable dans Excel)
node scripts/provision-roster.mjs --csv rh-agents.csv --update-meta   # Importe les vrais noms sans toucher aux mots de passe
node scripts/provision-roster.mjs --add-team --type DEPART --delegation Dakar --count 2 --wave M11-EXT --active
node scripts/provision-roster.mjs --activate-wave M10-M12-RENFORT     # Active les 36 agents renfort M10–M12
```

## Vérification & tests

```bash
npm run check    # typecheck (tsc) + vitest (53 tests, Lots A à G) + vite build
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
Le suivi complet des éléments déjà finalisés et des actions restant à exécuter en local (`FIN-01` à `FIN-18` : PostGIS, MinIO/S3, GDAL, HTTPS/Docker, ArcGIS OAuth2 PKCE Senelec, PMTiles réels, Workbox, Android/Capacitor, GNSS/MDM et tests E2E) est tenu à jour dans **[`docs/FINALISATION_LOCALE_REFERENCE.md`](docs/FINALISATION_LOCALE_REFERENCE.md)**.
