import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  canvasZoomToMapLibreZoom,
  clamp,
  metersToLatLon,
} from '../sim/math';

// Configure Vite ESM worker URL so MapLibre vector tile decoding works reliably in dev & prod
setWorkerUrl(maplibreWorkerUrl);

const PRIMARY_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const FALLBACK_STYLE_URL = 'https://tiles.openfreemap.org/styles/fiord';

export interface RegattaMapHandle {
  syncCamera: (
    camX: number,
    camY: number,
    camZoom: number,
    originLat: number,
    originLon: number
  ) => void;
  checkWaterAtLatLon: (
    lat: number,
    lon: number,
    ringRadiusM?: number
  ) => boolean | null;
  checkWaterAtScreenPoint: (sx: number, sy: number) => boolean | null;
}

interface RegattaMapLayerProps {
  visible: boolean;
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

export const RegattaMapLayer = forwardRef<RegattaMapHandle, RegattaMapLayerProps>(
  ({ visible, originLat, originLon, onMapReadyChange, onMapStatusChange }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const styleLoadedRef = useRef<boolean>(false);
    const fallbackTriedRef = useRef<boolean>(false);
    const lastCameraRef = useRef<{
      camX: number;
      camY: number;
      camZoom: number;
      originLat: number;
      originLon: number;
    }>({
      camX: 0,
      camY: 120,
      camZoom: 1.45,
      originLat,
      originLon,
    });

    const [mapReady, setMapReady] = useState<boolean>(false);
    const [offlineFailed, setOfflineFailed] = useState<boolean>(false);

    const safeJumpTo = useCallback(
      (camX: number, camY: number, camZoom: number, lat0: number, lon0: number) => {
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

    // Re-center MapLibre immediately when venue originLat/originLon changes
    useEffect(() => {
      const last = lastCameraRef.current;
      if (last.originLat !== originLat || last.originLon !== originLon) {
        last.originLat = originLat;
        last.originLon = originLon;
        safeJumpTo(last.camX, last.camY, last.camZoom, originLat, originLon);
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
              last.originLon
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
          last.originLon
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
        setOfflineFailed(false);
        setMapReady(true);
        onMapStatusChange?.('ready');
        const last = lastCameraRef.current;
        safeJumpTo(
          last.camX,
          last.camY,
          last.camZoom,
          last.originLat,
          last.originLon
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
        syncCamera(camX, camY, camZoom, lat0, lon0) {
          lastCameraRef.current = {
            camX,
            camY,
            camZoom,
            originLat: lat0,
            originLon: lon0,
          };
          safeJumpTo(camX, camY, camZoom, lat0, lon0);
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
