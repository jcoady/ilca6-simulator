import React from 'react';
import {
  Activity,
  Crosshair,
  Wind,
  Waves,
  AlertTriangle,
  Compass,
  Crown,
  Map as MapIcon,
  Layers,
  Ship,
  SquareDashed,
  Clock,
  Sliders,
} from 'lucide-react';
import { TargetRaceDuration, ToggleSettings } from '../types/regatta';

interface TopLeftTogglesProps {
  toggles: ToggleSettings;
  targetDurationMinutes: TargetRaceDuration;
  onToggle: (key: keyof ToggleSettings) => void;
  onChangeDuration: (duration: TargetRaceDuration) => void;
  onOpenCourseWeather: () => void;
}

export const TopLeftToggles: React.FC<TopLeftTogglesProps> = ({
  toggles,
  targetDurationMinutes,
  onToggle,
  onChangeDuration,
  onOpenCourseWeather,
}) => {
  const items: {
    key: keyof ToggleSettings;
    label: string;
    icon: React.ReactNode;
    accent?: 'sky' | 'amber' | 'indigo' | 'red' | 'teal' | 'emerald';
  }[] = [
    {
      key: 'followMyBoat',
      label: 'Follow My Boat',
      icon: <Crosshair className="w-3.5 h-3.5" />,
    },
    {
      key: 'windVectors',
      label: 'Wind Vectors',
      icon: <Wind className="w-3.5 h-3.5" />,
    },
    {
      key: 'currentArrows',
      label: 'Current Arrows',
      icon: <Waves className="w-3.5 h-3.5" />,
      accent: 'teal',
    },
    {
      key: 'currentPhysics',
      label: toggles.currentPhysics
        ? 'Current Physics: ON'
        : 'Current Physics: OFF',
      icon: <Activity className="w-3.5 h-3.5" />,
      accent: 'emerald',
    },
    {
      key: 'dirtyAirCones',
      label: 'Dirty Air Cones',
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
    },
    {
      key: 'laylinesAndLadder',
      label: 'Laylines & Ladder',
      icon: <Compass className="w-3.5 h-3.5" />,
    },
    {
      key: 'leaderLine',
      label: 'Leader Line',
      icon: <Crown className="w-3.5 h-3.5" />,
      accent: 'amber',
    },
    {
      key: 'shippingLanes',
      label: 'Shipping Channel',
      icon: <Ship className="w-3.5 h-3.5" />,
      accent: 'indigo',
    },
    {
      key: 'racingArea',
      label: 'Racing Area',
      icon: <SquareDashed className="w-3.5 h-3.5" />,
      accent: 'red',
    },
    {
      key: 'mapLayer',
      label: 'Map Layer',
      icon: <MapIcon className="w-3.5 h-3.5" />,
    },
    {
      key: 'depthLayer',
      label: 'Depth',
      icon: <Layers className="w-3.5 h-3.5" />,
      accent: 'teal',
    },
  ];

  return (
    <div className="pointer-events-auto flex flex-col gap-2 max-w-[calc(100vw-24rem)]">
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-lg bg-[#0b1220]/90 backdrop-blur-md border border-slate-700/60 shadow-lg">
        {items.map((item) => {
          const active = toggles[item.key];
          const activeStyle =
            item.accent === 'amber'
              ? 'bg-amber-400/20 text-amber-300 border border-amber-400/55'
              : item.accent === 'indigo'
              ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-400/55'
              : item.accent === 'red'
              ? 'bg-rose-500/20 text-rose-300 border border-rose-400/55'
              : item.accent === 'teal'
              ? 'bg-teal-400/20 text-teal-300 border border-teal-400/55'
              : item.accent === 'emerald'
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/55'
              : 'bg-sky-500/20 text-sky-300 border border-sky-400/50';
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onToggle(item.key)}
              aria-pressed={active}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer ${
                active
                  ? activeStyle
                  : 'bg-slate-900/60 text-slate-400 border border-transparent hover:text-slate-200 hover:bg-slate-800/70'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}

        <div className="w-px h-5 bg-slate-700/70 mx-0.5 hidden sm:block" />

        {/* Quick Race Duration Toggle (Short < 20m vs Full 45–50m) */}
        <div
          role="group"
          aria-label="Target race duration"
          className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-900/80 border border-slate-700/70 shrink-0"
        >
          <Clock className="w-3.5 h-3.5 text-sky-400 mx-1.5 shrink-0" />
          <button
            type="button"
            onClick={() => onChangeDuration(15)}
            aria-pressed={targetDurationMinutes === 15}
            className={`px-2 py-1 rounded text-[11px] font-mono font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              targetDurationMinutes === 15
                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                : 'text-slate-400 border border-transparent hover:text-slate-200'
            }`}
          >
            Short &lt; 20m
          </button>
          <button
            type="button"
            onClick={() => onChangeDuration(35)}
            aria-pressed={targetDurationMinutes === 35}
            title="2026 Youth Worlds target duration (35 min)"
            className={`px-2 py-1 rounded text-[11px] font-mono font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              targetDurationMinutes === 35
                ? 'bg-pink-500/25 text-pink-200 border border-pink-400/50'
                : 'text-slate-400 border border-transparent hover:text-slate-200'
            }`}
          >
            35m Youth
          </button>
          <button
            type="button"
            onClick={() => onChangeDuration(48)}
            aria-pressed={targetDurationMinutes === 48}
            className={`px-2 py-1 rounded text-[11px] font-mono font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              targetDurationMinutes === 48
                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                : 'text-slate-400 border border-transparent hover:text-slate-200'
            }`}
          >
            Full 45–50m
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenCourseWeather}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 bg-emerald-500/15 text-emerald-300 border border-emerald-400/45 hover:bg-emerald-500/25 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Course & Weather</span>
        </button>
      </div>

      <div className="px-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400/90 font-medium tracking-wide">
        <span>A / D or ← / → Steer</span>
        <span aria-hidden="true">·</span>
        <span>Space Tack / Gybe</span>
        <span aria-hidden="true">·</span>
        <span>Scroll Zoom</span>
        <span aria-hidden="true">·</span>
        <span>Drag Pan</span>
      </div>
    </div>
  );
};
