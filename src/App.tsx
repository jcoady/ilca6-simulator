import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Compass, Crosshair, MapPin, Maximize2, Minus, Plus, X } from 'lucide-react';
import { CourseWeatherDrawer } from './components/CourseWeatherDrawer';
import { LeaderboardDrawer } from './components/LeaderboardDrawer';
import { PlaybackBar } from './components/PlaybackBar';
import { RegattaCanvas, RegattaCanvasHandle } from './components/RegattaCanvas';
import { RegattaMapHandle, RegattaMapLayer } from './components/RegattaMapLayer';
import { SelectedBoatCard } from './components/SelectedBoatCard';
import { TopLeftToggles } from './components/TopLeftToggles';
import { VakarosHud } from './components/VakarosHud';
import { DEFAULT_VENUE, fetchOpenMeteoConditions } from './services/openMeteo';
import {
  BUILTIN_SHIPPING_ZONES,
  detectSanPedroRacingArea,
  fetchShorelinePolylines,
  filterShippingZonesForVenue,
  FORTALEZA_IRACEMA_AREA,
  getCachedShorelinePolylines,
  getSanPedroAreaCenter,
  getVilamouraAreaCenter,
  isNearFortaleza,
  isNearSanPedro,
  isNearVilamoura,
  isPointInSanPedroSf2a,
  resolveSanPedroActiveArea,
  solveCourseWithShoreClearance,
} from './services/shoreline';
import {
  buildCourse,
  getBoatCourseScore,
  getDistanceToStartLine,
  resolveFormatForSanPedroSf2a,
} from './sim/course';
import { buildCurrentSpatialGrid, CurrentSpatialGrid } from './sim/currentGrid';
import {
  generateGhostFleet,
  getFleetSimEndTime,
  getGhostStatesAt,
  getGhostTrailAt,
  SIM_START_TIME,
} from './sim/fleet';
import { clamp, getSignedTwa } from './sim/math';
import {
  computeDirtyAirCone,
  createDropBesideLeaderState,
  createInitialPlayerState,
  DirtyAirCone,
  stepPlayerBoat,
} from './sim/physics';
import { DEFAULT_WEATHER_CONFIG, getCurrentAt, getWindAt } from './sim/wind';
import {
  BoatState,
  CourseFormat,
  HudTelemetry,
  PlaybackSpeed,
  PlayerBoatState,
  RankedBoatEntry,
  SanPedroActiveArea,
  SanPedroAreaMode,
  ShippingZoneGeo,
  TargetRaceDuration,
  ToggleSettings,
  TopBoatBadge,
  VenueConfig,
  VilamouraAreaMode,
  WeatherConfig,
} from './types/regatta';

const HISTORY_STEP = 0.5;

export default function App() {
  const [courseFormat, setCourseFormat] = useState<CourseFormat>('W3');
  const [autoScaleToWind, setAutoScaleToWind] = useState<boolean>(true);
  const [targetDurationMinutes, setTargetDurationMinutes] =
    useState<TargetRaceDuration>(48);
  const [startBiasDeg, setStartBiasDeg] = useState<number>(0);
  const [venue, setVenue] = useState<VenueConfig>(DEFAULT_VENUE);
  const [weather, setWeather] = useState<WeatherConfig>(DEFAULT_WEATHER_CONFIG);
  const [sanPedroAreaMode, setSanPedroAreaMode] =
    useState<SanPedroAreaMode>('area2');
  const [vilamouraAreaMode, setVilamouraAreaMode] =
    useState<VilamouraAreaMode>('charlie');
  const [beatLengthOverride, setBeatLengthOverride] = useState<number | undefined>(
    undefined
  );
  const [shoreMeta, setShoreMeta] = useState<{
    minShoreDistMeters: number | null;
    minTssDistMeters: number | null;
    outsideTss: boolean;
    inSanPedroRacingArea: boolean;
    sanPedroAreaNumber: SanPedroActiveArea | null;
    inSf2ACircle: boolean;
    inIracemaCircle: boolean;
    inVilamouraCircle: boolean;
    vilamouraArea: VilamouraAreaMode | null;
    insideRacingAreaBox: boolean;
    shoreNudgedMeters: number;
    shoreChecking: boolean;
  }>({
    minShoreDistMeters: null,
    minTssDistMeters: null,
    outsideTss: true,
    inSanPedroRacingArea: true,
    sanPedroAreaNumber: 2,
    inSf2ACircle: true,
    inIracemaCircle: false,
    inVilamouraCircle: false,
    vilamouraArea: null,
    insideRacingAreaBox: true,
    shoreNudgedMeters: 0,
    shoreChecking: true,
  });
  const [currentGrid, setCurrentGrid] = useState<CurrentSpatialGrid | null>(null);
  const [overpassShippingZones, setOverpassShippingZones] = useState<ShippingZoneGeo[]>([]);
  const activeShippingZones = useMemo(
    () =>
      filterShippingZonesForVenue(
        [...BUILTIN_SHIPPING_ZONES, ...overpassShippingZones],
        venue.originLat,
        venue.originLon
      ),
    [overpassShippingZones, venue.originLat, venue.originLon]
  );
  const [shoreToast, setShoreToast] = useState<string | null>(null);
  const [toggles, setToggles] = useState<ToggleSettings>({
    followMyBoat: true,
    windVectors: true,
    currentArrows: true,
    currentPhysics: true,
    dirtyAirCones: true,
    laylinesAndLadder: true,
    leaderLine: true,
    shippingLanes: true,
    racingArea: true,
    mapLayer: true,
    depthLayer: false,
  });
  const [is3DMode, setIs3DMode] = useState<boolean>(false);
  const [cameraView, setCameraView] = useState<{ bearing: number; pitch: number }>({
    bearing: 0,
    pitch: 0,
  });

  const activeSanPedroArea: SanPedroActiveArea | null = isNearSanPedro(
    venue.originLat,
    venue.originLon
  )
    ? shoreMeta.sanPedroAreaNumber ??
      resolveSanPedroActiveArea({
        mode: sanPedroAreaMode,
        format: courseFormat,
        targetDurationMinutes,
        windSpeedKts: weather.windSpeedKts,
        currentSpeedKts: weather.currentSpeedKts,
      })
    : null;

  const activeInSf2a =
    activeSanPedroArea === 2 &&
    (sanPedroAreaMode === 'area2' ||
      isPointInSanPedroSf2a(venue.originLat, venue.originLon));

  const activeInIracema =
    !isNearSanPedro(venue.originLat, venue.originLon) &&
    isNearFortaleza(venue.originLat, venue.originLon);

  const activeInVilamoura =
    !isNearSanPedro(venue.originLat, venue.originLon) &&
    !activeInIracema &&
    isNearVilamoura(venue.originLat, venue.originLon);

  const baseCourse = useMemo(
    () =>
      buildCourse({
        format: courseFormat,
        axisDeg: weather.windDir,
        startBiasDeg,
        autoScaleToWind,
        windSpeedKts: weather.windSpeedKts,
        targetDurationMinutes,
        beatLengthOverride,
        originLat: venue.originLat,
        originLon: venue.originLon,
        sanPedroAreaNumber: activeSanPedroArea,
        constrainToSf2a: activeInSf2a,
        constrainToIracema: activeInIracema,
        constrainToVilamoura: activeInVilamoura,
        vilamouraArea: activeInVilamoura ? vilamouraAreaMode : null,
      }),
    [
      courseFormat,
      weather.windDir,
      weather.windSpeedKts,
      startBiasDeg,
      autoScaleToWind,
      targetDurationMinutes,
      beatLengthOverride,
      venue.originLat,
      venue.originLon,
      activeSanPedroArea,
      activeInSf2a,
      activeInIracema,
      activeInVilamoura,
      vilamouraAreaMode,
    ]
  );

  // Pre-generate ghost fleet whenever course geometry, weather, spatial current grid, or physics toggle changes
  const ghostFleet = useMemo(
    () =>
      generateGhostFleet(baseCourse, weather, toggles.currentPhysics, currentGrid),
    [baseCourse, weather, toggles.currentPhysics, currentGrid]
  );

  const dynamicSimEndTime = useMemo(
    () => getFleetSimEndTime(ghostFleet, baseCourse.simEndTime),
    [ghostFleet, baseCourse.simEndTime]
  );

  const course = useMemo(
    () => ({
      ...baseCourse,
      simEndTime: dynamicSimEndTime,
      minShoreDistMeters: shoreMeta.minShoreDistMeters,
      minTssDistMeters: shoreMeta.minTssDistMeters,
      outsideTss: shoreMeta.outsideTss,
      inSanPedroRacingArea: shoreMeta.inSanPedroRacingArea,
      sanPedroAreaNumber: shoreMeta.sanPedroAreaNumber,
      inSf2ACircle: shoreMeta.inSf2ACircle,
      inIracemaCircle: shoreMeta.inIracemaCircle,
      inVilamouraCircle: shoreMeta.inVilamouraCircle,
      vilamouraArea: shoreMeta.vilamouraArea,
      insideRacingAreaBox: shoreMeta.insideRacingAreaBox,
      shoreNudgedMeters: shoreMeta.shoreNudgedMeters,
      shoreChecking: shoreMeta.shoreChecking,
    }),
    [baseCourse, dynamicSimEndTime, shoreMeta]
  );

  const [raceTime, setRaceTime] = useState<number>(SIM_START_TIME);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<PlaybackSpeed>(1);
  const [cameraResetSignal, setCameraResetSignal] = useState<number>(0);
  const [isSetupOpen, setIsSetupOpen] = useState<boolean>(false);
  const [placeOnWaterMode, setPlaceOnWaterMode] = useState<boolean>(false);
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const [selectedBoatId, setSelectedBoatId] = useState<string | null>(null);
  const [followedBoatId, setFollowedBoatId] = useState<string | null>('player');

  const [player, setPlayer] = useState<PlayerBoatState>(() =>
    createInitialPlayerState(getWindAt(SIM_START_TIME, weather), course)
  );

  const mapSyncRef = useRef<RegattaMapHandle | null>(null);
  const canvasControlRef = useRef<RegattaCanvasHandle | null>(null);
  const placementReqRef = useRef<number>(0);
  const toastTimerRef = useRef<number | null>(null);

  // Refs for smooth 60fps animation loop & keyboard state
  const raceTimeRef = useRef<number>(SIM_START_TIME);
  const playerRef = useRef<PlayerBoatState>(player);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const speedRef = useRef<PlaybackSpeed>(speedMultiplier);
  const courseRef = useRef(course);
  const weatherRef = useRef(weather);
  const ghostFleetRef = useRef(ghostFleet);
  const currentGridRef = useRef<CurrentSpatialGrid | null>(currentGrid);
  const currentPhysicsRef = useRef<boolean>(toggles.currentPhysics);
  const userModifiedWeatherRef = useRef<boolean>(false);

  courseRef.current = course;
  weatherRef.current = weather;
  ghostFleetRef.current = ghostFleet;
  currentGridRef.current = currentGrid;
  currentPhysicsRef.current = toggles.currentPhysics;

  const keysRef = useRef<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const tackTriggerRef = useRef<boolean>(false);

  // Recorded player timeline snapshots keyed by 0.5s bucket index
  const historyRef = useRef<Map<number, PlayerBoatState>>(new Map());

  useEffect(() => {
    historyRef.current.set(0, playerRef.current);
  }, []);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    speedRef.current = speedMultiplier;
  }, [speedMultiplier]);

  const bucketForTime = (t: number) =>
    Math.round((t - SIM_START_TIME) / HISTORY_STEP);

  const recordSnapshot = useCallback((t: number, state: PlayerBoatState) => {
    const bucket = bucketForTime(t);
    if (!historyRef.current.has(bucket)) {
      historyRef.current.set(bucket, state);
    }
  }, []);

  const truncateHistoryAfter = useCallback((t: number) => {
    const cutoff = bucketForTime(t);
    for (const key of historyRef.current.keys()) {
      if (key > cutoff) {
        historyRef.current.delete(key);
      }
    }
  }, []);

  // Keyboard controls: ArrowLeft/ArrowRight or A/D to steer, Space to tack/gybe, Esc cancels Place on Water
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (e.code === 'Escape' && placeOnWaterMode) {
        setPlaceOnWaterMode(false);
        return;
      }

      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault();
        keysRef.current.left = true;
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault();
        keysRef.current.right = true;
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          tackTriggerRef.current = true;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        keysRef.current.left = false;
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        keysRef.current.right = false;
      }
    };

    const onBlur = () => {
      keysRef.current.left = false;
      keysRef.current.right = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [placeOnWaterMode]);

  // Main requestAnimationFrame simulation loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const realDt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const curCourse = courseRef.current;
      const curWeather = weatherRef.current;
      const curFleet = ghostFleetRef.current;

      if (isPlayingRef.current && raceTimeRef.current < curCourse.simEndTime) {
        const simDelta = realDt * speedRef.current;
        const targetTime = Math.min(
          curCourse.simEndTime,
          raceTimeRef.current + simDelta
        );

        const subSteps = Math.max(1, Math.ceil(simDelta / 0.05));
        const subDt = (targetTime - raceTimeRef.current) / subSteps;
        const manualSubDt =
          simDelta > 0
            ? (realDt * ((targetTime - raceTimeRef.current) / simDelta)) / subSteps
            : realDt / subSteps;

        let curT = raceTimeRef.current;
        let curPlayer = playerRef.current;

        for (let s = 0; s < subSteps; s++) {
          const midT = curT + subDt * 0.5;
          const wind = getWindAt(midT, curWeather);
          const ghostsAtMid = getGhostStatesAt(curFleet, midT, curCourse.simEndTime);
          const finishLeg = curCourse.steps.length + 1;
          const ghostCones: DirtyAirCone[] = ghostsAtMid
            .filter((g) => g.finishedAt === null && g.leg < finishLeg)
            .map((g) => computeDirtyAirCone(g, wind));

          const triggerTack = tackTriggerRef.current;
          tackTriggerRef.current = false;

          curPlayer = stepPlayerBoat(
            curPlayer,
            {
              steerLeft: keysRef.current.left,
              steerRight: keysRef.current.right,
              triggerTackGybe: triggerTack,
            },
            wind,
            ghostCones,
            curT + subDt,
            subDt,
            curCourse,
            curWeather,
            currentPhysicsRef.current,
            manualSubDt,
            currentGridRef.current
          );
          curT += subDt;
          recordSnapshot(curT, curPlayer);
        }

        if (keysRef.current.left || keysRef.current.right) {
          truncateHistoryAfter(curT);
        }

        raceTimeRef.current = curT;
        playerRef.current = curPlayer;

        setRaceTime(curT);
        setPlayer(curPlayer);

        if (curT >= curCourse.simEndTime) {
          setIsPlaying(false);
        }
      } else if (tackTriggerRef.current) {
        tackTriggerRef.current = false;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [recordSnapshot, truncateHistoryAfter]);

  // Seeking & Playback Handlers
  const seekToTime = useCallback(
    (rawTarget: number) => {
      const curCourse = courseRef.current;
      const curWeather = weatherRef.current;
      const curFleet = ghostFleetRef.current;

      const targetT = clamp(rawTarget, SIM_START_TIME, curCourse.simEndTime);
      const currentT = raceTimeRef.current;

      if (targetT <= currentT) {
        const targetBucket = bucketForTime(targetT);
        let restored: PlayerBoatState | undefined = historyRef.current.get(targetBucket);

        if (!restored) {
          let bestKey = -1;
          for (const k of historyRef.current.keys()) {
            if (k <= targetBucket && k > bestKey) {
              bestKey = k;
            }
          }
          if (bestKey >= 0) {
            restored = historyRef.current.get(bestKey);
          }
        }

        if (restored) {
          playerRef.current = restored;
          setPlayer(restored);
        } else {
          const fresh = createInitialPlayerState(
            getWindAt(targetT, curWeather),
            curCourse
          );
          playerRef.current = fresh;
          setPlayer(fresh);
        }
        truncateHistoryAfter(targetT);
      } else {
        const targetBucket = bucketForTime(targetT);
        const existing = historyRef.current.get(targetBucket);
        if (existing) {
          playerRef.current = existing;
          setPlayer(existing);
        } else {
          let curT = currentT;
          let curPlayer = playerRef.current;
          const stepDt = targetT - currentT > 60 ? 0.5 : 0.25;
          while (curT < targetT - 1e-6) {
            const dt = Math.min(stepDt, targetT - curT);
            const wind = getWindAt(curT + dt * 0.5, curWeather);
            const ghosts = getGhostStatesAt(
              curFleet,
              curT + dt * 0.5,
              curCourse.simEndTime
            );
            const cones = ghosts.map((g) => computeDirtyAirCone(g, wind));
            curPlayer = stepPlayerBoat(
              curPlayer,
              { steerLeft: false, steerRight: false, triggerTackGybe: false },
              wind,
              cones,
              curT + dt,
              dt,
              curCourse,
              curWeather,
              currentPhysicsRef.current,
              dt,
              currentGridRef.current
            );
            curT += dt;
            recordSnapshot(curT, curPlayer);
          }
          playerRef.current = curPlayer;
          setPlayer(curPlayer);
        }
      }

      raceTimeRef.current = targetT;
      setRaceTime(targetT);
    },
    [recordSnapshot, truncateHistoryAfter]
  );

  const handleSeekRelative = useCallback(
    (delta: number) => {
      seekToTime(raceTimeRef.current + delta);
    },
    [seekToTime]
  );

  const handleRetryStart = useCallback(() => {
    const curCourse = courseRef.current;
    const curWeather = weatherRef.current;
    const wind0 = getWindAt(SIM_START_TIME, curWeather);
    const fresh = createInitialPlayerState(wind0, curCourse);
    historyRef.current.clear();
    historyRef.current.set(0, fresh);
    raceTimeRef.current = SIM_START_TIME;
    playerRef.current = fresh;
    setRaceTime(SIM_START_TIME);
    setPlayer(fresh);
    setIsPlaying(true);
    setToggles((prev) => ({ ...prev, followMyBoat: true }));
    setFollowedBoatId('player');
    setCameraResetSignal((n) => n + 1);
  }, []);

  const handleDropBesideLeader = useCallback(() => {
    const curT = raceTimeRef.current;
    const curCourse = courseRef.current;
    const curWeather = weatherRef.current;
    const wind = getWindAt(curT, curWeather);
    const ghosts = getGhostStatesAt(
      ghostFleetRef.current,
      curT,
      curCourse.simEndTime
    );
    let leader = ghosts[0];
    let bestScore = -Infinity;
    for (const g of ghosts) {
      const score = getBoatCourseScore(g, wind, curCourse);
      if (score > bestScore) {
        bestScore = score;
        leader = g;
      }
    }

    const dropped = createDropBesideLeaderState(leader, wind, curT, curCourse);
    truncateHistoryAfter(curT);
    historyRef.current.set(bucketForTime(curT), dropped);
    playerRef.current = dropped;
    setPlayer(dropped);
    setToggles((prev) => ({ ...prev, followMyBoat: true }));
    setFollowedBoatId('player');
    setCameraResetSignal((n) => n + 1);
  }, [truncateHistoryAfter]);

  const showShoreToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setShoreToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setShoreToast(null);
      toastTimerRef.current = null;
    }, 5500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const validateAndAdjustPlacement = useCallback(
    async (params: {
      format: CourseFormat;
      autoScaleToWind: boolean;
      targetDurationMinutes: TargetRaceDuration;
      startBiasDeg: number;
      windSpeedKts: number;
      axisDeg: number;
      originLat: number;
      originLon: number;
      showNudgeToast: boolean;
      resetRaceIfAdjusted: boolean;
      weatherSnapshot: WeatherConfig;
      designatedArea?: SanPedroActiveArea | null;
      constrainToSf2a?: boolean;
      constrainToIracema?: boolean;
      vilamouraArea?: VilamouraAreaMode | null;
      constrainToVilamoura?: boolean;
      formatUpgradedNote?: string | null;
    }) => {
      const reqId = ++placementReqRef.current;
      setShoreMeta((prev) => ({
        ...prev,
        minShoreDistMeters: null,
        shoreChecking: true,
      }));

      const cached = getCachedShorelinePolylines(params.originLat, params.originLon);
      const fetchRes =
        cached ?? (await fetchShorelinePolylines(params.originLat, params.originLon));

      if (reqId !== placementReqRef.current) return;

      setOverpassShippingZones(fetchRes.shippingZones);
      const combinedShippingZones = [
        ...BUILTIN_SHIPPING_ZONES,
        ...fetchRes.shippingZones,
      ];

      const solved = solveCourseWithShoreClearance({
        courseOptions: {
          format: params.format,
          axisDeg: params.axisDeg,
          startBiasDeg: params.startBiasDeg,
          autoScaleToWind: params.autoScaleToWind,
          targetDurationMinutes: params.targetDurationMinutes,
          windSpeedKts: params.windSpeedKts,
          originLat: params.originLat,
          originLon: params.originLon,
          sanPedroAreaNumber: params.designatedArea ?? null,
        },
        originLat: params.originLat,
        originLon: params.originLon,
        polylines: fetchRes.polylines,
        shippingZones: combinedShippingZones,
        overpassOk: fetchRes.overpassOk,
        designatedArea: params.designatedArea,
        constrainToSf2a: params.constrainToSf2a,
        constrainToIracema: params.constrainToIracema,
        vilamouraArea: params.vilamouraArea,
        constrainToVilamoura: params.constrainToVilamoura,
        checkMapWater: (lat, lon, ringRadiusM) =>
          mapSyncRef.current?.checkWaterAtLatLon(lat, lon, ringRadiusM) ?? null,
      });

      if (reqId !== placementReqRef.current) return;

      const spatialGrid =
        fetchRes.polylines.length > 0
          ? buildCurrentSpatialGrid(
              fetchRes.polylines,
              solved.originLat,
              solved.originLon
            )
          : null;
      setCurrentGrid(spatialGrid);

      setShoreMeta({
        minShoreDistMeters: solved.minShoreDistMeters,
        minTssDistMeters: solved.minTssDistMeters,
        outsideTss: solved.outsideTss,
        inSanPedroRacingArea: solved.inSanPedroRacingArea,
        sanPedroAreaNumber: solved.sanPedroAreaNumber,
        inSf2ACircle: solved.inSf2ACircle,
        inIracemaCircle: solved.inIracemaCircle,
        inVilamouraCircle: solved.inVilamouraCircle,
        vilamouraArea: solved.vilamouraArea,
        insideRacingAreaBox: solved.insideRacingAreaBox,
        shoreNudgedMeters: solved.nudgedMeters,
        shoreChecking: false,
      });

      const nextBeatOverride = solved.beatSteppedDown
        ? solved.course.beatLength
        : undefined;

      if (solved.nudgedMeters > 0 || solved.beatSteppedDown) {
        setVenue((prev) => ({
          ...prev,
          originLat: solved.originLat,
          originLon: solved.originLon,
        }));
        setBeatLengthOverride(nextBeatOverride);

        if (params.resetRaceIfAdjusted) {
          const wind0 = getWindAt(SIM_START_TIME, params.weatherSnapshot);
          const fresh = createInitialPlayerState(wind0, solved.course);
          historyRef.current.clear();
          historyRef.current.set(0, fresh);
          raceTimeRef.current = SIM_START_TIME;
          playerRef.current = fresh;
          setRaceTime(SIM_START_TIME);
          setPlayer(fresh);
        }
        setCameraResetSignal((n) => n + 1);
      }

      if (params.showNudgeToast && (solved.nudgedMeters > 5 || solved.beatSteppedDown || params.formatUpgradedNote)) {
        const parts: string[] = [];
        if (params.formatUpgradedNote) {
          parts.push(params.formatUpgradedNote);
        }
        if (solved.nudgedMeters > 5) {
          parts.push(
            solved.inVilamouraCircle
              ? `Centered inside ${
                  solved.vilamouraArea === 'alpha'
                    ? 'Course Alpha'
                    : solved.vilamouraArea === 'bravo'
                    ? 'Course Bravo'
                    : 'Course Charlie'
                }`
              : solved.inIracemaCircle
              ? `Centered inside Iracema Circle`
              : solved.inSanPedroRacingArea
              ? solved.inSf2ACircle
                ? `Centered inside SF-2A`
                : `Course centered (${solved.nudgedMeters}m) inside RACING AREA ${
                    solved.sanPedroAreaNumber ?? 2
                  }`
              : `Course nudged ${solved.nudgedMeters}m into clear water`
          );
        } else if (!params.formatUpgradedNote) {
          parts.push('Course adjusted');
        }
        if (solved.beatSteppedDown) {
          parts.push(`beat scaled to ${Math.round(solved.course.beatLength)}m`);
        }
        if (!solved.outsideTss) {
          showShoreToast(
            `${parts.join(' & ')} (${
              solved.inSanPedroRacingArea
                ? 'near Shipping Channel'
                : 'near shipping lane / TSS'
            })`
          );
        } else if (solved.inVilamouraCircle) {
          showShoreToast(`${parts.join(' & ')} · Vilamoura 2026 Youth Worlds`);
        } else if (solved.inIracemaCircle) {
          showShoreToast(`${parts.join(' & ')} · Iracema 2027 Worlds`);
        } else if (solved.inSanPedroRacingArea) {
          showShoreToast(
            `${parts.join(' & ')} · clear of Shipping Channel`
          );
        } else if (
          solved.minShoreDistMeters != null &&
          solved.minShoreDistMeters <= 1000
        ) {
          showShoreToast(
            `${parts.join(' & ')} (max shore clearance ${Math.round(
              solved.minShoreDistMeters
            )}m ≤ 1,000m)`
          );
        } else {
          showShoreToast(
            `${parts.join(' & ')} to maintain > 1,000m shore & TSS exclusion clearance`
          );
        }
      } else if (params.showNudgeToast && !solved.outsideTss) {
        showShoreToast(
          solved.inSanPedroRacingArea
            ? 'Course overlaps or sits near the Shipping Channel'
            : 'Course overlaps or sits within 250m of a Shipping Lane / TSS'
        );
      } else if (
        params.showNudgeToast &&
        !solved.inSanPedroRacingArea &&
        !solved.inIracemaCircle &&
        !solved.inVilamouraCircle &&
        solved.minShoreDistMeters != null &&
        solved.minShoreDistMeters <= 1000
      ) {
        showShoreToast(
          `Tight shoreline: max clearance ${Math.round(
            solved.minShoreDistMeters
          )}m (≤ 1,000m buffer)`
        );
      }
    },
    [showShoreToast]
  );

  // Run initial shoreline clearance & Open-Meteo marine/tide fetch for default venue on mount (Area 2 SF-2A default)
  useEffect(() => {
    void validateAndAdjustPlacement({
      format: 'W3',
      autoScaleToWind: true,
      targetDurationMinutes: 48,
      startBiasDeg: 0,
      windSpeedKts: DEFAULT_WEATHER_CONFIG.windSpeedKts,
      axisDeg: DEFAULT_WEATHER_CONFIG.windDir,
      originLat: DEFAULT_VENUE.originLat,
      originLon: DEFAULT_VENUE.originLon,
      showNudgeToast: false,
      resetRaceIfAdjusted: true,
      weatherSnapshot: DEFAULT_WEATHER_CONFIG,
      designatedArea: 2,
      constrainToSf2a: true,
    });

    let cancelled = false;
    void fetchOpenMeteoConditions(
      DEFAULT_VENUE.originLat,
      DEFAULT_VENUE.originLon,
      DEFAULT_VENUE.date,
      DEFAULT_VENUE.hour,
      DEFAULT_WEATHER_CONFIG,
      DEFAULT_VENUE.minute
    ).then((summary) => {
      if (cancelled || userModifiedWeatherRef.current) return;
      const nextCourse = buildCourse({
        format: 'W3',
        axisDeg: summary.weather.windDir,
        startBiasDeg: 0,
        autoScaleToWind: true,
        targetDurationMinutes: 48,
        windSpeedKts: summary.weather.windSpeedKts,
        originLat: DEFAULT_VENUE.originLat,
        originLon: DEFAULT_VENUE.originLon,
        sanPedroAreaNumber: 2,
        constrainToSf2a: true,
      });
      const wind0 = getWindAt(SIM_START_TIME, summary.weather);
      const fresh = createInitialPlayerState(wind0, nextCourse);
      historyRef.current.clear();
      historyRef.current.set(0, fresh);
      raceTimeRef.current = SIM_START_TIME;
      playerRef.current = fresh;
      setWeather(summary.weather);
      setRaceTime(SIM_START_TIME);
      setPlayer(fresh);
      setCameraResetSignal((n) => n + 1);

      void validateAndAdjustPlacement({
        format: 'W3',
        autoScaleToWind: true,
        targetDurationMinutes: 48,
        startBiasDeg: 0,
        windSpeedKts: summary.weather.windSpeedKts,
        axisDeg: summary.weather.windDir,
        originLat: DEFAULT_VENUE.originLat,
        originLon: DEFAULT_VENUE.originLon,
        showNudgeToast: false,
        resetRaceIfAdjusted: true,
        weatherSnapshot: summary.weather,
        designatedArea: 2,
        constrainToSf2a: true,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [validateAndAdjustPlacement]);

  const handleApplySetup = useCallback(
    (params: {
      format: CourseFormat;
      autoScaleToWind: boolean;
      targetDurationMinutes: TargetRaceDuration;
      startBiasDeg: number;
      venue: VenueConfig;
      weather: WeatherConfig;
      sanPedroAreaMode: SanPedroAreaMode;
      vilamouraAreaMode: VilamouraAreaMode;
    }) => {
      userModifiedWeatherRef.current = true;
      setBeatLengthOverride(undefined);

      const nearSanPedro = isNearSanPedro(
        params.venue.originLat,
        params.venue.originLon
      );
      const nearFortaleza =
        !nearSanPedro &&
        isNearFortaleza(params.venue.originLat, params.venue.originLon);
      const nearVilamoura =
        !nearSanPedro &&
        !nearFortaleza &&
        isNearVilamoura(params.venue.originLat, params.venue.originLon);
      const designatedArea = nearSanPedro
        ? resolveSanPedroActiveArea({
            mode: params.sanPedroAreaMode,
            format: params.format,
            targetDurationMinutes: params.targetDurationMinutes,
            windSpeedKts: params.weather.windSpeedKts,
            currentSpeedKts: params.weather.currentSpeedKts,
          })
        : null;
      const targetVenue =
        nearSanPedro && designatedArea
          ? (() => {
              const c = getSanPedroAreaCenter(designatedArea);
              return { ...params.venue, originLat: c.lat, originLon: c.lon };
            })()
          : nearFortaleza
          ? {
              ...params.venue,
              originLat: FORTALEZA_IRACEMA_AREA.lat,
              originLon: FORTALEZA_IRACEMA_AREA.lon,
            }
          : nearVilamoura
          ? (() => {
              const c = getVilamouraAreaCenter(params.vilamouraAreaMode);
              return { ...params.venue, originLat: c.lat, originLon: c.lon };
            })()
          : params.venue;

      const insideSf2a =
        designatedArea === 2 &&
        (params.sanPedroAreaMode === 'area2' ||
          isPointInSanPedroSf2a(targetVenue.originLat, targetVenue.originLon));
      const sf2aFmt = resolveFormatForSanPedroSf2a(
        params.format,
        params.targetDurationMinutes,
        params.weather.windSpeedKts,
        insideSf2a || nearFortaleza,
        nearFortaleza ? 1650 : 1350
      );
      const resolvedFormat = sf2aFmt.format;
      const formatUpgradedNote = sf2aFmt.upgradedFrom
        ? `Auto-switched ${sf2aFmt.upgradedFrom} → ${resolvedFormat} (3 ${
            nearFortaleza ? 'laps to fit Iracema' : 'beats to fit SF-2A'
          })`
        : null;

      const nextCourse = buildCourse({
        format: resolvedFormat,
        axisDeg: params.weather.windDir,
        startBiasDeg: params.startBiasDeg,
        autoScaleToWind: params.autoScaleToWind,
        targetDurationMinutes: params.targetDurationMinutes,
        windSpeedKts: params.weather.windSpeedKts,
        originLat: targetVenue.originLat,
        originLon: targetVenue.originLon,
        sanPedroAreaNumber: designatedArea,
        constrainToSf2a: insideSf2a,
        constrainToIracema: nearFortaleza,
        constrainToVilamoura: nearVilamoura,
        vilamouraArea: nearVilamoura ? params.vilamouraAreaMode : null,
      });
      const wind0 = getWindAt(SIM_START_TIME, params.weather);
      const fresh = createInitialPlayerState(wind0, nextCourse);

      setSanPedroAreaMode(params.sanPedroAreaMode);
      setVilamouraAreaMode(params.vilamouraAreaMode);
      setCourseFormat(resolvedFormat);
      setAutoScaleToWind(params.autoScaleToWind);
      setTargetDurationMinutes(params.targetDurationMinutes);
      setStartBiasDeg(params.startBiasDeg);
      setVenue(targetVenue);
      setWeather(params.weather);
      setShoreMeta((prev) => ({
        ...prev,
        inSanPedroRacingArea: designatedArea !== null,
        sanPedroAreaNumber: designatedArea,
        inSf2ACircle: insideSf2a,
        inIracemaCircle: nearFortaleza,
        inVilamouraCircle: nearVilamoura,
        vilamouraArea: nearVilamoura ? params.vilamouraAreaMode : null,
        insideRacingAreaBox: true,
        shoreNudgedMeters: 0,
        shoreChecking: true,
      }));

      historyRef.current.clear();
      historyRef.current.set(0, fresh);
      raceTimeRef.current = SIM_START_TIME;
      playerRef.current = fresh;
      setRaceTime(SIM_START_TIME);
      setPlayer(fresh);
      setSelectedBoatId(null);
      setFollowedBoatId('player');
      setToggles((prev) => ({ ...prev, followMyBoat: true }));
      setIsPlaying(true);
      setCameraResetSignal((n) => n + 1);

      void validateAndAdjustPlacement({
        format: resolvedFormat,
        autoScaleToWind: params.autoScaleToWind,
        targetDurationMinutes: params.targetDurationMinutes,
        startBiasDeg: params.startBiasDeg,
        windSpeedKts: params.weather.windSpeedKts,
        axisDeg: params.weather.windDir,
        originLat: targetVenue.originLat,
        originLon: targetVenue.originLon,
        showNudgeToast: true,
        resetRaceIfAdjusted: true,
        weatherSnapshot: params.weather,
        designatedArea,
        constrainToSf2a: insideSf2a,
        constrainToIracema: nearFortaleza,
        vilamouraArea: nearVilamoura ? params.vilamouraAreaMode : null,
        constrainToVilamoura: nearVilamoura,
        formatUpgradedNote,
      });
    },
    [validateAndAdjustPlacement]
  );

  const handlePlaceCourseAtLatLon = useCallback(
    (lat: number, lon: number) => {
      const roundedLat = Math.round(lat * 100000) / 100000;
      const roundedLon = Math.round(lon * 100000) / 100000;
      const clickedArea = detectSanPedroRacingArea(roundedLat, roundedLon);
      if (clickedArea === 1) {
        setSanPedroAreaMode('area1');
      } else if (clickedArea === 2) {
        setSanPedroAreaMode('area2');
      }

      setBeatLengthOverride(undefined);
      setVenue((prev) => ({
        ...prev,
        originLat: roundedLat,
        originLon: roundedLon,
      }));
      setPlaceOnWaterMode(false);
      setToggles((prev) => ({ ...prev, followMyBoat: true }));
      setFollowedBoatId('player');
      setCameraResetSignal((n) => n + 1);

      void validateAndAdjustPlacement({
        format: courseFormat,
        autoScaleToWind,
        targetDurationMinutes,
        startBiasDeg,
        windSpeedKts: weather.windSpeedKts,
        axisDeg: weather.windDir,
        originLat: roundedLat,
        originLon: roundedLon,
        showNudgeToast: true,
        resetRaceIfAdjusted: false,
        weatherSnapshot: weather,
        designatedArea: clickedArea,
      });
    },
    [
      autoScaleToWind,
      courseFormat,
      startBiasDeg,
      targetDurationMinutes,
      validateAndAdjustPlacement,
      weather,
    ]
  );

  const handleChangeVilamouraAreaMode = useCallback(
    (nextMode: VilamouraAreaMode) => {
      setVilamouraAreaMode(nextMode);
      const center = getVilamouraAreaCenter(nextMode);
      setBeatLengthOverride(undefined);

      const nextCourse = buildCourse({
        format: courseFormat,
        axisDeg: weather.windDir,
        startBiasDeg,
        autoScaleToWind,
        targetDurationMinutes,
        windSpeedKts: weather.windSpeedKts,
        originLat: center.lat,
        originLon: center.lon,
        constrainToVilamoura: true,
        vilamouraArea: nextMode,
      });
      const wind0 = getWindAt(SIM_START_TIME, weather);
      const fresh = createInitialPlayerState(wind0, nextCourse);

      setVenue((prev) => ({
        ...prev,
        originLat: center.lat,
        originLon: center.lon,
      }));
      setShoreMeta((prev) => ({
        ...prev,
        inSanPedroRacingArea: false,
        sanPedroAreaNumber: null,
        inSf2ACircle: false,
        inIracemaCircle: false,
        inVilamouraCircle: true,
        vilamouraArea: nextMode,
        insideRacingAreaBox: true,
        shoreNudgedMeters: 0,
        shoreChecking: true,
      }));
      historyRef.current.clear();
      historyRef.current.set(0, fresh);
      raceTimeRef.current = SIM_START_TIME;
      playerRef.current = fresh;
      setRaceTime(SIM_START_TIME);
      setPlayer(fresh);
      setSelectedBoatId(null);
      setFollowedBoatId('player');
      setToggles((prev) => ({ ...prev, followMyBoat: true }));
      setIsPlaying(true);
      setCameraResetSignal((n) => n + 1);

      void validateAndAdjustPlacement({
        format: courseFormat,
        autoScaleToWind,
        targetDurationMinutes,
        startBiasDeg,
        windSpeedKts: weather.windSpeedKts,
        axisDeg: weather.windDir,
        originLat: center.lat,
        originLon: center.lon,
        showNudgeToast: true,
        resetRaceIfAdjusted: true,
        weatherSnapshot: weather,
        vilamouraArea: nextMode,
        constrainToVilamoura: true,
      });
    },
    [
      autoScaleToWind,
      courseFormat,
      startBiasDeg,
      targetDurationMinutes,
      validateAndAdjustPlacement,
      weather,
    ]
  );

  const handleChangeSanPedroAreaMode = useCallback(
    (nextMode: SanPedroAreaMode) => {
      setSanPedroAreaMode(nextMode);
      const targetArea = resolveSanPedroActiveArea({
        mode: nextMode,
        format: courseFormat,
        targetDurationMinutes,
        windSpeedKts: weather.windSpeedKts,
        currentSpeedKts: weather.currentSpeedKts,
      });
      const center = getSanPedroAreaCenter(targetArea);
      const insideSf2a = targetArea === 2;
      const sf2aFmt = resolveFormatForSanPedroSf2a(
        courseFormat,
        targetDurationMinutes,
        weather.windSpeedKts,
        insideSf2a
      );
      const resolvedFormat = sf2aFmt.format;
      const formatUpgradedNote = sf2aFmt.upgradedFrom
        ? `Auto-switched ${sf2aFmt.upgradedFrom} → ${resolvedFormat} (3 beats to fit SF-2A)`
        : null;

      setBeatLengthOverride(undefined);
      if (resolvedFormat !== courseFormat) {
        setCourseFormat(resolvedFormat);
      }

      const nextCourse = buildCourse({
        format: resolvedFormat,
        axisDeg: weather.windDir,
        startBiasDeg,
        autoScaleToWind,
        targetDurationMinutes,
        windSpeedKts: weather.windSpeedKts,
        originLat: center.lat,
        originLon: center.lon,
        sanPedroAreaNumber: targetArea,
        constrainToSf2a: insideSf2a,
      });
      const wind0 = getWindAt(SIM_START_TIME, weather);
      const fresh = createInitialPlayerState(wind0, nextCourse);

      setVenue((prev) => ({
        ...prev,
        originLat: center.lat,
        originLon: center.lon,
      }));
      setShoreMeta((prev) => ({
        ...prev,
        inSanPedroRacingArea: true,
        sanPedroAreaNumber: targetArea,
        inSf2ACircle: insideSf2a,
        insideRacingAreaBox: true,
        shoreNudgedMeters: 0,
        shoreChecking: true,
      }));
      historyRef.current.clear();
      historyRef.current.set(0, fresh);
      raceTimeRef.current = SIM_START_TIME;
      playerRef.current = fresh;
      setRaceTime(SIM_START_TIME);
      setPlayer(fresh);
      setSelectedBoatId(null);
      setFollowedBoatId('player');
      setToggles((prev) => ({ ...prev, followMyBoat: true }));
      setIsPlaying(true);
      setCameraResetSignal((n) => n + 1);

      void validateAndAdjustPlacement({
        format: resolvedFormat,
        autoScaleToWind,
        targetDurationMinutes,
        startBiasDeg,
        windSpeedKts: weather.windSpeedKts,
        axisDeg: weather.windDir,
        originLat: center.lat,
        originLon: center.lon,
        showNudgeToast: true,
        resetRaceIfAdjusted: true,
        weatherSnapshot: weather,
        designatedArea: targetArea,
        constrainToSf2a: insideSf2a,
        formatUpgradedNote,
      });
    },
    [
      autoScaleToWind,
      courseFormat,
      startBiasDeg,
      targetDurationMinutes,
      validateAndAdjustPlacement,
      weather,
    ]
  );

  const handleQuickDurationChange = useCallback(
    (nextDuration: TargetRaceDuration) => {
      if (nextDuration === targetDurationMinutes) return;
      setBeatLengthOverride(undefined);

      const nearSanPedro = isNearSanPedro(venue.originLat, venue.originLon);
      const nearFortaleza =
        !nearSanPedro && isNearFortaleza(venue.originLat, venue.originLon);
      const nearVilamoura =
        !nearSanPedro &&
        !nearFortaleza &&
        isNearVilamoura(venue.originLat, venue.originLon);
      let nextLat = venue.originLat;
      let nextLon = venue.originLon;
      let designatedArea: SanPedroActiveArea | null =
        shoreMeta.sanPedroAreaNumber;

      if (nearSanPedro) {
        const resolvedArea = resolveSanPedroActiveArea({
          mode: sanPedroAreaMode,
          format: courseFormat,
          targetDurationMinutes: nextDuration,
          windSpeedKts: weather.windSpeedKts,
          currentSpeedKts: weather.currentSpeedKts,
        });
        designatedArea = resolvedArea;
        if (
          resolvedArea === 2 ||
          resolvedArea !== shoreMeta.sanPedroAreaNumber
        ) {
          const c = getSanPedroAreaCenter(resolvedArea);
          nextLat = c.lat;
          nextLon = c.lon;
          if (nextLat !== venue.originLat || nextLon !== venue.originLon) {
            setVenue((prev) => ({
              ...prev,
              originLat: nextLat,
              originLon: nextLon,
            }));
          }
        }
      } else if (nearFortaleza) {
        nextLat = FORTALEZA_IRACEMA_AREA.lat;
        nextLon = FORTALEZA_IRACEMA_AREA.lon;
        if (nextLat !== venue.originLat || nextLon !== venue.originLon) {
          setVenue((prev) => ({
            ...prev,
            originLat: nextLat,
            originLon: nextLon,
          }));
        }
      } else if (nearVilamoura) {
        const c = getVilamouraAreaCenter(vilamouraAreaMode);
        nextLat = c.lat;
        nextLon = c.lon;
        if (nextLat !== venue.originLat || nextLon !== venue.originLon) {
          setVenue((prev) => ({
            ...prev,
            originLat: nextLat,
            originLon: nextLon,
          }));
        }
      }

      const insideSf2a =
        designatedArea === 2 &&
        (sanPedroAreaMode === 'area2' || isPointInSanPedroSf2a(nextLat, nextLon));
      const sf2aFmt = resolveFormatForSanPedroSf2a(
        courseFormat,
        nextDuration,
        weather.windSpeedKts,
        insideSf2a || nearFortaleza,
        nearFortaleza ? 1650 : 1350
      );
      const resolvedFormat = sf2aFmt.format;
      const formatUpgradedNote = sf2aFmt.upgradedFrom
        ? `Auto-switched ${sf2aFmt.upgradedFrom} → ${resolvedFormat} (to fit ${
            nearFortaleza ? 'Iracema' : 'SF-2A'
          })`
        : null;

      if (resolvedFormat !== courseFormat) {
        setCourseFormat(resolvedFormat);
      }

      const nextCourse = buildCourse({
        format: resolvedFormat,
        axisDeg: weather.windDir,
        startBiasDeg,
        autoScaleToWind: true,
        targetDurationMinutes: nextDuration,
        windSpeedKts: weather.windSpeedKts,
        originLat: nextLat,
        originLon: nextLon,
        sanPedroAreaNumber: designatedArea,
        constrainToSf2a: insideSf2a,
        constrainToIracema: nearFortaleza,
        constrainToVilamoura: nearVilamoura,
        vilamouraArea: nearVilamoura ? vilamouraAreaMode : null,
      });
      const wind0 = getWindAt(SIM_START_TIME, weather);
      const fresh = createInitialPlayerState(wind0, nextCourse);

      setAutoScaleToWind(true);
      setTargetDurationMinutes(nextDuration);
      setShoreMeta((prev) => ({
        ...prev,
        inSanPedroRacingArea: designatedArea !== null,
        sanPedroAreaNumber: designatedArea,
        inSf2ACircle: insideSf2a,
        inIracemaCircle: nearFortaleza,
        inVilamouraCircle: nearVilamoura,
        vilamouraArea: nearVilamoura ? vilamouraAreaMode : null,
        insideRacingAreaBox: true,
        shoreNudgedMeters: 0,
        shoreChecking: true,
      }));
      historyRef.current.clear();
      historyRef.current.set(0, fresh);
      raceTimeRef.current = SIM_START_TIME;
      playerRef.current = fresh;
      setRaceTime(SIM_START_TIME);
      setPlayer(fresh);
      setSelectedBoatId(null);
      setFollowedBoatId('player');
      setToggles((prev) => ({ ...prev, followMyBoat: true }));
      setIsPlaying(true);
      setCameraResetSignal((n) => n + 1);

      void validateAndAdjustPlacement({
        format: resolvedFormat,
        autoScaleToWind: true,
        targetDurationMinutes: nextDuration,
        startBiasDeg,
        windSpeedKts: weather.windSpeedKts,
        axisDeg: weather.windDir,
        originLat: nextLat,
        originLon: nextLon,
        showNudgeToast: true,
        resetRaceIfAdjusted: true,
        weatherSnapshot: weather,
        designatedArea,
        constrainToSf2a: insideSf2a,
        constrainToIracema: nearFortaleza,
        vilamouraArea: nearVilamoura ? vilamouraAreaMode : null,
        constrainToVilamoura: nearVilamoura,
        formatUpgradedNote,
      });
    },
    [
      courseFormat,
      sanPedroAreaMode,
      vilamouraAreaMode,
      shoreMeta.sanPedroAreaNumber,
      startBiasDeg,
      targetDurationMinutes,
      validateAndAdjustPlacement,
      venue.originLat,
      venue.originLon,
      weather,
    ]
  );

  const handleToggle = useCallback((key: keyof ToggleSettings) => {
    setToggles((prev) => {
      const nextVal = !prev[key];
      if (key === 'followMyBoat') {
        if (nextVal) {
          setFollowedBoatId('player');
          setCameraResetSignal((n) => n + 1);
        } else {
          setFollowedBoatId((cur) => (cur === 'player' ? null : cur));
        }
      } else if (key === 'currentPhysics') {
        // Reset recorded player snapshots when toggling current physics so scrubbing matches
        historyRef.current.clear();
        historyRef.current.set(
          bucketForTime(raceTimeRef.current),
          playerRef.current
        );
      }
      return { ...prev, [key]: nextVal };
    });
  }, []);

  const handleDisableFollow = useCallback(() => {
    setToggles((prev) =>
      prev.followMyBoat ? { ...prev, followMyBoat: false } : prev
    );
  }, []);

  const handleStopFollowing = useCallback(() => {
    setFollowedBoatId((prev) => (prev !== null ? null : prev));
  }, []);

  const handleSelectBoat = useCallback((boatId: string) => {
    setSelectedBoatId(boatId);
    setFollowedBoatId(boatId);
    setToggles((prev) => ({
      ...prev,
      followMyBoat: boatId === 'player',
    }));
  }, []);

  const handleRecenterOnMyBoat = useCallback(() => {
    setToggles((prev) => ({ ...prev, followMyBoat: true }));
    setFollowedBoatId('player');
    setCameraResetSignal((n) => n + 1);
  }, []);

  // Derive current frame ghost states, trails, rankings, top 3 ghost badges, and HUD telemetry
  const wind = getWindAt(raceTime, weather);
  const outerCurrent = getCurrentAt(raceTime, weather);
  const current = getCurrentAt(raceTime, weather, {
    sanPedroAreaNumber: course.sanPedroAreaNumber,
    originLat: venue.originLat,
    originLon: venue.originLon,
    x: player.x,
    y: player.y,
    currentGrid,
  });
  const ghosts = getGhostStatesAt(ghostFleet, raceTime, course.simEndTime);
  const ghostTrails = ghostFleet.map((track) =>
    getGhostTrailAt(track, raceTime, 16, course.simEndTime)
  );

  const scoredGhosts = ghosts
    .map((g) => ({
      boat: g,
      score: getBoatCourseScore(g, wind, course),
    }))
    .sort((a, b) => b.score - a.score);

  const playerScore = getBoatCourseScore(player, wind, course);

  const rankedBoats: RankedBoatEntry[] = [
    { boat: player as BoatState, score: playerScore, isPlayer: true },
    ...scoredGhosts.map((item) => ({
      boat: item.boat,
      score: item.score,
      isPlayer: false,
    })),
  ]
    .sort((a, b) => b.score - a.score)
    .map((item, idx) => ({
      rank: idx + 1,
      boat: item.boat,
      isPlayer: item.isPlayer,
    }));

  const playerRank =
    rankedBoats.find((entry) => entry.isPlayer)?.rank ?? rankedBoats.length;

  const topGhostBadges: TopBoatBadge[] = scoredGhosts.slice(0, 3).map((item, idx) => ({
    rank: idx + 1,
    id: item.boat.id,
    sailNumber: item.boat.sailNumber,
    speed: item.boat.speed,
    x: item.boat.x,
    y: item.boat.y,
  }));

  const leadBoat: BoatState = rankedBoats[0].boat;

  const selectedEntry = selectedBoatId
    ? rankedBoats.find((e) => e.boat.id === selectedBoatId) ?? null
    : null;

  const showRecenterPill =
    !toggles.followMyBoat ||
    (followedBoatId !== null && followedBoatId !== 'player');

  const signedTwa = getSignedTwa(wind.twd, player.hdg);
  const dtl = getDistanceToStartLine(player.x, player.y, course);

  const telemetry: HudTelemetry = {
    raceTime,
    sog: player.speed,
    bsp: player.waterSpeed ?? player.speed,
    hdg: player.hdg,
    cog: player.cog ?? player.hdg,
    twaAbs: Math.abs(signedTwa),
    tack: signedTwa >= 0 ? 'STBD' : 'PORT',
    twd: wind.twd,
    tws: wind.tws,
    windShift: wind.shift,
    dtl,
    isOcs: player.isOcs,
    inDirtyAir: player.inDirtyAir,
    roundingFeedback:
      player.roundingFeedback && raceTime < player.roundingFeedback.expiresAt
        ? player.roundingFeedback
        : null,
    rank: playerRank,
    totalBoats: ghosts.length + 1,
    leg: player.leg,
    currentSpeedKts: current.speedKts,
    currentDirDeg: current.dirDeg,
    tideHeightM: current.tideHeightM,
    tideState: current.tideState,
    currentSource: current.source,
    currentPhysicsEnabled: toggles.currentPhysics,
    currentScaleFactor: current.scaleFactor,
    currentBasinNote: current.basinNote,
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#060b14]">
      {/* Dark Geography Background (MapLibre GL JS, synced pixel-for-pixel with canvas camera) */}
      <RegattaMapLayer
        ref={mapSyncRef}
        visible={toggles.mapLayer}
        is3D={is3DMode}
        showDepth={toggles.depthLayer}
        originLat={venue.originLat}
        originLon={venue.originLon}
        onMapStatusChange={setMapStatus}
      />

      {/* Full-viewport Interactive 2D/3D Racecourse Canvas */}
      <RegattaCanvas
        ref={canvasControlRef}
        raceTime={raceTime}
        course={course}
        player={player}
        ghosts={ghosts}
        ghostTrails={ghostTrails}
        wind={wind}
        weather={weather}
        current={current}
        currentGrid={currentGrid}
        outerCurrentSpeedKts={outerCurrent.speedKts}
        toggles={toggles}
        topGhostBadges={topGhostBadges}
        leadBoat={leadBoat}
        followedBoatId={followedBoatId}
        selectedBoatId={selectedBoatId}
        originLat={venue.originLat}
        originLon={venue.originLon}
        shippingZones={activeShippingZones}
        mapSyncRef={mapSyncRef}
        mapActive={toggles.mapLayer && mapStatus !== 'error'}
        is3DMode={is3DMode}
        placeOnWaterMode={placeOnWaterMode}
        cameraResetSignal={cameraResetSignal}
        onDisableFollow={handleDisableFollow}
        onStopFollowing={handleStopFollowing}
        onSelectBoat={handleSelectBoat}
        onPlaceCourseAtLatLon={handlePlaceCourseAtLatLon}
        onCameraViewChange={setCameraView}
      />

      {/* Place Course on Water Active Banner */}
      {placeOnWaterMode && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 z-30">
          <div className="pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-full bg-amber-400/95 text-slate-950 font-semibold text-xs shadow-2xl border border-amber-200">
            <MapPin className="w-4 h-4 shrink-0" />
            <span>Click anywhere on the map to place the racecourse on water</span>
            <button
              type="button"
              onClick={() => setPlaceOnWaterMode(false)}
              className="p-0.5 rounded-full hover:bg-amber-500/40 cursor-pointer"
              aria-label="Cancel place course on water"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Shore Clearance Nudge Warning Toast */}
      {shoreToast && !placeOnWaterMode && (
        <div
          role="status"
          className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 z-30"
        >
          <div className="pointer-events-auto flex items-center gap-2.5 px-4 py-2 rounded-xl bg-amber-950/95 text-amber-100 font-medium text-xs shadow-2xl border border-amber-500/60 backdrop-blur-md">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{shoreToast}</span>
            <button
              type="button"
              onClick={() => setShoreToast(null)}
              className="p-0.5 rounded-lg hover:bg-amber-800/60 text-amber-300 cursor-pointer"
              aria-label="Dismiss shoreline buffer notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Top-Left Toggles, Course & Weather Trigger, & Collapsible Fleet Leaderboard */}
      <div className="pointer-events-none absolute top-4 left-4 z-20 flex flex-col items-start gap-2.5">
        <TopLeftToggles
          toggles={toggles}
          targetDurationMinutes={targetDurationMinutes}
          onChangeDuration={handleQuickDurationChange}
          onToggle={handleToggle}
          onOpenCourseWeather={() => setIsSetupOpen(true)}
        />
        <LeaderboardDrawer
          entries={rankedBoats}
          playerRank={playerRank}
          selectedBoatId={selectedBoatId}
          followedBoatId={followedBoatId}
          compactHeight={selectedEntry !== null}
          onSelectBoat={handleSelectBoat}
        />
      </div>

      {/* Top-Right Vakaros-Style Tactical HUD */}
      <div className="pointer-events-none absolute top-4 right-4 z-20">
        <VakarosHud
          telemetry={telemetry}
          course={course}
          showCurrentCard={toggles.currentArrows}
          isSanPedroVenue={isNearSanPedro(venue.originLat, venue.originLon)}
          sanPedroAreaMode={sanPedroAreaMode}
          onChangeSanPedroAreaMode={handleChangeSanPedroAreaMode}
          isVilamouraVenue={isNearVilamoura(venue.originLat, venue.originLon)}
          vilamouraAreaMode={vilamouraAreaMode}
          onChangeVilamouraAreaMode={handleChangeVilamouraAreaMode}
          onRetryStart={handleRetryStart}
          onDropBesideLeader={handleDropBesideLeader}
        />
      </div>

      {/* Bottom-Left Selected Boat Inspector Card */}
      {selectedEntry && (
        <div className="pointer-events-none absolute bottom-[84px] left-4 z-20">
          <SelectedBoatCard
            boat={selectedEntry.boat}
            rank={selectedEntry.rank}
            isPlayer={selectedEntry.isPlayer}
            wind={wind}
            onClose={() => setSelectedBoatId(null)}
          />
        </div>
      )}

      {/* Bottom-Center Re-center on My Boat Pill */}
      {showRecenterPill && (
        <div className="pointer-events-none absolute bottom-[84px] left-1/2 -translate-x-1/2 z-20">
          <button
            type="button"
            onClick={handleRecenterOnMyBoat}
            className="pointer-events-auto flex items-center gap-2 px-4 py-2 rounded-full bg-sky-500/90 hover:bg-sky-400 text-slate-950 font-semibold text-xs shadow-xl border border-sky-300/60 backdrop-blur-md transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 cursor-pointer whitespace-nowrap"
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>Re-center on My Boat</span>
          </button>
        </div>
      )}

      {/* Zoom, Fit Coast, Compass & 3D/2D Controls (positioned cleanly left of the Vakaros HUD) */}
      <div className="pointer-events-none absolute bottom-[84px] right-4 md:right-[340px] z-20 flex flex-col items-end gap-1.5">
        {toggles.mapLayer && mapStatus === 'error' && (
          <div className="px-2.5 py-1 rounded-lg bg-amber-950/85 border border-amber-500/50 text-[10px] font-mono text-amber-200 backdrop-blur-md">
            Map tiles unavailable offline
          </div>
        )}
        <div className="pointer-events-auto flex items-center gap-1.5">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-900/85 border border-slate-700/70 backdrop-blur-md shadow-xl">
            <button
              type="button"
              onClick={() => canvasControlRef.current?.zoomOut()}
              title="Zoom out"
              aria-label="Zoom out"
              className="p-1.5 rounded-lg text-slate-300 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => canvasControlRef.current?.zoomIn()}
              title="Zoom in"
              aria-label="Zoom in"
              className="p-1.5 rounded-lg text-slate-300 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-slate-700/80" />
            <button
              type="button"
              onClick={() => canvasControlRef.current?.fitCoast()}
              title="Zoom out to view full coastline & bay"
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-sky-300 hover:text-sky-200 hover:bg-sky-500/15 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Fit Coast</span>
            </button>
          </div>

          {/* Orientation / Compass Button */}
          <button
            type="button"
            onClick={() => {
              const b = ((Math.round(cameraView.bearing) % 360) + 360) % 360;
              const isNorth = b <= 4 || b >= 356;
              if (isNorth && is3DMode) {
                canvasControlRef.current?.alignUpwind();
              } else if (!is3DMode && isNorth) {
                setIs3DMode(true);
                canvasControlRef.current?.set3DMode(true);
                canvasControlRef.current?.alignUpwind();
              } else {
                canvasControlRef.current?.resetNorth();
              }
            }}
            title={
              Math.abs(((cameraView.bearing + 180) % 360) - 180) < 5
                ? 'Click to align camera looking upwind along course axis'
                : 'Click to reset North-up (0°)'
            }
            aria-label="Compass orientation"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/85 border border-slate-700/70 backdrop-blur-md shadow-xl text-slate-200 hover:text-cyan-200 hover:border-cyan-500/50 transition-colors cursor-pointer"
          >
            <Compass
              className="w-3.5 h-3.5 text-cyan-400 transition-transform duration-150"
              style={{ transform: `rotate(${-cameraView.bearing}deg)` }}
            />
            <span className="text-[11px] font-mono font-semibold tabular-nums">
              {(((Math.round(cameraView.bearing) % 360) + 360) % 360) === 0
                ? 'N'
                : `${(((Math.round(cameraView.bearing) % 360) + 360) % 360)}°`}
              {is3DMode ? ` · ${Math.round(cameraView.pitch)}°` : ''}
            </span>
          </button>

          {/* Circular 3D / 2D Toggle Button */}
          <button
            type="button"
            onClick={() => {
              const next = !is3DMode;
              setIs3DMode(next);
              canvasControlRef.current?.set3DMode(next);
            }}
            aria-pressed={is3DMode}
            title={
              is3DMode
                ? 'Return to 2D North-up overhead view (Shift+Drag or Right-Drag to orbit in 3D)'
                : 'Switch to interactive 3D Viewer Mode'
            }
            className={`w-9 h-9 rounded-full flex items-center justify-center font-mono text-xs font-bold backdrop-blur-md shadow-xl transition-all duration-150 cursor-pointer border ${
              is3DMode
                ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/80 ring-2 ring-cyan-400/70 shadow-[0_0_16px_rgba(34,211,238,0.35)]'
                : 'bg-slate-900/85 text-slate-200 border-slate-700/70 hover:text-cyan-200 hover:border-cyan-500/50'
            }`}
          >
            {is3DMode ? '2D' : '3D'}
          </button>
        </div>
      </div>

      {/* Bottom Playback Bar */}
      <div className="pointer-events-none absolute bottom-4 inset-x-4 z-20 flex justify-center">
        <PlaybackBar
          raceTime={raceTime}
          simEndTime={course.simEndTime}
          isPlaying={isPlaying}
          speedMultiplier={speedMultiplier}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onSeekRelative={handleSeekRelative}
          onSeekAbsolute={seekToTime}
          onChangeSpeed={setSpeedMultiplier}
        />
      </div>

      {/* Course, Weather & Venue Setup Modal */}
      <CourseWeatherDrawer
        isOpen={isSetupOpen}
        onClose={() => setIsSetupOpen(false)}
        activeFormat={courseFormat}
        autoScaleToWind={autoScaleToWind}
        targetDurationMinutes={targetDurationMinutes}
        startBiasDeg={startBiasDeg}
        venue={venue}
        weather={weather}
        sanPedroAreaMode={sanPedroAreaMode}
        vilamouraAreaMode={vilamouraAreaMode}
        onApplySetup={handleApplySetup}
        onEnterPlaceOnWater={() => setPlaceOnWaterMode(true)}
      />
    </main>
  );
}
