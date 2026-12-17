# RGCS Field Collector — Cartographie Réseau BT (Senelec)

Application web terrain **100 % hors-ligne** (responsive Web & tablette Android 10 pouces) destinée à la cartographie du réseau électrique basse tension (BT) de **Senelec** au Sénégal (**9 789 postes HTA/BT** et **34 000 départs BT** sur 8 mois de collecte **M5–M12**), avec **interopérabilité bidirectionnelle Esri ArcGIS**.

L'ensemble de l'application est regroupé dans un composant React unique et autonome : **`src/App.jsx`** (React, Tailwind CSS, `lucide-react`, Leaflet).

## Fonctionnalités principales

- **Persistance 100 % hors-ligne** : stockage automatique dans **IndexedDB** (`RGCS_FIELD_COLLECTOR_DB`) avec repli automatique sur `localStorage`, file d'attente de synchronisation, indicateur de volume et bouton **Réinitialiser démo**.
- **Cloisonnement strict (« zéro cuisine interne »)** : aucune donnée financière (prix unitaire, marge, budget ou coût) n'est présente dans l'interface, les calculs ou les exports.
- **Connecteur & Échange ArcGIS (Esri)** :
  - Import réel de fichiers **GeoJSON** et **CSV géolocalisés** de Postes HTA/BT (avec modèles téléchargeables) + connecteur simulé **ArcGIS REST Feature Service** et journal de synchronisation.
  - Export **GeoJSON standard RFC 7946** (WGS84 / `EPSG:4326`, `[lon, lat]`) filtrable par lot N1, géométrie (Points / Lignes) et couche, avec prévisualisation, copie et conservation stricte de la chaîne de clés étrangères :
    `ID_POSTE → ID_TRANSFO → ID_TABLEAU_BT → ID_DEPART → ID_TRONCON → ID_SUPPORT → ID_BRANCHEMENT → ID_PDL → NUM_COMPTEUR`.
  - Export complémentaire **CSV normalisé** (**H2MC** / rapprochement **Lot 1 ANSD**) et **manifeste Photos** selon la convention `{DELEGATION}_{ID_POSTE}_{ID_DEPART}_{OBJET}_{ID_OBJET}_{DATE}.jpg`.
- **Ingénierie BT & Calculateur temps réel** : types de postes (`Aérien H61`, `Cabine maçonnée`, `Sur socle`, `Préfabriqué`), transfos (`50` à `630 kVA`), tableaux (`TUR`, `TIPI`, `T4800`), sections normalisées, distance **Haversine** automatique (ou ajustée), équilibrage des phases (`L1 / L2 / L3 / Triphasé`) et alerte technique de chute de tension au-delà de **700 m**.
- **Workflow terrain en deux temps** :
  - Validation **HSE** de démarrage (EPI obligatoires + habilitation électrique du binôme).
  - **Équipe Poste (18 équipes)** : qualification du poste, transfo, tableau BT, création des départs (**MADE LCI-400** ou coupure ciblée), étiquette câble obligatoire + photo et passage au statut *« Prêt pour relevé terrain »*.
  - **Équipe Départ (120 → 138 équipes)** : récupération stricte des départs *« Prêt pour relevé terrain »*, saisie des **12 objets normalisés** sur carte Leaflet, **simulateur scan code-barres Woyofal (11 chiffres)**, **mode saisie en rafale**, interdiction stricte du numéro de téléphone client et règles bloquantes en temps réel (zéro objet orphelin, doublon compteur, photo, GNSS `< 5 m`).
- **Signalement anomalies & fraudes (mode constat strict)** : circuits **Sécurité (48h)**, **Commercial (15j)** et **Réseau (15j)** avec photo obligatoire et géolocalisation automatique.
- **Autocontrôle Qualité N1 (10 superviseurs PROQUELEC)** : indicateurs **Q01 à Q08** (7 bloquants + 1 avertissement ingénierie), liste cliquable de correction directe et verrouillage du bouton de validation tant qu'une anomalie bloquante subsiste.
- **Dashboard COPIL** : suivi **A01** (M5–M12, pilote 5 % = 489 postes / 1 700 départs, croisière M6–M9 à 2 808 postes/mois), **A03** (productivité sur 26 jours ouvrés/mois), répartition des anomalies et suivi des réserves (**10 jours ouvrés**).
- **Ergonomie terrain** : symbologie SIG (continu aérien / pointillé souterrain, lignes de branchement automatiques, fond local vectoriel WGS84 hors-ligne) et bascule **Mode Plein Soleil** haute lisibilité.

## Données de démonstration intégrées

Le jeu de données couvre les 5 délégations (**Dakar / Guédiawaye**, **Thiès — DRCO**, **Kaolack — DRCE**, **Saint-Louis — DRN**, **Ziguinchor — DRS**) :
- **DRCE (Kaolack)** : lot propre et déjà **Validé N1** (prêt pour tester l'export GeoJSON/CSV immédiatement).
- **DRN (Saint-Louis)** : lot propre, **0 erreur bloquante** (prêt pour tester le clic de validation N1).
- **Dakar, DRCO, DRS** : contiennent des cas de test volontaires (doublon compteur `04128954321`, compteur orphelin, photo manquante, GPS `6,8 m > 5 m`, n° de série manquant, départ `> 700 m` avec déséquilibre `L1`, poste `PST-DKR-002` à qualifier).

## Démarrage local

```bash
npm install
npm run dev
```

Build de production :

```bash
npm run build
npm run preview
```

## Structure du dépôt

```text
├── index.html
├── package.json
├── vite.config.js
├── tailwind.config.js
├── postcss.config.js
└── src/
    ├── main.jsx
    ├── index.css
    └── App.jsx   # Application complète autonome (composant React unique)
```
