import React from 'react';
import { Play, Pause, RotateCcw, FastForward } from 'lucide-react';
import { SIM_END_TIME, SIM_START_TIME } from '../sim/fleet';
import { formatRaceClock } from './VakarosHud';

interface PlaybackBarProps {
  raceTime: number;
  isPlaying: boolean;
  speedMultiplier: 1 | 2 | 5;
  onTogglePlay: () => void;
  onSeekRelative: (deltaSec: number) => void;
  onSeekAbsolute: (targetSec: number) => void;
  onChangeSpeed: (speed: 1 | 2 | 5) => void;
}

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  raceTime,
  isPlaying,
  speedMultiplier,
  onTogglePlay,
  onSeekRelative,
  onSeekAbsolute,
  onChangeSpeed,
}) => {
  const speeds: (1 | 2 | 5)[] = [1, 2, 5];
  const progressPct =
    ((raceTime - SIM_START_TIME) / (SIM_END_TIME - SIM_START_TIME)) * 100;
  const gunPct = ((0 - SIM_START_TIME) / (SIM_END_TIME - SIM_START_TIME)) * 100;

  return (
    <div className="pointer-events-auto w-full max-w-[760px] mx-auto rounded-xl bg-[#0a111e]/95 backdrop-blur-md border border-slate-700/70 shadow-2xl px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-3">
      {/* Transport Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
          className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-400 text-slate-950 hover:bg-sky-300 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 cursor-pointer whitespace-nowrap"
        >
          {isPlaying ? (
            <>
              <Pause className="w-3.5 h-3.5 fill-current" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSeekRelative(-10)}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/70 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3 h-3 text-slate-400" />
          <span>-10s</span>
        </button>

        <button
          type="button"
          onClick={() => onSeekRelative(10)}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/70 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer whitespace-nowrap"
        >
          <span>+10s</span>
          <FastForward className="w-3 h-3 text-slate-400" />
        </button>
      </div>

      {/* Timeline Scrubber */}
      <div className="flex-1 min-w-[200px] flex items-center gap-2.5">
        <span className="font-mono tabular-nums text-[11px] text-slate-400 w-12 text-right shrink-0">
          {formatRaceClock(raceTime)}
        </span>

        <div className="relative flex-1 flex items-center">
          {/* Start Gun Marker (00:00) */}
          <div
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-0.5 h-3.5 bg-amber-400/75 z-0"
            style={{ left: `${gunPct}%` }}
            title="Start Gun (00:00)"
          />
          <input
            type="range"
            min={SIM_START_TIME}
            max={SIM_END_TIME}
            step={0.25}
            value={raceTime}
            onChange={(e) => onSeekAbsolute(parseFloat(e.target.value))}
            aria-label="Race timeline scrubber"
            className="regatta-scrubber relative z-10 w-full"
            style={{
              background: `linear-gradient(to right, rgba(56, 189, 248, 0.5) ${progressPct}%, transparent ${progressPct}%)`,
              borderRadius: '9999px',
            }}
          />
        </div>

        <span className="font-mono tabular-nums text-[11px] text-slate-500 w-12 shrink-0">
          +13:00
        </span>
      </div>

      {/* Speed Selector (1x / 2x / 5x) */}
      <div
        role="group"
        aria-label="Simulation playback speed"
        className="flex items-center gap-1 p-1 rounded-lg bg-slate-900/90 border border-slate-800 shrink-0"
      >
        {speeds.map((s) => {
          const active = speedMultiplier === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => onChangeSpeed(s)}
              className={`px-2.5 py-1 rounded-md font-mono text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-sky-500/25 text-sky-300 border border-sky-400/40'
                  : 'text-slate-400 border border-transparent hover:text-slate-200'
              }`}
            >
              {s}x
            </button>
          );
        })}
      </div>
    </div>
  );
};
