'use client';

import { useEffect, useState, useRef, useCallback, useMemo, Fragment } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Tooltip,
  Polyline,
  useMap,
  ZoomControl,
  CircleMarker,
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import {
  reverseGeocodeWithCache,
  type ReverseGeoResult,
} from '@/lib/geo-service';
import {
  arrowsAlong,
  bearingDeg,
  cumulativeKm,
  playbackDurationMs,
  poseAtFraction,
} from '@/lib/location/route-geometry';

// Fix for default marker icons in Next.js/Leaflet
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl:
    'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// ─── Custom marker icons ──────────────────────────────────────────────────
/**
 * Travelled route — a vivid, fully saturated blue.
 *
 * Green washed out against the map's own green parks and grey roads. This sits well above the
 * softer blue of the point markers in both brightness and saturation, and the white casing
 * underneath keeps the two readable where the line runs through a cluster of pins.
 */
export const ROUTE_BLUE = '#0A5BFF';

const MARKER_COLORS = {
  ping: '#3B82F6',
  visit: '#10B981',
  start: '#22D3EE',
  end: '#EF4444',
  current: '#6366F1',
};

/**
 * Numbered teardrop pin, matching the marker style the founder asked for.
 *
 * A pin beats a plain dot for two reasons that matter on a dense city map: its tip marks the
 * exact coordinate (a circle centred on the point covers it), and the number inside gives the
 * sequence, so criss-crossing lines can still be read in order. Colours are unchanged, so the
 * existing legend still applies.
 */
function createColorIcon(
  type: string,
  index?: number,
  opts?: { mocked?: boolean; stale?: boolean },
): L.DivIcon {
  // A suspect (mock-GPS) point is drawn red; a stale point (agent gone dark) is greyed out.
  // These win over the normal type colour so trust problems are visible at a glance.
  const color = opts?.mocked
    ? '#EF4444'
    : opts?.stale
      ? '#94A3B8'
      : MARKER_COLORS[type as keyof typeof MARKER_COLORS] || '#6366F1';

  // Unnumbered points stay small dots — a pin for every breadcrumb would bury the map.
  if (index === undefined) {
    const size = type === 'current' ? 16 : 12;
    return L.divIcon({
      className: 'custom-div-marker',
      html: `<div style="width:${size}px;height:${size}px;background:${color};border-radius:50%;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>`,
      iconSize: [size + 4, size + 4],
      iconAnchor: [(size + 4) / 2, (size + 4) / 2],
    });
  }

  const w = type === 'visit' ? 34 : 30;
  const h = Math.round(w * 1.36);
  const stroke = opts?.mocked ? '#FCA5A5' : '#FFFFFF';
  const label = String(index);
  // Shrink the digits as the number grows so three digits still fit inside the disc.
  const fontSize = label.length > 2 ? 9 : label.length > 1 ? 11 : 12;

  const html = `
    <svg width="${w}" height="${h}" viewBox="0 0 28 38" xmlns="http://www.w3.org/2000/svg"
         style="filter:drop-shadow(0 2px 3px rgba(0,0,0,0.4));display:block;">
      <path d="M14 0.5C6.5 0.5 0.5 6.5 0.5 14c0 10.2 13.5 23.5 13.5 23.5S27.5 24.2 27.5 14C27.5 6.5 21.5 0.5 14 0.5z"
            fill="${color}" stroke="${stroke}" stroke-width="1.75"/>
      <circle cx="14" cy="14" r="8.5" fill="#FFFFFF" fill-opacity="0.95"/>
      <text x="14" y="14" text-anchor="middle" dominant-baseline="central"
            font-family="system-ui,-apple-system,sans-serif" font-size="${fontSize}"
            font-weight="700" fill="${color}">${label}</text>
    </svg>`;

  return L.divIcon({
    className: 'custom-div-marker',
    html,
    iconSize: [w, h],
    // The pin's TIP is the coordinate, so anchor at bottom-centre.
    iconAnchor: [w / 2, h],
  });
}

/**
 * Rider marker for the route playback — the Swiggy-style scooter running the day's path.
 *
 * The badge stays upright (a rotated emoji reads as a crash) while a small nose cone rotates
 * to the heading, so direction is still legible while it moves.
 */
function riderIcon(deg: number, color: string): L.DivIcon {
  return L.divIcon({
    className: 'route-rider',
    html: `<div style="position:relative;width:38px;height:38px;">
             <div style="position:absolute;inset:0;transform:rotate(${deg}deg);">
               <svg width="38" height="38" viewBox="0 0 38 38">
                 <path d="M19 0 L24 9 L14 9 Z" fill="${color}"/>
               </svg>
             </div>
             <div style="position:absolute;left:5px;top:5px;width:28px;height:28px;border-radius:50%;
                         background:#fff;border:2.5px solid ${color};box-shadow:0 2px 8px rgba(0,0,0,0.4);
                         display:flex;align-items:center;justify-content:center;font-size:15px;line-height:1;">
               🛵
             </div>
           </div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
}

/**
 * Animates a marker along the route at constant ground speed.
 *
 * Constant SPEED, not constant index: coordinates from the router are unevenly spaced, so
 * stepping one per frame makes the rider crawl through junctions and rocket down straights.
 * Interpolating on cumulative distance keeps the motion honest to the shape of the journey.
 */
function RoutePlayer({
  coords,
  color,
  playing,
  onFinish,
}: {
  coords: [number, number][];
  color: string;
  playing: boolean;
  onFinish: () => void;
}) {
  const [pose, setPose] = useState<{ pos: [number, number]; deg: number } | null>(null);
  const frameRef = useRef<number | null>(null);

  // Cumulative distance along the path, recomputed only when the route itself changes.
  const cumulative = useMemo(() => cumulativeKm(coords), [coords]);

  useEffect(() => {
    if (!playing || coords.length < 2) {
      setPose(null);
      return;
    }

    const total = cumulative[cumulative.length - 1];
    if (!(total > 0)) {
      onFinish();
      return;
    }

    const durationMs = playbackDurationMs(total);
    let start: number | null = null;

    const step = (ts: number) => {
      if (start === null) start = ts;
      const t = Math.min(1, (ts - start) / durationMs);
      setPose(poseAtFraction(coords, cumulative, t));
      if (t < 1) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        onFinish();
      }
    };

    frameRef.current = requestAnimationFrame(step);
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, coords, cumulative]);

  if (!pose) return null;
  return <Marker position={pose.pos} icon={riderIcon(pose.deg, color)} interactive={false} zIndexOffset={1000} />;
}

function arrowIcon(deg: number, color: string): L.DivIcon {
  return L.divIcon({
    className: 'route-arrow',
    // rotate(deg) points the glyph along the bearing; the glyph itself points north at 0.
    html: `<div style="transform:rotate(${deg}deg);width:16px;height:16px;line-height:16px;text-align:center;">
             <svg width="16" height="16" viewBox="0 0 16 16" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));">
               <path d="M8 1 L13 13 L8 10.2 L3 13 Z" fill="${color}" stroke="#FFFFFF" stroke-width="1"/>
             </svg>
           </div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

// ─── Types ────────────────────────────────────────────────────────────────
export interface Point {
  lat: number;
  lng: number;
  type: 'ping' | 'visit' | 'start' | 'end' | 'current';
  time: string;
  label?: string;
  battery?: number | null;
  index?: number;
  duration?: string;
  /** Location reported as mocked/spoofed GPS — drawn red with a "suspect" warning. */
  mocked?: boolean;
  /** Agent has gone dark (no recent ping during an active session) — drawn greyed. */
  stale?: boolean;
  /** Human "last seen X min ago" string for the tooltip. */
  lastSeen?: string;
  /** Full "DD-MM-YYYY hh:mm AM" for the hover card. `time` alone is just the clock. */
  dateTime?: string;
}

export type MapLayerType = 'standard' | 'satellite';

export interface RouteOverlay {
  coordinates: [number, number][]; // [lat, lng] pairs
  color?: string;
  dashed?: boolean;
  label?: string;
}

// ─── Map auto-fit ─────────────────────────────────────────────────────────
function MapUpdater({
  points,
  routes,
}: {
  points: Point[];
  routes?: RouteOverlay[];
}) {
  const map = useMap();
  const initialFitted = useRef(false);

  useEffect(() => {
    const allCoords: [number, number][] = [
      ...points.map((p) => [p.lat, p.lng] as [number, number]),
      ...(routes?.flatMap((r) => r.coordinates) || []),
    ];

    if (allCoords.length > 0 && !initialFitted.current) {
      initialFitted.current = true;
      if (allCoords.length === 1) {
        map.flyTo(allCoords[0], 15);
      } else {
        const bounds = L.latLngBounds(allCoords);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
      }
    }
  }, [points, routes, map]);
  return null;
}

// ─── Address popup on click ──────────────────────────────────────────────
function AddressMarker({ point, index }: { point: Point; index: number }) {
  const [address, setAddress] = useState<ReverseGeoResult | null>(null);
  const [loading, setLoading] = useState(false);

  const handleHover = useCallback(async () => {
    if (address || loading) return;
    setLoading(true);
    const result = await reverseGeocodeWithCache(point.lat, point.lng);
    setAddress(result);
    setLoading(false);
  }, [point.lat, point.lng, address, loading]);

  const icon = createColorIcon(point.type, point.index, {
    mocked: point.mocked,
    stale: point.stale,
  });

  return (
    <Marker
      position={[point.lat, point.lng]}
      icon={icon}
      eventHandlers={{ mouseover: handleHover }}
    >
      <Tooltip direction="top" offset={[0, -15]} opacity={1} className="custom-marker-tooltip bg-white border border-slate-200 shadow-xl rounded-lg p-0">
        {point.type === 'visit' ? (
          <div className="space-y-2 py-1 px-2 w-56 text-left">
            <h4 className="text-slate-900 border-slate-200 mb-1 border-b pb-1 text-sm leading-tight font-bold">
              {point.label || 'Customer Visit'}
            </h4>
            {address ? (
              <p className="text-slate-600 text-[11px] leading-snug whitespace-normal">
                <span className="text-slate-900 font-medium">Address:</span>{' '}
                {address.shortAddress}
              </p>
            ) : (
              <p className="text-slate-500 text-[11px] italic">
                {loading ? 'Loading address...' : 'Address unknown'}
              </p>
            )}
            <div className="mt-2 grid grid-cols-2 gap-1 text-[11px]">
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold uppercase">
                  Date
                </span>
                <span className="text-slate-900 font-medium">{point.time}</span>
              </div>
              <div>
                <span className="text-slate-500 block text-[10px] font-semibold uppercase">
                  Duration
                </span>
                <span className="text-slate-900 font-medium">
                  {point.duration || 'N/A'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* Where the rep was, when, and how much battery was left — nothing else.
             "Tracked Location" and a "Ping" type label were noise: the marker's colour and
             number already say what kind of point this is, so repeating it in words pushed the
             address (the only thing worth reading) to the bottom. */
          <div className="w-64 space-y-1 px-2 py-1.5 text-left">
            <p className="m-0 text-[12px] leading-snug font-medium whitespace-normal text-slate-900">
              {/* The FULL address, not the abbreviated one. "Rajkot, Gujarat" is true of half
                  the day's points and tells an admin nothing about where the rep actually was;
                  the street and landmark are the whole reason to hover. */}
              {address
                ? address.address || address.shortAddress
                : loading
                  ? 'Loading address…'
                  : 'Address unavailable'}
            </p>
            <p className="m-0 text-[11px] text-slate-500">
              Date : {point.dateTime || point.time}
              {point.battery != null && (
                <span className="ml-2 text-slate-600">🔋 {point.battery}%</span>
              )}
            </p>
            {point.mocked && (
              <p className="m-0 text-[10px] font-bold" style={{ color: '#EF4444' }}>
                ⚠ Suspect location (mock GPS)
              </p>
            )}
          </div>
        )}
      </Tooltip>
    </Marker>
  );
}

// ─── Main component ──────────────────────────────────────────────────────
export default function MapView({
  points,
  layerType = 'standard',
  routes = [],
  showStraightLine = true,
}: {
  points: Point[];
  layerType?: MapLayerType;
  routes?: RouteOverlay[];
  showStraightLine?: boolean;
}) {
  const [isMounted, setIsMounted] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // A route change means a different rep or a different day; leaving playback running would
  // animate the new path from wherever the old one happened to be.
  useEffect(() => {
    setPlaying(false);
  }, [routes, points]);

  if (!isMounted)
    return <div className="bg-muted h-full w-full animate-pulse" />;

  const center =
    points.length > 0 ? [points[0].lat, points[0].lng] : [21.1702, 72.8311]; // Default to Surat
  const polylinePositions = points.map(
    (p) => [p.lat, p.lng] as [number, number]
  );

  /**
   * What the rider animates along.
   *
   * The road-snapped route when we have one, and otherwise the rep's own GPS
   * trail. Playback used to be wired to `routes` ONLY, so when OpenRouteService
   * changed its hostname and every routing call started failing, the "Play
   * route" button quietly vanished from the Live Feed — the map still had the
   * whole day's path on it, drawn as the dashed trail, and simply refused to
   * play it. A map that can draw a path can play it; an upstream outage must
   * cost us the smooth road line, never the control itself.
   */
  const playbackPath: [number, number][] =
    routes[0]?.coordinates && routes[0].coordinates.length > 1
      ? routes[0].coordinates
      : polylinePositions;
  const canPlay = playbackPath.length > 1;

  return (
    <div className="relative z-0 h-full w-full">
      <MapContainer
        center={center as [number, number]}
        zoom={13}
        zoomControl={false}
        style={{ height: '100%', width: '100%' }}
      >
        <ZoomControl position="bottomright" />
        {layerType === 'standard' ? (
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
        ) : (
          <TileLayer
            attribution='&copy; <a href="https://www.esri.com/">Esri</a>'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
          />
        )}
        <MapUpdater points={points} routes={routes} />

        {/* Markers with address popup */}
        {points.map((point, idx) => (
          <AddressMarker key={idx} point={point} index={idx} />
        ))}

        {/* Straight-line polyline (GPS trail) */}
        {showStraightLine && polylinePositions.length > 1 && (
          <Polyline
            positions={polylinePositions}
            pathOptions={{
              // Was `hsl(var(--primary))`, which drew NOTHING: --primary holds a
              // complete colour (oklch/hex), not bare HSL channels, so wrapping
              // it in hsl() is invalid CSS and Leaflet fell back to no stroke.
              // Leaflet takes a plain colour string, not a Tailwind class, so it
              // reads the custom property directly.
              color: 'var(--primary)',
              weight: 3,
              opacity: 0.6,
              dashArray: '6, 10',
            }}
          />
        )}

        {/* Travelled route: a white casing under the coloured line keeps it legible over both
            the street map and satellite imagery, then arrows show the direction of travel. */}
        {routes.map((route, idx) => {
          const color = route.color || ROUTE_BLUE;
          return (
            <Fragment key={`route-${idx}`}>
              <Polyline
                positions={route.coordinates}
                pathOptions={{
                  color: '#FFFFFF',
                  weight: 8,
                  opacity: 0.7,
                  lineCap: 'round',
                  lineJoin: 'round',
                }}
              />
              <Polyline
                positions={route.coordinates}
                pathOptions={{
                  color,
                  weight: 5,
                  // Fully opaque: any transparency lets the map's own colours bleed through and
                  // is exactly what made the previous line look washed out.
                  opacity: 1,
                  dashArray: route.dashed ? '8, 12' : undefined,
                  lineCap: 'round',
                  lineJoin: 'round',
                }}
              />
              {arrowsAlong(route.coordinates).map((a, i) => (
                <Marker
                  key={`arrow-${idx}-${i}`}
                  position={a.pos}
                  icon={arrowIcon(a.deg, color)}
                  interactive={false}
                />
              ))}
            </Fragment>
          );
        })}

        {/* One player, fed by whichever path we have — see `playbackPath`. */}
        {canPlay && (
          <RoutePlayer
            coords={playbackPath}
            color={routes[0]?.color || ROUTE_BLUE}
            playing={playing}
            onFinish={() => setPlaying(false)}
          />
        )}
      </MapContainer>

      {/* Route playback. Off by default — the arrows already answer "which way", so this is for
          walking through a day, not the resting state of the map. */}
      {canPlay && (
        <button
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? 'Stop route playback' : 'Play route'}
          title={playing ? 'Stop route playback' : 'Play route'}
          // Solid colour rather than another pale map control: it is an action, and as a white
          // chip it disappeared into the tiles. Inline colours because this sits over Leaflet,
          // outside the app's themed surfaces.
          className="absolute bottom-4 left-4 z-[500] flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold tracking-wide text-white uppercase shadow-lg transition-transform hover:scale-[1.03] active:scale-[0.98]"
          style={{
            background: playing
              ? '#DC2626'
              : `linear-gradient(135deg, ${ROUTE_BLUE} 0%, #0A84FF 100%)`,
            boxShadow: '0 4px 14px rgba(10,91,255,0.45)',
          }}
        >
          <span className="text-base leading-none">{playing ? '⏹' : '🛵'}</span>
          {playing ? 'Stop' : 'Play route'}
        </button>
      )}
    </div>
  );
}
