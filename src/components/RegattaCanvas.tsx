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
  WeatherConfig,
  WindState,
} from '../types/regatta';
import {
  clamp,
  degToRad,
  getSignedTwa,
  latLonToMeters,
  metersToLatLon,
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
  isPointInGeoPolygon,
  SAN_PEDRO_RACING_AREA_1,
  SAN_PEDRO_RACING_AREA_2,
} from '../services/shoreline';
import { RegattaMapHandle } from './RegattaMapLayer';

interface CameraState {
  x: number; // World X at screen center
  y: number; // World Y at screen center
  zoom: number; // Pixels per meter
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
  placeOnWaterMode: boolean;
  cameraResetSignal: number;
  onDisableFollow: () => void;
  onStopFollowing: () => void;
  onSelectBoat: (boatId: string) => void;
  onPlaceCourseAtLatLon: (lat: number, lon: number) => void;
}

export interface RegattaCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitCoast: () => void;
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
      placeOnWaterMode,
      cameraResetSignal,
      onDisableFollow,
      onStopFollowing,
      onSelectBoat,
      onPlaceCourseAtLatLon,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const cameraRef = useRef<CameraState>({
      x: player.x,
      y: player.y + 40,
      zoom: 1.45,
    });
    const dragRef = useRef<{
      active: boolean;
      didDrag: boolean;
      startX: number;
      startY: number;
      camStartX: number;
      camStartY: number;
    }>({
      active: false,
      didDrag: false,
      startX: 0,
      startY: 0,
      camStartX: 0,
      camStartY: 0,
    });

    const boatsRef = useRef<BoatState[]>([player, ...ghosts]);
    boatsRef.current = [player, ...ghosts];

    const followActiveRef = useRef<boolean>(toggles.followMyBoat || followedBoatId !== null);
    followActiveRef.current = toggles.followMyBoat || followedBoatId !== null;

    const showMapRef = useRef<boolean>(mapActive);
    showMapRef.current = mapActive;

    const geoRef = useRef({ originLat, originLon, placeOnWaterMode });
    geoRef.current = { originLat, originLon, placeOnWaterMode };

    const callbacksRef = useRef({
      onDisableFollow,
      onStopFollowing,
      onSelectBoat,
      onPlaceCourseAtLatLon,
    });
    callbacksRef.current = {
      onDisableFollow,
      onStopFollowing,
      onSelectBoat,
      onPlaceCourseAtLatLon,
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
    };

    // Reset / re-center camera when requested (e.g. Retry Start, Drop Beside #1, Re-center, or Course change)
    useEffect(() => {
      if (cameraResetSignal > 0) {
        const twdRad = degToRad(wind.twd);
        cameraRef.current = {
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
            originLon
          );
        } catch {
          // Guard MapLibre call
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cameraResetSignal]);

    // Smoothly follow player boat or selected ghost boat when active
    useEffect(() => {
      if (dragRef.current.active) return;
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

  // Mouse wheel zoom, drag pan, click-to-select-boat & place-on-water handlers
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const cam = cameraRef.current;
      const worldBeforeX = cam.x + (mouseX - rect.width / 2) / cam.zoom;
      const worldBeforeY = cam.y - (mouseY - rect.height / 2) / cam.zoom;

      const zoomFactor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = clamp(cam.zoom * zoomFactor, 0.03, 8.0);

      if (followActiveRef.current) {
        cam.zoom = nextZoom;
      } else {
        cam.zoom = nextZoom;
        cam.x = worldBeforeX - (mouseX - rect.width / 2) / nextZoom;
        cam.y = worldBeforeY + (mouseY - rect.height / 2) / nextZoom;
      }

      mapSyncRef.current?.syncCamera(
        cam.x,
        cam.y,
        cam.zoom,
        geoRef.current.originLat,
        geoRef.current.originLon
      );
      drawFrameRef.current();
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      dragRef.current = {
        active: true,
        didDrag: false,
        startX: e.clientX,
        startY: e.clientY,
        camStartX: cameraRef.current.x,
        camStartY: cameraRef.current.y,
      };
      canvas.style.cursor = geoRef.current.placeOnWaterMode ? 'crosshair' : 'grabbing';
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.didDrag = true;
        callbacksRef.current.onDisableFollow();
        callbacksRef.current.onStopFollowing();
      }
      const zoom = cameraRef.current.zoom;
      cameraRef.current.x = dragRef.current.camStartX - dx / zoom;
      cameraRef.current.y = dragRef.current.camStartY + dy / zoom;

      mapSyncRef.current?.syncCamera(
        cameraRef.current.x,
        cameraRef.current.y,
        cameraRef.current.zoom,
        geoRef.current.originLat,
        geoRef.current.originLon
      );
      drawFrameRef.current();
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (!dragRef.current.active) return;
      const wasDrag = dragRef.current.didDrag;
      dragRef.current.active = false;
      canvas.style.cursor = geoRef.current.placeOnWaterMode ? 'crosshair' : 'grab';

      if (!wasDrag && e.button === 0) {
        const rect = canvas.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;
        const cam = cameraRef.current;

        if (geoRef.current.placeOnWaterMode) {
          const wx = cam.x + (clickX - rect.width / 2) / cam.zoom;
          const wy = cam.y - (clickY - rect.height / 2) / cam.zoom;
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
        const hitRadius = Math.max(20, hullLen * 1.2);

        let bestId: string | null = null;
        let bestDist = hitRadius;
        for (const b of boatsRef.current) {
          const sx = rect.width / 2 + (b.x - cam.x) * cam.zoom;
          const sy = rect.height / 2 - (b.y - cam.y) * cam.zoom;
          const d = Math.hypot(clickX - sx, clickY - sy);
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

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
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

    // Sync MapLibre background geography pixel-for-pixel without letting map errors abort canvas drawing
    if (s.toggles.mapLayer) {
      try {
        mapSyncRef.current?.syncCamera(cam.x, cam.y, cam.zoom, s.originLat, s.originLon);
      } catch {
        // Guard so MapLibre errors never block canvas drawing
      }
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const toScreenX = (wx: number) => width / 2 + (wx - cam.x) * cam.zoom;
    const toScreenY = (wy: number) => height / 2 - (wy - cam.y) * cam.zoom;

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

    // World bounds visible on screen
    const minWX = cam.x - width / (2 * cam.zoom);
    const maxWX = cam.x + width / (2 * cam.zoom);
    const minWY = cam.y - height / (2 * cam.zoom);
    const maxWY = cam.y + height / (2 * cam.zoom);

    // 2. Grid
    draw100mGrid(ctx, minWX, maxWX, minWY, maxWY, toScreenX, toScreenY, cam.zoom, useTransparentBg);

    // 2a. Official San Pedro RACING AREA 1 & RACING AREA 2 (dashed red zones, toggled by Racing Area button)
    if (s.toggles.racingArea) {
      drawRacingAreaBox(
        ctx,
        s.originLat,
        s.originLon,
        s.course.sanPedroAreaNumber ?? null,
        Boolean(s.course.inSf2ACircle),
        minWX,
        maxWX,
        minWY,
        maxWY,
        toScreenX,
        toScreenY,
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
        toScreenX,
        toScreenY,
        cam.zoom
      );
    }

    // 3. Wind Vectors (if toggled ON)
    if (s.toggles.windVectors) {
      drawWindVectors(ctx, minWX, maxWX, minWY, maxWY, toScreenX, toScreenY, s.wind, s.raceTime);
    }

    // 3b. Ocean Current Flow Arrows (pointing TOWARD local current.dirDeg, water-only masked)
    if (s.toggles.currentArrows) {
      drawCurrentArrows(
        ctx,
        minWX,
        maxWX,
        minWY,
        maxWY,
        toScreenX,
        toScreenY,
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
        toScreenX,
        toScreenY,
        cam.zoom
      );
    }

    // 4b. Gold Leader Line (#facc15) through #1 overall boat (independent toggle)
    if (s.toggles.leaderLine) {
      drawGoldLeaderLine(ctx, s.wind, s.leadBoat, toScreenX, toScreenY);
    }

    // 5. Red-to-White Start Line, Pre-Start 50m/100m Staging Lines & Finish Line
    drawStartAndFinishLines(ctx, s.course, s.raceTime, toScreenX, toScreenY, cam.zoom);

    // 6. Yellow Drift Circles around Marks / Pin / RC Boat + Course Marks
    drawCourseMarksAndDriftCircles(ctx, s.course, s.wind, toScreenX, toScreenY, cam.zoom);

    // 7. Dirty Air Cones (if toggled ON)
    const ghostCones: DirtyAirCone[] = s.ghosts.map((g) => computeDirtyAirCone(g, s.wind));
    if (s.toggles.dirtyAirCones) {
      drawDirtyAirCones(ctx, ghostCones, s.player, toScreenX, toScreenY, cam.zoom);
    }

    // 8. Fading Wake Trails (Ghosts + Player)
    for (let i = 0; i < s.ghostTrails.length; i++) {
      drawWakeTrail(ctx, s.ghostTrails[i], toScreenX, toScreenY, 'rgba(148, 197, 255, 0.34)', 1.5);
    }
    drawWakeTrail(ctx, s.player.trail, toScreenX, toScreenY, 'rgba(34, 211, 238, 0.65)', 2.2);

    // 9. Ghost Boats
    const topIds = new Set(s.topGhostBadges.map((b) => b.id));
    for (let i = 0; i < s.ghosts.length; i++) {
      const g = s.ghosts[i];
      const isTop3 = topIds.has(g.id);
      const isSelected = s.selectedBoatId === g.id;
      drawIlca6Boat(
        ctx,
        g,
        s.wind,
        toScreenX,
        toScreenY,
        cam.zoom,
        false,
        isTop3,
        isSelected
      );
    }

    // 10. Player ILCA 6 Boat
    drawIlca6Boat(
      ctx,
      s.player,
      s.wind,
      toScreenX,
      toScreenY,
      cam.zoom,
      true,
      false,
      s.selectedBoatId === s.player.id
    );

    // 11. Floating Callout Badges over Top 3 Ghost Boats
    drawTopGhostBadges(ctx, s.topGhostBadges, toScreenX, toScreenY, cam.zoom);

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
        mapSyncRef.current?.syncCamera(cam.x, cam.y, cam.zoom, originLat, originLon);
      } catch {
        // Guard MapLibre call
      }
      drawFrameRef.current();
    },
    zoomOut() {
      const cam = cameraRef.current;
      cam.zoom = clamp(cam.zoom / 1.4, 0.03, 8.0);
      try {
        mapSyncRef.current?.syncCamera(cam.x, cam.y, cam.zoom, originLat, originLon);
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
        mapSyncRef.current?.syncCamera(cam.x, cam.y, cam.zoom, originLat, originLon);
      } catch {
        // Guard MapLibre call
      }
      drawFrameRef.current();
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

function draw100mGrid(
  ctx: CanvasRenderingContext2D,
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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

  for (let x = startX; x <= endX; x += step) {
    const sx = Math.round(toScreenX(x)) + 0.5;
    const isAxis = x === 0;
    ctx.strokeStyle = isAxis
      ? `rgba(148, 163, 184, ${axisAlpha})`
      : `rgba(148, 163, 184, ${lineAlpha})`;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, ctx.canvas.height);
    ctx.stroke();

    if (zoom > 0.55 || step >= 1000) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText(step >= 1000 ? `${x / 1000}km` : `${x}m`, sx + 4, 16);
    }
  }

  for (let y = startY; y <= endY; y += step) {
    const sy = Math.round(toScreenY(y)) + 0.5;
    const isAxis = y === 0;
    ctx.strokeStyle = isAxis
      ? `rgba(148, 163, 184, ${axisAlpha})`
      : `rgba(148, 163, 184, ${lineAlpha})`;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(ctx.canvas.width, sy);
    ctx.stroke();

    if (zoom > 0.55 || step >= 1000) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText(step >= 1000 ? `${y / 1000}km` : `${y}m`, 8, sy - 4);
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
  minWX: number,
  maxWX: number,
  minWY: number,
  maxWY: number,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  zoom: number
) {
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
      const sx = toScreenX(cPos.x);
      const sy = toScreenY(cPos.y);
      const rPx = circle.radiusM * zoom;
      if (rPx < 8) continue;

      ctx.save();
      ctx.setLineDash(circle.isActive ? [9, 6] : [5, 6]);
      ctx.lineWidth = circle.isActive ? 1.8 : 1.05;
      ctx.strokeStyle = circle.isActive
        ? 'rgba(248, 113, 113, 0.8)'
        : 'rgba(248, 113, 113, 0.28)';
      ctx.beginPath();
      ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
      if (circle.isActive) {
        ctx.fillStyle = 'rgba(248, 113, 113, 0.045)';
        ctx.fill();
      }
      ctx.stroke();

      if (zoom >= 0.03) {
        if (circle.isActive) {
          drawZoneBadge(ctx, sx, sy - rPx + 14, circle.label, 'red');
        } else if (zoom >= 0.04) {
          ctx.setLineDash([]);
          ctx.font = '600 9.5px "JetBrains Mono", monospace';
          ctx.fillStyle = 'rgba(254, 202, 202, 0.45)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(circle.label, sx, sy);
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
    ctx.beginPath();
    ctx.moveTo(toScreenX(pts[0].x), toScreenY(pts[0].y));
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(toScreenX(pts[i].x), toScreenY(pts[i].y));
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
      const labelSx = (toScreenX(pMinX) + toScreenX(pMaxX)) * 0.5;
      const labelSy = toScreenY(pMaxY) + 14;
      if (
        labelSx >= -140 &&
        labelSx <= ctx.canvas.width + 140 &&
        labelSy >= -40 &&
        labelSy <= ctx.canvas.height + 40
      ) {
        drawZoneBadge(ctx, labelSx, labelSy, label, 'red');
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
    const sx = toScreenX(cPos.x);
    const sy = toScreenY(cPos.y);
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
    ctx.beginPath();
    ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
    if (isSf2AActive) {
      ctx.fillStyle = 'rgba(248, 113, 113, 0.04)';
      ctx.fill();
    }
    ctx.stroke();

    if (zoom >= 0.04) {
      ctx.setLineDash([]);
      ctx.font = isSf2AActive
        ? '700 10.5px "JetBrains Mono", monospace'
        : '600 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = isSf2AActive
        ? 'rgba(254, 202, 202, 0.92)'
        : 'rgba(254, 202, 202, 0.45)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(circle.label, sx, sy);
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
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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
      const tracePolygon = () => {
        ctx.beginPath();
        ctx.moveTo(toScreenX(pts[0].x), toScreenY(pts[0].y));
        for (let j = 1; j < pts.length; j++) {
          ctx.lineTo(toScreenX(pts[j].x), toScreenY(pts[j].y));
        }
        ctx.closePath();
      };

      tracePolygon();
      ctx.fillStyle = 'rgba(99, 102, 241, 0.11)';
      ctx.fill();

      // Diagonal hatched blue-purple fill clipped strictly to verified closed Shipping Channel corridor polygons
      const minSX = Math.max(-20, toScreenX(zMinX));
      const maxSX = Math.min(ctx.canvas.width + 20, toScreenX(zMaxX));
      const minSY = Math.max(-20, toScreenY(zMaxY));
      const maxSY = Math.min(ctx.canvas.height + 20, toScreenY(zMinY));
      if (maxSX > minSX && maxSY > minSY) {
        ctx.save();
        ctx.clip();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(139, 92, 246, 0.25)';
        const step = 14;
        const spanH = maxSY - minSY;
        ctx.beginPath();
        for (let hx = minSX - spanH; hx <= maxSX + spanH; hx += step) {
          ctx.moveTo(hx, maxSY);
          ctx.lineTo(hx + spanH, minSY);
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
        const sx = toScreenX(cx);
        const sy = toScreenY(cy);
        if (
          sx >= -120 &&
          sx <= ctx.canvas.width + 120 &&
          sy >= -40 &&
          sy <= ctx.canvas.height + 40
        ) {
          drawZoneBadge(ctx, sx, sy, 'SHIPPING CHANNEL', 'indigo');
        }
      }
    } else {
      // Open Overpass seamark:type polylines (and non-corridor seamark outlines):
      // stroke as dashed lines ONLY — never closePath(), fill(), or clip().
      ctx.beginPath();
      ctx.moveTo(toScreenX(pts[0].x), toScreenY(pts[0].y));
      for (let j = 1; j < pts.length; j++) {
        ctx.lineTo(toScreenX(pts[j].x), toScreenY(pts[j].y));
      }

      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.72)';
      ctx.stroke();

      if (zoom >= 0.05) {
        const mid = pts[Math.floor(pts.length / 2)];
        const sx = toScreenX(mid.x);
        const sy = toScreenY(mid.y);
        if (
          sx >= -120 &&
          sx <= ctx.canvas.width + 120 &&
          sy >= -40 &&
          sy <= ctx.canvas.height + 40
        ) {
          drawZoneBadge(ctx, sx, sy, 'SHIPPING CHANNEL', 'indigo');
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
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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

  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
  ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.lineWidth = 1.4;

  for (let wx = startX; wx <= endX; wx += spacing) {
    for (let wy = startY; wy <= endY; wy += spacing) {
      const px = wx + ux * drift * 0.45;
      const py = wy + uy * drift * 0.45;
      const sx = toScreenX(px);
      const sy = toScreenY(py);

      const svx = ux;
      const svy = -uy;
      const arrowLen = clamp(20 + (wind.tws - 8) * 1.4, 14, 34);

      const x0 = sx - svx * (arrowLen * 0.5);
      const y0 = sy - svy * (arrowLen * 0.5);
      const x1 = sx + svx * (arrowLen * 0.5);
      const y1 = sy + svy * (arrowLen * 0.5);

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      const headLen = 5.5;
      const angle = Math.atan2(svy, svx);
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
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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

      const sx = toScreenX(px);
      const sy = toScreenY(py);
      const arrowLen = clamp(12 + finalCur.speedKts * 24, 10, 36);

      // CRITICAL CONVENTION: finalCur.dirDeg is the direction water flows TOWARD (set)
      const setRad = degToRad(finalCur.dirDeg);
      const svx = Math.sin(setRad);
      const svy = -Math.cos(setRad);
      const angle = Math.atan2(svy, svx);

      const x0 = sx - svx * (arrowLen * 0.5);
      const y0 = sy - svy * (arrowLen * 0.5);
      const x1 = sx + svx * (arrowLen * 0.5);
      const y1 = sy + svy * (arrowLen * 0.5);

      // MapLibre vector-tile water-only guard: never render arrows over land, beaches, or piers
      if (mapActive) {
        const midOk = checkScreenWater(sx, sy);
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
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(toScreenX(ox), toScreenY(oy));
    ctx.lineTo(toScreenX(ex), toScreenY(ey));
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

  // Downwind laylines upward from Leeward Gate if active
  if (course.gateLeft && course.gateRight) {
    const leadStep = course.steps[leadBoat.leg - 1];
    const playerStep = course.steps[player.leg - 1];
    if (leadStep?.kind === 'GATE' || playerStep?.kind === 'GATE') {
      drawRay(
        course.gateLeft.x,
        course.gateLeft.y,
        wind.twd - optDown + 180,
        course.beatLength,
        'rgba(56, 189, 248, 0.22)'
      );
      drawRay(
        course.gateRight.x,
        course.gateRight.y,
        wind.twd + optDown + 180,
        course.beatLength,
        'rgba(56, 189, 248, 0.22)'
      );
    }
  }

  // Perpendicular white wind-axis ladder rungs every 200m upwind from the start line (200m, 400m, 600m)
  const startCenterX = (course.pinEnd.x + course.rcBoat.x) * 0.5;
  const startCenterY = (course.pinEnd.y + course.rcBoat.y) * 0.5;
  const twdRad = degToRad(wind.twd);
  const wx = Math.sin(twdRad);
  const wy = Math.cos(twdRad);
  const px = Math.cos(twdRad);
  const py = -Math.sin(twdRad);

  const halfSpan = Math.max(360, course.beatLength * 0.42);
  const maxRung = Math.max(600, Math.floor(course.beatLength / 200) * 200);
  const rungDistances: number[] = [];
  for (let d = 200; d <= maxRung; d += 200) {
    rungDistances.push(d);
  }

  for (const dist of rungDistances) {
    const cx = startCenterX + wx * dist;
    const cy = startCenterY + wy * dist;

    const x1 = cx - px * halfSpan;
    const y1 = cy - py * halfSpan;
    const x2 = cx + px * halfSpan;
    const y2 = cy + py * halfSpan;

    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.42)';
    ctx.beginPath();
    ctx.moveTo(toScreenX(x1), toScreenY(y1));
    ctx.lineTo(toScreenX(x2), toScreenY(y2));
    ctx.stroke();

    const camProj = clamp((cam.x - cx) * px + (cam.y - cy) * py, -halfSpan + 45, halfSpan - 45);
    const lx = cx + px * camProj;
    const ly = cy + py * camProj;
    const slx = toScreenX(lx);
    const sly = toScreenY(ly);

    if (zoom > 0.25) {
      const label = `${dist}m`;
      ctx.setLineDash([]);
      ctx.font = '700 11px "JetBrains Mono", monospace';
      const textWidth = ctx.measureText(label).width;

      ctx.fillStyle = 'rgba(6, 11, 20, 0.85)';
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(slx - textWidth / 2 - 6, sly - 9, textWidth + 12, 18, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, slx, sly);
    }
  }

  ctx.restore();
}

function drawGoldLeaderLine(
  ctx: CanvasRenderingContext2D,
  wind: WindState,
  leadBoat: BoatState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number
) {
  ctx.save();
  const twdRad = degToRad(wind.twd);
  const px = Math.cos(twdRad);
  const py = -Math.sin(twdRad);
  const halfSpan = 520;

  const x1 = leadBoat.x - px * halfSpan;
  const y1 = leadBoat.y - py * halfSpan;
  const x2 = leadBoat.x + px * halfSpan;
  const y2 = leadBoat.y + py * halfSpan;

  ctx.strokeStyle = '#facc15';
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 1.4;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(toScreenX(x1), toScreenY(y1));
  ctx.lineTo(toScreenX(x2), toScreenY(y2));
  ctx.stroke();
  ctx.restore();
}

function drawStartAndFinishLines(
  ctx: CanvasRenderingContext2D,
  course: CourseConfig,
  raceTime: number,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  zoom: number
) {
  ctx.save();

  const isPreStart = raceTime < 0;
  const stagingAlpha =
    raceTime <= 15 ? 1 : raceTime < 25 ? 1 - (raceTime - 15) / 10 : 0;

  const dx = course.rcBoat.x - course.pinEnd.x;
  const dy = course.rcBoat.y - course.pinEnd.y;
  const lineLen = Math.hypot(dx, dy);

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

    ctx.strokeStyle = `rgba(248, 250, 252, ${0.52 * stagingAlpha})`;
    ctx.lineWidth = 1.35;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(toScreenX(course.pinEnd.x), toScreenY(course.pinEnd.y));
    ctx.lineTo(toScreenX(pinExtX), toScreenY(pinExtY));
    ctx.moveTo(toScreenX(course.rcBoat.x), toScreenY(course.rcBoat.y));
    ctx.lineTo(toScreenX(rcExtX), toScreenY(rcExtY));
    ctx.stroke();

    for (const dist of [50, 100]) {
      const leftX = course.pinEnd.x + nx * dist - lx * (dist * flareTan);
      const leftY = course.pinEnd.y + ny * dist - ly * (dist * flareTan);
      const rightX = course.rcBoat.x + nx * dist + lx * (dist * flareTan);
      const rightY = course.rcBoat.y + ny * dist + ly * (dist * flareTan);

      ctx.strokeStyle = `rgba(248, 250, 252, ${0.68 * stagingAlpha})`;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(toScreenX(leftX), toScreenY(leftY));
      ctx.lineTo(toScreenX(rightX), toScreenY(rightY));
      ctx.stroke();

      if (zoom >= 0.25) {
        const midSX = (toScreenX(leftX) + toScreenX(rightX)) * 0.5;
        const midSY = (toScreenY(leftY) + toScreenY(rightY)) * 0.5;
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
  const pX = toScreenX(course.pinEnd.x);
  const pY = toScreenY(course.pinEnd.y);
  const rX = toScreenX(course.rcBoat.x);
  const rY = toScreenY(course.rcBoat.y);

  ctx.strokeStyle = isPreStart ? '#ef4444' : '#f8fafc';
  ctx.lineWidth = isPreStart ? 2.6 : 2.4;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(pX, pY);
  ctx.lineTo(rX, rY);
  ctx.stroke();

  // "START" Watermark aligned parallel to the start line on the pre-start side
  if (zoom >= 0.22) {
    const midX = (pX + rX) * 0.5;
    const midY = (pY + rY) * 0.5;
    const lineAngleScreen = Math.atan2(rY - pY, rX - pX);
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

  // Finish Line (course.finishA -> course.finishB)
  const fAX = toScreenX(course.finishA.x);
  const fAY = toScreenY(course.finishA.y);
  const fBX = toScreenX(course.finishB.x);
  const fBY = toScreenY(course.finishB.y);

  ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(fAX, fAY);
  ctx.lineTo(fBX, fBY);
  ctx.stroke();

  if (zoom >= 0.22) {
    ctx.setLineDash([]);
    ctx.font = `600 ${clamp(11 * zoom, 9, 15)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = 'rgba(125, 211, 252, 0.65)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('FINISH', (fAX + fBX) * 0.5, (fAY + fBY) * 0.5 - 6);
  }

  ctx.restore();
}

function drawCourseMarksAndDriftCircles(
  ctx: CanvasRenderingContext2D,
  course: CourseConfig,
  wind: WindState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  zoom: number
) {
  ctx.save();

  const driftRadiusPx = Math.max(8, course.markZoneRadius * zoom);

  const drawDriftCircle = (wx: number, wy: number) => {
    if (zoom < 0.15) return;
    const sx = toScreenX(wx);
    const sy = toScreenY(wy);
    ctx.beginPath();
    ctx.arc(sx, sy, driftRadiusPx, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.045)';
    ctx.fill();
    ctx.lineWidth = 1.15;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.42)';
    ctx.stroke();
    ctx.setLineDash([]);
  };

  const drawBuoy = (wx: number, wy: number, label: string, color: string) => {
    drawDriftCircle(wx, wy);
    const sx = toScreenX(wx);
    const sy = toScreenY(wy);
    const r = clamp(4.5 * Math.sqrt(zoom), 2.5, 8);

    ctx.beginPath();
    ctx.arc(sx, sy, r + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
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
      ctx.fillText(label, sx + r + 6, sy);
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
  if (course.gateLeft) {
    drawBuoy(course.gateLeft.x, course.gateLeft.y, 'GATE L', '#facc15');
  }
  if (course.gateRight) {
    drawBuoy(course.gateRight.x, course.gateRight.y, 'GATE R', '#facc15');
  }

  // Finish buoys
  const finishAIsM1 =
    Math.hypot(course.finishA.x - course.mark1.x, course.finishA.y - course.mark1.y) < 1;
  if (!finishAIsM1) {
    drawBuoy(course.finishA.x, course.finishA.y, 'FIN A', '#38bdf8');
  }
  drawBuoy(course.finishB.x, course.finishB.y, 'FIN PIN', '#38bdf8');

  // RC Boat (with yellow drift circle)
  drawDriftCircle(course.rcBoat.x, course.rcBoat.y);
  const rcX = toScreenX(course.rcBoat.x);
  const rcY = toScreenY(course.rcBoat.y);
  ctx.save();
  ctx.translate(rcX, rcY);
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

  if (zoom >= 0.22) {
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('RC', rcX + 12, rcY);
  }

  ctx.restore();
}

function drawDirtyAirCones(
  ctx: CanvasRenderingContext2D,
  cones: DirtyAirCone[],
  player: PlayerBoatState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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

    const bLx = c.x - px * c.startHalfWidth;
    const bLy = c.y - py * c.startHalfWidth;
    const bRx = c.x + px * c.startHalfWidth;
    const bRy = c.y + py * c.startHalfWidth;

    const eLx = c.x + c.ux * endDist - px * endHalfW;
    const eLy = c.y + c.uy * endDist - py * endHalfW;
    const eRx = c.x + c.ux * endDist + px * endHalfW;
    const eRy = c.y + c.uy * endDist + py * endHalfW;

    const sx0 = toScreenX(c.x);
    const sy0 = toScreenY(c.y);
    const sxEnd = toScreenX(c.x + c.ux * endDist);
    const syEnd = toScreenY(c.y + c.uy * endDist);

    const grad = ctx.createLinearGradient(sx0, sy0, sxEnd, syEnd);
    if (affectsPlayer) {
      grad.addColorStop(0, 'rgba(244, 63, 94, 0.30)');
      grad.addColorStop(0.6, 'rgba(244, 63, 94, 0.14)');
      grad.addColorStop(1, 'rgba(244, 63, 94, 0.0)');
    } else {
      grad.addColorStop(0, 'rgba(245, 158, 11, 0.13)');
      grad.addColorStop(0.65, 'rgba(245, 158, 11, 0.05)');
      grad.addColorStop(1, 'rgba(245, 158, 11, 0.0)');
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(toScreenX(bLx), toScreenY(bLy));
    ctx.lineTo(toScreenX(eLx), toScreenY(eLy));
    ctx.lineTo(toScreenX(eRx), toScreenY(eRy));
    ctx.lineTo(toScreenX(bRx), toScreenY(bRy));
    ctx.closePath();
    ctx.fill();

    if (affectsPlayer && zoom > 0.6) {
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawWakeTrail(
  ctx: CanvasRenderingContext2D,
  pts: Point2D[],
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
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
    ctx.moveTo(toScreenX(pts[startIdx].x), toScreenY(pts[startIdx].y));
    for (let i = startIdx + 1; i <= endIdx; i++) {
      ctx.lineTo(toScreenX(pts[i].x), toScreenY(pts[i].y));
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawIlca6Boat(
  ctx: CanvasRenderingContext2D,
  boat: BoatState,
  wind: WindState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  zoom: number,
  isPlayer: boolean,
  isTop3Ghost: boolean,
  isSelected: boolean
) {
  const sx = toScreenX(boat.x);
  const sy = toScreenY(boat.y);

  if (
    sx < -40 ||
    sx > ctx.canvas.width + 40 ||
    sy < -40 ||
    sy > ctx.canvas.height + 40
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

function drawTopGhostBadges(
  ctx: CanvasRenderingContext2D,
  badges: TopBoatBadge[],
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  zoom: number
) {
  if (zoom < 0.22) return;
  ctx.save();
  const hullOffset = clamp(5.2 * zoom, 9, 26) * 0.95 + 14;

  const placed: { x: number; y: number; w: number; h: number; badge: TopBoatBadge }[] = [];

  for (const b of badges) {
    const sx = toScreenX(b.x);
    let sy = toScreenY(b.y) - hullOffset;
    const text = `#${b.rank} ${b.sailNumber} · ${b.speed.toFixed(1)} kts`;
    ctx.font = '600 11px "JetBrains Mono", monospace';
    const w = ctx.measureText(text).width + 16;
    const h = 22;

    for (const prev of placed) {
      if (Math.abs(sx - prev.x) < (w + prev.w) * 0.52 && Math.abs(sy - prev.y) < h + 4) {
        sy = prev.y - (h + 5);
      }
    }
    placed.push({ x: sx, y: sy, w, h, badge: b });
  }

  for (const p of placed) {
    const { badge, x, y, w, h } = p;
    const left = x - w / 2;
    const top = y - h / 2;

    ctx.strokeStyle =
      badge.rank === 1
        ? 'rgba(250, 204, 21, 0.55)'
        : 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, top + h);
    ctx.lineTo(toScreenX(badge.x), toScreenY(badge.y) - 4);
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
