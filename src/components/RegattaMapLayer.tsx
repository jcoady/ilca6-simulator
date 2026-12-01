import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Map as MapLibreMap, MercatorCoordinate, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  canvasZoomToMapLibreZoom,
  clamp,
  latLonToMeters,
  metersToLatLon,
} from '../sim/math';
import { VENUE_BATHYMETRY_GEOJSON } from '../services/bathymetry';

// Configure Vite ESM worker URL so MapLibre vector tile decoding works reliably in dev & prod
setWorkerUrl(maplibreWorkerUrl);

const PRIMARY_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const FALLBACK_STYLE_URL = 'https://tiles.openfreemap.org/styles/fiord';

export interface ProjectedScreenPoint {
  x: number;
  y: number;
  visible: boolean;
  pixelsPerMeter: number;
}

export interface RegattaMapHandle {
  syncCamera: (
    camX: number,
    camY: number,
    camZoom: number,
    originLat: number,
    originLon: number,
    pitch?: number,
    bearing?: number
  ) => void;
  projectWorldPoint: (
    wx: number,
    wy: number,
    wz: number,
    originLat: number,
    originLon: number,
    width: number,
    height: number
  ) => ProjectedScreenPoint | null;
  unprojectScreenPoint: (
    sx: number,
    sy: number,
    originLat: number,
    originLon: number
  ) => { x: number; y: number } | null;
  checkWaterAtLatLon: (
    lat: number,
    lon: number,
    ringRadiusM?: number
  ) => boolean | null;
  checkWaterAtScreenPoint: (sx: number, sy: number) => boolean | null;
}

interface RegattaMapLayerProps {
  visible: boolean;
  is3D?: boolean;
  showDepth?: boolean;
  originLat: number;
  originLon: number;
  onMapReadyChange?: (ready: boolean) => void;
  onMapStatusChange?: (status: 'loading' | 'ready' | 'error') => void;
}

function tuneRaceSenseStyle(map: MapLibreMap) {
  try {
    const style = map.getStyle();
    if (!style?.layers) return;

    for (const layer of style.layers) {
      // Hide noisy street, POI, place, and label symbols so boats and marks stay crisp
      if (layer.type === 'symbol') {
        map.setLayoutProperty(layer.id, 'visibility', 'none');
        continue;
      }

      const idLower = layer.id.toLowerCase();
      if (layer.type === 'background') {
        // In OpenFreeMap styles, background renders land behind water polygons
        map.setPaintProperty(layer.id, 'background-color', '#1e293b');
      } else if (layer.type === 'fill' && idLower.includes('water')) {
        map.setPaintProperty(layer.id, 'fill-color', '#060b14');
      } else if (layer.type === 'fill' && idLower.includes('building')) {
        map.setPaintProperty(layer.id, 'fill-color', '#334155');
        map.setPaintProperty(layer.id, 'fill-opacity', 0.8);
      } else if (
        layer.type === 'fill' &&
        (idLower.includes('land') ||
          idLower.includes('earth') ||
          idLower.includes('park') ||
          idLower.includes('wood') ||
          idLower.includes('residential') ||
          idLower.includes('pier') ||
          idLower.includes('aeroway'))
      ) {
        map.setPaintProperty(
          layer.id,
          'fill-color',
          idLower.includes('pier') ? '#334155' : '#243247'
        );
      } else if (layer.type === 'line' && idLower.includes('waterway')) {
        map.setPaintProperty(layer.id, 'line-color', '#0b1526');
      } else if (
        layer.type === 'line' &&
        (idLower.includes('road') ||
          idLower.includes('highway') ||
          idLower.includes('street') ||
          idLower.includes('rail') ||
          idLower.includes('pier') ||
          idLower.includes('aeroway') ||
          idLower.includes('bridge'))
      ) {
        map.setPaintProperty(layer.id, 'line-color', '#334155');
        map.setPaintProperty(layer.id, 'line-opacity', 0.6);
      } else if (layer.type === 'line' && idLower.includes('boundary')) {
        map.setPaintProperty(layer.id, 'line-color', '#334155');
        map.setPaintProperty(layer.id, 'line-opacity', 0.35);
      }
    }
  } catch (err) {
    console.warn('[RegattaMapLayer] Style restyle warning:', err);
  }
}

const TERRAIN_SOURCE_ID = 'terrain-dem';
const DEPTH_SOURCE_ID = 'venue-bathymetry';
const DEPTH_FILL_LAYER_ID = 'venue-bathymetry-fill';
const DEPTH_LINE_LAYER_ID = 'venue-bathymetry-line';

function apply3DEnvironment(map: MapLibreMap, enabled: boolean) {
  try {
    if (enabled) {
      if (!map.getSource(TERRAIN_SOURCE_ID)) {
        map.addSource(TERRAIN_SOURCE_ID, {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          encoding: 'terrarium',
          tileSize: 256,
          maxzoom: 15,
        });
      }
      map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: 1.5 });
      map.setSky({
        'sky-color': '#0b182e',
        'horizon-color': '#1b3554',
        'fog-color': '#0b172a',
        'fog-ground-blend': 0.45,
        'horizon-fog-blend': 0.8,
        'sky-horizon-blend': 0.65,
        'atmosphere-blend': 0.55,
      });
    } else {
      if (map.getTerrain()) {
        map.setTerrain(null as unknown as Parameters<MapLibreMap['setTerrain']>[0]);
      }
      map.setSky(undefined as unknown as Parameters<MapLibreMap['setSky']>[0]);
    }
  } catch (err) {
    console.warn('[RegattaMapLayer] 3D terrain/sky warning:', err);
  }
}

function applyDepthLayer(map: MapLibreMap, showDepth: boolean) {
  try {
    if (!map.getSource(DEPTH_SOURCE_ID)) {
      map.addSource(DEPTH_SOURCE_ID, {
        type: 'geojson',
        data: VENUE_BATHYMETRY_GEOJSON as never,
      });
    }

    // Insert bathymetry right above water fill layers so land/piers/breakwaters stay crisp above it
    let beforeLayerId: string | undefined;
    const style = map.getStyle();
    if (style?.layers) {
      let foundWater = false;
      for (const layer of style.layers) {
        if (layer.id === DEPTH_FILL_LAYER_ID || layer.id === DEPTH_LINE_LAYER_ID) continue;
        const idLower = layer.id.toLowerCase();
        if (layer.type === 'fill' && idLower.includes('water')) {
          foundWater = true;
        } else if (foundWater) {
          beforeLayerId = layer.id;
          break;
        }
      }
    }

    if (!map.getLayer(DEPTH_FILL_LAYER_ID)) {
      map.addLayer(
        {
          id: DEPTH_FILL_LAYER_ID,
          type: 'fill',
          source: DEPTH_SOURCE_ID,
          layout: {
            visibility: showDepth ? 'visible' : 'none',
          },
          paint: {
            'fill-color': [
              'match',
              ['get', 'depthBand'],
              'very-shallow',
              '#22d3ee',
              'shallow',
              '#0ea5e9',
              'shoal',
              '#0284c7',
              '#0ea5e9',
            ],
            'fill-opacity': [
              'match',
              ['get', 'depthBand'],
              'very-shallow',
              0.24,
              'shallow',
              0.16,
              'shoal',
              0.1,
              0.14,
            ],
          },
        },
        beforeLayerId
      );
    } else {
      map.setLayoutProperty(DEPTH_FILL_LAYER_ID, 'visibility', showDepth ? 'visible' : 'none');
    }

    if (!map.getLayer(DEPTH_LINE_LAYER_ID)) {
      map.addLayer(
        {
          id: DEPTH_LINE_LAYER_ID,
          type: 'line',
          source: DEPTH_SOURCE_ID,
          layout: {
            visibility: showDepth ? 'visible' : 'none',
          },
          paint: {
            'line-color': [
              'match',
              ['get', 'depthBand'],
              'very-shallow',
              'rgba(103, 232, 249, 0.55)',
              'shallow',
              'rgba(56, 189, 248, 0.42)',
              'rgba(14, 165, 233, 0.3)',
            ],
            'line-width': 1.25,
            'line-dasharray': [4, 3],
          },
        },
        beforeLayerId
      );
    } else {
      map.setLayoutProperty(DEPTH_LINE_LAYER_ID, 'visibility', showDepth ? 'visible' : 'none');
    }
  } catch (err) {
    console.warn('[RegattaMapLayer] Bathymetry layer warning:', err);
  }
}

export const RegattaMapLayer = forwardRef<RegattaMapHandle, RegattaMapLayerProps>(
  (
    {
      visible,
      is3D = false,
      showDepth = false,
      originLat,
      originLon,
      onMapReadyChange,
      onMapStatusChange,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const styleLoadedRef = useRef<boolean>(false);
    const fallbackTriedRef = useRef<boolean>(false);
    const is3DRef = useRef<boolean>(is3D);
    is3DRef.current = is3D;
    const showDepthRef = useRef<boolean>(showDepth);
    showDepthRef.current = showDepth;
    const lastCameraRef = useRef<{
      camX: number;
      camY: number;
      camZoom: number;
      originLat: number;
      originLon: number;
      pitch: number;
      bearing: number;
    }>({
      camX: 0,
      camY: 120,
      camZoom: 1.45,
      originLat,
      originLon,
      pitch: 0,
      bearing: 0,
    });

    const [mapReady, setMapReady] = useState<boolean>(false);
    const [offlineFailed, setOfflineFailed] = useState<boolean>(false);

    const safeJumpTo = useCallback(
      (
        camX: number,
        camY: number,
        camZoom: number,
        lat0: number,
        lon0: number,
        pitch = 0,
        bearing = 0
      ) => {
        const map = mapRef.current;
        if (!map || !styleLoadedRef.current) return;
        const { lat, lon } = metersToLatLon(camX, camY, lat0, lon0);
        const mapZoom = clamp(canvasZoomToMapLibreZoom(camZoom, lat0), 4, 22);
        if (
          !Number.isFinite(lon) ||
          !Number.isFinite(lat) ||
          !Number.isFinite(mapZoom)
        ) {
          return;
        }
        try {
          map.jumpTo({
            center: [lon, lat],
            zoom: mapZoom,
            pitch: clamp(pitch, 0, 65),
            bearing,
          });
        } catch {
          // Guard so MapLibre errors can never abort a canvas render frame
        }
      },
      []
    );

    useEffect(() => {
      onMapReadyChange?.(mapReady && !offlineFailed);
    }, [mapReady, offlineFailed, onMapReadyChange]);

    // Toggle 3D terrain & sky/horizon fog when 3D mode changes
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      apply3DEnvironment(map, is3D);
    }, [is3D]);

    // Toggle Depth bathymetry overlay when showDepth changes
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !styleLoadedRef.current) return;
      applyDepthLayer(map, showDepth);
    }, [showDepth]);

    // Re-center MapLibre immediately when venue originLat/originLon changes
    useEffect(() => {
      const last = lastCameraRef.current;
      if (last.originLat !== originLat || last.originLon !== originLon) {
        last.originLat = originLat;
        last.originLon = originLon;
        safeJumpTo(
          last.camX,
          last.camY,
          last.camZoom,
          originLat,
          originLon,
          last.pitch,
          last.bearing
        );
      }
    }, [originLat, originLon, safeJumpTo]);

    // Never unmount MapLibre when toggling; resize and sync when toggled visible
    useEffect(() => {
      const map = mapRef.current;
      if (visible && map) {
        requestAnimationFrame(() => {
          try {
            map.resize();
            const last = lastCameraRef.current;
            safeJumpTo(
              last.camX,
              last.camY,
              last.camZoom,
              last.originLat,
              last.originLon,
              last.pitch,
              last.bearing
            );
          } catch {
            // Ignore resize error
          }
        });
      }
    }, [visible, safeJumpTo]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      fallbackTriedRef.current = false;
      styleLoadedRef.current = false;
      setOfflineFailed(false);
      setMapReady(false);
      onMapStatusChange?.('loading');

      let map: MapLibreMap;
      try {
        map = new MapLibreMap({
          container,
          style: PRIMARY_STYLE_URL,
          center: [originLon, originLat],
          zoom: clamp(canvasZoomToMapLibreZoom(1.45, originLat), 4, 22),
          minZoom: 4,
          maxZoom: 22,
          interactive: false,
          attributionControl: false,
          trackResize: true,
        });
      } catch (err) {
        console.warn('[RegattaMapLayer] Failed to initialize MapLibre GL:', err);
        setOfflineFailed(true);
        onMapStatusChange?.('error');
        return;
      }

      mapRef.current = map;

      const handleResize = () => {
        try {
          map.resize();
        } catch {
          // Ignore resize error
        }
        const last = lastCameraRef.current;
        safeJumpTo(
          last.camX,
          last.camY,
          last.camZoom,
          last.originLat,
          last.originLon,
          last.pitch,
          last.bearing
        );
      };

      requestAnimationFrame(() => {
        try {
          map.resize();
        } catch {
          // Ignore initial resize error
        }
      });
      window.addEventListener('resize', handleResize);

      map.on('style.load', () => {
        styleLoadedRef.current = true;
        tuneRaceSenseStyle(map);
        applyDepthLayer(map, showDepthRef.current);
        apply3DEnvironment(map, is3DRef.current);
        setOfflineFailed(false);
        setMapReady(true);
        onMapStatusChange?.('ready');
        const last = lastCameraRef.current;
        safeJumpTo(
          last.camX,
          last.camY,
          last.camZoom,
          last.originLat,
          last.originLon,
          last.pitch,
          last.bearing
        );
      });

      map.on('error', (evt) => {
        const msg = evt?.error?.message ?? 'MapLibre tile/style error';
        if (!styleLoadedRef.current) {
          console.warn('[RegattaMapLayer] Primary style error, trying fallback:', msg);
          if (!fallbackTriedRef.current) {
            fallbackTriedRef.current = true;
            try {
              map.setStyle(FALLBACK_STYLE_URL);
            } catch (fallbackErr) {
              console.warn('[RegattaMapLayer] Fallback style error:', fallbackErr);
              setOfflineFailed(true);
              onMapStatusChange?.('error');
            }
          } else {
            console.warn('[RegattaMapLayer] Both primary and fallback styles failed:', msg);
            setOfflineFailed(true);
            onMapStatusChange?.('error');
          }
        } else {
          // Transient tile errors shouldn't blank the entire map
          console.warn('[RegattaMapLayer] Tile warning:', msg);
        }
      });

      return () => {
        window.removeEventListener('resize', handleResize);
        styleLoadedRef.current = false;
        mapRef.current = null;
        setMapReady(false);
        map.remove();
      };
      // Initialize once on mount; camera sync handles all origin/pan/zoom updates via jumpTo
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        syncCamera(camX, camY, camZoom, lat0, lon0, pitch = 0, bearing = 0) {
          lastCameraRef.current = {
            camX,
            camY,
            camZoom,
            originLat: lat0,
            originLon: lon0,
            pitch,
            bearing,
          };
          safeJumpTo(camX, camY, camZoom, lat0, lon0, pitch, bearing);
        },
        projectWorldPoint(wx, wy, wz, lat0, lon0, _width, height) {
          const map = mapRef.current;
          if (!map || !styleLoadedRef.current) return null;
          try {
            const { lat, lon } = metersToLatLon(wx, wy, lat0, lon0);
            const mapInternal = map as unknown as {
              _camera?: {
                projectedCamera?: {
                  pixelMatrix?: ArrayLike<number>;
                  pixelMatrix3D?: ArrayLike<number>;
                  worldSize?: number;
                  cameraToCenterDistance?: number;
                  pixelsPerMeter?: number;
                };
              };
              terrain?: unknown;
              queryTerrainElevation?: (lngLat: [number, number]) => number | null;
            };
            const pc = mapInternal._camera?.projectedCamera;
            const m = pc?.pixelMatrix3D ?? pc?.pixelMatrix;
            const worldSize = pc?.worldSize;

            if (pc && m && m.length >= 16 && typeof worldSize === 'number' && worldSize > 0) {
              const mc = MercatorCoordinate.fromLngLat([lon, lat], 0);
              const baseElev =
                mapInternal.terrain && typeof mapInternal.queryTerrainElevation === 'function'
                  ? mapInternal.queryTerrainElevation([lon, lat]) ?? 0
                  : 0;
              const px = mc.x * worldSize;
              const py = mc.y * worldSize;
              const pz = baseElev + wz;

              const sxW = m[0] * px + m[4] * py + m[8] * pz + m[12];
              const syW = m[1] * px + m[5] * py + m[9] * pz + m[13];
              const sw = m[3] * px + m[7] * py + m[11] * pz + m[15];
              if (!Number.isFinite(sw) || sw <= 1e-6) {
                return { x: 0, y: 0, visible: false, pixelsPerMeter: 0 };
              }
              const sx = sxW / sw;
              const sy = syW / sw;
              const camDist = pc.cameraToCenterDistance || height * 1.49;
              const meterWorldPx = mc.meterInMercatorCoordinateUnits() * worldSize;
              const localPpm = meterWorldPx * (camDist / sw);
              return {
                x: sx,
                y: sy,
                visible: Number.isFinite(sx) && Number.isFinite(sy),
                pixelsPerMeter:
                  Number.isFinite(localPpm) && localPpm > 0
                    ? localPpm
                    : lastCameraRef.current.camZoom,
              };
            }

            if (wz === 0) {
              const pt = map.project([lon, lat]);
              return {
                x: pt.x,
                y: pt.y,
                visible: true,
                pixelsPerMeter: lastCameraRef.current.camZoom,
              };
            }
            return null;
          } catch {
            return null;
          }
        },
        unprojectScreenPoint(sx, sy, lat0, lon0) {
          const map = mapRef.current;
          if (!map || !styleLoadedRef.current) return null;
          try {
            const lngLat = map.unproject([sx, sy]);
            return latLonToMeters(lngLat.lat, lngLat.lng, lat0, lon0);
          } catch {
            return null;
          }
        },
        checkWaterAtScreenPoint(sx, sy) {
          const map = mapRef.current;
          if (!map || !styleLoadedRef.current) return null;
          try {
            const canvas = map.getCanvas();
            const w = canvas.clientWidth;
            const h = canvas.clientHeight;
            if (w <= 0 || h <= 0) return null;
            if (sx < 2 || sx > w - 2 || sy < 2 || sy > h - 2) {
              return null;
            }
            const tilesLoaded = map.areTilesLoaded();
            const features = map.queryRenderedFeatures([sx, sy]);
            if (features.length === 0) {
              return tilesLoaded ? false : null;
            }
            let hasWater = false;
            for (const f of features) {
              const layerId = (f.layer?.id ?? '').toLowerCase();
              const srcLayer = ((f as { sourceLayer?: string }).sourceLayer ?? '').toLowerCase();
              if (
                layerId.includes('pier') ||
                layerId.includes('breakwater') ||
                layerId.includes('jetty') ||
                layerId.includes('groyne') ||
                layerId.includes('mole') ||
                layerId.includes('rock') ||
                layerId.includes('reef') ||
                layerId.includes('building') ||
                layerId.includes('land') ||
                layerId.includes('earth') ||
                layerId.includes('park') ||
                layerId.includes('aeroway') ||
                layerId.includes('road') ||
                layerId.includes('highway') ||
                layerId.includes('railway') ||
                layerId.includes('bridge') ||
                srcLayer === 'building' ||
                srcLayer === 'landuse' ||
                srcLayer === 'landcover' ||
                srcLayer === 'transportation' ||
                srcLayer === 'aeroway'
              ) {
                return false;
              }
              if (
                (layerId.includes('water') && !layerId.includes('waterway')) ||
                srcLayer === 'water'
              ) {
                hasWater = true;
              }
            }
            return hasWater ? true : tilesLoaded ? false : null;
          } catch {
            return null;
          }
        },
        checkWaterAtLatLon(lat, lon, ringRadiusM = 0) {
          const map = mapRef.current;
          if (!map || !styleLoadedRef.current) return null;
          try {
            const canvas = map.getCanvas();
            const w = canvas.clientWidth;
            const h = canvas.clientHeight;
            if (w <= 0 || h <= 0) return null;

            const tilesLoaded = map.areTilesLoaded();

            const checkPoint = (cLat: number, cLon: number): boolean | null => {
              const pt = map.project([cLon, cLat]);
              if (pt.x < 4 || pt.x > w - 4 || pt.y < 4 || pt.y > h - 4) {
                return null;
              }
              const features = map.queryRenderedFeatures([pt.x, pt.y]);
              if (features.length === 0) {
                return tilesLoaded ? false : null;
              }

              let hasWater = false;
              for (const f of features) {
                const layerId = (f.layer?.id ?? '').toLowerCase();
                const srcLayer = ((f as { sourceLayer?: string }).sourceLayer ?? '').toLowerCase();
                if (
                  layerId.includes('pier') ||
                  layerId.includes('breakwater') ||
                  layerId.includes('jetty') ||
                  layerId.includes('groyne') ||
                  layerId.includes('mole') ||
                  layerId.includes('rock') ||
                  layerId.includes('reef') ||
                  layerId.includes('building') ||
                  layerId.includes('land') ||
                  layerId.includes('earth') ||
                  layerId.includes('park') ||
                  layerId.includes('aeroway') ||
                  layerId.includes('road') ||
                  layerId.includes('highway') ||
                  layerId.includes('railway') ||
                  layerId.includes('bridge') ||
                  srcLayer === 'building' ||
                  srcLayer === 'landuse' ||
                  srcLayer === 'landcover' ||
                  srcLayer === 'transportation' ||
                  srcLayer === 'aeroway'
                ) {
                  return false;
                }
                if (
                  (layerId.includes('water') && !layerId.includes('waterway')) ||
                  srcLayer === 'water'
                ) {
                  hasWater = true;
                }
              }
              return hasWater ? true : tilesLoaded ? false : null;
            };

            const centerOk = checkPoint(lat, lon);
            if (centerOk === false) return false;
            let anyKnown = centerOk !== null;

            if (ringRadiusM > 0) {
              for (let k = 0; k < 8; k++) {
                const a = (k * Math.PI) / 4;
                const { lat: rLat, lon: rLon } = metersToLatLon(
                  ringRadiusM * Math.sin(a),
                  ringRadiusM * Math.cos(a),
                  lat,
                  lon
                );
                const ringOk = checkPoint(rLat, rLon);
                if (ringOk === false) return false;
                if (ringOk === true) anyKnown = true;
              }
            }

            return anyKnown ? true : null;
          } catch {
            return null;
          }
        },
      }),
      [safeJumpTo]
    );

    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 w-full h-full z-0 bg-[#060b14] transition-opacity duration-200 ${
          visible && !offlineFailed ? 'visible opacity-100' : 'invisible opacity-0'
        }`}
      >
        {/* Inner MapLibre container keeps .maplibregl-map (position: relative) isolated inside fixed z-0 wrapper */}
        <div ref={containerRef} className="w-full h-full" />
      </div>
    );
  }
);

RegattaMapLayer.displayName = 'RegattaMapLayer';
