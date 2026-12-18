# Document de référence — Finalisation locale & mise en production

**Projet :** RGCS Field Collector — Senelec (Lot 2)  
**Version de base :** `2.0.0` (Lots A, B et C implémentés)  
**Branche Git :** `arena/92afabf9-senreseau` (commit de référence `fb4fb28`)  
**Objet :** Recenser de façon exhaustive et exploitable les points d'attention, adaptateurs temporaires et limites techniques de la sandbox à finaliser sur l'environnement local (poste développeur, serveur cible, portail ArcGIS et tablettes Android 10").

---

## 1. Périmètre déjà validé vs périmètre à finaliser

### 1.1 Déjà validé en sandbox (`fb4fb28`)
- `npm run check` (`tsc --noEmit && vitest run && vite build`) : **0 erreur TypeScript**, **26/26 tests Vitest réussis** (`tests/lotA.domain.test.ts`, `tests/lotB.arcgis_storage.test.ts`, `tests/lotC.map_native_scale.test.ts`), build Vite production réussi.
- `bash -n infra/gdal/export_gdb.sh && node --check server/*.mjs` : syntaxe valide.
- Contrôle en direct HTTP sur le serveur local (`0.0.0.0:8787`) proxifié par Vite (`0.0.0.0:5173`) : routes frontend, PWA, `/api/health`, authentification JWT, `/api/ogc/collections` (401 sans jeton), `/api/audit`, `/api/dedup/bloom` et rejet HTTP 400 des numéros de téléphone sur `/api/sync/push`.

### 1.2 Règles impératives à préserver lors de la finalisation
1. **Zéro donnée financière** dans le code, les tests, les configurations et les exports (vérifié automatiquement par `tests/lotC.map_native_scale.test.ts`).
2. **Interdiction stricte des numéros de téléphone clients** côté client et côté serveur (`containsSenegalPhoneServer` / `findPhoneInObject`), sans créer de faux positifs sur les numéros de série à 11 chiffres.
3. **Mode constat strict** sur les anomalies : aucune manœuvre d'ouvrage par les agents terrain (renvoi vers le point focal réseau Senelec).
4. **Aucun secret ni jeton codé en dur** dans le dépôt Git (`.env` ignoré).
5. **Compatibilité Esri ArcGIS & OGC** (`EPSG:4326` ↔ `EPSG:32628`, `GlobalID`, GeoPackage 1.3, Shapefile `.zip`, FileGDB `.gdb`, OGC API Features, ArcGIS REST).

---

## 2. Outils absents de la sandbox à installer localement

| Outil / composant | Rôle | Chantiers concernés |
|---|---|---|
| **Docker & Docker Compose** | Exécution de la stack PostGIS, MinIO, Martin, GDAL et API | `FIN-01` à `FIN-04`, `FIN-09` |
| **PostgreSQL / PostGIS (`psql`)** | Administration SQL, migration et tests d'intégration réels | `FIN-01` |
| **GDAL (`ogr2ogr`) + `zip`** | Conversion GeoPackage (`.gpkg`) → File Geodatabase (`.gdb.zip`) | `FIN-03` |
| **`sqlite3` CLI** (optionnel) | Inspection directe des fichiers `.sqlite`, `.gpkg` et `.mbtiles` | `FIN-01`, `FIN-10` |
| **JDK 17 + Android Studio / Gradle / SDK / ADB** | Compilation, signature et déploiement APK/AAB Android 13+ | `FIN-14` à `FIN-16` |
| **Paquet `@capacitor/android`** | Plateforme Android Capacitor 6 (non installée dans `package.json`) | `FIN-14` |
| **Paquet `@aws-sdk/client-s3`** (ou client S3 équivalent) | Stockage réel des photos sur MinIO / S3 | `FIN-02` |
| **Chromium / Playwright** | Tests E2E navigateur réel, WebGL MapLibre, repli Leaflet 2D | `FIN-17` |
| **Tablette Android 10" (Android 13+) + MDM** | Tests GNSS L1/L5, caméra code-barres, microSD, `FLAG_SECURE`, *Device Owner* | `FIN-14` à `FIN-16` |
| **Accès ArcGIS Online / Enterprise Senelec** | Enregistrement `clientId` OAuth2 PKCE et tests de synchronisation réels | `FIN-08`, `FIN-09` |

---

## 3. Vue d'ensemble et priorisation

- **P0 — Bloquant production / sécurité / données** : obligatoire avant tout pilote terrain réel (M5).
- **P1 — Important (fiabilité, offline, Android, SIG)** : à boucler avant le déploiement à grande échelle (148 tablettes).
- **P2 — Confort, optimisation et gouvernance** : améliorations ciblées et jalons ateliers Senelec.

| ID | Domaine | Priorité | Sujet | Fichiers principaux |
|---|---|---|---|---|
| `FIN-01` | Backend | **P0** | Adaptateur PostgreSQL/PostGIS réel + parité de schéma SQL | `server/db.mjs`, `infra/postgis/schema.sql`, `server/index.mjs` |
| `FIN-02` | Backend | **P0** | Stockage objet photos S3 / MinIO réel | `server/storage.mjs`, `package.json`, `.env.example` |
| `FIN-03` | Backend / SIG | **P1** | Pont `ogr2ogr` pour export FileGDB (`.gdb.zip`) | `server/gis.mjs`, `infra/gdal/export_gdb.sh`, `docker-compose.yml` |
| `FIN-04` | Infra | **P0** | `Dockerfile` production, TLS, healthchecks et sauvegardes | `docker-compose.yml`, `Dockerfile` (à créer) |
| `FIN-05` | Sécurité | **P0** | Désactivation de la session auto `admin.sig` hors-ligne en production | `src/App.tsx`, `src/components/AuthModal.tsx` |
| `FIN-06` | Sécurité | **P0** | Retrait du mot de passe démo de repli & provisionnement comptes / SSO | `server/auth.mjs`, `server/db.mjs`, `server/index.mjs` |
| `FIN-07` | Sécurité | **P0** | Durcissement HTTP : CORS, anti-SSRF proxy ArcGIS, rate-limit, logout | `server/index.mjs`, `server/auth.mjs` |
| `FIN-08` | ArcGIS | **P1** | Callback OAuth 2.0 PKCE, échange de code et renouvellement de jeton | `src/arcgis/restClient.ts`, `src/components/ArcGisConnector.tsx` |
| `FIN-09` | SIG / Carto | **P1** | Licences fonds Esri, bascule Martin MVT et `glyphs` auto-hébergés | `src/components/FieldMap.tsx`, `docker-compose.yml` |
| `FIN-10` | SIG / Offline | **P1** | Remplissage réel des packs MBTiles/PMTiles & branchement `pmtilesUrl` | `server/gis.mjs`, `server/index.mjs`, `src/components/OfflineTilesModal.tsx`, `src/App.tsx` |
| `FIN-11` | Client / CDP | **P1** | Chiffrement AES-GCM 256 réel au repos, écriture incrémentale & migration v1 | `src/storage/normalizedDb.ts`, `src/App.tsx` |
| `FIN-12` | Client / UX | **P1** | Persistance `deletedIdsQueue` & scission de tronçon complète | `src/App.tsx`, `src/storage/normalizedDb.ts` |
| `FIN-13` | PWA | **P1** | Icônes manifest, précachage des bundles hachés & quota `TILE_CACHE` | `public/manifest.webmanifest`, `public/sw.js`, `vite.config.ts` |
| `FIN-14` | Android | **P1** | Génération & compilation projet Capacitor Android 6 (plugins + manifest) | `capacitor.config.ts`, `android-native/*`, `package.json` |
| `FIN-15` | Android | **P0** | URL API configurable en mode natif (sortir du `/api/...` relatif) | `src/api/client.ts`, `src/native/androidBridge.ts` |
| `FIN-16` | Android / GNSS | **P1** | Repli `location`, GNSS Bluetooth externe, `clearAppStorage` & restrictions MDM | `src/native/androidBridge.ts`, `android-native/*`, `src/App.tsx` |
| `FIN-17` | Qualité / QA | **P1** | Tests E2E Playwright/Chromium, WebGL/Leaflet & charge PostGIS réelle | `tests/` (E2E à ajouter), `.github/workflows/ci.yml` |
| `FIN-18` | Gouvernance | **P2** | Atelier Senelec (`Q02–Q06`, `Q08`), corrections PDF & clôture M13 | `src/domain/constants.ts`, configuration qualité serveur |

---

## 4. Fiches détaillées des chantiers

### A. Backend & infrastructure de production

#### `FIN-01` — Adaptateur PostgreSQL/PostGIS réel et parité de schéma (`P0`)
- **État actuel :** `pg` (`^8.13.1`) est déjà déclaré dans `package.json`, mais `server/db.mjs` instancie toujours `DatabaseSync` (`node:sqlite`). Lorsque `DATABASE_URL` est défini, `this.engine` vaut uniquement `'postgis-configured-sqlite-fallback'`. De plus, `infra/postgis/schema.sql` présente quelques écarts par rapport aux tables SQLite de `server/db.mjs` :
  - colonnes absentes dans `rgcs_entities` : `reviewed_at`, `reviewed_by`, `review_comment`, `photo_rejected`, `photo_reject_reason` ;
  - tables absentes dans `schema.sql` : `rgcs_photos_meta`, `rgcs_kv_state`, `rgcs_n1_validations`, `rgcs_mdm_wipes` (et `serial_index` est remplacé par l'index unique partiel `idx_rgcs_unique_meter_serial`, ce qui est préférable en PostgreSQL) ;
  - `parent_id REFERENCES rgcs_entities(id) ON DELETE CASCADE` impose un ordre d'insertion parent avant enfant lors d'un `/api/sync/push` en lot.
- **À faire localement :**
  1. Compléter `infra/postgis/schema.sql` (ou adopter un gestionnaire de migrations SQL versionnées) pour aligner les tables et colonnes avec `server/db.mjs`, et passer la contrainte `parent_id` en `DEFERRABLE INITIALLY DEFERRED` (ou trier topologiquement les entités dans `sync/push`).
  2. Rendre l'interface de persistance asynchrone (`async`/`await` dans `server/index.mjs`) et implémenter `PgRgcsDatabase` (via `pg.Pool`) activé automatiquement lorsque `DATABASE_URL` commence par `postgres://` ou `postgresql://`, tout en conservant `RgcsDatabase` (SQLite) pour les tests unitaires et le mode autonome.
  3. Gérer explicitement les conflits d'unicité PostgreSQL (`23505` sur `idx_rgcs_unique_meter_serial`) pour retourner le même format `conflicts` que SQLite.
  4. Refuser le démarrage avec une erreur explicite (ne pas basculer sur SQLite) si `NODE_ENV=production` et `DATABASE_URL` est vide.
- **Critère d'acceptation :** exécution des suites `lotB` et `lotC` (148 tablettes concurrentes) contre un conteneur PostGIS 16/3.4 sans erreur ni perte de données ; `/api/health` renvoie `engine: "postgis"`.

#### `FIN-02` — Stockage objet S3 / MinIO réel (`P0`)
- **État actuel :** `server/storage.mjs` (`PhotoObjectStore`) écrit les binaires dans `server/data/photos/*.bin` (+ `.meta.json`). La variable `S3_ENDPOINT` ne fait que basculer le libellé retourné à `'s3-staging-local'`.
- **À faire localement :**
  1. Installer `@aws-sdk/client-s3` (et `@aws-sdk/s3-request-presigner` si téléchargement direct souhaité).
  2. Ajouter dans `.env.example` et `docker-compose.yml` : `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE=true` (requis pour MinIO).
  3. Implémenter `S3PhotoObjectStore` (`PutObjectCommand`, `GetObjectCommand`, `DeleteObjectCommand`, `HeadBucketCommand` au démarrage) et sélectionner automatiquement S3 si `S3_ENDPOINT` est renseigné.
  4. Vérifier que le chiffrement côté serveur (SSE-S3 / SSE-KMS) est activé sur le bucket de production (§6.4 CDP).
- **Critère d'acceptation :** upload/lecture/suppression d'une photo via `/api/photos` visible dans la console MinIO (`:9001`), aucun fichier `.bin` écrit dans `server/data/photos`.

#### `FIN-03` — Export FileGDB (`.gdb.zip`) via GDAL (`P1`)
- **État actuel :** `exportFileGeodatabaseViaGdal` dans `server/gis.mjs` exécute `ogr2ogr` et `zip` localement et renvoie HTTP `501` si absents. Dans `docker-compose.yml`, `gdal` est un conteneur séparé (`sleep infinity`) non invoqué par le conteneur `api` (`node:22-alpine`), et `infra/gdal/export_gdb.sh` suppose aussi la présence de `zip` dans l'image `ghcr.io/osgeo/gdal:ubuntu-small-latest` (à vérifier).
- **À faire localement :**
  - **Option recommandée :** installer `gdal-tools` / `gdal-bin` + `zip` dans le `Dockerfile` du service `api` (base Debian `node:22-bookworm-slim` plus simple que `alpine` pour le pilote `OpenFileGDB` en écriture — GDAL ≥ 3.6).
  - **Option alternative :** exposer un micro-worker interne dans le conteneur `gdal` (sans exposition de port externe) appelé par `api` avec un volume partagé.
  - Vérifier le contenu du `.gdb.zip` généré dans **ArcGIS Pro** et **QGIS** (géométries points/lignes, SRID `EPSG:32628`, accents UTF-8).
- **Critère d'acceptation :** `GET /api/exports/gdb?crs=EPSG:32628` retourne HTTP `200` (`application/zip`) ouvrable dans ArcGIS Pro.

#### `FIN-04` — `Dockerfile` de production, TLS et exploitation (`P0`)
- **État actuel :** `docker-compose.yml` monte `.:/app` dans `api` (sans `Dockerfile` dédié), n'inclut pas de reverse proxy TLS ni de service servant le frontend `dist/`, et expose les ports `5432`, `9000`, `9001`, `3000`, `8787` sur l'hôte.
- **À faire localement :**
  1. Créer un `Dockerfile` multi-étapes (build frontend Vite `dist/` + image runtime Node 22 avec `npm ci --omit=dev`, utilisateur non-root, sans `.git` ni tests).
  2. Retirer le montage `.:/app` et les ports internes exposés (`5432`, `9000`, `9001`, `3000`) en production ; placer un reverse proxy **Nginx / Caddy / Traefik** en HTTPS (TLS 1.2+) devant l'UI statique, `/api/*` et `/tiles/*` (Martin).
  3. Ajouter des `healthcheck` sur `postgis`, `minio` et `api` (`condition: service_healthy`).
  4. Mettre en place une politique de sauvegarde chiffrée et testée (`pg_dump` / WAL + réplication ou snapshot MinIO).
- **Critère d'acceptation :** `docker compose up -d` démarre toute la stack en `healthy`, accessible uniquement en HTTPS sur le port 443.

---

### B. Sécurité, authentification & conformité CDP (§6.4)

#### `FIN-05` — Désactivation de la session par défaut `admin.sig` (`P0`)
- **État actuel :** `src/App.tsx` initialise l'état `session` (si `localStorage['rgcs_session_v2']` est absent) sur un compte local hors-ligne `admin.sig` afin de permettre la prévisualisation immédiate sans mur de connexion.
- **À faire localement :**
  1. En production (`import.meta.env.PROD` ou variable `VITE_ENABLE_DEMO_SESSION !== 'true'`), initialiser `session` à `null` et afficher obligatoirement `AuthModal` (mode serveur JWT) tant qu'aucune session valide n'est ouverte.
  2. Interdire le basculement libre de profil hors-ligne en production ; conserver la reconnexion hors-ligne uniquement via un jeton/session préalablement authentifié (avec vérification de date d'expiration et code PIN/biométrie tablette).
  3. S'assurer que la signature de la charte CDP (`charterAccepted`) bloque toute saisie ou synchronisation tant qu'elle n'est pas validée côté serveur (`POST /api/auth/charter`).
- **Critère d'acceptation :** un chargement du build production dans un profil navigateur vierge affiche l'écran de connexion et aucune donnée métier n'est accessible avant authentification.

#### `FIN-06` — Mot de passe démo, secret JWT et gestion des comptes (`P0`)
- **État actuel :** dans `server/auth.mjs`, `getJwtSecret()` bascule sur un secret éphémère aléatoire si `RGCS_JWT_SECRET` est vide (ce qui invalide tous les jetons à chaque redémarrage). `getDemoUsersSeed()` contient une valeur de repli codée en dur lorsque `RGCS_DEMO_PASSWORD` est vide et `RGCS_ALLOW_DEMO_USERS !== 'false'`. En outre, aucune route admin ni script CLI ne permet encore de créer de vrais utilisateurs lorsque `RGCS_ALLOW_DEMO_USERS=false`.
- **À faire localement :**
  1. Supprimer la valeur de repli codée en dur dans `getDemoUsersSeed()` : si `RGCS_ALLOW_DEMO_USERS === 'true'` et `RGCS_DEMO_PASSWORD` est vide, lever une erreur explicite au démarrage (ou générer un mot de passe affiché une fois en log de dev).
  2. Inverser la logique par défaut en production : n'activer les comptes de démo **que** si `RGCS_ALLOW_DEMO_USERS === 'true'` (et jamais si `NODE_ENV=production`).
  3. Exiger `RGCS_JWT_SECRET` (≥ 32 octets) au démarrage en production (arrêt immédiat si absent).
  4. Ajouter un script d'import CSV/CLI (ex. `scripts/provision-users.mjs`) et/ou une route `POST /api/auth/users` (`ADMIN_SIG` uniquement) + réinitialisation de mot de passe pour les 291 utilisateurs réels, ou brancher le fournisseur d'identité Senelec (**OIDC / SAML / LDAP**).
- **Critère d'acceptation :** le serveur démarre avec `RGCS_ALLOW_DEMO_USERS=false`, un compte admin initial est provisionné via CLI, et le démarrage échoue si `RGCS_JWT_SECRET` manque en `NODE_ENV=production`.

#### `FIN-07` — Durcissement HTTP de l'API (`P0`)
- **État actuel :** `server/index.mjs` envoie `Access-Control-Allow-Origin: *` sur toutes les réponses, n'applique pas de rate-limiting sur `/api/auth/login`, ne filtre pas l'hôte cible `body.featureServerUrl` dans `POST /api/arcgis/proxy/*` (risque **SSRF** si un compte `EXPORT_ROLES` est compromis), et ne révoque pas un JWT isolé lors de la déconnexion (seule la révocation globale du compte via `user.revoked` est vérifiée).
- **À faire localement :**
  1. Remplacer `*` par une liste blanche d'origines (`ALLOWED_ORIGINS` incluant le domaine web et `https://localhost` / `capacitor://localhost` pour Android).
  2. Restreindre `/api/arcgis/proxy/*` à une liste blanche de domaines/préfixes HTTPS (`ARCGIS_ALLOWED_HOSTS`) et bloquer les adresses privées/loopback/link-local (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `::1`), sauf mode `useLocalMock` explicitement autorisé hors production (`RGCS_ALLOW_ARCGIS_MOCK=true`).
  3. Ajouter une limitation de débit sur `/api/auth/login` (ex. 10 tentatives / 15 min par IP + identifiant) et des en-têtes de sécurité (`X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Strict-Transport-Security`, `Referrer-Policy`).
  4. Ajouter un `jti` aux JWT + table de révocation (ou couple *access token* court + *refresh token* rotatif) pour prendre en charge une déconnexion explicite.
  5. Vérifier le plafonnement des paramètres de pagination (`limit` sur `/api/ogc/collections/:id/items` et `/api/audit`).
- **Critère d'acceptation :** tests de sécurité confirmant rejet CORS d'une origine inconnue, rejet HTTP 400/403 d'une URL interne sur `/api/arcgis/proxy/test`, et HTTP 429 après excès de tentatives sur `/api/auth/login`.

---

### C. Interopérabilité ArcGIS & SIG

#### `FIN-08` — Flux OAuth 2.0 PKCE complet avec ArcGIS (`P1`)
- **État actuel :** `src/arcgis/restClient.ts` génère la paire PKCE (`generatePkcePair`) et l'URL d'autorisation (`buildArcGisAuthorizeUrl`), mais la gestion du retour OAuth (`?code=...&state=...`), l'échange contre un jeton (`POST /sharing/rest/oauth2/token` avec `code_verifier`) et le rafraîchissement automatique du jeton ne sont pas encore câblés.
- **À faire localement :**
  1. Enregistrer l'application dans le portail ArcGIS Enterprise/Online de Senelec (URL de redirection web + schéma URI Android si usage direct sur tablette) pour obtenir le `clientId`.
  2. Stocker `codeVerifier` et `state` dans `sessionStorage` avant redirection, ajouter le gestionnaire de callback (vérification stricte de `state`, échange via `/sharing/rest/oauth2/token` — idéalement relayé par un endpoint backend si nécessaire), puis nettoyer l'URL.
  3. Implémenter le renouvellement silencieux via `refresh_token` et la gestion d'erreur `498` (jeton invalide/expiré propre à ArcGIS REST).
  4. Tester contre un vrai `FeatureServer` Senelec : pagination (`exceededTransferLimit`), domaines codés (`codedValues`), `applyEdits` (`rollbackOnFailure`), `addAttachment`, `gdbVersion` et `createReplica` (`syncEnabled: true`).
- **Critère d'acceptation :** connexion OAuth2 PKCE complète sans copier-coller manuel de jeton, puis synchronisation aller-retour d'un poste test + photo vers le `FeatureServer` cible.

#### `FIN-09` — Fonds de carte Esri, tuiles Martin MVT et `glyphs` hors-ligne (`P1`)
- **État actuel :** `src/components/FieldMap.tsx` utilise les services raster Esri `World_Street_Map` et `World_Imagery` (sans clé, `maxzoom: 18`) ainsi que `https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf` pour les `glyphs` de la couche `meters-cluster-count` (uniquement lorsque `isOnline` est vrai).
- **Rappels de licence & cycle de vie :**
  - Les fonds Esri requièrent une licence ArcGIS en usage commercial/production.
  - Les services raster legacy `World_Street_Map` sont programmés pour retraite en **décembre 2029** (première phase en **mars 2028**).
- **À faire localement :**
  1. Brancher le serveur de tuiles vectorielles **Martin** (`docker-compose.yml`, port `3000`, vue `v_rgcs_tiles` déjà présente dans `infra/postgis/schema.sql`) comme source de couche réseau Senelec (ou basemap).
  2. Héberger localement les polices PBF (`glyphs`, ex. `Noto Sans Regular`) sur le serveur web ou le reverse proxy afin de ne pas dépendre de `demotiles.maplibre.org` et d'afficher les compteurs de clusters même en réseau restreint.
  3. Si des fonds Esri restent utilisés en production, basculer vers le service de basemaps vectoriels sous clé/licence ArcGIS Senelec.
- **Critère d'acceptation :** aucun appel réseau sortant vers `demotiles.maplibre.org` ; affichage fluide des tuiles Martin et des compteurs de clusters en réseau interne fermé.

#### `FIN-10` — Packs hors-ligne MBTiles / PMTiles réels (`P1`)
- **État actuel :**
  - `buildMbTilesBuffer` (`server/gis.mjs`) crée un conteneur MBTiles 1.3 SQLite valide (`application_id = 0x4D504258`), mais `POST /api/tiles/mbtiles` (`server/index.mjs`) ne lui passe pas de tableau `tiles` : le fichier généré est un **squelette vide** (métadonnées uniquement). De plus, l'en-tête HTTP renvoyé est `Content-Type: application/vnd.mapbox-vector-tile` alors que `metadata.format` vaut `'png'` (préférer `application/vnd.sqlite3` ou `application/octet-stream`).
  - En mode hors-ligne pur (sans `session.token`), `OfflineTilesModal.tsx` enregistre une entrée de pack factice (`sizeBytes = 4096`, `tileCount = 256`).
  - `FieldMap.tsx` accepte la prop `pmtilesUrl` et enregistre le protocole `pmtiles://`, mais `src/App.tsx` ne lui transmet pas encore d'URL sélectionnée, et aucun lecteur `.mbtiles` local (via `sql.js` ou serveur HTTP natif/plugin Capacitor sur microSD) n'est branché.
- **À faire localement :**
  1. Générer les archives **PMTiles** (format recommandé pour MapLibre Web & mobile sans serveur local) ou **MBTiles** par délégation / SD / poste avec des outils dédiés (`tippecanoe`, `planetiler`, `pmtiles` CLI) à partir des données OSM Sénégal + orthophotos autorisées Senelec.
  2. Servir ces archives `.pmtiles` via MinIO/Nginx avec support **HTTP Range requests** (`Accept-Ranges: bytes`) et/ou copier les fichiers dans le dossier microSD Android (`getMicroSdTilePath`).
  3. Câbler la sélection d'un pack actif dans `OfflineTilesModal.tsx` → `src/App.tsx` → `pmtilesUrl` de `FieldMap.tsx`, corriger le `Content-Type` de `/api/tiles/mbtiles`, et désactiver la création d'un faux pack de 4 096 o lorsqu'aucun fichier n'a été téléchargé.
- **Critère d'acceptation :** en mode avion complet (après téléchargement du pack d'une SD), le fond de carte s'affiche du zoom 12 au zoom 18 sans erreur réseau.

---

### D. Stockage client, synchronisation & UX terrain

#### `FIN-11` — Chiffrement AES-GCM 256 effectif au repos, écriture incrémentale & migration v1 (`P1`)
- **État actuel :** dans `src/storage/normalizedDb.ts` :
  - `encryptPayloadAesGcm` et `decryptPayloadAesGcm` fonctionnent et sont testés, mais `saveWorkspaceNormalized` ne chiffre pas les enregistrements (il écrit uniquement `kv.put(Boolean(encryptionPassphrase), 'encrypted')`).
  - L'encodage/décodage base64 utilise `String.fromCharCode(...b)`, ce qui peut provoquer une `RangeError: Maximum call stack size exceeded` sur de très gros buffers (> quelques dizaines de Ko selon le moteur JS).
  - `saveWorkspaceNormalized` exécute `clear()` puis réinsère toutes les entités/photos/logs à chaque sauvegarde, alors que `putSingleEntity` existe déjà pour les écritures `O(1)`.
  - Aucune migration automatique depuis l'ancienne base v1 `RGCS_FIELD_COLLECTOR_DB` n'est effectuée, et `wipeAllLocalData()` supprime uniquement `RGCS_FIELD_COLLECTOR_V2` (pas l'éventuelle ancienne base `RGCS_FIELD_COLLECTOR_DB`).
- **À faire localement :**
  1. Passer la conversion base64 en boucle par blocs (ex. 8 192 octets).
  2. Lorsque la phrase secrète / clé de session est fournie, chiffrer réellement `entities`, `photos_meta`, `sync_queue`, `audit_logs`, `kv['meta']` et les `photo_blobs` (ou stocker une `CryptoKey` non extractible en mémoire dérivée au déverrouillage) et déchiffrer symétriquement dans `loadWorkspaceNormalized()`.
  3. Remplacer le `clear()` + réécriture complète par des mises à jour incrémentales (entités modifiées/supprimées uniquement) afin de rester fluide à > 10 000 entités sur tablette.
  4. Ajouter la détection/migration optionnelle depuis `RGCS_FIELD_COLLECTOR_DB` (si des tablettes de démonstration v1 existent) et ajouter sa suppression dans `wipeAllLocalData()`.
- **Critère d'acceptation :** inspection de `RGCS_FIELD_COLLECTOR_V2` dans DevTools : aucun texte métier lisible lorsque le chiffrement est actif ; rechargement réussi avec le mot de passe, refusé avec un mauvais mot de passe.

#### `FIN-12` — Persistance de `deletedIdsQueue` & scission de tronçon (`P1`)
- **État actuel :** dans `src/App.tsx` :
  - `deletedIdsQueue` est un simple `useState<string[]>([])` en mémoire : si l'utilisateur ferme ou recharge l'application avant de synchroniser, les suppressions locales ne seront pas propagées au serveur lors du prochain `/api/sync/push` (et les entités supprimées réapparaîtront au prochain pull).
  - `handleSplitTroncon` calcule le point de coupe au milieu géométrique `(premier + dernier sommet) / 2` (tolérance 500 m), rattache `second.parentId = t.id`, ne place pas automatiquement `t` (A) et `second` (B) dans `syncQueue`, et ne réaffecte pas les entités enfants (supports, coffrets, branchements) situées sur le segment B.
- **À faire localement :**
  1. Stocker `deletedIdsQueue` dans `WorkspaceState` (persisté dans IndexedDB `kv['meta']` ou dans le store `sync_queue` avec `action: 'DELETE'`).
  2. Faire passer la scission en mode interactif sur la carte (clic exact sur le tronçon à couper, ou sélection d'un support existant comme nœud de coupe).
  3. Ajouter les deux segments (A et B) dans `syncQueue` après la scission et proposer/calculer la réaffectation des enfants plus proches du segment B.
- **Critère d'acceptation :** supprimer une entité hors-ligne, recharger la page, se reconnecter et synchroniser → l'entité est bien supprimée côté serveur.

#### `FIN-13` — PWA installable & cache Service Worker maîtrisé (`P1`)
- **État actuel :** `public/manifest.webmanifest` ne contient pas de champ `icons` (requis pour l'invite d'installation PWA sur Chrome/Android). `public/sw.js` ne précache que `/`, `/index.html` et `/manifest.webmanifest` (pas les fichiers hachés `dist/assets/*.js` et `.css` générés par Vite), et `TILE_CACHE` n'a pas de plafond de taille ni de politique d'éviction.
- **À faire localement :**
  1. Ajouter les icônes RGCS/Senelec (`192x192`, `512x512`, variantes `any` et `maskable`) dans `public/icons/` et les référencer dans `public/manifest.webmanifest` (plus `<link rel="apple-touch-icon">` si besoin).
  2. Intégrer `vite-plugin-pwa` (Workbox `generateSW` ou `injectManifest`) pour précacher automatiquement tous les assets de `dist/assets/` dès l'installation.
  3. Plafonner `TILE_CACHE` (ex. `maxEntries: 5000` ou quota en Mo avec `ExpirationPlugin` LRU) et purger les caches lors de `wipeAllLocalData()`.
- **Critère d'acceptation :** audit Lighthouse PWA sans erreur sur le manifest ni sur le chargement initial hors-ligne après installation (mode avion).

---

### E. Application Android 10" (Capacitor 6), GNSS & MDM

#### `FIN-14` — Initialisation, intégration native & compilation Android (`P1`)
- **État actuel :** `capacitor.config.ts` et les sources Kotlin (`android-native/NmeaGnssPlugin.kt`, `android-native/MdmPolicyPlugin.kt`, `android-native/app_restrictions.xml`) sont prêts, mais le dossier `android/` n'est pas généré et `@capacitor/android` n'est pas encore installé.
- **À faire localement :**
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
  Puis dans le projet `android/` généré :
  1. Enregistrer les deux plugins dans `MainActivity.kt` (`registerPlugin(NmeaGnssPlugin::class.java)`, `registerPlugin(MdmPolicyPlugin::class.java)` avant `super.onCreate`).
  2. Dans `AndroidManifest.xml`, ajouter :
     - `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`, `INTERNET`, `ACCESS_NETWORK_STATE` (et `BLUETOOTH_CONNECT`/`BLUETOOTH_SCAN` si récepteur GNSS externe) ;
     - `<meta-data android:name="android.content.APP_RESTRICTIONS" android:resource="@xml/app_restrictions" />` ;
     - `android:allowBackup="false"` (§6.4 CDP : pas de sauvegarde cloud automatique des données terrain) ;
     - `android:usesCleartextTraffic="false"` (HTTPS obligatoire).
  3. Configurer `minSdk` (recommandé ≥ 30 pour `addNmeaListener(Executor, ...)` ou 33 pour Android 13+) et `signingConfigs` Release (keystore conservé hors Git).
  4. Compiler : `cd android && ./gradlew assembleRelease` (ou `bundleRelease`).
- **Critère d'acceptation :** APK/AAB signé installé via `adb install` sur tablette Android 10", démarrage sans crash (`adb logcat`).

#### `FIN-15` — Résolution dynamique de l'URL API sur Android natif (`P0`)
- **État actuel :** `src/api/client.ts` appelle des chemins relatifs (`/api/...`), adaptés au navigateur web et au proxy Vite. Dans Capacitor Android (`androidScheme: 'https'`), l'origine de la WebView est `https://localhost`, où aucun backend `/api` n'écoute.
- **À faire localement :**
  1. Ajouter une fonction `getApiBaseUrl()` dans `src/api/client.ts` résolvant par ordre de priorité : configuration MDM `apiBaseUrl` (`getMdmManagedConfig()`), surcharge de dev `VITE_API_BASE_URL`, puis chaîne vide `''` sur le web (mode relatif).
  2. Préfixer toutes les requêtes `fetch` (y compris `downloadGeoPackage`, `downloadFileGdb`, `downloadMbTiles` et les liens `remoteUrl` des photos retournés par l'API).
  3. Remplacer la valeur d'exemple `https://rgcs.senelec.sn` dans `android-native/app_restrictions.xml` par l'URL de production retenue.
- **Critère d'acceptation :** depuis l'APK installé sur tablette Android, la connexion JWT, la synchronisation et le téléchargement d'un GeoPackage atteignent le serveur distant HTTPS.

#### `FIN-16` — Finalisation GNSS (repli, Bluetooth externe) & MDM (`P1`)
- **État actuel :**
  - `src/native/androidBridge.ts` écoute uniquement l'événement `nmea` de `NmeaGnssPlugin` (et n'exploite pas encore l'événement `location` déjà émis par le plugin Kotlin en repli si une tablette n'émet pas `$GNGGA` en intérieur/sous couvert).
  - `NmeaGnssPlugin.kt` gère uniquement le GNSS interne (`GPS_PROVIDER`), pas les récepteurs GNSS externes Bluetooth SPP/RTK.
  - `MdmPolicyPlugin.clearAppStorage()` (qui nettoie `context.cacheDir`) n'est pas encore appelé depuis `androidBridge.ts` / `wipeAllLocalData()`, et les champs `allowExport`, `remoteWipe` et `maxRemoteDistanceM` retournés par `getMdmManagedConfig()` doivent être appliqués automatiquement au démarrage de `App.tsx`.
  - Sur Android < 11 (`Build.VERSION_CODES.R`), `addNmeaListener` n'est pas attaché (cohérent si le parc est Android 13+ ; à garder documenté).
- **À faire localement :**
  1. Brancher l'écouteur `location` comme repli temporaire lorsque aucune trame NMEA valide n'est reçue depuis > 5 s, en conservant la priorité aux trames `$GNGGA` valides.
  2. Exposer `clearNativeAppStorage()` dans `androidBridge.ts` et l'appeler dans `wipeAllLocalData()` (en complément d'un `getExternalFilesDirs("tiles")` si effacement complet de fin de mission M13).
  3. Lire `getMdmManagedConfig()` au démarrage de `App.tsx` (et écouter `ACTION_APPLICATION_RESTRICTIONS_CHANGED` si besoin) pour appliquer `maxRemoteDistanceM`, bloquer les exports si `allowExport === false`, et déclencher `wipeAllLocalData()` si `remoteWipe === true`.
  4. Ajouter si le cahier des charges retient des antennes externes un connecteur Bluetooth SPP (ou utiliser l'application fournisseur avec *Mock Location* autorisé par MDM).
  5. Valider sur tablette enrôlée MDM (*Device Owner* / Android Enterprise) : blocage des captures d'écran (`FLAG_SECURE`), `lockNow()`, et déclenchement d'un `remote_wipe` depuis la console MDM.
- **Critère d'acceptation :** PV de test matériel signé sur une tablette cible (précision GNSS 3–5 m, capture écran bloquée, verrouillage et effacement à distance vérifiés).

---

### F. Validation navigateur, qualité & gouvernance

#### `FIN-17` — Tests E2E navigateur réel & montée en charge (`P1`)
- **État actuel :** aucun navigateur headless (`chromium`/`playwright`) n'était disponible dans la sandbox. Les tests existants couvrent la logique métier, le backend HTTP et la charge synthétique (10 000 entités en mémoire, 148 tablettes sur SQLite), mais pas le rendu WebGL réel ni la caméra.
- **À faire localement :**
  1. Ajouter une suite **Playwright** exécutant :
     - connexion JWT + signature charte CDP ;
     - rendu **MapLibre GL JS** (WebGL activé) : bascule plan/satellite/offline, zoom sur cluster, pointillés souterrains, capture avec snapping, mode *Plein Soleil* ;
     - repli **Leaflet 2D** (contexte sans WebGL : `--disable-webgl`) ;
     - création des 12 types d'objets, blocage d'un numéro de téléphone dans un champ libre, validation N1, transition N2/N3, exports ;
     - vérification d'absence d'erreurs console non gérées et d'absence de fuite de données financières.
  2. Tester manuellement sur tablette Android HTTPS : scanner code-barres/QR (`BarcodeDetector` puis repli `@zxing/browser`), prise de photo + compression JPEG, rotation écran paysage 10".
  3. Rejouer les tests de charge (148 tablettes + volume cible de centaines de milliers / 2,3 M compteurs) contre la vraie instance **PostGIS** (vérification des temps de réponse, index GiST/GIN, construction du filtre de Bloom et taille mémoire).
  4. Étendre `.github/workflows/ci.yml` pour exécuter le job Playwright (et optionnellement un service PostGIS + lint Android).
- **Critère d'acceptation :** pipeline CI vert incluant `npm run check` + tests E2E Playwright + test d'intégration PostGIS.

#### `FIN-18` — Gouvernance Senelec, paramétrage Q01–Q08 & clôture M13 (`P2`)
- **État actuel :** `Q01` et `Q07` sont définis d'après l'offre Lot 2 ; `Q02–Q06` et `Q08` restent en attente de validation en atelier Senelec (modifiables dynamiquement via l'éditeur JSON qualité et `PUT /api/config/quality`).
- **À faire localement :**
  1. Figer les seuils et libellés définitifs `Q02–Q06` et `Q08` après l'atelier de cadrage Senelec et versionner le JSON retenu.
  2. Corriger dans le document d'offre PDF (hors application) les 5 anomalies internes relevées lors de l'audit avant soumission définitive à Senelec.
  3. Rédiger et répéter la procédure d'effacement/restitution de fin de mission **M13** (§6.4 CDP : révocation des comptes, ordres `mdm/wipe-device` sur les 148 tablettes, archivage chiffré du journal d'audit SHA-256, destruction contrôlée des copies temporaires).
- **Critère d'acceptation :** configuration JSON validée par procès-verbal d'atelier ; procédure M13 documentée et testée sur une tablette pilote.

---

## 5. Ordre d'exécution recommandé & checklist Go / No-Go

### Phase 1 — Socle serveur & sécurité (avant tout déploiement pilote)
- [ ] `FIN-01` : Adaptateur PostGIS réel + alignement `infra/postgis/schema.sql`
- [ ] `FIN-02` : Stockage photos MinIO / S3 réel
- [ ] `FIN-04` : `Dockerfile` production + reverse proxy TLS + healthchecks + sauvegardes
- [ ] `FIN-05` : Suppression de la session par défaut `admin.sig` en production
- [ ] `FIN-06` : Retrait du mot de passe démo de repli, `RGCS_JWT_SECRET` obligatoire, provisionnement comptes / SSO
- [ ] `FIN-07` : CORS strict, anti-SSRF sur `/api/arcgis/proxy/*`, rate-limit login, révocation JWT

### Phase 2 — SIG, ArcGIS & hors-ligne terrain
- [ ] `FIN-03` : Export FileGDB (`.gdb.zip`) via `ogr2ogr` opérationnel
- [ ] `FIN-08` : OAuth 2.0 PKCE complet + tests sur `FeatureServer` Senelec
- [ ] `FIN-09` : Martin MVT + `glyphs` auto-hébergés + validation licences fonds de carte
- [ ] `FIN-10` : Génération de vrais packs PMTiles/MBTiles + branchement `pmtilesUrl`
- [ ] `FIN-11` : Chiffrement AES-GCM 256 effectif au repos + écritures incrémentales + base64 par blocs
- [ ] `FIN-12` : Persistance `deletedIdsQueue` + scission interactive et mise en file synchro
- [ ] `FIN-13` : Icônes PWA + précachage Workbox + plafond `TILE_CACHE`

### Phase 3 — Android 10" & recette matérielle
- [ ] `FIN-15` : Résolution dynamique de l'URL API (`apiBaseUrl` MDM / env)
- [ ] `FIN-14` : Génération `android/`, enregistrement plugins Kotlin, `AndroidManifest.xml`, build signé
- [ ] `FIN-16` : Repli `location`, `clearAppStorage()`, restrictions MDM, tests GNSS & *Device Owner*

### Phase 4 — Validation & gouvernance
- [ ] `FIN-17` : Suite E2E Playwright (WebGL + repli Leaflet) + tests de charge PostGIS réels
- [ ] `FIN-18` : Seuils `Q02–Q06` / `Q08` validés en atelier + procédure M13

---

## 6. Commandes de référence pour la validation locale

```bash
# 1. Vérification TypeScript, tests unitaires/intégration/charge et build Vite
npm run check

# 2. Syntaxe backend et script GDAL
node --check server/*.mjs
bash -n infra/gdal/export_gdb.sh

# 3. Démarrage de la stack Docker locale (après création de .env depuis .env.example)
docker compose up -d --build
docker compose ps

# 4. Vérification PostGIS et test d'export FileGDB
docker compose exec postgis psql -U rgcs_admin -d rgcs -c "\dt"
docker compose exec gdal bash /scripts/export_gdb.sh /data/rgcs.gpkg /data/RGCS_Senelec.gdb EPSG:32628

# 5. Synchronisation et compilation Android (après npx cap add android)
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```
