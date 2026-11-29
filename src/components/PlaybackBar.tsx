import React from 'react';
import { Play, Pause, RotateCcw, FastForward, Flag } from 'lucide-react';
import { SIM_START_TIME } from '../sim/fleet';
import { PlaybackSpeed } from '../types/regatta';
import { formatRaceClock } from './VakarosHud';

interface PlaybackBarProps {
  raceTime: number;
  simEndTime: number;
  isPlaying: boolean;
  speedMultiplier: PlaybackSpeed;
  onTogglePlay: () => void;
  onSeekRelative: (deltaSec: number) => void;
  onSeekAbsolute: (targetSec: number) => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
}

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  raceTime,
  simEndTime,
  isPlaying,
  speedMultiplier,
  onTogglePlay,
  onSeekRelative,
  onSeekAbsolute,
  onChangeSpeed,
}) => {
  const speeds: PlaybackSpeed[] = [1, 2, 5, 10];
  const progressPct =
    ((raceTime - SIM_START_TIME) / (simEndTime - SIM_START_TIME)) * 100;
  const gunPct = ((0 - SIM_START_TIME) / (simEndTime - SIM_START_TIME)) * 100;

  return (
    <div className="pointer-events-auto w-full max-w-[880px] mx-auto rounded-xl bg-[#0a111e]/95 backdrop-blur-md border border-slate-700/70 shadow-2xl px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-3">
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
          onClick={() => onSeekAbsolute(0)}
          title="Jump to Start Gun (00:00)"
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/45 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer whitespace-nowrap"
        >
          <Flag className="w-3 h-3 text-amber-400 fill-amber-400/70" />
          <span>GO (0:00)</span>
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
        <span className="font-mono tabular-nums text-[11px] text-slate-400 w-14 text-right shrink-0">
          {formatRaceClock(raceTime)}
        </span>

        <div className="relative flex-1 flex items-center">
          {/* Start Gun Yellow Flag Marker (00:00) */}
          <button
            type="button"
            onClick={() => onSeekAbsolute(0)}
            title="Jump to Start (00:00)"
            aria-label="Jump to Start 00:00"
            className="absolute -top-3.5 -translate-x-1/2 z-20 flex flex-col items-center group cursor-pointer focus-visible:outline-none"
            style={{ left: `${gunPct}%` }}
          >
            <Flag className="w-3 h-3 text-amber-400 fill-amber-400 drop-shadow-[0_0_4px_rgba(250,204,21,0.7)] group-hover:scale-125 transition-transform" />
            <span className="w-0.5 h-3.5 bg-amber-400/85 group-hover:bg-amber-300" />
          </button>

          <input
            type="range"
            min={SIM_START_TIME}
            max={simEndTime}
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

        <span className="font-mono tabular-nums text-[11px] text-slate-500 w-14 shrink-0">
          {formatRaceClock(simEndTime)}
        </span>
      </div>

      {/* Speed Selector (1x / 2x / 5x / 10x) */}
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
