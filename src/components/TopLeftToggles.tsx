import React from 'react';
import {
  Crosshair,
  Wind,
  AlertTriangle,
  Compass,
  Crown,
  Map as MapIcon,
  Sliders,
} from 'lucide-react';
import { ToggleSettings } from '../types/regatta';

interface TopLeftTogglesProps {
  toggles: ToggleSettings;
  onToggle: (key: keyof ToggleSettings) => void;
  onOpenCourseWeather: () => void;
}

export const TopLeftToggles: React.FC<TopLeftTogglesProps> = ({
  toggles,
  onToggle,
  onOpenCourseWeather,
}) => {
  const items: {
    key: keyof ToggleSettings;
    label: string;
    icon: React.ReactNode;
    accent?: 'sky' | 'amber';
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
      key: 'mapLayer',
      label: 'Map Layer',
      icon: <MapIcon className="w-3.5 h-3.5" />,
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
