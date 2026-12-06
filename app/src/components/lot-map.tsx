'use dom';

// MapLibre map, as a DOM component: on web it renders in the page, on native in a web view.
// Pins are JSON in, taps are reported back through the async onSelect callback.
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';

export type MapPoint = {
  id: string; lat: number; lon: number;
  v: 'BID' | 'THIN' | 'PASS';  // verdict
  exact: boolean;              // coordinates from the listing; otherwise an approximate area
  label: string;               // short price label, e.g. "$42k"
};

type Props = {
  points: MapPoint[];
  selected?: string | null;
  fitKey?: string;            // change to re-fit the view to the points
  borderUrl?: string | null;  // GeoJSON of border-zone cantons to shade
  colors: { bid: string; thin: string; pass: string; ink: string; paper: string; alert: string };
  minZoom?: number;
  maxFitZoom?: number;
  onSelect?: (id: string | null) => Promise<void>;
  dom?: import('expo/dom').DOMProps;
};

const STYLE = 'https://tiles.openfreemap.org/styles/positron';

// The OpenMapTiles styles compare properties some features don't have (["<=", ["get", "rank"], 3]); MapLibre
// then logs "Expected value to be of type number, but found null". Give missing numbers a value no filter matches.
function guardNumbers(e: any): any {
  if (!Array.isArray(e)) return e;
  if (['<', '<=', '>', '>='].includes(e[0])) {
    return [e[0], ...e.slice(1).map((a: any) => (Array.isArray(a) && a[0] === 'get' ? ['coalesce', a, -1e9] : guardNumbers(a)))];
  }
  return e.map(guardNumbers);
}
function patchStyle(style: any) {
  for (const l of style.layers ?? []) {
    if (l.filter) l.filter = guardNumbers(l.filter);
    for (const part of ['layout', 'paint']) for (const k in l[part] ?? {}) l[part][k] = guardNumbers(l[part][k]);
  }
  return style;
}
const ECUADOR: [number, number, number, number] = [-81.1, -5.05, -75.2, 1.5];

function geojson(points: MapPoint[]) {
  return {
    type: 'FeatureCollection' as const,
    features: points.map((p) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
      properties: { id: p.id, v: p.v, exact: p.exact ? 1 : 0, label: p.label, bid: p.v === 'PASS' ? 0 : 1 },
    })),
  };
}

function bounds(points: MapPoint[]): [number, number, number, number] {
  if (!points.length) return ECUADOR;
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of points) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  return [w, s, e, n];
}

export default function LotMap({ points, selected, fitKey, borderUrl, colors, minZoom = 4, maxFitZoom = 13, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  const latest = useRef({ points, onSelect });
  useEffect(() => { latest.current = { points, onSelect }; });

  // create once
  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current, bounds: bounds(points), fitBoundsOptions: { padding: 40, maxZoom: maxFitZoom },
      minZoom, maxZoom: 18, attributionControl: false, dragRotate: false, pitchWithRotate: false,
    });
    m.setStyle(STYLE, { transformStyle: (_prev, next) => patchStyle(next) });
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(new maplibregl.FullscreenControl(), 'top-right');
    m.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-left');  // bottom is for the lot card
    map.current = m;
    (globalThis as any).__kdMap = m;  // handy for debugging in the console

    m.on('load', () => {
      m.addSource('lots', {
        type: 'geojson', data: geojson(latest.current.points), cluster: true, clusterRadius: 42, clusterMaxZoom: 14,
        clusterProperties: { bid: ['+', ['get', 'bid']] },
      });
      const verdictColor = ['match', ['get', 'v'], 'BID', colors.bid, 'THIN', colors.thin, colors.pass] as any;

      m.addLayer({ id: 'clusters', type: 'circle', source: 'lots', filter: ['has', 'point_count'], paint: {
        'circle-color': ['case', ['>', ['get', 'bid'], 0], colors.bid, colors.ink],
        'circle-opacity': 0.88,
        'circle-radius': ['step', ['get', 'point_count'], 15, 10, 19, 50, 24, 200, 30],
        'circle-stroke-width': 2, 'circle-stroke-color': colors.paper,
      } });
      m.addLayer({ id: 'cluster-count', type: 'symbol', source: 'lots', filter: ['has', 'point_count'], layout: {
        'text-field': ['get', 'point_count_abbreviated'], 'text-size': 13, 'text-font': ['Noto Sans Bold'],
      }, paint: { 'text-color': colors.paper } });

      // approximate position: a hollow ring
      m.addLayer({ id: 'approx', type: 'circle', source: 'lots', filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'exact'], 0]], paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 6, 14, 10],
        'circle-color': verdictColor, 'circle-opacity': 0.18,
        'circle-stroke-width': 2.5, 'circle-stroke-color': verdictColor,
      } });
      // exact position: a solid pin
      m.addLayer({ id: 'exact', type: 'circle', source: 'lots', filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'exact'], 1]], paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 6, 14, 10],
        'circle-color': verdictColor, 'circle-stroke-width': 2.5, 'circle-stroke-color': colors.paper,
      } });
      m.addLayer({ id: 'price', type: 'symbol', source: 'lots', minzoom: 11, filter: ['!', ['has', 'point_count']], layout: {
        'text-field': ['get', 'label'], 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 1.3], 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': false,
      }, paint: { 'text-color': colors.ink, 'text-halo-color': colors.paper, 'text-halo-width': 1.5 } });
      m.addLayer({ id: 'selected', type: 'circle', source: 'lots', filter: ['==', ['get', 'id'], ''], paint: {
        'circle-radius': 16, 'circle-color': 'transparent', 'circle-stroke-width': 3, 'circle-stroke-color': colors.alert,
      } });

      m.on('click', 'clusters', async (e) => {
        const f = e.features?.[0];
        if (!f) return;
        latest.current.onSelect?.(null);
        const src = m.getSource('lots') as maplibregl.GeoJSONSource;
        const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id);
        m.easeTo({ center: (f.geometry as any).coordinates, zoom: Math.min(zoom + 0.5, 16) });
      });
      for (const layer of ['approx', 'exact']) {
        m.on('click', layer, (e) => {
          e.preventDefault();
          const id = e.features?.[0]?.properties?.id;
          if (id) latest.current.onSelect?.(id);
        });
        m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = ''; });
      }
      m.on('mouseenter', 'clusters', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'clusters', () => { m.getCanvas().style.cursor = ''; });
      m.on('click', (e) => {
        if (e.defaultPrevented) return;
        const hit = m.queryRenderedFeatures(e.point, { layers: ['clusters', 'approx', 'exact'] });
        if (!hit.length) latest.current.onSelect?.(null);
      });
      // keep the credits collapsed to an (i) on small screens so they don't cover pins
      box.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      ready.current = true;
      m.fire('kd:ready');
    });

    const ro = new ResizeObserver(() => m.resize());
    ro.observe(box.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; ready.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // data
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => (m.getSource('lots') as maplibregl.GeoJSONSource | undefined)?.setData(geojson(points));
    if (ready.current) apply(); else m.once('kd:ready', apply);
  }, [points]);

  // re-fit when the filter set changes
  useEffect(() => {
    const m = map.current;
    if (!m || !fitKey) return;
    const fit = () => m.fitBounds(bounds(points), { padding: 40, maxZoom: maxFitZoom, duration: 600 });
    if (ready.current) fit(); else m.once('kd:ready', fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // selection ring
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => m.getLayer('selected') && m.setFilter('selected', ['==', ['get', 'id'], selected ?? '']);
    if (ready.current) apply(); else m.once('kd:ready', apply);
  }, [selected]);

  // border-zone shading
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const apply = () => {
      if (borderUrl && !m.getSource('border')) {
        m.addSource('border', { type: 'geojson', data: borderUrl });
        const before = m.getLayer('clusters') ? 'clusters' : undefined;
        m.addLayer({ id: 'border-fill', type: 'fill', source: 'border', paint: { 'fill-color': colors.thin, 'fill-opacity': 0.14 } }, before);
        m.addLayer({ id: 'border-line', type: 'line', source: 'border', paint: { 'line-color': colors.thin, 'line-width': 1.2, 'line-dasharray': [2, 2] } }, before);
      }
      for (const id of ['border-fill', 'border-line']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', borderUrl ? 'visible' : 'none');
    };
    if (ready.current) apply(); else m.once('kd:ready', apply);
  }, [borderUrl, colors.thin]);

  return <div ref={box} style={{ width: '100%', height: '100%', position: 'relative', borderRadius: 16, overflow: 'hidden' }} />;
}
