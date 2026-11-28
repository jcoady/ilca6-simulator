import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlaybackBar } from './components/PlaybackBar';
import { RegattaCanvas } from './components/RegattaCanvas';
import { TopLeftToggles } from './components/TopLeftToggles';
import { VakarosHud } from './components/VakarosHud';
import {
  COURSE,
  getBoatCourseScore,
  getDistanceToStartLine,
} from './sim/course';
import {
  generateGhostFleet,
  getGhostStatesAt,
  getGhostTrailAt,
  SIM_END_TIME,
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
import { getWindAt } from './sim/wind';
import {
  BoatState,
  HudTelemetry,
  PlayerBoatState,
  ToggleSettings,
  TopBoatBadge,
} from './types/regatta';

const HISTORY_STEP = 0.5;

export default function App() {
  // Pre-generate 25-boat ILCA 6 ghost fleet once
  const ghostFleet = useMemo(() => generateGhostFleet(COURSE), []);

  const [raceTime, setRaceTime] = useState<number>(SIM_START_TIME);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2 | 5>(1);
  const [cameraResetSignal, setCameraResetSignal] = useState<number>(0);

  const [toggles, setToggles] = useState<ToggleSettings>({
    followMyBoat: true,
    windVectors: true,
    dirtyAirCones: true,
    laylinesAndLadder: true,
  });

  const [player, setPlayer] = useState<PlayerBoatState>(() =>
    createInitialPlayerState(getWindAt(SIM_START_TIME))
  );

  // Refs for smooth 60fps animation loop & keyboard state
  const raceTimeRef = useRef<number>(SIM_START_TIME);
  const playerRef = useRef<PlayerBoatState>(player);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const speedRef = useRef<1 | 2 | 5>(speedMultiplier);

  const keysRef = useRef<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const tackTriggerRef = useRef<boolean>(false);

  // Recorded player timeline snapshots keyed by 0.5s bucket index
  const historyRef = useRef<Map<number, PlayerBoatState>>(new Map());

  // Seed initial snapshot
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

  // Keyboard controls: ArrowLeft/ArrowRight or A/D to steer, Space to tack/gybe
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, []);

  // Main requestAnimationFrame simulation loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const realDt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      if (isPlayingRef.current && raceTimeRef.current < SIM_END_TIME) {
        const simDelta = realDt * speedRef.current;
        const targetTime = Math.min(SIM_END_TIME, raceTimeRef.current + simDelta);

        // Substep physics cleanly (max 0.05s per substep for accurate turns)
        const subSteps = Math.max(1, Math.ceil(simDelta / 0.05));
        const subDt = (targetTime - raceTimeRef.current) / subSteps;

        let curT = raceTimeRef.current;
        let curPlayer = playerRef.current;

        for (let s = 0; s < subSteps; s++) {
          const midT = curT + subDt * 0.5;
          const wind = getWindAt(midT);
          const ghostsAtMid = getGhostStatesAt(ghostFleet, midT);
          const ghostCones: DirtyAirCone[] = ghostsAtMid.map((g) =>
            computeDirtyAirCone(g, wind)
          );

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
            COURSE
          );
          curT += subDt;
          recordSnapshot(curT, curPlayer);
        }

        // Prune any future branched history if user steered after scrubbing back
        if (keysRef.current.left || keysRef.current.right) {
          truncateHistoryAfter(curT);
        }

        raceTimeRef.current = curT;
        playerRef.current = curPlayer;

        setRaceTime(curT);
        setPlayer(curPlayer);

        if (curT >= SIM_END_TIME) {
          setIsPlaying(false);
        }
      } else if (tackTriggerRef.current) {
        // Allow queueing/triggering tack alignment feedback even when paused? Clear stale trigger
        tackTriggerRef.current = false;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [ghostFleet, recordSnapshot, truncateHistoryAfter]);

  // Seeking & Playback Handlers
  const seekToTime = useCallback(
    (rawTarget: number) => {
      const targetT = clamp(rawTarget, SIM_START_TIME, SIM_END_TIME);
      const currentT = raceTimeRef.current;

      if (targetT <= currentT) {
        // Seek backward: restore nearest recorded snapshot
        const targetBucket = bucketForTime(targetT);
        let restored: PlayerBoatState | undefined = historyRef.current.get(targetBucket);

        if (!restored) {
          // Find closest snapshot <= targetBucket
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
          const fresh = createInitialPlayerState(getWindAt(targetT));
          playerRef.current = fresh;
          setPlayer(fresh);
        }
        truncateHistoryAfter(targetT);
      } else {
        // Seek forward: check if snapshot exists, otherwise simulate forward cleanly
        const targetBucket = bucketForTime(targetT);
        const existing = historyRef.current.get(targetBucket);
        if (existing) {
          playerRef.current = existing;
          setPlayer(existing);
        } else {
          let curT = currentT;
          let curPlayer = playerRef.current;
          const stepDt = 0.25;
          while (curT < targetT - 1e-6) {
            const dt = Math.min(stepDt, targetT - curT);
            const wind = getWindAt(curT + dt * 0.5);
            const ghosts = getGhostStatesAt(ghostFleet, curT + dt * 0.5);
            const cones = ghosts.map((g) => computeDirtyAirCone(g, wind));
            curPlayer = stepPlayerBoat(
              curPlayer,
              { steerLeft: false, steerRight: false, triggerTackGybe: false },
              wind,
              cones,
              curT + dt,
              dt,
              COURSE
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
    [ghostFleet, recordSnapshot, truncateHistoryAfter]
  );

  const handleSeekRelative = useCallback(
    (delta: number) => {
      seekToTime(raceTimeRef.current + delta);
    },
    [seekToTime]
  );

  const handleRetryStart = useCallback(() => {
    const wind0 = getWindAt(SIM_START_TIME);
    const fresh = createInitialPlayerState(wind0);
    historyRef.current.clear();
    historyRef.current.set(0, fresh);
    raceTimeRef.current = SIM_START_TIME;
    playerRef.current = fresh;
    setRaceTime(SIM_START_TIME);
    setPlayer(fresh);
    setIsPlaying(true);
    setToggles((prev) => ({ ...prev, followMyBoat: true }));
    setCameraResetSignal((n) => n + 1);
  }, []);

  const handleDropBesideLeader = useCallback(() => {
    const curT = raceTimeRef.current;
    const wind = getWindAt(curT);
    const ghosts = getGhostStatesAt(ghostFleet, curT);
    // Find #1 ghost boat
    let leader = ghosts[0];
    let bestScore = -Infinity;
    for (const g of ghosts) {
      const score = getBoatCourseScore(g, wind, COURSE);
      if (score > bestScore) {
        bestScore = score;
        leader = g;
      }
    }

    const dropped = createDropBesideLeaderState(leader, wind, curT);
    truncateHistoryAfter(curT);
    historyRef.current.set(bucketForTime(curT), dropped);
    playerRef.current = dropped;
    setPlayer(dropped);
    setToggles((prev) => ({ ...prev, followMyBoat: true }));
    setCameraResetSignal((n) => n + 1);
  }, [ghostFleet, truncateHistoryAfter]);

  const handleToggle = useCallback((key: keyof ToggleSettings) => {
    setToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleDisableFollow = useCallback(() => {
    setToggles((prev) =>
      prev.followMyBoat ? { ...prev, followMyBoat: false } : prev
    );
  }, []);

  // Derive current frame ghost states, trails, rankings, top 3 ghost badges, and HUD telemetry
  const wind = getWindAt(raceTime);
  const ghosts = getGhostStatesAt(ghostFleet, raceTime);
  const ghostTrails = ghostFleet.map((track) =>
    getGhostTrailAt(track, raceTime, 16)
  );

  // Rank all 25 ghost boats + player
  const scoredGhosts = ghosts
    .map((g) => ({
      boat: g,
      score: getBoatCourseScore(g, wind, COURSE),
    }))
    .sort((a, b) => b.score - a.score);

  const playerScore = getBoatCourseScore(player, wind, COURSE);
  let playerRank = 1;
  for (const item of scoredGhosts) {
    if (item.score > playerScore) {
      playerRank += 1;
    }
  }

  const topGhostBadges: TopBoatBadge[] = scoredGhosts.slice(0, 3).map((item, idx) => ({
    rank: idx + 1,
    id: item.boat.id,
    sailNumber: item.boat.sailNumber,
    speed: item.boat.speed,
    x: item.boat.x,
    y: item.boat.y,
  }));

  // Overall #1 lead boat (for the dynamic 200m perpendicular wind-axis ladder line)
  const leadBoat: BoatState =
    playerScore > scoredGhosts[0].score ? player : scoredGhosts[0].boat;

  const signedTwa = getSignedTwa(wind.twd, player.hdg);
  const dtl = getDistanceToStartLine(player.x, player.y, COURSE);

  const telemetry: HudTelemetry = {
    raceTime,
    sog: player.speed,
    hdg: player.hdg,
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
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#060b14]">
      {/* Full-viewport Interactive 2D Racecourse Canvas */}
      <RegattaCanvas
        raceTime={raceTime}
        player={player}
        ghosts={ghosts}
        ghostTrails={ghostTrails}
        wind={wind}
        toggles={toggles}
        topGhostBadges={topGhostBadges}
        leadBoat={leadBoat}
        cameraResetSignal={cameraResetSignal}
        onDisableFollow={handleDisableFollow}
      />

      {/* Top-Left Toggles & Keyboard Hint */}
      <div className="pointer-events-none absolute top-4 left-4 z-20">
        <TopLeftToggles toggles={toggles} onToggle={handleToggle} />
      </div>

      {/* Top-Right Vakaros-Style Tactical HUD */}
      <div className="pointer-events-none absolute top-4 right-4 z-20">
        <VakarosHud
          telemetry={telemetry}
          onRetryStart={handleRetryStart}
          onDropBesideLeader={handleDropBesideLeader}
        />
      </div>

      {/* Bottom Playback Bar */}
      <div className="pointer-events-none absolute bottom-4 inset-x-4 z-20 flex justify-center">
        <PlaybackBar
          raceTime={raceTime}
          isPlaying={isPlaying}
          speedMultiplier={speedMultiplier}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onSeekRelative={handleSeekRelative}
          onSeekAbsolute={seekToTime}
          onChangeSpeed={setSpeedMultiplier}
        />
      </div>
    </main>
  );
}
