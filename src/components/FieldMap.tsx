import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import {
  Check,
  Crosshair,
  DownloadCloud,
  Layers,
  Magnet,
  Navigation,
  Satellite,
  Edit3,
  Scissors,
  X,
} from 'lucide-react';
import { MAP_PRESETS, OBJECT_TYPE_MAP, SENEGAL_OUTLINE } from '../domain/constants';
import { snapPointToEntities } from '../domain/engineering';
import { computeCentroid, computePolygonAreaM2, getEntityGeometryType } from '../domain/utilityNetwork';
import type { AnomalyRecord, NetworkEntity, ObjectTypeKey } from '../domain/types';
import type { LiveGpsReading } from '../native/androidBridge';

let pmtilesRegistered = false;
function ensurePmtilesProtocol() {
  if (pmtilesRegistered || typeof window === 'undefined') return;
  try {
    const protocol = new Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
    pmtilesRegistered = true;
  } catch {
    // ignore duplicate
  }
}

function detectWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch {
    return false;
  }
}

export interface FieldMapProps {
  entities: NetworkEntity[];
  anomalies: AnomalyRecord[];
  selectedEntityId: string | null;
  selectedDepartId: string | null;
  onSelectEntity: (id: string) => void;
  captureMode: { type: ObjectTypeKey; geomOverride?: 'Polygon' } | null;
  draftCoords: [number, number][];
  onMapClick: (lat: number, lon: number, snappedToId?: string) => void;
  onFinishDraft: () => void;
  onCancelCapture: () => void;
  onSplitTroncon?: (tronconId: string, splitLat?: number, splitLon?: number) => void;
  onUpdateEntityGeometry?: (entityId: string, coords: [number, number][], lat: number, lon: number) => void;
  highlightedEntityIds?: Set<string>;
  barrierEntityIds?: Set<string>;
  onOpenOfflineTiles: () => void;
  isOnline: boolean;
  sunlightMode: boolean;
  mapViewRef: React.MutableRefObject<{ center: [number, number]; zoom: number; basemap?: string; presetId?: string }>;
  flyTarget: { lat: number; lon: number; zoom: number; ts: number } | null;
  layoutTick: number;
  errorEntityIds: Set<string>;
  liveGps: LiveGpsReading | null;
  pmtilesUrl?: string | null;
}

function buildMapLibreStyle(
  basemap: 'plan' | 'satellite' | 'offline',
  isOnline: boolean,
  pmtilesUrl?: string | null
): maplibregl.StyleSpecification {
  const sources: maplibregl.StyleSpecification['sources'] = {
    senegal: {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [SENEGAL_OUTLINE.map(([lat, lon]) => [lon, lat])] },
      },
    },
  };
  const layers: maplibregl.LayerSpecification[] = [
    { id: 'bg', type: 'background', paint: { 'background-color': '#dbeafe' } },
  ];

  if (isOnline && basemap === 'plan') {
    sources.esri_plan = {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Tiles © Esri',
    };
    layers.push({ id: 'esri-plan-layer', type: 'raster', source: 'esri_plan', maxzoom: 20 });
  } else if (isOnline && basemap === 'satellite') {
    sources.esri_sat = {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Imagery © Esri',
    };
    sources.esri_ref = {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 18,
    };
    layers.push({ id: 'esri-sat-layer', type: 'raster', source: 'esri_sat', maxzoom: 20 });
    layers.push({ id: 'esri-ref-layer', type: 'raster', source: 'esri_ref', maxzoom: 20, paint: { 'raster-opacity': 0.9 } });
  } else if (pmtilesUrl) {
    const url = pmtilesUrl.startsWith('pmtiles://') ? pmtilesUrl : `pmtiles://${pmtilesUrl}`;
    sources.local_pmtiles = { type: 'raster', url, tileSize: 256 };
    layers.push({ id: 'local-pmtiles-layer', type: 'raster', source: 'local_pmtiles', maxzoom: 20 });
  } else {
    layers.push({ id: 'senegal-fill', type: 'fill', source: 'senegal', paint: { 'fill-color': '#f1f5f9', 'fill-opacity': 0.9 } });
    layers.push({ id: 'senegal-line', type: 'line', source: 'senegal', paint: { 'line-color': '#475569', 'line-width': 1.5, 'line-dasharray': [4, 2] } });
  }

  return {
    version: 8,
    ...(isOnline ? { glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf' } : {}),
    sources,
    layers,
  };
}

export function FieldMap(props: FieldMapProps) {
  const {
    entities: rawEntities, anomalies, selectedEntityId, onSelectEntity, captureMode, draftCoords,
    onMapClick, onFinishDraft, onCancelCapture, onSplitTroncon, onUpdateEntityGeometry,
    highlightedEntityIds, barrierEntityIds, onOpenOfflineTiles,
    isOnline, mapViewRef, flyTarget, layoutTick, errorEntityIds, liveGps, pmtilesUrl,
  } = props;
  const entities = useDeferredValue(rawEntities);
  const [lfViewportTick, setLfViewportTick] = useState(0);
  const [lfCulledCount, setLfCulledCount] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mlMapRef = useRef<maplibregl.Map | null>(null);
  const lfMapRef = useRef<L.Map | null>(null);
  const lfLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const mlVertexMarkersRef = useRef<maplibregl.Marker[]>([]);
  const lfVertexMarkersRef = useRef<L.Marker[]>([]);
  const [engine, setEngine] = useState<'maplibre' | 'leaflet'>(() => (detectWebGL() ? 'maplibre' : 'leaflet'));
  const [basemap, setBasemap] = useState<'plan' | 'satellite' | 'offline'>('plan');
  const [presetId, setPresetId] = useState(() => mapViewRef.current?.presetId || 'dakar_medina');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [gpsStreaming, setGpsStreaming] = useState(false);
  const [splitTargetId, setSplitTargetId] = useState<string | null>(null);
  const [editingVerticesId, setEditingVerticesId] = useState<string | null>(null);
  const [showLayers, setShowLayers] = useState(false);
  const [layerVis, setLayerVis] = useState({ lines: true, points: true, meters: true, anomalies: true, polygons: true });
  const [zoom, setZoom] = useState(() => mapViewRef.current?.zoom || 16);

  const clickRef = useRef(onMapClick);
  const selectRef = useRef(onSelectEntity);
  const entitiesRef = useRef(entities);
  const snapRef = useRef(snapEnabled);
  clickRef.current = onMapClick;
  selectRef.current = onSelectEntity;
  entitiesRef.current = entities;
  snapRef.current = snapEnabled;

  // GeoJSON préparés pour MapLibre (lignes, polygones, points, compteurs clusterisés, brouillon, GPS, anomalies)
  const geoData = useMemo(() => {
    const polygonFeatures: GeoJSON.Feature[] = [];
    const lineFeatures: GeoJSON.Feature[] = [];
    const pointFeatures: GeoJSON.Feature[] = [];
    const meterFeatures: GeoJSON.Feature[] = [];

    for (const e of entities) {
      const def = OBJECT_TYPE_MAP[e.type];
      if (!def) continue;
      const isErr = errorEntityIds.has(e.id);
      const isSel = e.id === selectedEntityId;
      const isTraced = Boolean(highlightedEntityIds?.has(e.id));
      const isBarrier = Boolean(barrierEntityIds?.has(e.id));
      const gType = getEntityGeometryType(e);
      if (gType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3) {
        if (!layerVis.polygons) continue;
        const ring = e.coords.map(([lat, lon]) => [lon, lat]);
        if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
        polygonFeatures.push({
          type: 'Feature',
          id: e.id,
          geometry: { type: 'Polygon', coordinates: [ring] },
          properties: {
            id: e.id,
            code: e.code,
            type: e.type,
            color: isBarrier ? '#ef4444' : isSel ? '#facc15' : isTraced ? '#06b6d4' : def.color,
            fillOpacity: isSel ? 0.35 : 0.18,
          },
        });
      } else if (def.geom === 'LineString' && Array.isArray(e.coords) && e.coords.length >= 2) {
        if (!layerVis.lines) continue;
        lineFeatures.push({
          type: 'Feature',
          id: e.id,
          geometry: { type: 'LineString', coordinates: e.coords.map(([lat, lon]) => [lon, lat]) },
          properties: {
            id: e.id,
            code: e.code,
            type: e.type,
            color: isBarrier ? '#ef4444' : isSel ? '#facc15' : isTraced ? '#06b6d4' : (e.attrs?.color as string) || def.color,
            width: isSel ? 6 : isTraced ? 5 : e.type === 'BRANCHEMENT' ? 2 : 3.5,
            dashed: e.attrs?.modePose === 'souterrain' ? 1 : 0,
          },
        });
      } else if (e.type === 'COMPTEUR') {
        if (!layerVis.meters) continue;
        meterFeatures.push({
          type: 'Feature',
          id: e.id,
          geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
          properties: {
            id: e.id,
            code: e.code,
            label: e.label,
            color: isErr || isBarrier ? '#dc2626' : isTraced ? '#06b6d4' : e.attrs?.niveauTension === 'HTA' ? '#7c3aed' : '#059669',
            selected: isSel || isTraced ? 1 : 0,
            toConfirm: e.attachmentStatus === 'A_CONFIRMER' ? 1 : 0,
          },
        });
      } else {
        if (!layerVis.points) continue;
        pointFeatures.push({
          type: 'Feature',
          id: e.id,
          geometry: { type: 'Point', coordinates: [e.lon, e.lat] },
          properties: {
            id: e.id,
            code: e.code,
            type: e.type,
            label: e.label,
            color: isErr || isBarrier ? '#dc2626' : isTraced ? '#06b6d4' : def.color,
            radius: e.type === 'POSTE_HTA_BT' ? 10 : isSel || isTraced ? 9 : 6,
            selected: isSel || isTraced ? 1 : 0,
          },
        });
      }
    }

    const eMap = new Map(entities.map((e) => [e.id, e]));
    const anomalyFeatures: GeoJSON.Feature[] = layerVis.anomalies
      ? anomalies
          .map((a) => {
            const target = eMap.get(a.entityId);
            if (!target) return null;
            return {
              type: 'Feature' as const,
              geometry: { type: 'Point' as const, coordinates: [target.lon, target.lat] },
              properties: { id: a.entityId, circuit: a.circuit, motif: a.motif },
            };
          })
          .filter(Boolean) as GeoJSON.Feature[]
      : [];

    const draftFeatures: GeoJSON.Feature[] = [];
    if (draftCoords.length === 1) {
      draftFeatures.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [draftCoords[0][1], draftCoords[0][0]] }, properties: {} });
    } else if (draftCoords.length >= 3 && captureMode?.geomOverride === 'Polygon') {
      const ring = [...draftCoords.map(([la, lo]) => [lo, la]), [draftCoords[0][1], draftCoords[0][0]]];
      draftFeatures.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} });
    } else if (draftCoords.length >= 2) {
      draftFeatures.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: draftCoords.map(([la, lo]) => [lo, la]) }, properties: {} });
    }

    const gpsFeatures: GeoJSON.Feature[] = liveGps
      ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [liveGps.lon, liveGps.lat] }, properties: {} }]
      : [];

    return {
      polygons: { type: 'FeatureCollection' as const, features: polygonFeatures },
      lines: { type: 'FeatureCollection' as const, features: lineFeatures },
      points: { type: 'FeatureCollection' as const, features: pointFeatures },
      meters: { type: 'FeatureCollection' as const, features: meterFeatures },
      anomalies: { type: 'FeatureCollection' as const, features: anomalyFeatures },
      draft: { type: 'FeatureCollection' as const, features: draftFeatures },
      gps: { type: 'FeatureCollection' as const, features: gpsFeatures },
    };
  }, [entities, anomalies, selectedEntityId, errorEntityIds, highlightedEntityIds, barrierEntityIds, layerVis, draftCoords, captureMode, liveGps]);

  const geoDataRef = useRef(geoData);
  geoDataRef.current = geoData;

  const handleRawClick = (lat: number, lon: number) => {
    if (snapRef.current) {
      const snapped = snapPointToEntities(lat, lon, entitiesRef.current, 12);
      if (snapped.snappedTo) {
        clickRef.current(snapped.lat, snapped.lon, snapped.snappedTo.id);
        return;
      }
    }
    clickRef.current(lat, lon);
  };

  // --- MOTEUR 1 : MAPLIBRE GL JS (WebGL 60 fps + clustering + PMTiles) ---
  useEffect(() => {
    if (engine !== 'maplibre' || !containerRef.current) return undefined;
    ensurePmtilesProtocol();
    const init = mapViewRef.current || { center: [14.6845, -17.4505], zoom: 16 };

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: buildMapLibreStyle(basemap, isOnline, pmtilesUrl),
        center: [init.center[1], init.center[0]],
        zoom: init.zoom,
        minZoom: 5,
        maxZoom: 20,
      });
    } catch {
      setEngine('leaflet');
      return undefined;
    }

    mlMapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    const attachDataLayers = () => {
      const d = geoDataRef.current;
      if (!map.getSource('rgcs-lines')) {
        map.addSource('rgcs-polygons', { type: 'geojson', data: d.polygons });
        map.addSource('rgcs-lines', { type: 'geojson', data: d.lines });
        map.addSource('rgcs-points', { type: 'geojson', data: d.points });
        map.addSource('rgcs-meters', { type: 'geojson', data: d.meters, cluster: true, clusterMaxZoom: 15, clusterRadius: 42 });
        map.addSource('rgcs-anomalies', { type: 'geojson', data: d.anomalies });
        map.addSource('rgcs-draft', { type: 'geojson', data: d.draft });
        map.addSource('rgcs-gps', { type: 'geojson', data: d.gps });

        map.addLayer({
          id: 'polygons-fill',
          type: 'fill',
          source: 'rgcs-polygons',
          paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'fillOpacity'] },
        });
        map.addLayer({
          id: 'polygons-outline',
          type: 'line',
          source: 'rgcs-polygons',
          paint: { 'line-color': ['get', 'color'], 'line-width': 2.5 },
        });
        map.addLayer({
          id: 'lines-layer',
          type: 'line',
          source: 'rgcs-lines',
          filter: ['!=', ['get', 'dashed'], 1],
          paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': 0.9 },
        });
        map.addLayer({
          id: 'lines-layer-dashed',
          type: 'line',
          source: 'rgcs-lines',
          filter: ['==', ['get', 'dashed'], 1],
          paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': 0.9, 'line-dasharray': [3, 2] },
        });
        map.addLayer({
          id: 'meters-clusters',
          type: 'circle',
          source: 'rgcs-meters',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': ['step', ['get', 'point_count'], '#10b981', 25, '#0284c7', 100, '#7c3aed'],
            'circle-radius': ['step', ['get', 'point_count'], 15, 25, 20, 100, 26],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff',
          },
        });
        map.addLayer({
          id: 'meters-unclustered',
          type: 'circle',
          source: 'rgcs-meters',
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': ['get', 'color'],
            'circle-radius': ['case', ['==', ['get', 'selected'], 1], 8, 5],
            'circle-stroke-width': ['case', ['==', ['get', 'toConfirm'], 1], 2.5, 1.5],
            'circle-stroke-color': ['case', ['==', ['get', 'toConfirm'], 1], '#f59e0b', '#ffffff'],
          },
        });
        map.addLayer({
          id: 'points-layer',
          type: 'circle',
          source: 'rgcs-points',
          paint: {
            'circle-color': ['get', 'color'],
            'circle-radius': ['get', 'radius'],
            'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 2],
            'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], '#facc15', '#ffffff'],
          },
        });
        map.addLayer({
          id: 'anomalies-layer',
          type: 'circle',
          source: 'rgcs-anomalies',
          paint: {
            'circle-color': 'rgba(220,38,38,0.2)',
            'circle-radius': 14,
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#dc2626',
          },
        });
        map.addLayer({
          id: 'draft-line',
          type: 'line',
          source: 'rgcs-draft',
          paint: { 'line-color': '#0ea5e9', 'line-width': 3.5, 'line-dasharray': [2, 2] },
        });
        map.addLayer({
          id: 'draft-point',
          type: 'circle',
          source: 'rgcs-draft',
          paint: { 'circle-color': '#0ea5e9', 'circle-radius': 6, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
        });
        map.addLayer({
          id: 'gps-dot',
          type: 'circle',
          source: 'rgcs-gps',
          paint: { 'circle-color': '#2563eb', 'circle-radius': 7, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 },
        });
        if (map.getStyle()?.glyphs) {
          try {
            map.addLayer({
              id: 'meters-cluster-count',
              type: 'symbol',
              source: 'rgcs-meters',
              filter: ['has', 'point_count'],
              layout: {
                'text-field': ['get', 'point_count_abbreviated'],
                'text-font': ['Noto Sans Regular'],
                'text-size': 11,
              },
              paint: { 'text-color': '#ffffff' },
            });
          } catch {
            // Sans glyphs disponibles, les cercles de cluster restent pleinement visibles
          }
        }

        for (const lid of ['points-layer', 'meters-unclustered', 'meters-clusters', 'lines-layer', 'lines-layer-dashed', 'polygons-fill']) {
          map.on('mouseenter', lid, () => { map.getCanvas().style.cursor = 'pointer'; });
          map.on('mouseleave', lid, () => { map.getCanvas().style.cursor = ''; });
        }
      }
    };

    map.on('load', attachDataLayers);
    map.on('style.load', attachDataLayers);
    map.on('error', () => { /* ignore non-fatal offline tile/glyph fetch errors */ });
    map.on('moveend', () => {
      const c = map.getCenter();
      const z = Math.round(map.getZoom());
      setZoom(z);
      mapViewRef.current = { ...mapViewRef.current, center: [c.lat, c.lng], zoom: z };
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mlMapRef.current = null;
    };
  }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mise à jour style MapLibre
  useEffect(() => {
    const map = mlMapRef.current;
    if (!map || engine !== 'maplibre') return;
    map.setStyle(buildMapLibreStyle(basemap, isOnline, pmtilesUrl));
  }, [basemap, isOnline, pmtilesUrl, engine]);

  // Mise à jour sources GeoJSON MapLibre
  useEffect(() => {
    const map = mlMapRef.current;
    if (!map || engine !== 'maplibre') return;
    const set = (id: string, data: GeoJSON.GeoJSON) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data);
    };
    set('rgcs-polygons', geoData.polygons);
    set('rgcs-lines', geoData.lines);
    set('rgcs-points', geoData.points);
    set('rgcs-meters', geoData.meters);
    set('rgcs-anomalies', geoData.anomalies);
    set('rgcs-draft', geoData.draft);
    set('rgcs-gps', geoData.gps);
  }, [geoData, engine]);

  // Click capture / split mode awareness for MapLibre (update via ref!)
  const captureRef = useRef(captureMode);
  captureRef.current = captureMode;
  const splitTargetRef = useRef<string | null>(splitTargetId);
  splitTargetRef.current = splitTargetId;
  const splitCbRef = useRef(onSplitTroncon);
  splitCbRef.current = onSplitTroncon;
  useEffect(() => {
    const map = mlMapRef.current;
    if (!map || engine !== 'maplibre') return;
    const handler = (ev: maplibregl.MapMouseEvent) => {
      if (splitTargetRef.current && splitCbRef.current) {
        splitCbRef.current(splitTargetRef.current, ev.lngLat.lat, ev.lngLat.lng);
        setSplitTargetId(null);
        return;
      }
      if (captureRef.current) {
        handleRawClick(ev.lngLat.lat, ev.lngLat.lng);
        return;
      }
      if (map.getLayer('meters-clusters')) {
        const clusters = map.queryRenderedFeatures(ev.point, { layers: ['meters-clusters'] });
        if (clusters.length) {
          const cid = clusters[0].properties?.cluster_id;
          const src = map.getSource('rgcs-meters') as maplibregl.GeoJSONSource | undefined;
          const geom = clusters[0].geometry as GeoJSON.Point;
          if (src && cid !== undefined && geom?.coordinates) {
            void src.getClusterExpansionZoom(Number(cid)).then((z) => {
              map.easeTo({ center: geom.coordinates as [number, number], zoom: z });
            }).catch(() => {});
            return;
          }
        }
      }
      const interactive = ['points-layer', 'meters-unclustered', 'lines-layer', 'lines-layer-dashed', 'polygons-fill'].filter((id) => map.getLayer(id));
      if (interactive.length) {
        const feats = map.queryRenderedFeatures(ev.point, { layers: interactive });
        if (feats.length && feats[0].properties?.id) {
          selectRef.current(String(feats[0].properties.id));
        }
      }
    };
    map.on('click', handler);
    return () => { map.off('click', handler); };
  }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- MOTEUR 2 : FALLBACK LEAFLET 2D (si WebGL indisponible) ---
  useEffect(() => {
    if (engine !== 'leaflet' || !containerRef.current) return undefined;
    const init = mapViewRef.current || { center: [14.6845, -17.4505], zoom: 16 };
    const map = L.map(containerRef.current, { center: init.center, zoom: init.zoom, preferCanvas: true });
    lfMapRef.current = map;
    if (isOnline && basemap !== 'offline') {
      const url = basemap === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
      L.tileLayer(url, { maxNativeZoom: 18, maxZoom: 20, attribution: '© Esri' }).addTo(map);
    } else {
      L.polygon(SENEGAL_OUTLINE, { color: '#475569', weight: 1.5, fillColor: '#f1f5f9', fillOpacity: 0.9 }).addTo(map);
    }
    const grp = L.layerGroup().addTo(map);
    lfLayerGroupRef.current = grp;
    map.on('click', (ev: L.LeafletMouseEvent) => {
      if (splitTargetRef.current && splitCbRef.current) {
        splitCbRef.current(splitTargetRef.current, ev.latlng.lat, ev.latlng.lng);
        setSplitTargetId(null);
        return;
      }
      if (captureRef.current) handleRawClick(ev.latlng.lat, ev.latlng.lng);
    });
    map.on('moveend zoomend', () => setLfViewportTick((t) => t + 1));
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(containerRef.current);
    return () => {
      ro.disconnect();
      map.remove();
      lfMapRef.current = null;
    };
  }, [engine, basemap, isOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const grp = lfLayerGroupRef.current;
    const map = lfMapRef.current;
    if (!grp || !map || engine !== 'leaflet') return;
    grp.clearLayers();
    const bounds = map.getBounds().pad(0.25);
    const MAX_LEAFLET_POINTS = 2000;
    const zoom = map.getZoom();
    let renderedPoints = 0;
    let culled = 0;

    // Priorité d'affichage : polygones, lignes et postes HTA/BT d'abord, puis points secondaires
    const deferredPoints: NetworkEntity[] = [];
    for (const e of entities) {
      const def = OBJECT_TYPE_MAP[e.type];
      if (!def) continue;
      const gType = getEntityGeometryType(e);
      const isTraced = Boolean(highlightedEntityIds?.has(e.id));
      const isBarrier = Boolean(barrierEntityIds?.has(e.id));
      const isSelected = e.id === selectedEntityId;
      if (gType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3) {
        if (!isSelected && !isTraced && !bounds.contains([e.lat, e.lon])) continue;
        L.polygon(e.coords, {
          color: isBarrier ? '#ef4444' : isSelected ? '#facc15' : isTraced ? '#06b6d4' : def.color,
          weight: 2.5,
          fillOpacity: isSelected ? 0.32 : 0.18,
        })
          .on('click', () => !captureRef.current && selectRef.current(e.id))
          .addTo(grp);
      } else if (def.geom === 'LineString' && Array.isArray(e.coords) && e.coords.length >= 2) {
        if (!isSelected && !isTraced && !bounds.contains([e.lat, e.lon]) && !bounds.contains(e.coords[0])) continue;
        L.polyline(e.coords, {
          color: isBarrier ? '#ef4444' : isSelected ? '#facc15' : isTraced ? '#06b6d4' : (e.attrs?.color as string) || def.color,
          weight: isTraced || isSelected ? 4.5 : 3,
        })
          .on('click', () => !captureRef.current && selectRef.current(e.id))
          .addTo(grp);
      } else if (e.type === 'POSTE_HTA_BT' || isSelected || isTraced || isBarrier) {
        if (!isSelected && !isTraced && !bounds.contains([e.lat, e.lon])) continue;
        L.circleMarker([e.lat, e.lon], {
          radius: e.type === 'POSTE_HTA_BT' ? 8 : 6,
          color: '#fff',
          weight: 1.5,
          fillColor: errorEntityIds.has(e.id) || isBarrier ? '#dc2626' : isTraced ? '#06b6d4' : def.color,
          fillOpacity: 0.95,
        })
          .on('click', () => !captureRef.current && selectRef.current(e.id))
          .addTo(grp);
        renderedPoints += 1;
      } else {
        deferredPoints.push(e);
      }
    }
    for (const e of deferredPoints) {
      if (!bounds.contains([e.lat, e.lon])) continue;
      if (e.type === 'COMPTEUR' && zoom < 13 && deferredPoints.length > 500) {
        culled += 1;
        continue;
      }
      if (renderedPoints >= MAX_LEAFLET_POINTS) {
        culled += 1;
        continue;
      }
      const def = OBJECT_TYPE_MAP[e.type];
      L.circleMarker([e.lat, e.lon], {
        radius: 5,
        color: '#fff',
        weight: 1.2,
        fillColor: errorEntityIds.has(e.id) ? '#dc2626' : def.color,
        fillOpacity: 0.92,
      })
        .on('click', () => !captureRef.current && selectRef.current(e.id))
        .addTo(grp);
      renderedPoints += 1;
    }
    setLfCulledCount(culled);
  }, [entities, selectedEntityId, errorEntityIds, highlightedEntityIds, barrierEntityIds, engine, lfViewportTick]);

  // Édition de sommets (poignées déplaçables + clic droit pour supprimer) — MapLibre & Leaflet
  const updateGeomRef = useRef(onUpdateEntityGeometry);
  updateGeomRef.current = onUpdateEntityGeometry;
  useEffect(() => {
    mlVertexMarkersRef.current.forEach((m) => m.remove());
    mlVertexMarkersRef.current = [];
    lfVertexMarkersRef.current.forEach((m) => m.remove());
    lfVertexMarkersRef.current = [];

    if (!editingVerticesId || editingVerticesId !== selectedEntityId || !updateGeomRef.current) return;
    const target = entities.find((e) => e.id === editingVerticesId);
    if (!target || !Array.isArray(target.coords) || target.coords.length < 2) return;
    const isPoly = getEntityGeometryType(target) === 'Polygon';
    const minPts = isPoly ? 3 : 2;
    const coords = target.coords.slice();

    const commit = (next: [number, number][]) => {
      const [cLat, cLon] = computeCentroid(next);
      updateGeomRef.current?.(target.id, next, cLat, cLon);
    };

    if (engine === 'maplibre' && mlMapRef.current) {
      coords.forEach(([lat, lon], idx) => {
        const el = document.createElement('div');
        el.className = 'w-3.5 h-3.5 rounded-full bg-amber-400 border-2 border-slate-900 shadow cursor-move';
        el.title = `Sommet ${idx + 1} — glisser pour déplacer, double-clic pour supprimer`;
        el.addEventListener('dblclick', (ev) => {
          ev.stopPropagation();
          if (coords.length > minPts) commit(coords.filter((_, k) => k !== idx));
        });
        const marker = new maplibregl.Marker({ element: el, draggable: true })
          .setLngLat([lon, lat])
          .addTo(mlMapRef.current!);
        marker.on('dragend', () => {
          const p = marker.getLngLat();
          const next = coords.slice();
          next[idx] = [Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6))];
          commit(next);
        });
        mlVertexMarkersRef.current.push(marker);
      });
    } else if (engine === 'leaflet' && lfMapRef.current) {
      coords.forEach(([lat, lon], idx) => {
        const icon = L.divIcon({
          className: '',
          html: '<div style="width:12px;height:12px;border-radius:9999px;background:#fbbf24;border:2px solid #0f172a;cursor:move;"></div>',
          iconSize: [12, 12],
          iconAnchor: [6, 6],
        });
        const marker = L.marker([lat, lon], { draggable: true, icon }).addTo(lfMapRef.current!);
        marker.on('dragend', () => {
          const p = marker.getLatLng();
          const next = coords.slice();
          next[idx] = [Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6))];
          commit(next);
        });
        marker.on('dblclick', () => {
          if (coords.length > minPts) commit(coords.filter((_, k) => k !== idx));
        });
        lfVertexMarkersRef.current.push(marker);
      });
    }
    return () => {
      mlVertexMarkersRef.current.forEach((m) => m.remove());
      mlVertexMarkersRef.current = [];
      lfVertexMarkersRef.current.forEach((m) => m.remove());
      lfVertexMarkersRef.current = [];
    };
  }, [editingVerticesId, selectedEntityId, entities, engine]);

  // FlyTo + layout resize
  useEffect(() => {
    if (!flyTarget) return;
    if (mlMapRef.current) mlMapRef.current.flyTo({ center: [flyTarget.lon, flyTarget.lat], zoom: flyTarget.zoom, duration: 500 });
    if (lfMapRef.current) lfMapRef.current.flyTo([flyTarget.lat, flyTarget.lon], flyTarget.zoom, { duration: 0.5 });
  }, [flyTarget]);

  useEffect(() => {
    mlMapRef.current?.resize();
    lfMapRef.current?.invalidateSize();
  }, [layoutTick]);

  // Streaming GPS continu pendant tracé polyligne
  useEffect(() => {
    if (!gpsStreaming || !captureMode || !liveGps) return;
    const def = OBJECT_TYPE_MAP[captureMode.type];
    if (def.geom === 'LineString' || captureMode.geomOverride === 'Polygon') {
      clickRef.current(liveGps.lat, liveGps.lon);
    }
  }, [gpsStreaming, liveGps?.timestampIso, captureMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedEntity = useMemo(() => entities.find((e) => e.id === selectedEntityId) || null, [entities, selectedEntityId]);

  return (
    <div className={`relative w-full h-full bg-slate-200 overflow-hidden ${captureMode || splitTargetId ? 'rgcs-capture-cursor' : ''}`}>
      {splitTargetId && (
        <div className="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-extrabold shadow-xl flex items-center gap-3">
          <span>Cliquez sur la carte à l’endroit où scinder {splitTargetId}</span>
          <button type="button" onClick={() => setSplitTargetId(null)} className="px-2 py-0.5 rounded bg-amber-900/50 hover:bg-amber-900">Annuler</button>
        </div>
      )}
      <div ref={containerRef} className="w-full h-full" />

      {/* Barre d'outils carte (haut gauche) */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-24px)]">
        <select
          value={presetId}
          onChange={(e) => {
            setPresetId(e.target.value);
            const p = MAP_PRESETS.find((x) => x.id === e.target.value);
            if (p) {
              mlMapRef.current?.flyTo({ center: [p.center[1], p.center[0]], zoom: p.zoom, duration: 500 });
              lfMapRef.current?.flyTo(p.center, p.zoom);
            }
          }}
          className="px-2.5 py-1.5 rounded-lg bg-white/95 border border-slate-300 shadow text-xs font-bold text-slate-800"
          aria-label="Zone géographique"
        >
          {MAP_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>

        <div className="flex rounded-lg bg-white/95 border border-slate-300 shadow overflow-hidden text-xs font-bold">
          {(['plan', 'satellite', 'offline'] as const).map((bm) => (
            <button
              key={bm}
              type="button"
              onClick={() => setBasemap(bm)}
              className={`px-2.5 py-1.5 capitalize flex items-center gap-1 ${basemap === bm ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
            >
              {bm === 'satellite' && <Satellite className="w-3.5 h-3.5" />}
              {bm === 'plan' ? 'Plan' : bm === 'satellite' ? 'Satellite' : 'Hors-ligne'}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setSnapEnabled((s) => !s)}
          className={`px-2.5 py-1.5 rounded-lg border shadow text-xs font-bold flex items-center gap-1 ${snapEnabled ? 'bg-blue-600 text-white border-blue-600' : 'bg-white/95 text-slate-700 border-slate-300'}`}
          title="Accrochage topologique automatique (12 m)"
        >
          <Magnet className="w-3.5 h-3.5" /> Snap
        </button>

        <button
          type="button"
          onClick={() => setShowLayers((v) => !v)}
          className="px-2.5 py-1.5 rounded-lg bg-white/95 border border-slate-300 shadow text-xs font-bold text-slate-700 flex items-center gap-1"
        >
          <Layers className="w-3.5 h-3.5" /> Couches
        </button>

        <button
          type="button"
          onClick={onOpenOfflineTiles}
          className="px-2.5 py-1.5 rounded-lg bg-white/95 border border-slate-300 shadow text-xs font-bold text-slate-700 flex items-center gap-1"
          title="Packs tuiles hors-ligne MBTiles/PMTiles & NMEA"
        >
          <DownloadCloud className="w-3.5 h-3.5 text-emerald-600" /> Tuiles / NMEA
        </button>

        {selectedEntity && Array.isArray(selectedEntity.coords) && selectedEntity.coords.length >= 2 && onUpdateEntityGeometry && (
          <button
            type="button"
            onClick={() => setEditingVerticesId((cur) => (cur === selectedEntity.id ? null : selectedEntity.id))}
            className={`px-2.5 py-1.5 rounded-lg text-white shadow text-xs font-bold flex items-center gap-1 ${editingVerticesId === selectedEntity.id ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-indigo-600 hover:bg-indigo-700'}`}
            title="Déplacer ou supprimer (double-clic) les sommets de la géométrie"
          >
            <Edit3 className="w-3.5 h-3.5" /> {editingVerticesId === selectedEntity.id ? 'Terminer sommets' : 'Éditer sommets'}
          </button>
        )}

        {selectedEntity?.type === 'TRONCON_BT' && onSplitTroncon && (
          <button
            type="button"
            onClick={() => setSplitTargetId((cur) => (cur === selectedEntity.id ? null : selectedEntity.id))}
            className={`px-2.5 py-1.5 rounded-lg text-white shadow text-xs font-bold flex items-center gap-1 ${splitTargetId === selectedEntity.id ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-500 hover:bg-amber-600'}`}
          >
            <Scissors className="w-3.5 h-3.5" /> {splitTargetId === selectedEntity.id ? 'Annuler scission' : 'Scinder tronçon'}
          </button>
        )}

        {liveGps && (
          <button
            type="button"
            onClick={() => {
              mlMapRef.current?.flyTo({ center: [liveGps.lon, liveGps.lat], zoom: 18 });
              lfMapRef.current?.flyTo([liveGps.lat, liveGps.lon], 18);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white shadow text-xs font-bold flex items-center gap-1"
            title="Centrer sur ma position GNSS"
          >
            <Crosshair className="w-3.5 h-3.5" /> Ma pos.
          </button>
        )}
      </div>

      {/* Menu couches */}
      {showLayers && (
        <div className="absolute top-14 left-3 z-20 bg-white rounded-xl border border-slate-300 shadow-lg p-3 space-y-1.5 text-xs w-52">
          <div className="font-extrabold text-slate-800 mb-1">Couches visibles ({engine === 'maplibre' ? 'MapLibre WebGL' : 'Leaflet 2D'})</div>
          {([
            ['polygons', 'Emprises / Polygones'],
            ['lines', 'Tronçons & branchements'],
            ['points', 'Postes / Supports / Annexes'],
            ['meters', 'Compteurs (clusterisés)'],
            ['anomalies', 'Anomalies (halo rouge)'],
          ] as const).map(([k, lbl]) => (
            <label key={k} className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={layerVis[k]} onChange={(e) => setLayerVis((p) => ({ ...p, [k]: e.target.checked }))} />
              <span>{lbl}</span>
            </label>
          ))}
          <div className="pt-1 border-t border-slate-200 text-[10px] text-slate-500">
            Zoom : {zoom} · Moteur : {engine.toUpperCase()}
          </div>
        </div>
      )}

      {/* Bandeau capture active */}
      {captureMode && (() => {
        const isPoly = captureMode.geomOverride === 'Polygon';
        const isMulti = isPoly || OBJECT_TYPE_MAP[captureMode.type].geom === 'LineString';
        const minPts = isPoly ? 3 : 2;
        const areaTxt = isPoly && draftCoords.length >= 3 ? ` · ~${Math.round(computePolygonAreaM2(draftCoords))} m²` : '';
        return (
          <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 bg-slate-900 text-white rounded-2xl shadow-2xl px-4 py-2.5 flex items-center gap-3 border border-slate-700">
            <span className="text-xs font-bold">
              {isPoly ? 'Emprise polygone' : 'Pose'} : <span className="text-emerald-400">{OBJECT_TYPE_MAP[captureMode.type].label}</span>
              {isMulti
                ? ` (${draftCoords.length} sommet(s)${areaTxt} — cliquez sur la carte)`
                : ' — cliquez sur la carte'}
            </span>
            {isMulti && (
              <>
                <button
                  type="button"
                  onClick={() => setGpsStreaming((s) => !s)}
                  className={`px-2 py-1 rounded text-[11px] font-bold flex items-center gap-1 ${gpsStreaming ? 'bg-blue-500' : 'bg-slate-700'}`}
                >
                  <Navigation className="w-3 h-3" /> {gpsStreaming ? 'GPS ON' : 'GPS trace'}
                </button>
                <button
                  type="button"
                  disabled={draftCoords.length < minPts}
                  onClick={onFinishDraft}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 disabled:opacity-40 text-xs font-bold flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" /> Terminer
                </button>
              </>
            )}
            <button type="button" onClick={onCancelCapture} className="px-2 py-1 rounded-lg bg-red-600 text-xs font-bold flex items-center gap-1">
              <X className="w-3.5 h-3.5" /> Annuler
            </button>
          </div>
        );
      })()}
      {engine === 'leaflet' && lfCulledCount > 0 && (
        <div className="absolute bottom-3 left-3 z-20 px-2.5 py-1 rounded-lg bg-slate-900/85 text-white text-[10px] font-bold shadow pointer-events-none">
          Vue 2D allégée : zoomez pour afficher +{lfCulledCount.toLocaleString('fr-FR')} objet(s)
        </div>
      )}
    </div>
  );
}
