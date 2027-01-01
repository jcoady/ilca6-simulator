import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import {
  BoatState,
  CourseConfig,
  CurrentState,
  PlayerBoatState,
  Point2D,
  SanPedroActiveArea,
  ShippingZoneGeo,
  ToggleSettings,
  TopBoatBadge,
  VilamouraAreaMode,
  WeatherConfig,
  WindState,
} from '../types/regatta';
import {
  clamp,
  degToRad,
  getSignedTwa,
  latLonToMeters,
  lerpAngle,
  metersToLatLon,
  normalize360,
} from '../sim/math';
import {
  computeDirtyAirCone,
  DirtyAirCone,
  isPointInDirtyAirCone,
} from '../sim/physics';
import { getOptimalDownwindTwa, getOptimalUpwindTwa } from '../sim/polar';
import { CurrentSpatialGrid, isPointWaterInGrid } from '../sim/currentGrid';
import { getCurrentAt } from '../sim/wind';
import {
  FORTALEZA_GREAT_REEF_AREA,
  FORTALEZA_IRACEMA_AREA,
  isNearFortaleza,
  isNearSanPedro,
  isNearVilamoura,
  isPointInGeoPolygon,
  SAN_PEDRO_RACING_AREA_1,
  SAN_PEDRO_RACING_AREA_2,
  VILAMOURA_RACING_AREAS,
} from '../services/shoreline';
import { RegattaMapHandle } from './RegattaMapLayer';

interface CameraState {
  x: number; // World X at screen center
  y: number; // World Y at screen center
  zoom: number; // Pixels per meter
  pitch: number; // Degrees (0 = overhead 2D, 15..75 = 3D tilt)
  bearing: number; // Degrees (0 = North-up, 0..360)
}

interface ScreenPt {
  x: number;
  y: number;
  visible: boolean;
  pixelsPerMeter: number;
}

interface Projector3D {
  is3D: boolean;
  pitch: number;
  bearing: number;
  zoom: number;
  width: number;
  height: number;
  toScreen: (wx: number, wy: number, wz?: number) => ScreenPt;
}

function projectWorldFallback(
  wx: number,
  wy: number,
  wz: number,
  cam: CameraState,
  width: number,
  height: number
): ScreenPt {
  const dx = wx - cam.x;
  const dy = wy - cam.y;
  const bRad = degToRad(cam.bearing);
  const cosB = Math.cos(bRad);
  const sinB = Math.sin(bRad);
  const rx = dx * cosB - dy * sinB;
  const ry = dx * sinB + dy * cosB;

  const pRad = degToRad(cam.pitch);
  const cosP = Math.cos(pRad);
  const sinP = Math.sin(pRad);

  const camX = rx * cam.zoom;
  const camYGround = ry * cam.zoom;
  const camZUp = wz * cam.zoom;

  const viewY = camYGround * cosP + camZUp * sinP;
  const viewZ = -camYGround * sinP + camZUp * cosP;
  const distToCenter = 1.5 * height;
  const dist = distToCenter - viewZ;
  if (dist <= 8) {
    return { x: 0, y: 0, visible: false, pixelsPerMeter: 0 };
  }
  const persp = distToCenter / dist;
  return {
    x: width * 0.5 + camX * persp,
    y: height * 0.5 - viewY * persp,
    visible: true,
    pixelsPerMeter: cam.zoom * persp,
  };
}

interface RegattaCanvasProps {
  raceTime: number;
  course: CourseConfig;
  player: PlayerBoatState;
  ghosts: BoatState[];
  ghostTrails: Point2D[][];
  wind: WindState;
  weather: WeatherConfig;
  current: CurrentState;
  currentGrid?: CurrentSpatialGrid | null;
  outerCurrentSpeedKts?: number;
  toggles: ToggleSettings;
  topGhostBadges: TopBoatBadge[];
  leadBoat: BoatState;
  followedBoatId: string | null;
  selectedBoatId: string | null;
  originLat: number;
  originLon: number;
  shippingZones: ShippingZoneGeo[];
  mapSyncRef: React.RefObject<RegattaMapHandle | null>;
  mapActive: boolean;
  is3DMode: boolean;
  placeOnWaterMode: boolean;
  cameraResetSignal: number;
  onDisableFollow: () => void;
  onStopFollowing: () => void;
  onSelectBoat: (boatId: string) => void;
  onPlaceCourseAtLatLon: (lat: number, lon: number) => void;
  onCameraViewChange?: (view: { bearing: number; pitch: number }) => void;
}

export interface RegattaCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitCoast: () => void;
  set3DMode: (enabled: boolean) => void;
  alignUpwind: () => void;
  resetNorth: () => void;
}

export const RegattaCanvas = forwardRef<RegattaCanvasHandle, RegattaCanvasProps>(
  (
    {
      raceTime,
      course,
      player,
      ghosts,
      ghostTrails,
      wind,
      weather,
      current,
      currentGrid,
      outerCurrentSpeedKts,
      toggles,
      topGhostBadges,
      leadBoat,
      followedBoatId,
      selectedBoatId,
      originLat,
      originLon,
      shippingZones,
      mapSyncRef,
      mapActive,
      is3DMode,
      placeOnWaterMode,
      cameraResetSignal,
      onDisableFollow,
      onStopFollowing,
      onSelectBoat,
      onPlaceCourseAtLatLon,
      onCameraViewChange,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const cameraRef = useRef<CameraState>({
      x: player.x,
      y: player.y + 40,
      zoom: 1.45,
      pitch: 0,
      bearing: 0,
    });
    const viewTargetRef = useRef<{
      active: boolean;
      pitch: number;
      bearing: number;
    }>({
      active: false,
      pitch: 0,
      bearing: 0,
    });
    const lastReportedViewRef = useRef<{ bearing: number; pitch: number }>({
      bearing: 0,
      pitch: 0,
    });
    const dragRef = useRef<{
      active: boolean;
      mode: 'pan' | 'orbit';
      didDrag: boolean;
      startX: number;
      startY: number;
      camStartX: number;
      camStartY: number;
      camStartPitch: number;
      camStartBearing: number;
    }>({
      active: false,
      mode: 'pan',
      didDrag: false,
      startX: 0,
      startY: 0,
      camStartX: 0,
      camStartY: 0,
      camStartPitch: 0,
      camStartBearing: 0,
    });

    const boatsRef = useRef<BoatState[]>([player, ...ghosts]);
    boatsRef.current = [player, ...ghosts];

    const followActiveRef = useRef<boolean>(toggles.followMyBoat || followedBoatId !== null);
    followActiveRef.current = toggles.followMyBoat || followedBoatId !== null;

    const showMapRef = useRef<boolean>(mapActive);
    showMapRef.current = mapActive;

    const is3DModeRef = useRef<boolean>(is3DMode);
    is3DModeRef.current = is3DMode;

    const geoRef = useRef({ originLat, originLon, placeOnWaterMode });
    geoRef.current = { originLat, originLon, placeOnWaterMode };

    const callbacksRef = useRef({
      onDisableFollow,
      onStopFollowing,
      onSelectBoat,
      onPlaceCourseAtLatLon,
      onCameraViewChange,
    });
    callbacksRef.current = {
      onDisableFollow,
      onStopFollowing,
      onSelectBoat,
      onPlaceCourseAtLatLon,
      onCameraViewChange,
    };

    const renderStateRef = useRef({
      raceTime,
      course,
      player,
      ghosts,
      ghostTrails,
      wind,
      weather,
      current,
      currentGrid,
      outerCurrentSpeedKts,
      toggles,
      topGhostBadges,
      leadBoat,
      followedBoatId,
      selectedBoatId,
      originLat,
      originLon,
      shippingZones,
      mapActive,
      is3DMode,
    });
    renderStateRef.current = {
      raceTime,
      course,
      player,
      ghosts,
      ghostTrails,
      wind,
      weather,
      current,
      currentGrid,
      outerCurrentSpeedKts,
      toggles,
      topGhostBadges,
      leadBoat,
      followedBoatId,
      selectedBoatId,
      originLat,
      originLon,
      shippingZones,
      mapActive,
      is3DMode,
    };

    // Reset / re-center camera when requested (e.g. Retry Start, Drop Beside #1, Re-center, or Course change)
    useEffect(() => {
      if (cameraResetSignal > 0) {
        const twdRad = degToRad(wind.twd);
        cameraRef.current = {
          ...cameraRef.current,
          x: player.x + Math.sin(twdRad) * 40,
          y: player.y + Math.cos(twdRad) * 40,
          zoom: Math.max(cameraRef.current.zoom, 1.45),
        };
        try {
          mapSyncRef.current?.syncCamera(
            cameraRef.current.x,
            cameraRef.current.y,
            cameraRef.current.zoom,
            originLat,
            originLon,
            cameraRef.current.pitch,
            cameraRef.current.bearing
          );
        } catch {
          // Guard MapLibre call
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cameraResetSignal]);

    // Smoothly follow player boat or selected ghost boat when active
    useEffect(() => {
      if (dragRef.current.active && dragRef.current.mode === 'pan') return;
      let targetBoat: BoatState | undefined;
      if (toggles.followMyBoat) {
        targetBoat = player;
      } else if (followedBoatId) {
        targetBoat =
          followedBoatId === player.id
            ? player
            : ghosts.find((g) => g.id === followedBoatId);
      }

      if (targetBoat) {
        cameraRef.current.x += (targetBoat.x - cameraRef.current.x) * 0.16;
        cameraRef.current.y += (targetBoat.y - cameraRef.current.y) * 0.16;
      }
    }, [player, ghosts, toggles.followMyBoat, followedBoatId, raceTime]);

  // Mouse wheel zoom, drag pan, Shift/Right-drag 3D orbit & tilt, click-to-select-boat & place-on-water handlers
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const cam = cameraRef.current;
      const isTiltedOrRotated = cam.pitch > 0.1 || Math.abs(cam.bearing) > 0.1;
      const beforeGeo =
        !followActiveRef.current && isTiltedOrRotated
          ? mapSyncRef.current?.unprojectScreenPoint(
              mouseX,
              mouseY,
              geoRef.current.originLat,
              geoRef.current.originLon
            )
          : null;
      const worldBeforeX = cam.x + (mouseX - rect.width / 2) / cam.zoom;
      const worldBeforeY = cam.y - (mouseY - rect.height / 2) / cam.zoom;

      const zoomFactor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = clamp(cam.zoom * zoomFactor, 0.03, 8.0);
      cam.zoom = nextZoom;

      mapSyncRef.current?.syncCamera(
        cam.x,
        cam.y,
        cam.zoom,
        geoRef.current.originLat,
        geoRef.current.originLon,
        cam.pitch,
        cam.bearing
      );

      if (!followActiveRef.current) {
        if (beforeGeo) {
          const afterGeo = mapSyncRef.current?.unprojectScreenPoint(
            mouseX,
            mouseY,
            geoRef.current.originLat,
            geoRef.current.originLon
          );
          if (afterGeo) {
            cam.x += beforeGeo.x - afterGeo.x;
            cam.y += beforeGeo.y - afterGeo.y;
            mapSyncRef.current?.syncCamera(
              cam.x,
              cam.y,
              cam.zoom,
              geoRef.current.originLat,
              geoRef.current.originLon,
              cam.pitch,
              cam.bearing
            );
          }
        } else if (!isTiltedOrRotated) {
          cam.x = worldBeforeX - (mouseX - rect.width / 2) / nextZoom;
          cam.y = worldBeforeY + (mouseY - rect.height / 2) / nextZoom;
          mapSyncRef.current?.syncCamera(
            cam.x,
            cam.y,
            cam.zoom,
            geoRef.current.originLat,
            geoRef.current.originLon,
            cam.pitch,
            cam.bearing
          );
        }
      }

      drawFrameRef.current();
    };

    const handleMouseDown = (e: MouseEvent) => {
      const isOrbit = e.button === 2 || (e.button === 0 && e.shiftKey);
      if (e.button !== 0 && !isOrbit) return;
      viewTargetRef.current.active = false;
      dragRef.current = {
        active: true,
        mode: isOrbit ? 'orbit' : 'pan',
        didDrag: false,
        startX: e.clientX,
        startY: e.clientY,
        camStartX: cameraRef.current.x,
        camStartY: cameraRef.current.y,
        camStartPitch: cameraRef.current.pitch,
        camStartBearing: cameraRef.current.bearing,
      };
      canvas.style.cursor = isOrbit
        ? 'move'
        : geoRef.current.placeOnWaterMode
        ? 'crosshair'
        : 'grabbing';
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.didDrag = true;
      }

      if (dragRef.current.mode === 'orbit') {
        const minPitch = is3DModeRef.current ? 15 : 0;
        cameraRef.current.bearing = normalize360(
          dragRef.current.camStartBearing + dx * 0.35
        );
        cameraRef.current.pitch = clamp(
          dragRef.current.camStartPitch - dy * 0.25,
          minPitch,
          65
        );
      } else {
        if (dragRef.current.didDrag) {
          callbacksRef.current.onDisableFollow();
          callbacksRef.current.onStopFollowing();
        }
        const zoom = cameraRef.current.zoom;
        const bRad = degToRad(cameraRef.current.bearing);
        const pScale = Math.max(0.28, Math.cos(degToRad(cameraRef.current.pitch)));
        const screenDx = -dx / zoom;
        const screenDy = dy / (zoom * pScale);
        const cosB = Math.cos(bRad);
        const sinB = Math.sin(bRad);
        cameraRef.current.x = dragRef.current.camStartX + (screenDx * cosB - screenDy * sinB);
        cameraRef.current.y = dragRef.current.camStartY + (screenDx * sinB + screenDy * cosB);
      }

      mapSyncRef.current?.syncCamera(
        cameraRef.current.x,
        cameraRef.current.y,
        cameraRef.current.zoom,
        geoRef.current.originLat,
        geoRef.current.originLon,
        cameraRef.current.pitch,
        cameraRef.current.bearing
      );
      drawFrameRef.current();
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (!dragRef.current.active) return;
      const wasDrag = dragRef.current.didDrag;
      const mode = dragRef.current.mode;
      dragRef.current.active = false;
      canvas.style.cursor = geoRef.current.placeOnWaterMode ? 'crosshair' : 'grab';

      if (!wasDrag && e.button === 0 && mode === 'pan') {
        const rect = canvas.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;
        const cam = cameraRef.current;

        if (geoRef.current.placeOnWaterMode) {
          const unproj =
            cam.pitch > 0.1 || Math.abs(cam.bearing) > 0.1
              ? mapSyncRef.current?.unprojectScreenPoint(
                  clickX,
                  clickY,
                  geoRef.current.originLat,
                  geoRef.current.originLon
                )
              : null;
          const wx = unproj ? unproj.x : cam.x + (clickX - rect.width / 2) / cam.zoom;
          const wy = unproj ? unproj.y : cam.y - (clickY - rect.height / 2) / cam.zoom;
          const { lat, lon } = metersToLatLon(
            wx,
            wy,
            geoRef.current.originLat,
            geoRef.current.originLon
          );
          callbacksRef.current.onPlaceCourseAtLatLon(lat, lon);
          return;
        }

        const hullLen = clamp(5.2 * cam.zoom, 9, 26);
        const hitRadius = Math.max(22, hullLen * 1.35);

        let bestId: string | null = null;
        let bestDist = hitRadius;
        for (const b of boatsRef.current) {
          const projPt =
            (cam.pitch > 0.1 || Math.abs(cam.bearing) > 0.1) && showMapRef.current
              ? mapSyncRef.current?.projectWorldPoint(
                  b.x,
                  b.y,
                  0,
                  geoRef.current.originLat,
                  geoRef.current.originLon,
                  rect.width,
                  rect.height
                )
              : null;
          const pt =
            projPt ??
            (cam.pitch > 0.1 || Math.abs(cam.bearing) > 0.1
              ? projectWorldFallback(b.x, b.y, 0, cam, rect.width, rect.height)
              : {
                  x: rect.width / 2 + (b.x - cam.x) * cam.zoom,
                  y: rect.height / 2 - (b.y - cam.y) * cam.zoom,
                  visible: true,
                  pixelsPerMeter: cam.zoom,
                });
          if (!pt.visible) continue;
          const d = Math.hypot(clickX - pt.x, clickY - pt.y);
          if (d <= bestDist) {
            bestDist = d;
            bestId = b.id;
          }
        }
        if (bestId) {
          callbacksRef.current.onSelectBoat(bestId);
        }
      }
    };

    canvas.addEventListener('contextmenu', handleContextMenu);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      canvas.removeEventListener('contextmenu', handleContextMenu);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [mapSyncRef]);

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const s = renderStateRef.current;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width || window.innerWidth));
    const height = Math.max(1, Math.floor(rect.height || window.innerHeight));

    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const cam = cameraRef.current;

    // Smoothly animate 3D/2D camera pitch & bearing transitions
    const vt = viewTargetRef.current;
    if (vt.active) {
      const dp = vt.pitch - cam.pitch;
      const bDiff = ((vt.bearing - cam.bearing + 540) % 360) - 180;
      if (Math.abs(dp) < 0.15 && Math.abs(bDiff) < 0.15) {
        cam.pitch = vt.pitch;
        cam.bearing = normalize360(vt.bearing);
        vt.active = false;
      } else {
        cam.pitch += dp * 0.16;
        cam.bearing = lerpAngle(cam.bearing, vt.bearing, 0.16);
      }
    }

    const rBearing = Math.round(normalize360(cam.bearing));
    const rPitch = Math.round(cam.pitch);
    if (
      rBearing !== lastReportedViewRef.current.bearing ||
      rPitch !== lastReportedViewRef.current.pitch
    ) {
      lastReportedViewRef.current = { bearing: rBearing, pitch: rPitch };
      callbacksRef.current.onCameraViewChange?.({ bearing: rBearing, pitch: rPitch });
    }

    // Sync MapLibre background geography pixel-for-pixel without letting map errors abort canvas drawing
    if (s.toggles.mapLayer) {
      try {
        mapSyncRef.current?.syncCamera(
          cam.x,
          cam.y,
          cam.zoom,
          s.originLat,
          s.originLon,
          cam.pitch,
          cam.bearing
        );
      } catch {
        // Guard so MapLibre errors never block canvas drawing
      }
    }

    const is3D = cam.pitch > 0.1 || Math.abs(cam.bearing) > 0.1;
    const proj: Projector3D = {
      is3D,
      pitch: cam.pitch,
      bearing: cam.bearing,
      zoom: cam.zoom,
      width,
      height,
      toScreen(wx: number, wy: number, wz = 0): ScreenPt {
        if (!is3D) {
          return {
            x: width / 2 + (wx - cam.x) * cam.zoom,
            y: height / 2 - (wy - cam.y) * cam.zoom,
            visible: true,
            pixelsPerMeter: cam.zoom,
          };
        }
        if (s.toggles.mapLayer) {
          const mp = mapSyncRef.current?.projectWorldPoint(
            wx,
            wy,
            wz,
            s.originLat,
            s.originLon,
            width,
            height
          );
          if (mp) return mp;
        }
        return projectWorldFallback(wx, wy, wz, cam, width, height);
      },
    };

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Transparent when Map Layer is ON & active, else deep navy-black ocean (#060b14)
    const useTransparentBg = showMapRef.current;
    ctx.clearRect(0, 0, width, height);
    if (!useTransparentBg) {
      ctx.fillStyle = '#060b14';
      ctx.fillRect(0, 0, width, height);

      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        40,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.75
      );
      grad.addColorStop(0, 'rgba(14, 30, 56, 0.28)');
      grad.addColorStop(1, 'rgba(6, 11, 20, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // World bounds visible on screen (expanded when tilted/rotated in 3D)
    const halfSpanX = is3D
      ? clamp((Math.max(width, height) / cam.zoom) * (0.75 + cam.pitch / 35), 400, 14000)
      : width / (2 * cam.zoom);
    const halfSpanY = is3D
      ? clamp((Math.max(width, height) / cam.zoom) * (0.75 + cam.pitch / 35), 400, 14000)
      : height / (2 * cam.zoom);
    const minWX = cam.x - halfSpanX;
    const maxWX = cam.x + halfSpanX;
    const minWY = cam.y - halfSpanY;
    const maxWY = cam.y + halfSpanY;

    // 2. Grid
    draw100mGrid(ctx, minWX, maxWX, minWY, maxWY, proj, cam.zoom, useTransparentBg);

    // 2a. Official San Pedro RACING AREA 1 & RACING AREA 2 (dashed red zones, toggled by Racing Area button)
    if (s.toggles.racingArea) {
      drawRacingAreaBox(
        ctx,
        s.originLat,
        s.originLon,
        s.course.sanPedroAreaNumber ?? null,
        Boolean(s.course.inSf2ACircle),
        s.course.vilamouraArea ?? null,
        minWX,
        maxWX,
        minWY,
        maxWY,
        proj,
        cam.zoom
      );
    }

    // 2b. Shipping Channel / TSS zones (only rendered when Shipping Channel is toggled ON)
    if (s.toggles.shippingLanes && s.shippingZones.length > 0) {
      drawShippingLanes(
        ctx,
        s.shippingZones,
        s.originLat,
        s.originLon,
        minWX,
        maxWX,
        minWY,
        maxWY,
        proj,
        cam.zoom
      );
    }

    // 3. Wind Vectors (if toggled ON)
    if (s.toggles.windVectors) {
      drawWindVectors(ctx, minWX, maxWX, minWY, maxWY, proj, s.wind, s.raceTime);
    }

    // 3b. Ocean Current Flow Arrows (pointing TOWARD local current.dirDeg, water-only masked)
    if (s.toggles.currentArrows) {
      drawCurrentArrows(
        ctx,
        minWX,
        maxWX,
        minWY,
        maxWY,
        proj,
        s.current,
        s.weather,
        s.currentGrid ?? null,
        s.outerCurrentSpeedKts ?? s.current.speedKts,
        s.originLat,
        s.originLon,
        s.course.sanPedroAreaNumber ?? null,
        s.raceTime,
        s.mapActive,
        (sx, sy) => mapSyncRef.current?.checkWaterAtScreenPoint(sx, sy) ?? null
      );
    }

    // 4. Laylines & 200m / 400m / 600m Wind-Axis Ladder (if toggled ON)
    if (s.toggles.laylinesAndLadder) {
      drawLaylinesAndLadder(
        ctx,
        s.course,
        s.wind,
        s.leadBoat,
        s.player,
        cam,
        proj,
        cam.zoom
      );
    }

    // 4b. Gold Leader Line (#facc15) through #1 overall boat (independent toggle)
    if (s.toggles.leaderLine) {
      drawGoldLeaderLine(ctx, s.course, s.leadBoat, proj);
    }

    // 5. Red-to-White Start Line, Pre-Start 50m/100m Staging Lines & Finish Line
    drawStartAndFinishLines(ctx, s.course, s.raceTime, proj, cam.zoom);

    // 6. Yellow Drift Circles around Marks / Pin / RC Boat + Course Marks
    drawCourseMarksAndDriftCircles(ctx, s.course, s.wind, proj, cam.zoom);

    // 7. Dirty Air Cones (if toggled ON) — disabled on boats that have already finished
    const finishLeg = s.course.steps.length + 1;
    const ghostCones: DirtyAirCone[] = s.ghosts
      .filter((g) => g.finishedAt === null && g.leg < finishLeg)
      .map((g) => computeDirtyAirCone(g, s.wind));
    if (s.toggles.dirtyAirCones) {
      drawDirtyAirCones(ctx, ghostCones, s.player, proj, cam.zoom);
    }

    // 8. Fading Wake Trails (Ghosts + Player) — hide/dim finished boats once in starting area
    const startCenterX = (s.course.pinEnd.x + s.course.rcBoat.x) * 0.5;
    const startCenterY = (s.course.pinEnd.y + s.course.rcBoat.y) * 0.5;
    for (let i = 0; i < s.ghostTrails.length; i++) {
      const g = s.ghosts[i];
      if (g && (g.finishedAt !== null || g.leg >= finishLeg)) {
        const distToStart = Math.hypot(g.x - startCenterX, g.y - startCenterY);
        if (distToStart <= Math.max(110, s.course.lineLength * 0.65) && g.speed <= 2.0) {
          continue;
        }
        drawWakeTrail(ctx, s.ghostTrails[i], proj, 'rgba(148, 197, 255, 0.16)', 1.1);
      } else {
        drawWakeTrail(ctx, s.ghostTrails[i], proj, 'rgba(148, 197, 255, 0.34)', 1.5);
      }
    }
    drawWakeTrail(ctx, s.player.trail, proj, 'rgba(34, 211, 238, 0.65)', 2.2);

    // 9 & 10. Boats (depth-sorted by screen Y in 3D mode so nearer boats overlap farther ones)
    const topIds = new Set(s.topGhostBadges.map((b) => b.id));
    if (is3D) {
      const renderList: {
        boat: BoatState;
        isPlayer: boolean;
        isTop3: boolean;
        isSelected: boolean;
        sortY: number;
      }[] = [];
      for (let i = 0; i < s.ghosts.length; i++) {
        const g = s.ghosts[i];
        const pt = proj.toScreen(g.x, g.y, 0);
        if (!pt.visible) continue;
        renderList.push({
          boat: g,
          isPlayer: false,
          isTop3: topIds.has(g.id),
          isSelected: s.selectedBoatId === g.id,
          sortY: pt.y,
        });
      }
      const pPt = proj.toScreen(s.player.x, s.player.y, 0);
      if (pPt.visible) {
        renderList.push({
          boat: s.player,
          isPlayer: true,
          isTop3: false,
          isSelected: s.selectedBoatId === s.player.id,
          sortY: pPt.y,
        });
      }
      renderList.sort((a, b) => a.sortY - b.sortY);
      for (const item of renderList) {
        drawIlca6Boat3D(
          ctx,
          item.boat,
          s.wind,
          proj,
          item.isPlayer,
          item.isTop3,
          item.isSelected
        );
      }
      // Elevated YOU badge above player's masthead in 3D mode
      drawPlayerMastheadBadge3D(ctx, s.player, proj);
    } else {
      for (let i = 0; i < s.ghosts.length; i++) {
        const g = s.ghosts[i];
        const isTop3 = topIds.has(g.id);
        const isSelected = s.selectedBoatId === g.id;
        drawIlca6Boat(
          ctx,
          g,
          s.wind,
          proj,
          cam.zoom,
          false,
          isTop3,
          isSelected
        );
      }
      drawIlca6Boat(
        ctx,
        s.player,
        s.wind,
        proj,
        cam.zoom,
        true,
        false,
        s.selectedBoatId === s.player.id
      );
    }

    // 11. Floating Callout Badges over Top 3 Ghost Boats (elevated above masthead in 3D)
    drawTopGhostBadges(ctx, s.topGhostBadges, proj, cam.zoom);

    ctx.restore();
  }, [mapSyncRef]);

  const drawFrameRef = useRef(drawFrame);
  drawFrameRef.current = drawFrame;

  // Independent rAF render loop + ResizeObserver so frame 1 always sizes & draws boats/marks regardless of MapLibre state
  useEffect(() => {
    const canvas = canvasRef.current;
    drawFrameRef.current();

    let ro: ResizeObserver | null = null;
    if (canvas && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        drawFrameRef.current();
      });
      ro.observe(canvas);
    }

    let rafId = 0;
    const renderLoop = () => {
      drawFrameRef.current();
      rafId = requestAnimationFrame(renderLoop);
    };
    rafId = requestAnimationFrame(renderLoop);

    const onResize = () => drawFrameRef.current();
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, []);

  useImperativeHandle(ref, () => ({
    zoomIn() {
      const cam = cameraRef.current;
      cam.zoom = clamp(cam.zoom * 1.4, 0.03, 8.0);
      try {
        mapSyncRef.current?.syncCamera(
          cam.x,
          cam.y,
          cam.zoom,
          originLat,
          originLon,
          cam.pitch,
          cam.bearing
        );
      } catch {
        // Guard MapLibre call
      }
      drawFrameRef.current();
    },
    zoomOut() {
      const cam = cameraRef.current;
      cam.zoom = clamp(cam.zoom / 1.4, 0.03, 8.0);
      try {
        mapSyncRef.current?.syncCamera(
          cam.x,
          cam.y,
          cam.zoom,
          originLat,
          originLon,
          cam.pitch,
          cam.bearing
        );
      } catch {
        // Guard MapLibre call
      }
      drawFrameRef.current();
    },
    fitCoast() {
      const cam = cameraRef.current;
      const c = renderStateRef.current.course;
      const pts: Point2D[] = [c.pinEnd, c.rcBoat, c.mark1, c.finishA, c.finishB];
      if (c.offsetMark) pts.push(c.offsetMark);
      if (c.mark2) pts.push(c.mark2);
      if (c.wingMark) pts.push(c.wingMark);
      if (c.gateLeft) pts.push(c.gateLeft);
      if (c.gateRight) pts.push(c.gateRight);
      if (c.innerGateLeft) pts.push(c.innerGateLeft);
      if (c.innerGateRight) pts.push(c.innerGateRight);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        if (pts[i].x < minX) minX = pts[i].x;
        if (pts[i].x > maxX) maxX = pts[i].x;
        if (pts[i].y < minY) minY = pts[i].y;
        if (pts[i].y > maxY) maxY = pts[i].y;
      }
      cam.zoom = 0.045;
      cam.x = (minX + maxX) * 0.5;
      cam.y = (minY + maxY) * 0.5;
      callbacksRef.current.onDisableFollow();
      callbacksRef.current.onStopFollowing();
      try {
        mapSyncRef.current?.syncCamera(
          cam.x,
          cam.y,
          cam.zoom,
          originLat,
          originLon,
          cam.pitch,
          cam.bearing
        );
      } catch {
        // Guard MapLibre call
      }
      drawFrameRef.current();
    },
    set3DMode(enabled: boolean) {
      const c = renderStateRef.current.course;
      if (enabled) {
        viewTargetRef.current = {
          active: true,
          pitch: 58,
          bearing: normalize360(c.axisDeg - 20),
        };
      } else {
        viewTargetRef.current = {
          active: true,
          pitch: 0,
          bearing: 0,
        };
      }
    },
    alignUpwind() {
      const c = renderStateRef.current.course;
      viewTargetRef.current = {
        active: true,
        pitch: cameraRef.current.pitch > 10 ? cameraRef.current.pitch : 58,
        bearing: normalize360(c.axisDeg),
      };
    },
    resetNorth() {
      viewTargetRef.current = {
        active: true,
        pitch: cameraRef.current.pitch,
        bearing: 0,
      };
    },
  }));

  return (
    <canvas
      ref={canvasRef}
      className={`fixed inset-0 w-full h-full z-10 block bg-transparent ${
        placeOnWaterMode ? 'cursor-crosshair' : 'cursor-grab'
      }`}
      aria-label="2D Sailing Regatta Racecourse Canvas"
    />
  );
});

RegattaCanvas.displayName = 'RegattaCanvas';

function traceProjectedCircle(
  ctx: CanvasRenderingContext2D,
  proj: Projector3D,
  cx: number,
  cy: number,
  radiusM: number,
  segments = 48
): boolean {
  let started = false;
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const pt = proj.toScreen(cx + Math.cos(a) * radiusM, cy + Math.sin(a) * radiusM, 0);
    if (!pt.visible) continue;
    if (!started) {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      started = true;
    } else {
      ctx.lineTo(pt.x, pt.y);
    }
  }
  if (started) ctx.closePath();
  return started;
}

function draw100mGrid(
  ctx: CanvasRenderingContext2D,
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  proj: Projector3D,
  zoom: number,
  mapActive: boolean
) {
  const step = zoom < 0.08 ? 2000 : zoom < 0.2 ? 1000 : zoom < 0.5 ? 500 : 100;
  const startX = Math.floor(minWX / step) * step;
  const endX = Math.ceil(maxWX / step) * step;
  const startY = Math.floor(minWY / step) * step;
  const endY = Math.ceil(maxWY / step) * step;

  ctx.save();
  ctx.lineWidth = 1;
  const lineAlpha = mapActive ? 0.045 : 0.065;
  const axisAlpha = mapActive ? 0.1 : 0.14;

  if (!proj.is3D) {
    for (let x = startX; x <= endX; x += step) {
      const sx = Math.round(proj.toScreen(x, 0, 0).x) + 0.5;
      const isAxis = x === 0;
      ctx.strokeStyle = isAxis
        ? `rgba(148, 163, 184, ${axisAlpha})`
        : `rgba(148, 163, 184, ${lineAlpha})`;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, proj.height);
      ctx.stroke();

      if (zoom > 0.55 || step >= 1000) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText(step >= 1000 ? `${x / 1000}km` : `${x}m`, sx + 4, 16);
      }
    }

    for (let y = startY; y <= endY; y += step) {
      const sy = Math.round(proj.toScreen(0, y, 0).y) + 0.5;
      const isAxis = y === 0;
      ctx.strokeStyle = isAxis
        ? `rgba(148, 163, 184, ${axisAlpha})`
        : `rgba(148, 163, 184, ${lineAlpha})`;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(proj.width, sy);
      ctx.stroke();

      if (zoom > 0.55 || step >= 1000) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText(step >= 1000 ? `${y / 1000}km` : `${y}m`, 8, sy - 4);
      }
    }
  } else {
    const segs = 12;
    for (let x = startX; x <= endX; x += step) {
      const isAxis = x === 0;
      ctx.strokeStyle = isAxis
        ? `rgba(148, 163, 184, ${axisAlpha})`
        : `rgba(148, 163, 184, ${lineAlpha})`;
      ctx.beginPath();
      let started = false;
      for (let s = 0; s <= segs; s++) {
        const wy = minWY + ((maxWY - minWY) * s) / segs;
        const pt = proj.toScreen(x, wy, 0);
        if (!pt.visible) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(pt.x, pt.y);
          started = true;
        } else {
          ctx.lineTo(pt.x, pt.y);
        }
      }
      ctx.stroke();
    }

    for (let y = startY; y <= endY; y += step) {
      const isAxis = y === 0;
      ctx.strokeStyle = isAxis
        ? `rgba(148, 163, 184, ${axisAlpha})`
        : `rgba(148, 163, 184, ${lineAlpha})`;
      ctx.beginPath();
      let started = false;
      for (let s = 0; s <= segs; s++) {
        const wx = minWX + ((maxWX - minWX) * s) / segs;
        const pt = proj.toScreen(wx, y, 0);
        if (!pt.visible) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(pt.x, pt.y);
          started = true;
        } else {
          ctx.lineTo(pt.x, pt.y);
        }
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawRacingAreaBox(
  ctx: CanvasRenderingContext2D,
  originLat: number,
  originLon: number,
  activeAreaNum: SanPedroActiveArea | null,
  inSf2ACircle: boolean,
  activeVilamouraArea: VilamouraAreaMode | null,
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  proj: Projector3D,
  zoom: number
) {
  if (isNearVilamoura(originLat, originLon)) {
    const activeKey: VilamouraAreaMode = activeVilamouraArea ?? 'charlie';
    for (const key of ['bravo', 'alpha', 'charlie'] as const) {
      const circle = VILAMOURA_RACING_AREAS[key];
      const isActive = key === activeKey;
      const cPos = latLonToMeters(circle.lat, circle.lon, originLat, originLon);
      if (
        cPos.x + circle.radiusM < minWX ||
        cPos.x - circle.radiusM > maxWX ||
        cPos.y + circle.radiusM < minWY ||
        cPos.y - circle.radiusM > maxWY
      ) {
        continue;
      }
      const centerPt = proj.toScreen(cPos.x, cPos.y, 0);
      const rPx = circle.radiusM * zoom;
      if (rPx < 8) continue;

      ctx.save();
      ctx.setLineDash(isActive ? [9, 6] : [5, 6]);
      ctx.lineWidth = isActive ? 1.9 : 1.1;
      ctx.strokeStyle = isActive
        ? 'rgba(244, 114, 182, 0.85)'
        : 'rgba(248, 113, 113, 0.35)';
      if (traceProjectedCircle(ctx, proj, cPos.x, cPos.y, circle.radiusM, 56)) {
        if (isActive) {
          ctx.fillStyle = 'rgba(236, 72, 153, 0.055)';
          ctx.fill();
        }
        ctx.stroke();
      }

      if (zoom >= 0.03 && centerPt.visible) {
        if (isActive) {
          const topPt = proj.toScreen(cPos.x, cPos.y + circle.radiusM, 0);
          drawZoneBadge(
            ctx,
            topPt.visible ? topPt.x : centerPt.x,
            (topPt.visible ? topPt.y : centerPt.y - rPx) + 14,
            circle.label.toUpperCase(),
            'red'
          );
        } else if (zoom >= 0.035) {
          ctx.setLineDash([]);
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.fillStyle = 'rgba(254, 202, 202, 0.58)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(circle.label, centerPt.x, centerPt.y);
        }
      }
      ctx.restore();
    }
    return;
  }

  if (isNearFortaleza(originLat, originLon)) {
    const circles = [
      { ...FORTALEZA_GREAT_REEF_AREA, isActive: false },
      { ...FORTALEZA_IRACEMA_AREA, isActive: true },
    ];
    for (const circle of circles) {
      const cPos = latLonToMeters(circle.lat, circle.lon, originLat, originLon);
      if (
        cPos.x + circle.radiusM < minWX ||
        cPos.x - circle.radiusM > maxWX ||
        cPos.y + circle.radiusM < minWY ||
        cPos.y - circle.radiusM > maxWY
      ) {
        continue;
      }
      const centerPt = proj.toScreen(cPos.x, cPos.y, 0);
      const rPx = circle.radiusM * zoom;
      if (rPx < 8) continue;

      ctx.save();
      ctx.setLineDash(circle.isActive ? [9, 6] : [5, 6]);
      ctx.lineWidth = circle.isActive ? 1.8 : 1.05;
      ctx.strokeStyle = circle.isActive
        ? 'rgba(248, 113, 113, 0.8)'
        : 'rgba(248, 113, 113, 0.28)';
      if (traceProjectedCircle(ctx, proj, cPos.x, cPos.y, circle.radiusM, 56)) {
        if (circle.isActive) {
          ctx.fillStyle = 'rgba(248, 113, 113, 0.045)';
          ctx.fill();
        }
        ctx.stroke();
      }

      if (zoom >= 0.03 && centerPt.visible) {
        if (circle.isActive) {
          const topPt = proj.toScreen(cPos.x, cPos.y + circle.radiusM, 0);
          drawZoneBadge(
            ctx,
            topPt.visible ? topPt.x : centerPt.x,
            (topPt.visible ? topPt.y : centerPt.y - rPx) + 14,
            circle.label,
            'red'
          );
        } else if (zoom >= 0.04) {
          ctx.setLineDash([]);
          ctx.font = '600 9.5px "JetBrains Mono", monospace';
          ctx.fillStyle = 'rgba(254, 202, 202, 0.45)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(circle.label, centerPt.x, centerPt.y);
        }
      }
      ctx.restore();
    }
    return;
  }

  if (!isNearSanPedro(originLat, originLon)) return;

  const drawPolygonArea = (
    poly: readonly { lat: number; lon: number }[],
    label: string,
    isActive: boolean
  ) => {
    const pts: Point2D[] = [];
    let pMinX = Infinity;
    let pMaxX = -Infinity;
    let pMinY = Infinity;
    let pMaxY = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const m = latLonToMeters(poly[i].lat, poly[i].lon, originLat, originLon);
      pts.push(m);
      if (m.x < pMinX) pMinX = m.x;
      if (m.x > pMaxX) pMaxX = m.x;
      if (m.y < pMinY) pMinY = m.y;
      if (m.y > pMaxY) pMaxY = m.y;
    }

    if (pMaxX < minWX || pMinX > maxWX || pMaxY < minWY || pMinY > maxWY) {
      return;
    }

    ctx.save();
    let started = false;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const pt = proj.toScreen(pts[i].x, pts[i].y, 0);
      if (!pt.visible) continue;
      if (!started) {
        ctx.moveTo(pt.x, pt.y);
        started = true;
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    if (!started) {
      ctx.restore();
      return;
    }
    ctx.closePath();

    ctx.fillStyle = isActive
      ? 'rgba(239, 68, 68, 0.04)'
      : 'rgba(239, 68, 68, 0.02)';
    ctx.fill();

    ctx.setLineDash([10, 7]);
    ctx.lineWidth = isActive ? 1.85 : 1.35;
    ctx.strokeStyle = isActive
      ? 'rgba(248, 113, 113, 0.8)'
      : 'rgba(248, 113, 113, 0.48)';
    ctx.stroke();

    if (zoom >= 0.025) {
      const labelPt = proj.toScreen((pMinX + pMaxX) * 0.5, pMaxY, 0);
      if (
        labelPt.visible &&
        labelPt.x >= -140 &&
        labelPt.x <= proj.width + 140 &&
        labelPt.y >= -40 &&
        labelPt.y <= proj.height + 40
      ) {
        drawZoneBadge(ctx, labelPt.x, labelPt.y + 14, label, 'red');
      }
    }
    ctx.restore();
  };

  // Render RACING AREA 2 (Outer Harbor) + SF-2A / SF-2B sub-circles
  drawPolygonArea(
    SAN_PEDRO_RACING_AREA_2.polygon,
    SAN_PEDRO_RACING_AREA_2.label,
    activeAreaNum === 2
  );

  for (const circle of SAN_PEDRO_RACING_AREA_2.subCircles) {
    const cPos = latLonToMeters(circle.lat, circle.lon, originLat, originLon);
    if (
      cPos.x + circle.radiusM < minWX ||
      cPos.x - circle.radiusM > maxWX ||
      cPos.y + circle.radiusM < minWY ||
      cPos.y - circle.radiusM > maxWY
    ) {
      continue;
    }
    const centerPt = proj.toScreen(cPos.x, cPos.y, 0);
    const rPx = circle.radiusM * zoom;
    if (rPx < 8) continue;

    const isSf2AActive =
      circle.label === 'SF-2A' && (activeAreaNum === 2 || inSf2ACircle);

    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = isSf2AActive ? 1.55 : 1.0;
    ctx.strokeStyle = isSf2AActive
      ? 'rgba(248, 113, 113, 0.72)'
      : 'rgba(248, 113, 113, 0.24)';
    if (traceProjectedCircle(ctx, proj, cPos.x, cPos.y, circle.radiusM, 48)) {
      if (isSf2AActive) {
        ctx.fillStyle = 'rgba(248, 113, 113, 0.04)';
        ctx.fill();
      }
      ctx.stroke();
    }

    if (zoom >= 0.04 && centerPt.visible) {
      ctx.setLineDash([]);
      ctx.font = isSf2AActive
        ? '700 10.5px "JetBrains Mono", monospace'
        : '600 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = isSf2AActive
        ? 'rgba(254, 202, 202, 0.92)'
        : 'rgba(254, 202, 202, 0.45)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(circle.label, centerPt.x, centerPt.y);
    }
    ctx.restore();
  }

  // Render RACING AREA 1 (Inner Harbor — inside San Pedro Breakwater)
  drawPolygonArea(
    SAN_PEDRO_RACING_AREA_1.polygon,
    SAN_PEDRO_RACING_AREA_1.label,
    activeAreaNum === 1
  );
}

function drawShippingLanes(
  ctx: CanvasRenderingContext2D,
  shippingZones: ShippingZoneGeo[],
  originLat: number,
  originLon: number,
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  proj: Projector3D,
  zoom: number
) {
  ctx.save();

  for (let i = 0; i < shippingZones.length; i++) {
    const zone = shippingZones[i];
    if (zone.points.length < 2) continue;

    const pts: Point2D[] = [];
    let zMinX = Infinity;
    let zMaxX = -Infinity;
    let zMinY = Infinity;
    let zMaxY = -Infinity;
    let sumX = 0;
    let sumY = 0;

    for (let j = 0; j < zone.points.length; j++) {
      const p = latLonToMeters(
        zone.points[j].lat,
        zone.points[j].lon,
        originLat,
        originLon
      );
      pts.push(p);
      if (p.x < zMinX) zMinX = p.x;
      if (p.x > zMaxX) zMaxX = p.x;
      if (p.y < zMinY) zMinY = p.y;
      if (p.y > zMaxY) zMaxY = p.y;
      sumX += p.x;
      sumY += p.y;
    }

    if (zMaxX < minWX || zMinX > maxWX || zMaxY < minWY || zMinY > maxWY) {
      continue;
    }

    const isVerifiedChannelCorridor =
      zone.kind === 'polygon' &&
      pts.length >= 3 &&
      (zone.id === 'la-inner-shipping-channel' ||
        zone.id === 'la-pier400-east-channel' ||
        zone.id === 'la-outer-shipping-channel');

    if (isVerifiedChannelCorridor) {
      let minSX = Infinity;
      let maxSX = -Infinity;
      let minSY = Infinity;
      let maxSY = -Infinity;
      const tracePolygon = () => {
        let started = false;
        ctx.beginPath();
        for (let j = 0; j < pts.length; j++) {
          const sp = proj.toScreen(pts[j].x, pts[j].y, 0);
          if (!sp.visible) continue;
          if (sp.x < minSX) minSX = sp.x;
          if (sp.x > maxSX) maxSX = sp.x;
          if (sp.y < minSY) minSY = sp.y;
          if (sp.y > maxSY) maxSY = sp.y;
          if (!started) {
            ctx.moveTo(sp.x, sp.y);
            started = true;
          } else {
            ctx.lineTo(sp.x, sp.y);
          }
        }
        if (started) ctx.closePath();
        return started;
      };

      if (!tracePolygon()) continue;
      ctx.fillStyle = 'rgba(99, 102, 241, 0.11)';
      ctx.fill();

      // Diagonal hatched blue-purple fill clipped strictly to verified closed Shipping Channel corridor polygons
      const cMinSX = Math.max(-20, minSX);
      const cMaxSX = Math.min(proj.width + 20, maxSX);
      const cMinSY = Math.max(-20, minSY);
      const cMaxSY = Math.min(proj.height + 20, maxSY);
      if (cMaxSX > cMinSX && cMaxSY > cMinSY) {
        ctx.save();
        ctx.clip();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(139, 92, 246, 0.25)';
        const step = 14;
        const spanH = cMaxSY - cMinSY;
        ctx.beginPath();
        for (let hx = cMinSX - spanH; hx <= cMaxSX + spanH; hx += step) {
          ctx.moveTo(hx, cMaxSY);
          ctx.lineTo(hx + spanH, cMinSY);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Re-trace the polygon perimeter before stroking the dashed border
      tracePolygon();
      ctx.setLineDash([9, 6]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.78)';
      ctx.stroke();

      if (zoom >= 0.035 && zone.id !== 'la-pier400-east-channel') {
        const cx = sumX / pts.length;
        const cy = sumY / pts.length;
        const cp = proj.toScreen(cx, cy, 0);
        if (
          cp.visible &&
          cp.x >= -120 &&
          cp.x <= proj.width + 120 &&
          cp.y >= -40 &&
          cp.y <= proj.height + 40
        ) {
          drawZoneBadge(ctx, cp.x, cp.y, 'SHIPPING CHANNEL', 'indigo');
        }
      }
    } else {
      // Open Overpass seamark:type polylines (and non-corridor seamark outlines):
      // stroke as dashed lines ONLY — never closePath(), fill(), or clip().
      ctx.beginPath();
      let started = false;
      for (let j = 0; j < pts.length; j++) {
        const sp = proj.toScreen(pts[j].x, pts[j].y, 0);
        if (!sp.visible) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(sp.x, sp.y);
          started = true;
        } else {
          ctx.lineTo(sp.x, sp.y);
        }
      }

      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.72)';
      ctx.stroke();

      if (zoom >= 0.05) {
        const mid = pts[Math.floor(pts.length / 2)];
        const mp = proj.toScreen(mid.x, mid.y, 0);
        if (
          mp.visible &&
          mp.x >= -120 &&
          mp.x <= proj.width + 120 &&
          mp.y >= -40 &&
          mp.y <= proj.height + 40
        ) {
          drawZoneBadge(ctx, mp.x, mp.y, 'SHIPPING CHANNEL', 'indigo');
        }
      }
    }
  }

  ctx.restore();
}

function drawZoneBadge(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  text: string,
  tone: 'indigo' | 'amber' | 'red'
) {
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = '700 10px "JetBrains Mono", monospace';
  const textW = ctx.measureText(text).width;
  const padX = 7;
  const boxW = textW + padX * 2;
  const boxH = 18;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.strokeStyle =
    tone === 'red'
      ? 'rgba(248, 113, 113, 0.65)'
      : tone === 'amber'
      ? 'rgba(245, 158, 11, 0.55)'
      : 'rgba(129, 140, 248, 0.65)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(sx - boxW / 2, sy - boxH / 2, boxW, boxH, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle =
    tone === 'red'
      ? 'rgba(254, 202, 202, 0.95)'
      : tone === 'amber'
      ? 'rgba(253, 230, 138, 0.92)'
      : 'rgba(199, 210, 254, 0.95)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, sx, sy + 0.5);
  ctx.restore();
}

function drawWindVectors(
  ctx: CanvasRenderingContext2D,
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  proj: Projector3D,
  wind: WindState,
  t: number
) {
  const worldSpan = Math.max(100, maxWX - minWX);
  const rawSpacing = Math.max(110, worldSpan / 11);
  const spacing = Math.ceil(rawSpacing / 50) * 50;
  const startX = Math.floor(minWX / spacing) * spacing;
  const endX = Math.ceil(maxWX / spacing) * spacing;
  const startY = Math.floor(minWY / spacing) * spacing;
  const endY = Math.ceil(maxWY / spacing) * spacing;

  const blowRad = degToRad(wind.twd + 180);
  const ux = Math.sin(blowRad);
  const uy = Math.cos(blowRad);
  const drift = ((t * 14) % spacing + spacing) % spacing;
  const arrowPx = clamp(20 + (wind.tws - 8) * 1.4, 14, 34);
  const halfWorldLen = (arrowPx * 0.5) / Math.max(0.03, proj.zoom);

  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
  ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.lineWidth = 1.4;

  for (let wx = startX; wx <= endX; wx += spacing) {
    for (let wy = startY; wy <= endY; wy += spacing) {
      const px = wx + ux * drift * 0.45;
      const py = wy + uy * drift * 0.45;
      const p0 = proj.toScreen(px - ux * halfWorldLen, py - uy * halfWorldLen, 0);
      const p1 = proj.toScreen(px + ux * halfWorldLen, py + uy * halfWorldLen, 0);
      if (!p0.visible || !p1.visible) continue;
      if (
        p0.x < -50 ||
        p0.x > proj.width + 50 ||
        p0.y < -50 ||
        p0.y > proj.height + 50
      ) {
        continue;
      }

      const x0 = p0.x;
      const y0 = p0.y;
      const x1 = p1.x;
      const y1 = p1.y;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      const headLen = 5.5;
      const angle = Math.atan2(y1 - y0, x1 - x0);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(
        x1 - headLen * Math.cos(angle - Math.PI / 6),
        y1 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        x1 - headLen * Math.cos(angle + Math.PI / 6),
        y1 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawCurrentArrows(
  ctx: CanvasRenderingContext2D,
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  proj: Projector3D,
  current: CurrentState,
  weather: WeatherConfig,
  currentGrid: CurrentSpatialGrid | null,
  outerCurrentSpeedKts: number,
  originLat: number,
  originLon: number,
  activeAreaNum: SanPedroActiveArea | null,
  t: number,
  mapActive: boolean,
  checkScreenWater: (sx: number, sy: number) => boolean | null
) {
  if (outerCurrentSpeedKts < 0.01 && current.speedKts < 0.01) return;

  const worldSpan = Math.max(100, maxWX - minWX);
  const rawSpacing = Math.max(130, worldSpan / 9.5);
  const spacing = Math.ceil(rawSpacing / 50) * 50;
  // Stagger grid by half-spacing relative to wind arrows so layers remain uncluttered
  const halfStep = spacing * 0.5;
  const startX = Math.floor(minWX / spacing) * spacing + halfStep;
  const endX = Math.ceil(maxWX / spacing) * spacing;
  const startY = Math.floor(minWY / spacing) * spacing + halfStep;
  const endY = Math.ceil(maxWY / spacing) * spacing;

  const chevronSpread = Math.PI / 5.2;
  const headLen = 6.5;
  const nearSanPedro = isNearSanPedro(originLat, originLon);

  ctx.save();
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  for (let wx = startX; wx <= endX; wx += spacing) {
    for (let wy = startY; wy <= endY; wy += spacing) {
      let cellAreaNum: SanPedroActiveArea | null = activeAreaNum;
      if (nearSanPedro) {
        const ptGeo = metersToLatLon(wx, wy, originLat, originLon);
        const insideArea1 =
          ptGeo.lat >= 33.7045 ||
          isPointInGeoPolygon(ptGeo.lat, ptGeo.lon, SAN_PEDRO_RACING_AREA_1.polygon);
        cellAreaNum = insideArea1
          ? 1
          : activeAreaNum === 1 && ptGeo.lat >= 33.704
          ? 1
          : 2;
      }

      const cellCur = getCurrentAt(t, weather, {
        sanPedroAreaNumber: cellAreaNum,
        originLat,
        originLon,
        x: wx,
        y: wy,
        currentGrid,
      });

      if (cellCur.speedKts < 0.01) continue;

      const cellSetRad = degToRad(cellCur.dirDeg);
      const cellUx = Math.sin(cellSetRad);
      const cellUy = Math.cos(cellSetRad);
      const driftRate = Math.max(3, cellCur.speedKts * 16);
      const drift = ((t * driftRate) % spacing + spacing) % spacing;
      const px = wx + cellUx * drift * 0.35;
      const py = wy + cellUy * drift * 0.35;

      // Overpass spatial land/structure check (always enforced as fallback & nearshore guard)
      if (!isPointWaterInGrid(currentGrid, px, py, 30)) continue;

      const finalCur = currentGrid
        ? getCurrentAt(t, weather, {
            sanPedroAreaNumber: cellAreaNum,
            originLat,
            originLon,
            x: px,
            y: py,
            currentGrid,
          })
        : cellCur;
      if (finalCur.speedKts < 0.01) continue;

      const arrowPx = clamp(12 + finalCur.speedKts * 24, 10, 36);
      const halfWorldLen = (arrowPx * 0.5) / Math.max(0.03, proj.zoom);

      // CRITICAL CONVENTION: finalCur.dirDeg is the direction water flows TOWARD (set)
      const setRad = degToRad(finalCur.dirDeg);
      const wvx = Math.sin(setRad);
      const wvy = Math.cos(setRad);

      const midPt = proj.toScreen(px, py, 0);
      const p0 = proj.toScreen(px - wvx * halfWorldLen, py - wvy * halfWorldLen, 0);
      const p1 = proj.toScreen(px + wvx * halfWorldLen, py + wvy * halfWorldLen, 0);
      if (!midPt.visible || !p0.visible || !p1.visible) continue;
      if (
        midPt.x < -50 ||
        midPt.x > proj.width + 50 ||
        midPt.y < -50 ||
        midPt.y > proj.height + 50
      ) {
        continue;
      }

      const x0 = p0.x;
      const y0 = p0.y;
      const x1 = p1.x;
      const y1 = p1.y;
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      if (segLen < 2) continue;
      const svx = (x1 - x0) / segLen;
      const svy = (y1 - y0) / segLen;
      const angle = Math.atan2(y1 - y0, x1 - x0);

      // MapLibre vector-tile water-only guard: never render arrows over land, beaches, or piers
      if (mapActive) {
        const midOk = checkScreenWater(midPt.x, midPt.y);
        if (midOk === false) continue;
        const tipOk = checkScreenWater(x1, y1);
        if (tipOk === false) continue;
        const tailOk = checkScreenWater(x0, y0);
        if (tailOk === false) continue;
      }

      const isSheltered =
        (finalCur.scaleFactor ?? 1) < 0.65 || (nearSanPedro && cellAreaNum === 1);

      ctx.strokeStyle = isSheltered
        ? 'rgba(45, 212, 191, 0.34)'
        : 'rgba(45, 212, 191, 0.56)';

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);

      // Lead chevron at tip
      ctx.moveTo(
        x1 - headLen * Math.cos(angle - chevronSpread),
        y1 - headLen * Math.sin(angle - chevronSpread)
      );
      ctx.lineTo(x1, y1);
      ctx.lineTo(
        x1 - headLen * Math.cos(angle + chevronSpread),
        y1 - headLen * Math.sin(angle + chevronSpread)
      );

      // Second trailing chevron 5.5px behind for crisp distinction from wind arrows
      const x2 = x1 - svx * 5.5;
      const y2 = y1 - svy * 5.5;
      ctx.moveTo(
        x2 - headLen * 0.85 * Math.cos(angle - chevronSpread),
        y2 - headLen * 0.85 * Math.sin(angle - chevronSpread)
      );
      ctx.lineTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * 0.85 * Math.cos(angle + chevronSpread),
        y2 - headLen * 0.85 * Math.sin(angle + chevronSpread)
      );
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawLaylinesAndLadder(
  ctx: CanvasRenderingContext2D,
  course: CourseConfig,
  wind: WindState,
  leadBoat: BoatState,
  player: PlayerBoatState,
  cam: CameraState,
  proj: Projector3D,
  zoom: number
) {
  ctx.save();

  const optUp = getOptimalUpwindTwa(wind.tws);
  const optDown = getOptimalDownwindTwa(wind.tws);

  const drawRay = (
    ox: number,
    oy: number,
    dirDeg: number,
    lenMeters: number,
    color: string
  ) => {
    const rad = degToRad(dirDeg);
    const ex = ox + Math.sin(rad) * lenMeters;
    const ey = oy + Math.cos(rad) * lenMeters;
    const p0 = proj.toScreen(ox, oy, 0);
    const p1 = proj.toScreen(ex, ey, 0);
    if (!p0.visible || !p1.visible) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  };

  // Mark 1 starboard & port upwind laylines
  drawRay(
    course.mark1.x,
    course.mark1.y,
    wind.twd - optUp + 180,
    course.beatLength + 90,
    'rgba(52, 211, 153, 0.28)'
  );
  drawRay(
    course.mark1.x,
    course.mark1.y,
    wind.twd + optUp + 180,
    course.beatLength + 90,
    'rgba(248, 113, 113, 0.28)'
  );

  // Downwind laylines upward from active Leeward Gate if active
  const leadStep = leadBoat.leg > 0 ? course.steps[leadBoat.leg - 1] : undefined;
  const playerStep = player.leg > 0 ? course.steps[player.leg - 1] : undefined;
  const activeGateStep =
    leadStep?.kind === 'GATE'
      ? leadStep
      : playerStep?.kind === 'GATE'
      ? playerStep
      : undefined;
  const activeGateL = activeGateStep?.gateLeft ?? course.gateLeft;
  const activeGateR = activeGateStep?.gateRight ?? course.gateRight;
  if (activeGateStep && activeGateL && activeGateR) {
    drawRay(
      activeGateL.x,
      activeGateL.y,
      wind.twd - optDown + 180,
      course.beatLength,
      'rgba(56, 189, 248, 0.22)'
    );
    drawRay(
      activeGateR.x,
      activeGateR.y,
      wind.twd + optDown + 180,
      course.beatLength,
      'rgba(56, 189, 248, 0.22)'
    );
  }

  // Perpendicular white course-axis ladder rungs every 200m upwind from the start line (⊥ Start)
  const startCenterX = (course.pinEnd.x + course.rcBoat.x) * 0.5;
  const startCenterY = (course.pinEnd.y + course.rcBoat.y) * 0.5;
  const axisRad = degToRad(course.axisDeg);
  const ax = Math.sin(axisRad);
  const ay = Math.cos(axisRad);
  const px = Math.cos(axisRad);
  const py = -Math.sin(axisRad);

  const halfSpan = Math.max(360, course.beatLength * 0.42);
  const maxRung = Math.max(600, Math.floor(course.beatLength / 200) * 200);
  const rungDistances: number[] = [];
  for (let d = 200; d <= maxRung; d += 200) {
    rungDistances.push(d);
  }

  for (const dist of rungDistances) {
    const cx = startCenterX + ax * dist;
    const cy = startCenterY + ay * dist;

    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.42)';
    ctx.beginPath();
    let rungStarted = false;
    const rungSteps = 12;
    for (let k = 0; k <= rungSteps; k++) {
      const t = -halfSpan + (2 * halfSpan * k) / rungSteps;
      const sp = proj.toScreen(cx + px * t, cy + py * t, 0);
      if (!sp.visible || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) {
        rungStarted = false;
        continue;
      }
      if (!rungStarted) {
        ctx.moveTo(sp.x, sp.y);
        rungStarted = true;
      } else {
        ctx.lineTo(sp.x, sp.y);
      }
    }
    if (rungStarted) ctx.stroke();

    const camProj = clamp((cam.x - cx) * px + (cam.y - cy) * py, -halfSpan + 45, halfSpan - 45);
    const lx = cx + px * camProj;
    const ly = cy + py * camProj;
    const lp = proj.toScreen(lx, ly, 0);

    if (zoom > 0.25 && lp.visible) {
      const label = `${dist}m`;
      ctx.setLineDash([]);
      ctx.font = '700 11px "JetBrains Mono", monospace';
      const textWidth = ctx.measureText(label).width;

      ctx.fillStyle = 'rgba(6, 11, 20, 0.85)';
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lp.x - textWidth / 2 - 6, lp.y - 9, textWidth + 12, 18, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lp.x, lp.y);
    }
  }

  ctx.restore();
}

function drawGoldLeaderLine(
  ctx: CanvasRenderingContext2D,
  course: CourseConfig,
  leadBoat: BoatState,
  proj: Projector3D
) {
  ctx.save();
  const step = leadBoat.leg > 0 ? course.steps[leadBoat.leg - 1] : undefined;
  let px: number;
  let py: number;

  if (step?.kind === 'REACH_MARK' && step.target) {
    const rdx = step.target.x - course.mark1.x;
    const rdy = step.target.y - course.mark1.y;
    const rlen = Math.hypot(rdx, rdy) || 1;
    px = rdy / rlen;
    py = -rdx / rlen;
  } else if (step?.kind === 'FINISH_LINE' && step.finishDir === 'REACH_EAST') {
    const reachRad = degToRad(course.axisDeg + 90);
    px = Math.cos(reachRad);
    py = -Math.sin(reachRad);
  } else {
    const axisRad = degToRad(course.axisDeg);
    px = Math.cos(axisRad);
    py = -Math.sin(axisRad);
  }

  const halfSpan = Math.max(560, course.beatLength * 0.58);
  const segs = 16;

  ctx.strokeStyle = '#facc15';
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([]);
  ctx.beginPath();
  let started = false;
  for (let i = 0; i <= segs; i++) {
    const t = -halfSpan + (2 * halfSpan * i) / segs;
    const sp = proj.toScreen(leadBoat.x + px * t, leadBoat.y + py * t, 0);
    if (
      !sp.visible ||
      !Number.isFinite(sp.x) ||
      !Number.isFinite(sp.y) ||
      Math.abs(sp.x) > 1e5 ||
      Math.abs(sp.y) > 1e5
    ) {
      started = false;
      continue;
    }
    if (!started) {
      ctx.moveTo(sp.x, sp.y);
      started = true;
    } else {
      ctx.lineTo(sp.x, sp.y);
    }
  }
  if (started) ctx.stroke();
  ctx.restore();
}

function drawStartAndFinishLines(
  ctx: CanvasRenderingContext2D,
  course: CourseConfig,
  raceTime: number,
  proj: Projector3D,
  zoom: number
) {
  ctx.save();

  const isPreStart = raceTime < 0;
  const stagingAlpha =
    raceTime <= 15 ? 1 : raceTime < 25 ? 1 - (raceTime - 15) / 10 : 0;

  const dx = course.rcBoat.x - course.pinEnd.x;
  const dy = course.rcBoat.y - course.pinEnd.y;
  const lineLen = Math.hypot(dx, dy);

  const pinPt = proj.toScreen(course.pinEnd.x, course.pinEnd.y, 0);
  const rcPt = proj.toScreen(course.rcBoat.x, course.rcBoat.y, 0);

  if (stagingAlpha > 0 && lineLen > 0) {
    const lx = dx / lineLen;
    const ly = dy / lineLen;
    const nx = dy / lineLen;
    const ny = -dx / lineLen;

    const flareTan = Math.tan(degToRad(10));
    const extDist = 120;

    const pinExtX = course.pinEnd.x + nx * extDist - lx * (extDist * flareTan);
    const pinExtY = course.pinEnd.y + ny * extDist - ly * (extDist * flareTan);
    const rcExtX = course.rcBoat.x + nx * extDist + lx * (extDist * flareTan);
    const rcExtY = course.rcBoat.y + ny * extDist + ly * (extDist * flareTan);

    const pinExtPt = proj.toScreen(pinExtX, pinExtY, 0);
    const rcExtPt = proj.toScreen(rcExtX, rcExtY, 0);

    ctx.strokeStyle = `rgba(248, 250, 252, ${0.52 * stagingAlpha})`;
    ctx.lineWidth = 1.35;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    if (pinPt.visible && pinExtPt.visible) {
      ctx.moveTo(pinPt.x, pinPt.y);
      ctx.lineTo(pinExtPt.x, pinExtPt.y);
    }
    if (rcPt.visible && rcExtPt.visible) {
      ctx.moveTo(rcPt.x, rcPt.y);
      ctx.lineTo(rcExtPt.x, rcExtPt.y);
    }
    ctx.stroke();

    for (const dist of [50, 100]) {
      const leftX = course.pinEnd.x + nx * dist - lx * (dist * flareTan);
      const leftY = course.pinEnd.y + ny * dist - ly * (dist * flareTan);
      const rightX = course.rcBoat.x + nx * dist + lx * (dist * flareTan);
      const rightY = course.rcBoat.y + ny * dist + ly * (dist * flareTan);

      const lPt = proj.toScreen(leftX, leftY, 0);
      const rPt = proj.toScreen(rightX, rightY, 0);
      if (!lPt.visible || !rPt.visible) continue;

      ctx.strokeStyle = `rgba(248, 250, 252, ${0.68 * stagingAlpha})`;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(lPt.x, lPt.y);
      ctx.lineTo(rPt.x, rPt.y);
      ctx.stroke();

      if (zoom >= 0.25) {
        const midSX = (lPt.x + rPt.x) * 0.5;
        const midSY = (lPt.y + rPt.y) * 0.5;
        const label = `${dist}m`;
        ctx.setLineDash([]);
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = `rgba(6, 11, 20, ${0.85 * stagingAlpha})`;
        ctx.beginPath();
        ctx.roundRect(midSX - tw / 2 - 5, midSY - 8, tw + 10, 16, 3);
        ctx.fill();
        ctx.fillStyle = `rgba(248, 250, 252, ${0.92 * stagingAlpha})`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, midSX, midSY);
      }
    }
  }

  // Red (pre-start) -> White (t >= 0) Start Line
  if (pinPt.visible && rcPt.visible) {
    ctx.strokeStyle = isPreStart ? '#ef4444' : '#f8fafc';
    ctx.lineWidth = isPreStart ? 2.6 : 2.4;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(pinPt.x, pinPt.y);
    ctx.lineTo(rcPt.x, rcPt.y);
    ctx.stroke();

    // "START" Watermark aligned parallel to the start line on the pre-start side
    if (zoom >= 0.22) {
      const midX = (pinPt.x + rcPt.x) * 0.5;
      const midY = (pinPt.y + rcPt.y) * 0.5;
      const lineAngleScreen = Math.atan2(rcPt.y - pinPt.y, rcPt.x - pinPt.x);
      const fontSize = clamp(16 * zoom, 11, 34);

      ctx.save();
      ctx.translate(midX, midY);
      ctx.rotate(lineAngleScreen);
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = isPreStart
        ? 'rgba(239, 68, 68, 0.26)'
        : 'rgba(248, 250, 252, 0.16)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('S T A R T', 0, 8);
      ctx.restore();
    }
  }

  // Finish Line (course.finishA -> course.finishB)
  const fAPt = proj.toScreen(course.finishA.x, course.finishA.y, 0);
  const fBPt = proj.toScreen(course.finishB.x, course.finishB.y, 0);

  if (fAPt.visible && fBPt.visible) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(fAPt.x, fAPt.y);
    ctx.lineTo(fBPt.x, fBPt.y);
    ctx.stroke();

    if (zoom >= 0.22) {
      ctx.setLineDash([]);
      ctx.font = `600 ${clamp(11 * zoom, 9, 15)}px "JetBrains Mono", monospace`;
      ctx.fillStyle = 'rgba(125, 211, 252, 0.65)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('FINISH', (fAPt.x + fBPt.x) * 0.5, (fAPt.y + fBPt.y) * 0.5 - 6);
    }
  }

  ctx.restore();
}

function drawCourseMarksAndDriftCircles(
  ctx: CanvasRenderingContext2D,
  course: CourseConfig,
  wind: WindState,
  proj: Projector3D,
  zoom: number
) {
  ctx.save();

  const drawDriftCircle = (wx: number, wy: number) => {
    if (zoom < 0.15) return;
    if (traceProjectedCircle(ctx, proj, wx, wy, course.markZoneRadius, 40)) {
      ctx.fillStyle = 'rgba(250, 204, 21, 0.045)';
      ctx.fill();
      ctx.lineWidth = 1.15;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.42)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
  };

  const drawBuoy = (wx: number, wy: number, label: string, color: string) => {
    drawDriftCircle(wx, wy);
    const basePt = proj.toScreen(wx, wy, 0);
    if (!basePt.visible) return;
    if (
      !Number.isFinite(basePt.x) ||
      !Number.isFinite(basePt.y) ||
      basePt.x < -80 ||
      basePt.x > proj.width + 80 ||
      basePt.y < -80 ||
      basePt.y > proj.height + 80
    ) {
      return;
    }

    if (proj.is3D) {
      // Short, fixed-proportion 3D cylinder anchored directly inside its yellow drift ellipse
      const diamPx = clamp(5.5 * Math.sqrt(zoom), 6, 14);
      const rx = diamPx * 0.5;
      const pitchRad = degToRad(clamp(proj.pitch, 0, 65));
      const ry = rx * Math.max(0.3, Math.cos(pitchRad));
      const cylHeightPx = clamp(diamPx * 0.9, 6, 13) * Math.sin(pitchRad);
      const topY = basePt.y - cylHeightPx;

      // Subtle water glow / shadow under the buoy base
      ctx.beginPath();
      ctx.ellipse(basePt.x, basePt.y, rx + 2.5, ry + 1.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
      ctx.fill();

      // Cylinder body (bottom arc -> sides -> top)
      ctx.beginPath();
      ctx.ellipse(basePt.x, basePt.y, rx, ry, 0, 0, Math.PI);
      ctx.lineTo(basePt.x - rx, topY);
      ctx.ellipse(basePt.x, topY, rx, ry, 0, Math.PI, Math.PI * 2);
      ctx.lineTo(basePt.x + rx, basePt.y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = '#060b14';
      ctx.stroke();

      // Elliptical top cap
      ctx.beginPath();
      ctx.ellipse(basePt.x, topY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle =
        color === '#ec4899'
          ? '#f9a8d4'
          : color === '#38bdf8'
          ? '#7dd3fc'
          : '#fef08a';
      ctx.fill();
      ctx.lineWidth = 1.0;
      ctx.strokeStyle = '#060b14';
      ctx.stroke();

      if (zoom >= 0.22) {
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(254, 240, 138, 0.92)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, basePt.x + rx + 5, topY + cylHeightPx * 0.35);
      }
      return;
    }

    const r = clamp(4.5 * Math.sqrt(zoom), 2.5, 8);
    ctx.beginPath();
    ctx.arc(basePt.x, basePt.y, r + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(basePt.x, basePt.y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#060b14';
    ctx.stroke();

    if (zoom >= 0.22) {
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(254, 240, 138, 0.9)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, basePt.x + r + 6, basePt.y);
    }
  };

  drawBuoy(course.pinEnd.x, course.pinEnd.y, 'PIN', '#fb923c');
  drawBuoy(course.mark1.x, course.mark1.y, 'MARK 1', '#facc15');

  if (course.offsetMark) {
    drawBuoy(course.offsetMark.x, course.offsetMark.y, 'OFFSET', '#facc15');
  }
  if (course.mark2) {
    drawBuoy(course.mark2.x, course.mark2.y, 'MARK 2', '#facc15');
  }
  if (course.wingMark) {
    drawBuoy(course.wingMark.x, course.wingMark.y, 'WING', '#facc15');
  }
  const isTrapFormat =
    course.format === 'I2' || course.format === 'I3' || course.format === 'O2';
  if (course.gateLeft) {
    drawBuoy(
      course.gateLeft.x,
      course.gateLeft.y,
      isTrapFormat ? 'GATE 3S' : 'GATE L',
      '#facc15'
    );
  }
  if (course.gateRight) {
    drawBuoy(
      course.gateRight.x,
      course.gateRight.y,
      isTrapFormat ? 'GATE 3P' : 'GATE R',
      '#facc15'
    );
  }
  if (course.innerGateLeft) {
    drawBuoy(course.innerGateLeft.x, course.innerGateLeft.y, 'GATE 4S', '#facc15');
  }
  if (course.innerGateRight) {
    drawBuoy(course.innerGateRight.x, course.innerGateRight.y, 'GATE 4P', '#facc15');
  }

  // Finish buoys (Robotic Pink mark for Vilamoura 2026 Youth Worlds SI Addendum 7)
  const finishColor = course.inVilamouraCircle ? '#ec4899' : '#38bdf8';
  const finishAIsM1 =
    Math.hypot(course.finishA.x - course.mark1.x, course.finishA.y - course.mark1.y) < 1;
  if (!finishAIsM1) {
    drawBuoy(course.finishA.x, course.finishA.y, 'FIN A', finishColor);
  }
  drawBuoy(
    course.finishB.x,
    course.finishB.y,
    course.inVilamouraCircle ? 'FIN PINK' : 'FIN PIN',
    finishColor
  );

  // RC Boat (with yellow drift circle)
  drawDriftCircle(course.rcBoat.x, course.rcBoat.y);
  const rcPt = proj.toScreen(course.rcBoat.x, course.rcBoat.y, 0);
  if (rcPt.visible) {
    if (proj.is3D) {
      const hdgRad = degToRad(wind.twd);
      const fwdX = Math.sin(hdgRad);
      const fwdY = Math.cos(hdgRad);
      const rgtX = Math.cos(hdgRad);
      const rgtY = -Math.sin(hdgRad);
      const scaleM = Math.max(1, 10 / Math.max(0.1, rcPt.pixelsPerMeter * 8));
      const toW = (lx: number, ly: number, lz: number) =>
        proj.toScreen(
          course.rcBoat.x + (lx * rgtX + ly * fwdX) * scaleM,
          course.rcBoat.y + (lx * rgtY + ly * fwdY) * scaleM,
          lz * scaleM
        );
      const wlBow = toW(0, 4.5, 0);
      const wlStbdMid = toW(1.6, 0.5, 0);
      const wlStbdStern = toW(1.4, -3.5, 0);
      const wlPortStern = toW(-1.4, -3.5, 0);
      const wlPortMid = toW(-1.6, 0.5, 0);
      const bow = toW(0, 4.5, 0.55);
      const stbdMid = toW(1.6, 0.5, 0.5);
      const stbdStern = toW(1.4, -3.5, 0.45);
      const portStern = toW(-1.4, -3.5, 0.45);
      const portMid = toW(-1.6, 0.5, 0.5);
      if (
        wlBow.visible &&
        wlStbdMid.visible &&
        wlStbdStern.visible &&
        wlPortStern.visible &&
        wlPortMid.visible &&
        bow.visible &&
        stbdMid.visible &&
        stbdStern.visible &&
        portStern.visible &&
        portMid.visible
      ) {
        // Hull waterline & topsides anchored at z = 0
        ctx.fillStyle = '#94a3b8';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.1;
        const quads: [ScreenPt, ScreenPt, ScreenPt, ScreenPt][] = [
          [wlBow, wlStbdMid, stbdMid, bow],
          [wlStbdMid, wlStbdStern, stbdStern, stbdMid],
          [wlStbdStern, wlPortStern, portStern, stbdStern],
          [wlPortStern, wlPortMid, portMid, portStern],
          [wlPortMid, wlBow, bow, portMid],
        ];
        for (const [a, b, c, d] of quads) {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.lineTo(c.x, c.y);
          ctx.lineTo(d.x, d.y);
          ctx.closePath();
          ctx.fill();
        }

        ctx.fillStyle = '#e2e8f0';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(bow.x, bow.y);
        ctx.lineTo(stbdMid.x, stbdMid.y);
        ctx.lineTo(stbdStern.x, stbdStern.y);
        ctx.lineTo(portStern.x, portStern.y);
        ctx.lineTo(portMid.x, portMid.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Orange RC flag staff
        const staffB = toW(0, 0.5, 0.55);
        const staffT = toW(0, 0.5, 3.0);
        if (staffB.visible && staffT.visible) {
          ctx.beginPath();
          ctx.moveTo(staffB.x, staffB.y);
          ctx.lineTo(staffT.x, staffT.y);
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = '#f97316';
          ctx.fillRect(staffT.x, staffT.y, 7, 5);
        }
      }
    } else {
      ctx.save();
      ctx.translate(rcPt.x, rcPt.y);
      ctx.rotate(degToRad(wind.twd));
      const rcLen = clamp(12 * Math.sqrt(zoom), 10, 22);
      const rcWid = rcLen * 0.44;
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -rcLen * 0.6);
      ctx.quadraticCurveTo(rcWid, -rcLen * 0.15, rcWid * 0.85, rcLen * 0.5);
      ctx.lineTo(-rcWid * 0.85, rcLen * 0.5);
      ctx.quadraticCurveTo(-rcWid, -rcLen * 0.15, 0, -rcLen * 0.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f97316';
      ctx.fillRect(-2.5, -2, 5, 5);
      ctx.restore();
    }

    if (zoom >= 0.22) {
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('RC', rcPt.x + 12, rcPt.y);
    }
  }

  ctx.restore();
}

function drawDirtyAirCones(
  ctx: CanvasRenderingContext2D,
  cones: DirtyAirCone[],
  player: PlayerBoatState,
  proj: Projector3D,
  zoom: number
) {
  ctx.save();
  for (let i = 0; i < cones.length; i++) {
    const c = cones[i];
    const affectsPlayer = isPointInDirtyAirCone(player.x, player.y, c);

    const endDist = c.length;
    const endHalfW = c.startHalfWidth + endDist * Math.tan(c.halfAngleRad);
    const px = c.uy;
    const py = -c.ux;

    // Project cone apex (at boat waterline z = 0) and leeward corners strictly at sea level (z = 0)
    const eLx = c.x + c.ux * endDist - px * endHalfW;
    const eLy = c.y + c.uy * endDist - py * endHalfW;
    const eRx = c.x + c.ux * endDist + px * endHalfW;
    const eRy = c.y + c.uy * endDist + py * endHalfW;

    const p0 = proj.toScreen(c.x, c.y, 0);
    const pEnd = proj.toScreen(c.x + c.ux * endDist, c.y + c.uy * endDist, 0);
    const p1 = proj.toScreen(eLx, eLy, 0);
    const p2 = proj.toScreen(eRx, eRy, 0);

    const pts = [p0, pEnd, p1, p2];
    if (
      pts.some(
        (pt) =>
          !pt.visible ||
          !Number.isFinite(pt.x) ||
          !Number.isFinite(pt.y) ||
          Math.abs(pt.x) > 1e5 ||
          Math.abs(pt.y) > 1e5
      )
    ) {
      continue;
    }

    const gradDist = Math.hypot(pEnd.x - p0.x, pEnd.y - p0.y);
    if (gradDist < 1) {
      ctx.fillStyle = affectsPlayer
        ? 'rgba(244, 63, 94, 0.28)'
        : proj.is3D
        ? 'rgba(245, 158, 11, 0.20)'
        : 'rgba(245, 158, 11, 0.13)';
    } else {
      const grad = ctx.createLinearGradient(p0.x, p0.y, pEnd.x, pEnd.y);
      if (affectsPlayer) {
        grad.addColorStop(0, proj.is3D ? 'rgba(244, 63, 94, 0.38)' : 'rgba(244, 63, 94, 0.30)');
        grad.addColorStop(0.6, proj.is3D ? 'rgba(244, 63, 94, 0.20)' : 'rgba(244, 63, 94, 0.14)');
        grad.addColorStop(1, proj.is3D ? 'rgba(244, 63, 94, 0.04)' : 'rgba(244, 63, 94, 0.0)');
      } else if (proj.is3D) {
        grad.addColorStop(0, 'rgba(245, 158, 11, 0.24)');
        grad.addColorStop(0.65, 'rgba(245, 158, 11, 0.12)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0.02)');
      } else {
        grad.addColorStop(0, 'rgba(245, 158, 11, 0.13)');
        grad.addColorStop(0.65, 'rgba(245, 158, 11, 0.05)');
        grad.addColorStop(1, 'rgba(245, 158, 11, 0.0)');
      }
      ctx.fillStyle = grad;
    }

    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.closePath();
    ctx.fill();

    if (affectsPlayer && zoom > 0.6) {
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.5)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else if (proj.is3D) {
      ctx.strokeStyle = affectsPlayer
        ? 'rgba(244, 63, 94, 0.4)'
        : 'rgba(245, 158, 11, 0.22)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawWakeTrail(
  ctx: CanvasRenderingContext2D,
  pts: Point2D[],
  proj: Projector3D,
  baseRgba: string,
  lineWidth: number
) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const buckets = 4;
  const n = pts.length;
  for (let b = 0; b < buckets; b++) {
    const startIdx = Math.floor((b / buckets) * (n - 1));
    const endIdx = Math.min(n - 1, Math.floor(((b + 1) / buckets) * (n - 1)) + 1);
    if (endIdx <= startIdx) continue;

    const alphaScale = (b + 1) / buckets;
    ctx.globalAlpha = alphaScale * alphaScale;
    ctx.strokeStyle = baseRgba;
    ctx.lineWidth = lineWidth * (0.4 + 0.6 * alphaScale);

    ctx.beginPath();
    let started = false;
    for (let i = startIdx; i <= endIdx; i++) {
      const sp = proj.toScreen(pts[i].x, pts[i].y, 0);
      if (!sp.visible) {
        started = false;
        continue;
      }
      if (!started) {
        ctx.moveTo(sp.x, sp.y);
        started = true;
      } else {
        ctx.lineTo(sp.x, sp.y);
      }
    }
    if (started) ctx.stroke();
  }
  ctx.restore();
}

function drawIlca6Boat(
  ctx: CanvasRenderingContext2D,
  boat: BoatState,
  wind: WindState,
  proj: Projector3D,
  zoom: number,
  isPlayer: boolean,
  isTop3Ghost: boolean,
  isSelected: boolean
) {
  const pt = proj.toScreen(boat.x, boat.y, 0);
  if (!pt.visible) return;
  const sx = pt.x;
  const sy = pt.y;

  if (
    sx < -40 ||
    sx > proj.width + 40 ||
    sy < -40 ||
    sy > proj.height + 40
  ) {
    return;
  }

  const hullLen = clamp(5.2 * zoom, 9, 26);
  const hullHalfW = hullLen * 0.25;

  const signedTwa = getSignedTwa(wind.twd, boat.hdg);
  const absTwa = Math.abs(signedTwa);
  const tackDir = signedTwa >= 0 ? -1 : 1;
  const boomAngleDeg = clamp((absTwa - 25) * 0.56, 6, 78) * tackDir;

  ctx.save();
  ctx.translate(sx, sy);

  if (isSelected && !isPlayer) {
    ctx.beginPath();
    ctx.arc(0, 0, hullLen * 1.02, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
    ctx.lineWidth = 1.75;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (isPlayer) {
    ctx.beginPath();
    ctx.arc(0, 0, hullLen * 0.95, 0, Math.PI * 2);
    ctx.strokeStyle = boat.inDirtyAir
      ? 'rgba(244, 63, 94, 0.78)'
      : 'rgba(34, 211, 238, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.rotate(degToRad(boat.hdg));

  if (isPlayer) {
    ctx.beginPath();
    ctx.moveTo(0, -hullLen * 0.65);
    ctx.lineTo(0, -hullLen * 1.85);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.beginPath();
  ctx.moveTo(0, -hullLen * 0.58);
  ctx.quadraticCurveTo(hullHalfW * 1.15, -hullLen * 0.08, hullHalfW * 0.78, hullLen * 0.46);
  ctx.lineTo(-hullHalfW * 0.78, hullLen * 0.46);
  ctx.quadraticCurveTo(-hullHalfW * 1.15, -hullLen * 0.08, 0, -hullLen * 0.58);
  ctx.closePath();

  if (isPlayer) {
    ctx.fillStyle = '#22d3ee';
    ctx.strokeStyle = '#ecfeff';
    ctx.lineWidth = 1.5;
  } else if (isTop3Ghost) {
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1.3;
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 0.9;
  }
  ctx.fill();
  ctx.stroke();

  const mastY = -hullLen * 0.25;
  const sailLen = hullLen * 0.78;
  const boomRad = degToRad(boomAngleDeg);
  const clewX = -Math.sin(boomRad) * sailLen;
  const clewY = mastY + Math.cos(boomRad) * sailLen;

  const midX = clewX * 0.5 + tackDir * hullLen * 0.14;
  const midY = (mastY + clewY) * 0.5;

  ctx.beginPath();
  ctx.moveTo(0, mastY);
  ctx.quadraticCurveTo(midX, midY, clewX, clewY);
  ctx.strokeStyle = isPlayer ? '#ffffff' : '#f8fafc';
  ctx.lineWidth = isPlayer ? 2.1 : 1.6;
  ctx.stroke();

  ctx.restore();
}

function getBoatVisualScale3D(localPpm: number): number {
  const safePpm = Math.max(0.08, localPpm);
  const targetLenPx = clamp(5.2 * safePpm, 10, 32);
  return targetLenPx / (5.2 * safePpm);
}

function drawIlca6Boat3D(
  ctx: CanvasRenderingContext2D,
  boat: BoatState,
  wind: WindState,
  proj: Projector3D,
  isPlayer: boolean,
  isTop3Ghost: boolean,
  isSelected: boolean
) {
  const basePt = proj.toScreen(boat.x, boat.y, 0);
  if (!basePt.visible) return;
  if (
    basePt.x < -80 ||
    basePt.x > proj.width + 80 ||
    basePt.y < -80 ||
    basePt.y > proj.height + 120
  ) {
    return;
  }

  const s = getBoatVisualScale3D(basePt.pixelsPerMeter);
  const hdgRad = degToRad(boat.hdg);
  const fwdX = Math.sin(hdgRad);
  const fwdY = Math.cos(hdgRad);
  const rgtX = Math.cos(hdgRad);
  const rgtY = -Math.sin(hdgRad);

  const signedTwa = getSignedTwa(wind.twd, boat.hdg);
  const absTwa = Math.abs(signedTwa);
  const tackDir = signedTwa >= 0 ? -1 : 1; // -1 = heels port, +1 = heels starboard

  // Realistic heel: up to ~18 deg upwind based on TWS & abs(TWA), flattening out dead downwind
  const windFactor = clamp(wind.tws / 15, 0.25, 1.15);
  const angleFactor = clamp(Math.sin(degToRad(clamp(180 - absTwa, 0, 145))), 0, 1);
  const heelDeg = clamp(18 * windFactor * angleFactor, 0, 20) * tackDir;
  const heelRad = degToRad(heelDeg);
  const cosH = Math.cos(heelRad);
  const sinH = Math.sin(heelRad);

  // Dynamic boom / sail angle: ~10 deg upwind, ~35-55 deg reaching, ~75-85 deg dead downwind
  const boomAngleDeg = clamp(10 + ((absTwa - 35) / 145) * 75, 8, 85) * tackDir;
  const boomRad = degToRad(boomAngleDeg);

  // Local 3D (lx = starboard, ly = bow, lz = up) -> world -> screen
  // Waterline points with lz === 0 project strictly onto z = 0 (sea level) so wakes & cones align flush.
  const toScr = (lx: number, ly: number, lz: number, applyHeel = true): ScreenPt => {
    const hx = applyHeel ? lx * cosH - lz * sinH : lx;
    const hz = applyHeel ? lx * sinH + lz * cosH : lz;
    const wx = boat.x + (hx * rgtX + ly * fwdX) * s;
    const wy = boat.y + (hx * rgtY + ly * fwdY) * s;
    const wz = lz === 0 && !applyHeel ? 0 : Math.max(0, hz) * s;
    return proj.toScreen(wx, wy, wz);
  };

  ctx.save();

  // Selection / Player water ring projected on sea surface (z = 0)
  if (isSelected && !isPlayer) {
    if (traceProjectedCircle(ctx, proj, boat.x, boat.y, 4.2 * s, 24)) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  if (isPlayer) {
    if (traceProjectedCircle(ctx, proj, boat.x, boat.y, 3.8 * s, 24)) {
      ctx.strokeStyle = boat.inDirtyAir
        ? 'rgba(244, 63, 94, 0.85)'
        : 'rgba(34, 211, 238, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    const bowExt0 = toScr(0, 2.8, 0, false);
    const bowExt1 = toScr(0, 7.6, 0, false);
    if (bowExt0.visible && bowExt1.visible) {
      ctx.beginPath();
      ctx.moveTo(bowExt0.x, bowExt0.y);
      ctx.lineTo(bowExt1.x, bowExt1.y);
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.6)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Hull waterline strictly at sea level (z = 0), anchored directly on project(boat.x, boat.y, 0)
  const wlBow = toScr(0, 2.6, 0, false);
  const wlStbd = toScr(0.65, 0.15, 0, false);
  const wlStbdStern = toScr(0.46, -2.2, 0, false);
  const wlPortStern = toScr(-0.46, -2.2, 0, false);
  const wlPort = toScr(-0.65, 0.15, 0, false);
  if (wlBow.visible && wlStbd.visible && wlStbdStern.visible && wlPortStern.visible && wlPort.visible) {
    ctx.beginPath();
    ctx.moveTo(wlBow.x, wlBow.y);
    ctx.lineTo(wlStbd.x, wlStbd.y);
    ctx.lineTo(wlStbdStern.x, wlStbdStern.y);
    ctx.lineTo(wlPortStern.x, wlPortStern.y);
    ctx.lineTo(wlPort.x, wlPort.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
    ctx.fill();
  }

  // 3D Heeled Hull Topsides (connecting z = 0 waterline up to deck sheer) & Deck
  const dBow = toScr(0, 2.6, 0.28);
  const dStbd = toScr(0.68, 0.15, 0.24);
  const dStbdStern = toScr(0.48, -2.2, 0.19);
  const dPortStern = toScr(-0.48, -2.2, 0.19);
  const dPort = toScr(-0.68, 0.15, 0.24);
  if (
    wlBow.visible &&
    wlStbd.visible &&
    wlStbdStern.visible &&
    wlPortStern.visible &&
    wlPort.visible &&
    dBow.visible &&
    dStbd.visible &&
    dStbdStern.visible &&
    dPortStern.visible &&
    dPort.visible
  ) {
    ctx.fillStyle = isPlayer ? '#0891b2' : isTop3Ghost ? '#cbd5e1' : '#64748b';
    const sideQuads: [ScreenPt, ScreenPt, ScreenPt, ScreenPt][] = [
      [wlBow, wlStbd, dStbd, dBow],
      [wlStbd, wlStbdStern, dStbdStern, dStbd],
      [wlStbdStern, wlPortStern, dPortStern, dStbdStern],
      [wlPortStern, wlPort, dPort, dPortStern],
      [wlPort, wlBow, dBow, dPort],
    ];
    for (const [a, b, c, d] of sideQuads) {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(dBow.x, dBow.y);
    ctx.lineTo(dStbd.x, dStbd.y);
    ctx.lineTo(dStbdStern.x, dStbdStern.y);
    ctx.lineTo(dPortStern.x, dPortStern.y);
    ctx.lineTo(dPort.x, dPort.y);
    ctx.closePath();

    if (isPlayer) {
      ctx.fillStyle = '#22d3ee';
      ctx.strokeStyle = '#ecfeff';
      ctx.lineWidth = 1.4;
    } else if (isTop3Ghost) {
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.2;
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 0.9;
    }
    ctx.fill();
    ctx.stroke();
  }

  // Mast & Boom & Curved Triangular White Sail rising upward (z > 0) from deck
  const mastY = 1.05;
  const mastBase = toScr(0, mastY, 0.22);
  const sailTack = toScr(0, mastY, 0.95);
  const mastHead = toScr(0, mastY, 5.75);

  const boomLen = 2.65;
  const clewLX = -Math.sin(boomRad) * boomLen;
  const clewLY = mastY - Math.cos(boomRad) * boomLen;
  const sailClew = toScr(clewLX, clewLY, 0.95);

  // Curved sail belly control points (leech + foot camber)
  const camberX = clewLX * 0.52 + tackDir * 0.42;
  const camberY = (mastY + clewLY) * 0.5;
  const leechMid = toScr(camberX, camberY, 3.15);
  const footMid = toScr(camberX * 0.95, camberY, 0.98);

  if (sailTack.visible && mastHead.visible && sailClew.visible && leechMid.visible && footMid.visible) {
    ctx.beginPath();
    ctx.moveTo(sailTack.x, sailTack.y);
    ctx.lineTo(mastHead.x, mastHead.y);
    ctx.quadraticCurveTo(leechMid.x, leechMid.y, sailClew.x, sailClew.y);
    ctx.quadraticCurveTo(footMid.x, footMid.y, sailTack.x, sailTack.y);
    ctx.closePath();

    ctx.fillStyle = isPlayer
      ? 'rgba(255, 255, 255, 0.94)'
      : isTop3Ghost
      ? 'rgba(248, 250, 252, 0.88)'
      : 'rgba(226, 232, 240, 0.78)';
    ctx.fill();
    ctx.strokeStyle = isPlayer
      ? 'rgba(34, 211, 238, 0.9)'
      : isTop3Ghost
      ? 'rgba(250, 204, 21, 0.85)'
      : 'rgba(148, 163, 184, 0.75)';
    ctx.lineWidth = isPlayer ? 1.25 : 0.95;
    ctx.stroke();

    // Boom
    ctx.beginPath();
    ctx.moveTo(sailTack.x, sailTack.y);
    ctx.lineTo(sailClew.x, sailClew.y);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Mast
  if (mastBase.visible && mastHead.visible) {
    ctx.beginPath();
    ctx.moveTo(mastBase.x, mastBase.y);
    ctx.lineTo(mastHead.x, mastHead.y);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = isPlayer ? 1.8 : 1.35;
    ctx.stroke();
  }

  ctx.restore();
}

function drawPlayerMastheadBadge3D(
  ctx: CanvasRenderingContext2D,
  player: PlayerBoatState,
  proj: Projector3D
) {
  const basePt = proj.toScreen(player.x, player.y, 0);
  if (!basePt.visible) return;
  const s = getBoatVisualScale3D(basePt.pixelsPerMeter);
  const headPt = proj.toScreen(player.x, player.y, 5.75 * s);
  if (!headPt.visible) return;

  ctx.save();
  const badgeY = headPt.y - 18;
  const label = 'YOU';
  ctx.font = '700 10px "JetBrains Mono", monospace';
  const w = ctx.measureText(label).width + 14;
  const h = 19;

  ctx.strokeStyle = 'rgba(34, 211, 238, 0.75)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(headPt.x, badgeY + h * 0.5);
  ctx.lineTo(headPt.x, headPt.y - 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(8, 51, 68, 0.92)';
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.9)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(headPt.x - w / 2, badgeY - h / 2, w, h, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#67e8f9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, headPt.x, badgeY + 0.5);
  ctx.restore();
}

function drawTopGhostBadges(
  ctx: CanvasRenderingContext2D,
  badges: TopBoatBadge[],
  proj: Projector3D,
  zoom: number
) {
  if (zoom < 0.22) return;
  ctx.save();
  const hullOffset = clamp(5.2 * zoom, 9, 26) * 0.95 + 14;

  const placed: {
    x: number;
    y: number;
    anchorX: number;
    anchorY: number;
    w: number;
    h: number;
    badge: TopBoatBadge;
  }[] = [];

  for (const b of badges) {
    const basePt = proj.toScreen(b.x, b.y, 0);
    if (!basePt.visible) continue;
    let anchorX = basePt.x;
    let anchorY = basePt.y - 4;
    let sy = basePt.y - hullOffset;

    if (proj.is3D) {
      const s = getBoatVisualScale3D(basePt.pixelsPerMeter);
      const headPt = proj.toScreen(b.x, b.y, 5.75 * s);
      if (headPt.visible) {
        anchorX = headPt.x;
        anchorY = headPt.y - 2;
        sy = headPt.y - 18;
      }
    }

    const sx = anchorX;
    const text = `#${b.rank} ${b.sailNumber} · ${b.speed.toFixed(1)} kts`;
    ctx.font = '600 11px "JetBrains Mono", monospace';
    const w = ctx.measureText(text).width + 16;
    const h = 22;

    for (const prev of placed) {
      if (Math.abs(sx - prev.x) < (w + prev.w) * 0.52 && Math.abs(sy - prev.y) < h + 4) {
        sy = prev.y - (h + 5);
      }
    }
    placed.push({ x: sx, y: sy, anchorX, anchorY, w, h, badge: b });
  }

  for (const p of placed) {
    const { badge, x, y, anchorX, anchorY, w, h } = p;
    const left = x - w / 2;
    const top = y - h / 2;

    ctx.strokeStyle =
      badge.rank === 1
        ? 'rgba(250, 204, 21, 0.55)'
        : 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, top + h);
    ctx.lineTo(anchorX, anchorY);
    ctx.stroke();

    ctx.fillStyle = 'rgba(10, 17, 30, 0.92)';
    ctx.strokeStyle =
      badge.rank === 1
        ? 'rgba(250, 204, 21, 0.7)'
        : badge.rank === 2
        ? 'rgba(203, 213, 225, 0.5)'
        : 'rgba(217, 119, 6, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left, top, w, h, 5);
    ctx.fill();
    ctx.stroke();

    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const rankStr = `#${badge.rank}`;
    const restStr = ` ${badge.sailNumber} · ${badge.speed.toFixed(1)} kts`;
    const rankColor =
      badge.rank === 1 ? '#facc15' : badge.rank === 2 ? '#e2e8f0' : '#f59e0b';

    const totalW = ctx.measureText(rankStr + restStr).width;
    let cursorX = x - totalW / 2;

    ctx.fillStyle = rankColor;
    ctx.fillText(rankStr, cursorX, y + 0.5);
    cursorX += ctx.measureText(rankStr).width;

    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(restStr, cursorX, y + 0.5);
  }

  ctx.restore();
}
