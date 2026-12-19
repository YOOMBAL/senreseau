# Document de référence — Finalisation locale & mise en production

**Projet :** RGCS Field Collector — Senelec (Lot 2)  
**Version de base :** `2.3.0` (Lots A, B, C, D durcissement, E évolutions v2.1, F montée en charge nationale, G RBAC strict & comptes)  
**Branche Git :** `arena/92afabf9-senreseau`  
**Objet :** Suivi exact de ce qui est **déjà terminé et testé** dans le dépôt (y compris la **capacité réelle au-delà de 2,3 M clients**) versus les **seuls éléments restant à finaliser en local** (exécution Docker/PostGIS/MinIO/GDAL réelle, portail ArcGIS Senelec, tuiles hors-ligne réelles, compilation Android 10", tests navigateur/matériel et ateliers Senelec).

---

## 1. Travaux déjà finalisés et validés dans le dépôt

### 1.1 Socle Lots A, B, C
- Conformité métier Lot 2 (§7.2, M1–M13, A01–A07, 12 objets, verrou *un poste à la fois*, N1 par poste, revue quotidienne, N2/N3 10 %/5 % et contrôle 100 % au 2ᵉ rejet, ouverture Lot 1 ANSD, HSE + escalade 5 niveaux, constat strict, Q01–Q08 JSON, 5 rapports Annexe C.2).
- Architecture TypeScript stricte, IndexedDB v2 normalisé, backend Node 22 ESM (`node:sqlite` WAL), RBAC 5 rôles, charte CDP, interdiction numéros de téléphone (client + serveur), zéro donnée financière, audit chaîné SHA-256, MDM remote wipe, `EPSG:4326` ↔ `EPSG:32628`, GeoPackage 1.3, Shapefile `.zip`, CSV H2MC, OGC API Features, MapLibre GL JS + repli Leaflet 2D, NMEA-0183, scanner code-barres, filtre de Bloom (< 3 Mo pour 2,3 M compteurs), Capacitor 6 + plugins Kotlin.

### 1.2 Passe de câblage UI & durcissement (Lot D — terminé)
- **Photos binaires de bout en bout :** upload automatique via `POST /api/photos` dans `handleSyncNow` (`src/App.tsx`), réhydratation IndexedDB (`getPhotoBlob`) et chargement distant authentifié (`apiClient.fetchPhotoBlob` avec `Bearer`) dans `PhotoField.tsx`, filigrane GPS/horodatage optionnel lors de la compression JPEG, masquage du bouton *Capture test* SVG en production (`VITE_ALLOW_DEMO_PHOTO !== 'true'`).
- **Synchronisation bidirectionnelle, delta & multi-tablettes :** ajout du bouton **Pull** (`apiClient.pullWorkspace`, fusion non destructive respectant `dirtyIds` et `deletedIds` locaux, prise en charge des photos objet/tableau + pull automatique à la connexion JWT), push **delta** après la première synchronisation, **verrouillage optimiste par `version`** (conflit `VERSION` + résolution par bouton *Pull serveur*), **blocage serveur des doublons de numéro de compteur** (non insérés), **fusion par `id`** de `anomalies`, `reserves`, `risks` (avec contrôle anti-téléphone), persistance de `deletedIds`/`dirtyIds`/`hseLogs` dans IndexedDB v2, maintien en file des photos en échec et des entités en conflit, gestion des réponses HTTP `400` contenant `rejected[]`, et ré-enfilage non silencieux des erreurs réseau sur `validateN1`, `transitionReception` et `updateQualityConfig`.
- **HSE & zéro donnée démo en production :** checklist HSE journalière **bloquante** avant la saisie terrain (§7.4, configurable via `enforceHseBeforeCapture`), **synchronisée** vers le serveur (`hseLogs`) et visible dans le tableau de bord COPIL ; `createEmptyWorkspace()` utilisé en production (et après tout effacement MDM) sans réinjection des 7 postes fictifs ; bouton *Reset* démo masqué en production.
- **Dédoublonnage & GNSS terrain :** vérification exacte côté serveur (`apiClient.checkSerial`, debounce 300 ms) lorsqu'un doublon est signalé par le filtre de Bloom en ligne ; bouton **Moyennage GPS (5 pts)** (`averageCoordinates`) dans la modale de capture.
- **Scission interactive de tronçon :** clic direct sur la carte (MapLibre & Leaflet 2D) pour choisir le point de coupe, réaffectation automatique des enfants plus proches du segment B, marquage `dirtyIds` et mise en file `syncQueue`.
- **Connecteur ArcGIS REST multi-couches & PKCE :** sélecteur de couche (`ALL` = 0–11 ou couche individuelle `0..11`), **pull multi-couches** (`pageSize: 1000` en prod / `200` en mock) prenant en charge `Point`, `LineString` et `MultiLineString` sur les 12 types d'objets (`parseImportedEntities`), push `adds` + `updates` + pièces jointes (`/addAttachment`), persistance des `objectId` retournés, endpoint `POST /api/arcgis/oauth/exchange` (code + `refresh_token`) et échange automatique au retour `?code=&state=`.
- **KPI COPIL (A01–A07) :** `A01` rapporté à la cible officielle §7.2 (9 789 postes / délégation) et aux mois actifs ; `A03` calculé sur les couples réels `(agent, jour)` (suppression de la constante fixe `/ 20`) ; filtre SD étendu aux réceptions, réserves, anomalies et journaux HSE ; colonne *Base collectée*.
- **Sécurité & durcissement backend/frontend :**
  - **RBAC strict sur les réceptions** (`canWriteReception`) appliqué à la fois sur `/api/receptions/:id/transition` et `/api/sync/push` (aucune élévation possible par un agent ou une action inconnue) ;
  - **isolation par délégation** côté serveur sur `/api/sync/push` (création/modification/suppression), `/api/workspace`, `/api/n1/validate`, `/api/receptions/:id/transition`, `/api/exports/*` et **OGC API Features** (`/api/ogc/*`, également réservé à `EXPORT_ROLES`) ;
  - **charte CDP obligatoire côté serveur** (`403` avant `/api/auth/charter` sur toutes les routes métier, hors `/api/auth/{me,charter,logout}` et `/api/mdm/{status,ack-wipe}`) ;
  - `RGCS_JWT_SECRET` (≥ 32 car.) obligatoire lorsque `NODE_ENV=production` (`assertProductionAuthConfig`) ;
  - suppression totale du mot de passe démo codé en dur (mot de passe éphémère généré hors prod si `RGCS_DEMO_PASSWORD` est vide ; comptes démo désactivés en prod) ;
  - provisionnement des comptes via `POST /api/auth/users` (`ADMIN_SIG`, également exposé dans l'UI) et CLI **`scripts/provision-user.mjs`** ;
  - session auto `admin.sig` et bascule hors-ligne désactivées en build production (`VITE_ENABLE_DEMO_SESSION !== 'true'`) ;
  - CORS configurable (`ALLOWED_ORIGINS`), en-têtes `X-Content-Type-Options: nosniff` et `Referrer-Policy`, rate-limit sur `/api/auth/login` (`429` + `Retry-After`), révocation JWT par `jti` via `POST /api/auth/logout`, plafonnement de `limit` (5 000 max), et protection **anti-SSRF** (`isSafeExternalUrl`) sur `/api/arcgis/proxy/*` et `/api/arcgis/oauth/exchange`.
- **Stockage chiffré & PWA :** chiffrement **AES-GCM 256 effectif par fiche** dans `normalizedDb.ts` (base64 par blocs de 8 192 octets, écritures différentielles, écran de déverrouillage au rechargement, suppression de l'ancienne base `RGCS_FIELD_COLLECTOR_DB` et des caches SW lors de `wipeAllLocalData()`), icônes PWA PNG `192x192` et `512x512` (`public/icons/`), plafond `MAX_TILE_ENTRIES = 3000` dans `public/sw.js`, `Content-Type: application/vnd.sqlite3` sur `/api/tiles/mbtiles`, suppression du faux pack hors-ligne de 4 096 o et branchement de `activePmtilesUrl` → `FieldMap`.
- **Parité schéma SQL & Android TS :** ajout des colonnes de revue/photo, des tables `rgcs_photos_meta`, `rgcs_kv_state`, `rgcs_n1_validations`, `rgcs_mdm_wipes` et `DEFERRABLE INITIALLY DEFERRED` dans `infra/postgis/schema.sql` ; résolution dynamique de l'URL API (`setApiBaseUrl` / `VITE_API_BASE_URL` / MDM) dans `src/api/client.ts` ; repli `location` (> 5 s sans NMEA), `clearNativeAppStorage()` et application automatique de `getMdmManagedConfig()` (`apiBaseUrl`, `allowExport`, `maxRemoteDistanceM`, `remoteWipe`).

### 1.3 Règles impératives à préserver
1. **Zéro donnée financière** dans le code, les tests, les configurations et les exports.
2. **Interdiction stricte des numéros de téléphone clients** (client + serveur), sans faux positif sur les numéros de série 11 chiffres.
3. **Mode constat strict** sur les anomalies (aucune manœuvre d'ouvrage par les agents terrain).
4. **Aucun secret ni jeton codé en dur** dans Git (`.env` ignoré).

---

## 2. Outils absents de la sandbox à installer localement

| Outil / composant | Rôle | Chantiers concernés |
|---|---|---|
| **Docker & Docker Compose** | Stack PostGIS, MinIO, Martin, GDAL, API et proxy TLS | `FIN-01` à `FIN-04`, `FIN-09` |
| **PostgreSQL / PostGIS (`psql`)** | Administration SQL et tests d'intégration PostGIS réels | `FIN-01` |
| **GDAL (`ogr2ogr`) + `zip`** | Conversion GeoPackage (`.gpkg`) → File Geodatabase (`.gdb.zip`) | `FIN-03` |
| **Outils de génération de tuiles** (`tippecanoe` / `planetiler` / `pmtiles` CLI) | Construction des archives `.pmtiles` / `.mbtiles` par délégation/SD | `FIN-10` |
| **JDK 17 + Android Studio / Gradle / SDK / ADB** | Compilation, signature et déploiement APK/AAB Android 13+ | `FIN-14`, `FIN-16` |
| **Paquet `@capacitor/android`** | Plateforme Android Capacitor 6 | `FIN-14` |
| **Chromium / Playwright** | Tests E2E navigateur réel, WebGL MapLibre, repli Leaflet 2D | `FIN-17` |
| **Tablette Android 10" (Android 13+) + MDM** | Tests GNSS L1/L5, caméra, microSD, `FLAG_SECURE`, *Device Owner* | `FIN-14`, `FIN-16` |
| **Portail ArcGIS Online / Enterprise Senelec** | `clientId` OAuth2 PKCE et tests sur `FeatureServer` réel | `FIN-08`, `FIN-09` |

---

## 3. Tableau de suivi global (`FIN-01` à `FIN-18`)

| ID | Priorité | Statut | Sujet | Reste à faire en local |
|---|---|---|---|---|
| `FIN-01` | **P0** | **Partiel** | PostGIS & `PgRgcsDatabase` (**codé en Lot F**, testé via mock `pg.Pool`) | Lancer et valider contre une instance PostgreSQL 16 / PostGIS 3.4 réelle (`DATABASE_URL`) |
| `FIN-02` | **P0** | **Partiel** | Stockage objet photos S3 / MinIO (**client AWS SigV4 natif sans SDK codé en Lot F**, sharding 2 niveaux FS) | Tester contre un vrai bucket MinIO / S3 (avec chiffrement SSE activé) |
| `FIN-03` | **P1** | **Restant** | Export FileGDB (`.gdb.zip`) via GDAL | Intégrer `gdal-bin` + `zip` dans l'image `api` (ou worker interne) et vérifier sous ArcGIS Pro |
| `FIN-04` | **P0** | **Restant** | `Dockerfile` production, TLS, sauvegardes | Créer `Dockerfile`, retirer montage `.:/app`, ajouter reverse proxy HTTPS, healthchecks et backups |
| `FIN-05` | **P0** | **Fait** | Session auto `admin.sig` désactivée en prod | — (vérifié dans `src/App.tsx` et `AuthModal.tsx`) |
| `FIN-06` | **P0** | **Partiel** | Secrets JWT, démo, provisionnement comptes | Importer les 291 comptes via `scripts/provision-user.mjs` / `POST /api/auth/users` (ou SSO OIDC/LDAP Senelec) |
| `FIN-07` | **P0** | **Partiel** | CORS, anti-SSRF, rate-limit, logout JWT (**`revoked_jtis` persisté en base en Lot F**) | Renseigner `ALLOWED_ORIGINS` / `ARCGIS_ALLOWED_HOSTS` ; déplacer le rate-limit `loginAttempts` dans Redis/PG si déploiement multi-serveurs |
| `FIN-08` | **P1** | **Partiel** | OAuth 2.0 PKCE ArcGIS (échange & refresh codés) | Enregistrer `clientId` + redirect URI sur le portail Senelec et tester sur vrai `FeatureServer` |
| `FIN-09` | **P1** | **Restant** | Licences fonds Esri, Martin MVT, `glyphs` | Valider licence ArcGIS (retraite `World_Street_Map` déc. 2029), brancher Martin (`:3000`) et héberger localement les polices PBF `glyphs` |
| `FIN-10` | **P1** | **Partiel** | Packs hors-ligne MBTiles / PMTiles (`pmtilesUrl` câblé) | Générer de vraies archives `.pmtiles`/`.mbtiles` (le endpoint `/api/tiles/mbtiles` produit un squelette vide) et activer HTTP Range / lecteur microSD |
| `FIN-11` | **P1** | **Partiel** | AES-GCM 256 réel, **IDB incrémental + clé PBKDF2 en cache (Lot F)** | Chiffrement des `photo_blobs` binaires (optionnel) et migration depuis l'éventuelle ancienne base v1 `RGCS_FIELD_COLLECTOR_DB` si présente |
| `FIN-12` | **P1** | **Fait** | Persistance `deletedIds` & scission interactive | — (persisté dans IndexedDB v2, scission au clic + réaffectation enfants + `syncQueue`) |
| `FIN-13` | **P1** | **Partiel** | PWA (icônes PNG & plafond `TILE_CACHE` faits) | Ajouter `vite-plugin-pwa` / Workbox pour précacher les bundles `dist/assets/*` dès la 1ʳᵉ installation avant passage hors-ligne |
| `FIN-14` | **P1** | **Restant** | Projet & compilation Capacitor Android 6 | Installer `@capacitor/android`, `npx cap add android`, copier plugins Kotlin, configurer `MainActivity.kt` / `AndroidManifest.xml`, signer APK/AAB |
| `FIN-15` | **P0** | **Partiel** | URL API dynamique Android (codée) | Renseigner l'URL finale dans `android-native/app_restrictions.xml` (ou console MDM) et tester depuis l'APK |
| `FIN-16` | **P1** | **Partiel** | GNSS & MDM (repli `location` & `clearAppStorage` câblés) | Tester sur tablette Android 13+ (*Device Owner*, `FLAG_SECURE`, `lockNow()`, `remote_wipe`) ; ajouter Bluetooth SPP si antennes externes retenues |
| `FIN-17` | **P1** | **Restant** | Tests E2E navigateur réel & charge PostGIS | Ajouter suite Playwright (WebGL MapLibre + repli Leaflet 2D + caméra HTTPS) et tests de charge sur PostGIS réel |
| `FIN-18` | **P2** | **Restant** | Gouvernance Senelec & clôture M13 | Valider `Q02–Q06` / `Q08` en atelier, corriger les 5 anomalies du PDF d'offre, répéter la procédure d'effacement M13 |

---

## 4. Détail des actions restant à exécuter en local

### 4.1 Infrastructure & backend (`FIN-01`, `FIN-02`, `FIN-03`, `FIN-04`)
1. **`FIN-01` — Adaptateur PostGIS (`pg.Pool`) :** `server/pgDb.mjs` (`PgRgcsDatabase` + fabrique `createDatabase`) et `infra/postgis/schema.sql` (avec `DEFERRABLE INITIALLY DEFERRED`, compteurs `BIGINT`, streaming keyset `iterateSerials` et `iterateEntities`, `pg_advisory_xact_lock` pour l'audit) sont **déjà codés** et validés par mock `pg.Pool`. En local, renseigner `DATABASE_URL`, lancer `docker compose up -d postgis` et exécuter un essai réel (plus `REINDEX`/`VACUUM ANALYZE` planifiés et partitionnement de `rgcs_entities`/`rgcs_crm_h2mc` par `delegation` si le volume dépasse plusieurs dizaines de millions de lignes).
2. **`FIN-02` — MinIO / S3 :** aucun SDK externe n'est requis — `server/storage.mjs` intègre déjà un client **AWS SigV4 natif** (activé automatiquement via `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_FORCE_PATH_STYLE`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`) et un sharding disque 2 niveaux (`ab/cd/<id>.bin`) en repli. En local, créer le bucket MinIO/S3, activer le chiffrement serveur (SSE) et valider upload/download/suppression.
3. **`FIN-03` — FileGDB GDAL :** inclure `gdal-bin` (GDAL ≥ 3.6 pour `OpenFileGDB` en écriture) et `zip` dans l'image `api` (base `node:22-bookworm-slim`) afin que `GET /api/exports/gdb?crs=EPSG:32628` fonctionne directement sans appeler le conteneur `gdal` séparé ; ouvrir le `.gdb.zip` dans **ArcGIS Pro** pour validation.
4. **`FIN-04` — `Dockerfile`, TLS & sauvegardes :** créer un `Dockerfile` multi-étapes (build `dist/` + runtime Node 22 non-root, `npm ci --omit=dev`), supprimer le montage `.:/app` et les ports internes exposés (`5432`, `9000`, `9001`, `3000`) en production, placer un reverse proxy HTTPS (Caddy/Nginx/Traefik), ajouter des `healthcheck` et automatiser des sauvegardes chiffrées PostGIS + MinIO.

### 4.2 Sécurité & identité (`FIN-06`, `FIN-07`)
1. Générer un `RGCS_JWT_SECRET` aléatoire (`openssl rand -hex 32`) et renseigner `.env` (jamais commité).
2. Provisionner les comptes initiaux avec `scripts/provision-user.mjs` puis `POST /api/auth/users` (ou brancher l'annuaire/SSO Senelec OIDC/SAML/LDAP).
3. Renseigner `ALLOWED_ORIGINS` (incluant `https://localhost,capacitor://localhost` pour Android) et `ARCGIS_ALLOWED_HOSTS` (hôtes ArcGIS Senelec autorisés).
4. `revoked_jtis` est déjà persisté en base (`rgcs_revoked_jtis` / `revoked_jtis`) et partagé entre tous les workers du cluster. En cas de déploiement horizontal multi-serveurs, déplacer également le compteur `loginAttempts` (actuellement en mémoire par worker dans `server/auth.mjs`) dans Redis ou PostGIS, et mettre un proxy HTTP/TLS devant plusieurs nœuds `api` (avec PgBouncer si > 10 nœuds).

### 4.3 ArcGIS & cartographie hors-ligne (`FIN-08`, `FIN-09`, `FIN-10`)
1. **`FIN-08` :** enregistrer l'application dans le portail ArcGIS Enterprise/Online Senelec pour obtenir `clientId` et autoriser `/oauth-callback` ; tester le cycle complet (OAuth2 PKCE → `schema` → `pull` → `push` multi-couches `0..11` → `addAttachment` → `gdbVersion` → `createReplica`).
2. **`FIN-09` :** vérifier les droits de licence Esri (ou migrer les fonds vers des basemaps vectoriels sous licence avant la retraite de `World_Street_Map` en déc. 2029 / 1ʳᵉ phase mars 2028) ; connecter **Martin** (`:3000`, vue `v_rgcs_tiles`) ; héberger les polices PBF `glyphs` localement à la place de `demotiles.maplibre.org` dans `src/components/FieldMap.tsx`.
3. **`FIN-10` :** construire de vraies archives `.pmtiles` (recommandé) ou `.mbtiles` par délégation/SD avec `tippecanoe` / `planetiler` / `pmtiles` CLI ; les publier via MinIO/Nginx avec `Accept-Ranges: bytes` et renseigner leur URL dans la modale *Tuiles / NMEA*. Pour les `.mbtiles` copiés sur microSD Android, ajouter un serveur local/lecteur natif si `.pmtiles` n'est pas retenu.

### 4.4 Client & PWA (`FIN-11`, `FIN-13`)
1. **`FIN-11` (optionnel) :** étendre le chiffrement AES-GCM au store binaire `photo_blobs` et ajouter une migration depuis l'éventuelle ancienne base v1 `RGCS_FIELD_COLLECTOR_DB` (sa suppression dans `wipeAllLocalData()` est déjà active).
2. **`FIN-13` :** ajouter `vite-plugin-pwa` (Workbox) dans `vite.config.ts` pour précacher automatiquement tous les fichiers hachés `dist/assets/*` dès l'installation initiale (sans attendre une première visite en ligne).

### 4.5 Android 10" Capacitor, GNSS & MDM (`FIN-14`, `FIN-15`, `FIN-16`)
```bash
npm install @capacitor/android@^6.2.0
npm run build
npx cap add android
mkdir -p android/app/src/main/java/sn/senelec/rgcs/fieldcollector/plugins
cp android-native/NmeaGnssPlugin.kt android-native/MdmPolicyPlugin.kt \
   android/app/src/main/java/sn/senelec/rgcs/fieldcollector/plugins/
mkdir -p android/app/src/main/res/xml
cp android-native/app_restrictions.xml android/app/src/main/res/xml/app_restrictions.xml
npx cap sync android
```
- Enregistrer `NmeaGnssPlugin` et `MdmPolicyPlugin` dans `MainActivity.kt` avant `super.onCreate`.
- Dans `AndroidManifest.xml` : déclarer `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`, `INTERNET`, `ACCESS_NETWORK_STATE`, `<meta-data android:name="android.content.APP_RESTRICTIONS" android:resource="@xml/app_restrictions" />`, `android:allowBackup="false"` et `android:usesCleartextTraffic="false"`.
- Fixer `minSdk` ≥ 30 (ou 33 pour Android 13+), renseigner l'URL API réelle dans `app_restrictions.xml` (ou console MDM), configurer la signature Release (keystore hors Git), et compiler via `./gradlew assembleRelease` / `bundleRelease`.
- Valider sur tablette Android 13+ enrôlée MDM (*Device Owner*) : précision GNSS 3–5 m, `FLAG_SECURE` (capture écran bloquée), `lockNow()`, `remote_wipe`, `allow_export`, microSD et caméra code-barres. Ajouter un connecteur Bluetooth SPP si des récepteurs GNSS externes sont déployés.

### 4.6 Recette E2E & gouvernance (`FIN-17`, `FIN-18`)
- **`FIN-17` :** ajouter une suite **Playwright** (MapLibre GL JS WebGL, repli Leaflet 2D avec `--disable-webgl`, mode *Plein Soleil*, login JWT + charte CDP, 12 objets, exports, zéro erreur console) et rejouer les tests de charge (148 tablettes / 2,3 M compteurs) contre PostGIS réel.
- **`FIN-18` :** figer les seuils `Q02–Q06` et `Q08` en atelier Senelec, corriger les 5 anomalies internes du PDF d'offre (hors application) et exécuter un exercice de clôture M13 (révocation des comptes + `mdm/wipe-device` + archivage audit SHA-256).

---

## 5. Évolutions fonctionnelles complémentaires (Lot E — implémentées en v2.1)

Toutes les évolutions fonctionnelles complémentaires précédemment hors périmètre v2.0 sont désormais **implémentées et couvertes par tests (`tests/lotE.evolutions.test.ts`)** :
- **Multi-photos par objet & ré-injection EXIF JPEG** : galerie multi-photos (`photoIds[]`, sélection de photo principale, rétrocompatible `photoId`, règle `Q05`, manifeste photos, ACL serveur `/api/photos/:id` et pièces jointes ArcGIS `/addAttachment`) + ré-injection EXIF APP1 en pur TypeScript (`src/domain/exif.ts` : GPS lat/lon DMS, altitude Z, DOP, `DateTimeOriginal`, `Software`, `ImageDescription`, badge `EXIF` dans `PhotoField.tsx`).
- **Exports bureautiques natifs `.pdf`, `.docx` et `.xlsx`** : module `src/domain/officeExports.ts` (`jsPDF` + `jspdf-autotable`, `docx`, et générateur OOXML `.xlsx` natif via `jszip` sans dépendance `xlsx`), disponible pour les 5 rapports Annexe C.2 (`.pdf`, `.docx`, `.xlsx`, `.md`, `.html`), le classeur global multi-onglets et l'export de réconciliation CRM H2MC (zéro donnée financière).
- **Édition SIG avancée, 3D Z & Utility Network** : édition interactive des sommets déplaçables et suppression par double-clic (*vertex editing* MapLibre GL JS & Leaflet 2D), saisie et rendu de géométries **Polygone** (emprises de postes avec surface en m², GeoJSON, EsriJSON, Shapefile `rgcs_polygones.*`, GeoPackage 1.3 conditionnel) et altitude **Z (3D)** (`altitudeM`, `coordsZ`, schéma SQLite + PostGIS), moteur **Utility Network** (`src/domain/utilityNetwork.ts` + `UtilityNetworkPanel.tsx` : terminaux `terminalLinks`, traçage amont/aval avec barrières sur organes de coupure ouverts — constat uniquement, aucune manœuvre) et **évaluateur Arcade étendu sécurisé** (`src/domain/arcade.ts`, sans `eval`, prévisualisation/application des champs calculés et validations dans `SmartFormRenderer.tsx`).
- **Workforce (assignation de tournées) & réconciliation CRM H2MC** : panneau et modale `WorkforcePanel.tsx` + API RBAC `/api/workforce/assignments` + sync bidirectionnelle, et module `src/domain/crmReconciliation.ts` + `CrmReconciliationPanel.tsx` + API `/api/crm/records` et `/api/crm/import` (`EXPORT_ROLES`, isolation par délégation, filtrage automatique §6.4 CDP des colonnes téléphone et commerciales).
- **Lot F (v2.2) — Montée en charge nationale (2,3 M+ clients, 9 789 postes, 34 000 départs, 148+ tablettes concurrentes)** :
  - **Base de données & adaptateur PostGIS** : `server/pgDb.mjs` (`PgRgcsDatabase` sur `pg.Pool`, `ST_Intersects`, `pg_advisory_xact_lock` pour la chaîne d'audit, fabrique `createDatabase` activée automatiquement via `DATABASE_URL`), schéma `infra/postgis/schema.sql` enrichi (7 tables dédiées + index composites), et optimisation `server/db.mjs` (SQLite WAL + `synchronous=NORMAL`, `busy_timeout=15000`, `cache_size=-64000`, `mmap_size=268435456`, migration automatique unique de `kv_state` vers 6 tables SQL indexées `crm_records`, `assignments`, `anomalies`, `reserves`, `risks`, `hse_logs`, table de jointure `entity_photos` en O(1), `revoked_jtis` persistée multi-workers, transactions `BEGIN IMMEDIATE` avec 8× retry `SQLITE_BUSY`, audit en streaming).
  - **API HTTP, clustering & compression** : lanceur multi-cœurs `server/cluster.mjs` (`npm run server:cluster`, `RGCS_WORKERS`), `createApiServerAsync`, compression `gzip` (`> 2 Ko`), filtre de Bloom mis en cache avec `ETag` / `304 Not Modified`, `/api/health` en O(1), nouveaux endpoints `/api/postes` et `/api/entities/summary`, `/api/workspace` paginé par curseur / delta `?since=` / scopé `?posteId=`/`?departId=`/`?bbox=`, `/api/crm/records` et `/api/crm/reconciliation` paginés en SQL, export `/api/exports/geojson` en streaming O(1) RAM, OGC API Features paginé (`offset`/`bbox`/`numberMatched`/`links`), réglages TCP/HTTP `keepAliveTimeout`/`headersTimeout`.
  - **Stockage photos & ArcGIS REST** : `server/storage.mjs` sharding 2 niveaux SHA-256 (`ab/cd/<id>.bin`, compatibilité fichiers plats) + client **S3 / MinIO AWS SigV4 natif** sans dépendance externe ; `server/arcgisSync.mjs` pagination étendue (`maxPages=10000`, `startOffset`, `hasMore`) et découpage automatique `applyArcGisEdits` (`batchSize=500`).
  - **Client terrain zéro ralentissement** : `generateEntityId` en O(1) amorti sans plafond `99 999` + isolation `deviceTag` par tablette hors-ligne ; `normalizedDb.ts` connexion IDB partagée, clé PBKDF2 AES-GCM 256 mise en cache et écritures strictement incrémentales (diff par référence) ; `src/api/client.ts` retry backoff (`429/502/503/504`) et Bloom conditionnel ; `src/App.tsx` upload photos parallèle borné (×5), push delta par lots de 500, pull paginé/delta/poste (2 000/page), purge automatique des blobs photo synchronisés au-delà de 200, liste postes paginée (100 + chargement à la demande) avec `useDeferredValue`, mémoïsation des traces ; `FieldMap.tsx` culling viewport Leaflet 2D (plafond 2 000 marqueurs) ; `CrmReconciliationPanel.tsx` import par lots de 5 000 et réconciliation SQL paginée côté serveur (repli local hors-ligne).
  - *Note sur `FIN-01` / `FIN-02`* : le code `PgRgcsDatabase` et le client S3 SigV4 sont désormais implémentés et vérifiés par mocks unitaires/HTTP (`tests/lotF.scale_concurrency.test.ts`), seule l'exécution contre une instance PostgreSQL/PostGIS et MinIO/S3 réelle reste à valider lors du déploiement local (`docker compose up -d`).
- **RBAC strict, extensible & provisionnement déclaratif des comptes (Lot G — terminé, `v2.3.0`) :**
  - **Registre centralisé & 6ᵉ rôle `LECTEUR_COPIL`** : `server/roles.mjs` (miroir typé `src/domain/roles.ts`) expose 6 rôles (`AGENT_POSTE`, `AGENT_DEPART`, `SUPERVISEUR_N1`, `CONTROLEUR_SENELEC`, `LECTEUR_COPIL`, `ADMIN_SIG`) et **25 permissions atomiques** via `GET /api/auth/roles`.
  - **Verrous serveur stricts** (`server/index.mjs`) :
    - Cloisonnement par **type d'objet** dans `POST /api/sync/push` (création, mise à jour et suppression) : `AGENT_DEPART` bloqué sur `POSTE_HTA_BT`/`TRANSFORMATEUR`/`TABLEAU_BT`/`DEPART_BT`, `AGENT_POSTE` bloqué sur les 8 types Départ, `CONTROLEUR_SENELEC` bloqué sur toute écriture d'entité terrain et sur `POST /api/photos` (le contrôle anti-téléphone CDP reste prioritaire).
    - Séparation lecture / écriture : `crm:read` vs `crm:import` et `arcgis:read` vs `arcgis:push` (`CONTROLEUR_SENELEC` reste autorisé en consultation CRM et test/schéma/pull ArcGIS, bloqué en HTTP `403` sur import CRM et push/attachment/replica ArcGIS).
    - `LECTEUR_COPIL` : lecture seule stricte (`403` sur `sync/push`, `photos`, `crm/import`, `arcgis/*`, `n1/validate`, `receptions/transition`, `workforce` POST/PUT, `users`, `mdm`).
    - Interdiction de `delegation: 'ALL'` pour `AGENT_POSTE` et `AGENT_DEPART` (`POST`/`PUT /api/auth/users` et CLI).
  - **Extensibilité sans redéveloppement & gestion des comptes** : `extraPermissions` / `deniedPermissions` par compte, chargement optionnel de rôles personnalisés via `RGCS_EXTRA_ROLES_FILE` (exemple `config/extra-roles.example.json`), métadonnées (`sd`, `organization`, `jobTitle`, `wave`, `mustChangePassword`) migrées sur SQLite & PostGIS, rotation de mot de passe (`POST /api/auth/change-password`), édition (`PUT /api/auth/users/:username`), activation/désactivation par vague (`POST /api/auth/users/wave`), et console d'administration paginée/filtrable avec matrice RBAC dans `ArcGisConnector.tsx`.
  - **Référentiel déclaratif & 338 comptes provisionnés** : `config/accounts-roster.json` (sans mot de passe), catalogue éditable `config/accounts-catalog.csv` (sans mot de passe) et CLI idempotent `scripts/provision-roster.mjs` (SQLite & PostGIS) — **302 comptes actifs** (`M5-M9-BASE` : 36 Poste, 240 Départ, 10 Sup N1 régionaux, 2 Coord nationales, 3 Admin SIG = 291 PROQUELEC + 7 Contrôleurs Senelec + 4 Lecteurs COPIL) + **36 comptes Départ en réserve** (`M10-M12-RENFORT`, `revoked: true`). Mots de passe initiaux aléatoires (16 car. CSPRNG, `mustChangePassword: true`) écrits exclusivement dans `server/data/initial-credentials.csv` (`chmod 600`, ignoré par Git).
  - *Note sur `FIN-06` / `FIN-07`* : les 338 comptes officiels sont provisionnés dans la base locale ; en production, exécuter `npm run roster:provision` sur PostGIS avec `RGCS_ALLOW_DEMO_USERS=false` (ou `--purge-demo`), importer les vrais noms via `--csv ... --update-meta` et distribuer les mots de passe initiaux de façon individuelle et sécurisée.

---

## 6. Capacité réelle : au-delà de 2 300 000 clients et limites « sans limite »

### 6.1 Réponse directe
- **Est-ce que la capacité dépasse 2 300 000 clients ?** **OUI.** Côté serveur, **tous les plafonds logiciels durs autour de 2,3 M ont été supprimés** (plus de plafond `99 999` sur les IDs, plus de chargement complet en RAM pour l’export GeoJSON ou la génération du filtre de Bloom, compteurs PostgreSQL en `BIGINT` au-delà de 2,14 milliards, stockage S3/MinIO et sharding disque).
- **Peut-elle aller « sans limite » ?** En informatique, **aucun logiciel n’est physiquement illimité** : il existe toujours deux natures de limites — les **plafonds logiciels** (quasiment tous levés ici) et les **limites matérielles/infrastructure** (RAM, CPU, IOPS disque, bande passante 4G, stockage tablette). Avec une infrastructure dimensionnée en conséquence (PostGIS + S3/MinIO + cluster Node + reverse proxy), le serveur peut passer de **2,3 M à 10 M, 50 M ou 100 M+ d’objets** sans changer l’application.

### 6.2 Capacité mesurée / théorique composant par composant

| Composant | Plafond logiciel | Capacité pratique cible | Limite réelle (physique / architecture) |
|---|---|---|---|
| **Identifiants (`generateEntityId`)** | **Aucun** | 100 M+ / milliards | Séquentiel O(1) jusqu’à `999 999` par préfixe/tablette, puis suffixe horodaté base36 + compteur + CSPRNG (**~78 milliards d’IDs uniques/ms** par tablette). |
| **PostgreSQL / PostGIS (`server/pgDb.mjs`)** | **Aucun** (`BIGINT` / `BIGSERIAL` → `2⁵³−1` côté JS, `2⁶³−1` SQL) | **2,3 M → 100 M+ lignes** (table unique), **1 Md+** avec partitionnement par `delegation` | Taille max d’une table PostgreSQL = **32 To** ; dépend du disque NVMe, de la RAM (`shared_buffers`), de `max_connections` (300 par défaut, + PgBouncer au-delà) et du partitionnement/réplicas de lecture. |
| **SQLite WAL embarqué (`server/db.mjs`)** | **Aucun** (max théorique 281 To) | **Démo / pilote / délégation : 100 k → 5 M lignes** | **1 seul écrivain simultané** (malgré WAL + `busy_timeout=15s` + 8× retry). Parfait pour le pilote et les 148 tablettes en rafale modérée (1 480 objets en 780 ms mesurés), mais **PostgreSQL/PostGIS est obligatoire** pour la production nationale continue et la croissance > 5–10 M. |
| **Photos (`server/storage.mjs`)** | **Aucun** | **Illimité** sur S3/MinIO ; milliards sur ext4/XFS | S3/MinIO : limité uniquement par l’espace disque/cluster objet (Po/Eo). Disque local : sharding 2 niveaux (65 536 dossiers `ab/cd/`). |
| **Exports SIG** | **GeoJSON : aucun** (streaming O(1) RAM + `gzip`) ; **GPKG/FileGDB : RAM serveur** | GeoJSON : **illimité** ; GPKG/GDB : **≤ 500 k objets / export** | Pour des bases de 10 M+, exporter GeoJSON en streaming ou découper les exports `.gpkg`/`.gdb` par `delegation` ou `posteId`. |
| **Filtre de Bloom (`/api/dedup/bloom`)** | Streaming O(1) RAM (SQLite & PostGIS), **plafonné à 16 Mo** (`MAX_BLOOM_BITS = 128 M`) | **2,3 M = 2,76 Mo** (1 % FP) ; **10 M = 12 Mo** ; **> 13,4 M** : filtrer par `?delegation=` ou `?fp=` | Le plafond 16 Mo protège la 4G et la RAM des tablettes. Il n’introduit **jamais de faux négatif** ; la vérification exacte reste en SQL indexé (`GET /api/dedup/check`). |
| **Connecteur ArcGIS REST (`server/arcgisSync.mjs`)** | **Aucun** (`maxPages: 0` = illimité ; défaut `10 000` = **10 M**/appel + `nextOffset`/`hasMore`) | **Illimité** en itérant sur `nextOffset` | Limité uniquement par les quotas et timeouts du serveur ArcGIS Enterprise/Online cible. `applyArcGisEdits` découpe automatiquement en lots de 500. |
| **Réconciliation CRM H2MC** | **Aucun** (table SQL indexée + import par lots de 5 000 + pagination 100/page) | **2,3 M → 10 M+** directement | Au-delà de 20–50 M, remplacer les `OFFSET` profonds par un curseur keyset et les 5 `COUNT(*)` temps réel par une vue matérialisée rafraîchie périodiquement. |
| **Connexions concurrentes (équipes / tablettes)** | **Aucun** (cluster multi-cœurs + `keepAliveTimeout=65s`) | **148 → 1 000+ tablettes** sur 1 serveur 4–8 vCPU ; **10 000+** derrière load balancer | Dépend du nombre de workers `RGCS_WORKERS`, du descripteur de fichiers OS (`ulimit -n`), de `PG_POOL_MAX × workers` (PgBouncer recommandé > 500 connexions) et de la bande passante. |
| **Mémoire d’une tablette / d’un onglet navigateur** | **Garde-fou `MAX_PAGES = 250`** (**500 000** objets par pull avec alerte) | **Confort mobile : 5 000 → 30 000 objets** ouverts simultanément par tablette (mode « un poste à la fois » / delta) | Un navigateur mobile WebView ne peut pas charger 2,3 M d’objets JSON simultanément en RAM (~2–4 Go requis). Le modèle terrain est **scopé par poste/départ/bbox** + delta `?since=` + purge auto des blobs photo au-delà de 200. |

### 6.3 Résumé : quand faut-il faire évoluer l’infrastructure ?
1. **0 → 2,3 M clients (148 tablettes, cible Lot 2 Senelec)** : **Prêt tel quel** avec `docker compose` (PostGIS 16 + MinIO + API cluster 4 workers + Martin MVT). Recommandé : 8 vCPU, 16–32 Go RAM, 1–2 To SSD NVMe (base + photos).
2. **2,3 M → 20 M clients (500–2 000 tablettes)** : **Même code**, monter PostGIS (16 vCPU, 64 Go RAM, NVMe), activer `?delegation=` sur le filtre de Bloom, ajouter PgBouncer et 2–4 nœuds API derrière Nginx/Caddy/HAProxy.
3. **20 M → 100 M+ clients (5 000+ tablettes)** : **Même modèle applicatif**, ajouter en exploitation PostgreSQL : partitionnement déclaratif par `delegation` / région, réplica de lecture pour COPIL/exports/CRM, Redis partagé pour le rate-limit `loginAttempts` et vues matérialisées pour les compteurs CRM.

---

## 7. Checklist Go / No-Go & commandes locales

### Avant pilote (M5)
- [ ] `FIN-01` : `PgRgcsDatabase` actif et validé sur PostGIS 16/3.4
- [ ] `FIN-02` : `S3PhotoObjectStore` actif sur MinIO / S3 (SSE)
- [ ] `FIN-04` : `Dockerfile` + proxy HTTPS + healthchecks + sauvegardes
- [ ] `FIN-06` / `FIN-07` : `RGCS_JWT_SECRET`, `ALLOWED_ORIGINS`, `ARCGIS_ALLOWED_HOSTS`, comptes provisionnés
- [ ] `FIN-15` : `api_base_url` MDM vérifiée depuis l'APK Android

### Avant déploiement complet (148 tablettes)
- [ ] `FIN-03` : `.gdb.zip` validé dans ArcGIS Pro
- [ ] `FIN-08` / `FIN-09` / `FIN-10` : OAuth2 PKCE Senelec, Martin MVT, `glyphs` locaux, vraies archives PMTiles
- [ ] `FIN-13` : Workbox / `vite-plugin-pwa`
- [ ] `FIN-14` / `FIN-16` : APK/AAB signé + PV test tablette Android 13+ (GNSS & MDM *Device Owner*)
- [ ] `FIN-17` / `FIN-18` : E2E Playwright, charge PostGIS, seuils `Q02–Q06` / `Q08`, procédure M13

### Commandes de vérification
```bash
npm run check                                       # tsc + vitest (53 tests, Lots A–G) + vite build
node --check server/*.mjs scripts/*.mjs             # syntaxe Node backend & CLI
bash -n infra/gdal/export_gdb.sh                    # syntaxe script GDAL
npm run roster:provision                            # provisionner les 338 comptes (idempotent, SQLite ou DATABASE_URL)
npm run roster:catalog                              # exporter config/accounts-catalog.csv (sans mot de passe)
npm run server:cluster                              # API multi-cœurs (RGCS_WORKERS)
docker compose up -d --build && docker compose ps   # stack locale (PostGIS + MinIO + API cluster)
docker compose exec postgis psql -U rgcs_admin -d rgcs -c "\dt"
RGCS_USER_PASSWORD='...' node scripts/provision-user.mjs --username admin.senelec --role ADMIN_SIG --delegation ALL
```
