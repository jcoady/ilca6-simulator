import React from 'react';
import { X, Compass } from 'lucide-react';
import { BoatState, WindState } from '../types/regatta';
import { clamp, degToRad, getSignedTwa } from '../sim/math';

interface SelectedBoatCardProps {
  boat: BoatState;
  rank: number;
  isPlayer: boolean;
  wind: WindState;
  onClose: () => void;
}

function computeSimulatedHeel(boat: BoatState, wind: WindState): {
  deg: number;
  side: 'PORT' | 'STBD';
} {
  const signedTwa = getSignedTwa(wind.twd, boat.hdg);
  const absTwa = Math.abs(signedTwa);
  // Upwind & reaching generate stronger lateral heeling moment than running dead downwind
  const angleFactor = Math.sin(degToRad(clamp(absTwa * 1.25, 0, 180)));
  const windFactor = clamp(wind.tws / 12, 0.4, 1.4);
  const speedFactor = clamp(boat.speed / 5.0, 0.15, 1.15);
  const deg = Math.round(clamp(1.5 + 16.5 * angleFactor * windFactor * speedFactor, 0, 24));
  // Wind from Starboard (signedTwa >= 0) heels boat to Port
  const side = signedTwa >= 0 ? 'PORT' : 'STBD';
  return { deg, side };
}

export const SelectedBoatCard: React.FC<SelectedBoatCardProps> = ({
  boat,
  rank,
  isPlayer,
  wind,
  onClose,
}) => {
  const signedTwa = getSignedTwa(wind.twd, boat.hdg);
  const absTwa = Math.round(Math.abs(signedTwa));
  const tack = signedTwa >= 0 ? 'STBD' : 'PORT';
  const heel = computeSimulatedHeel(boat, wind);

  return (
    <section
      aria-label="Selected Boat Inspector"
      className="pointer-events-auto w-[272px] rounded-xl bg-[#0a111e]/95 backdrop-blur-md border border-slate-700/75 shadow-2xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-2 bg-[#060b14]/85 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Compass
            className={`w-3.5 h-3.5 shrink-0 ${
              isPlayer ? 'text-cyan-400' : 'text-amber-400'
            }`}
          />
          <span
            className={`font-mono text-xs font-bold truncate ${
              isPlayer ? 'text-cyan-300' : 'text-slate-100'
            }`}
          >
            {boat.sailNumber}
          </span>
          <span className="font-mono text-[11px] font-semibold text-slate-400">
            #{rank}
          </span>
          {boat.isOcs && (
            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/60 font-mono text-[9px] font-bold text-rose-300 leading-none">
              OCS
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close boat inspector"
          className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Telemetry 2x2 Grid */}
      <div className="grid grid-cols-2 divide-x divide-y divide-slate-800/80">
        <div className="px-3 py-2">
          <div className="text-[10px] font-medium text-slate-400">Speed</div>
          <div className="font-mono tabular-nums text-base font-bold text-slate-100">
            {boat.speed.toFixed(1)}{' '}
            <span className="text-[11px] font-normal text-slate-400">kts</span>
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="text-[10px] font-medium text-slate-400">HDG</div>
          <div className="font-mono tabular-nums text-base font-bold text-slate-100">
            {String(Math.round(boat.hdg)).padStart(3, '0')}°
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="text-[10px] font-medium text-slate-400">TWA</div>
          <div className="font-mono tabular-nums text-sm font-bold text-slate-100 flex items-baseline gap-1.5">
            <span>{absTwa}°</span>
            <span
              className={`text-[10px] font-bold ${
                tack === 'STBD' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {tack}
            </span>
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="text-[10px] font-medium text-slate-400">Heel</div>
          <div className="font-mono tabular-nums text-sm font-bold text-sky-300 flex items-baseline gap-1.5">
            <span>{heel.deg}°</span>
            <span className="text-[10px] font-semibold text-slate-400">
              {heel.side}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
