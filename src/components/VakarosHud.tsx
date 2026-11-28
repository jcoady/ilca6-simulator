import React from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw, Navigation } from 'lucide-react';
import { HudTelemetry, RaceLeg } from '../types/regatta';

interface VakarosHudProps {
  telemetry: HudTelemetry;
  onRetryStart: () => void;
  onDropBesideLeader: () => void;
}

export function formatRaceClock(seconds: number): string {
  const sign = seconds < 0 ? '-' : '+';
  const abs = Math.abs(Math.round(seconds));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${sign}${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getLegLabel(leg: RaceLeg): string {
  switch (leg) {
    case 0:
      return 'Pre-Start';
    case 1:
      return 'Leg 1 · Upwind';
    case 2:
      return 'Offset Reach';
    case 3:
      return 'Leg 2 · Downwind';
    case 4:
      return 'Leg 3 · Finish Beat';
    case 5:
      return 'Finished';
  }
}

export const VakarosHud: React.FC<VakarosHudProps> = ({
  telemetry,
  onRetryStart,
  onDropBesideLeader,
}) => {
  const isPreStart = telemetry.raceTime < 0;
  const shiftSign = telemetry.windShift >= 0.5 ? '+' : telemetry.windShift <= -0.5 ? '-' : '';
  const shiftSide =
    Math.abs(telemetry.windShift) < 0.5
      ? 'MEAN'
      : telemetry.windShift > 0
      ? 'R'
      : 'L';
  const shiftDisplay =
    shiftSide === 'MEAN'
      ? '0° MEAN'
      : `${shiftSign}${Math.abs(Math.round(telemetry.windShift))}° ${shiftSide}`;

  const dtlFormatted = `${telemetry.dtl >= 0 ? '+' : ''}${telemetry.dtl.toFixed(1)} m`;

  return (
    <aside
      aria-label="Vakaros Tactical Instrument HUD"
      className="pointer-events-auto w-[312px] rounded-xl bg-[#0a111e]/95 backdrop-blur-md border border-slate-700/70 shadow-2xl overflow-hidden"
    >
      {/* Top Bezel Header: Race Clock & Live Rank */}
      <div className="px-4 py-3 bg-[#060b14]/80 border-b border-slate-800 flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-medium text-slate-400 tracking-wide">
            {getLegLabel(telemetry.leg)}
          </div>
          <div
            className={`font-mono tabular-nums text-2xl font-bold tracking-tight leading-tight ${
              isPreStart ? 'text-amber-400' : 'text-sky-300'
            }`}
          >
            {formatRaceClock(telemetry.raceTime)}
          </div>
        </div>

        <div className="text-right">
          <div className="text-[11px] font-medium text-slate-400 tracking-wide">
            Fleet Rank
          </div>
          <div className="font-mono tabular-nums text-xl font-bold text-slate-100 leading-tight">
            #{telemetry.rank}{' '}
            <span className="text-xs font-medium text-slate-400">
              / {telemetry.totalBoats}
            </span>
          </div>
        </div>
      </div>

      {/* OCS Alert Banner (dual-coded warning icon + explicit text) */}
      {telemetry.isOcs && (
        <div
          role="alert"
          className="px-4 py-2 bg-rose-950/90 border-b border-rose-500/50 flex items-center justify-between gap-2 text-rose-200"
        >
          <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-wide">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>OCS — OVER LINE</span>
          </div>
          <span className="text-[11px] font-medium text-rose-300">
            {isPreStart ? 'Bear away' : 'Dip back'}
          </span>
        </div>
      )}

      {/* Mark Rounding Status Banner (ROUNDED / WRONG SIDE) */}
      {telemetry.roundingFeedback && (
        <div
          role="status"
          className={`px-4 py-1.5 border-b flex items-center gap-2 font-mono text-xs font-bold tracking-wide ${
            telemetry.roundingFeedback.type === 'ROUNDED'
              ? 'bg-emerald-950/85 border-emerald-500/40 text-emerald-200'
              : 'bg-amber-950/90 border-amber-500/50 text-amber-200'
          }`}
        >
          {telemetry.roundingFeedback.type === 'ROUNDED' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          )}
          <span className="truncate">{telemetry.roundingFeedback.message}</span>
        </div>
      )}

      {/* Primary Vakaros Data Grid */}
      <div className="grid grid-cols-2 divide-x divide-y divide-slate-800/90">
        {/* SOG */}
        <div className="px-3.5 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>SOG</span>
            {telemetry.inDirtyAir && (
              <span className="font-mono text-[10px] font-semibold text-amber-400">
                -22% DIRTY AIR
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1">
            <span
              className={`font-mono tabular-nums text-2xl font-bold ${
                telemetry.inDirtyAir ? 'text-amber-300' : 'text-slate-50'
              }`}
            >
              {telemetry.sog.toFixed(1)}
            </span>
            <span className="font-mono text-xs text-slate-400">kts</span>
          </div>
        </div>

        {/* HDG */}
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-400 font-medium">HDG</div>
          <div className="mt-0.5 font-mono tabular-nums text-2xl font-bold text-slate-50">
            {String(Math.round(telemetry.hdg)).padStart(3, '0')}°
          </div>
        </div>

        {/* TWA */}
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-400 font-medium">TWA</div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="font-mono tabular-nums text-xl font-bold text-slate-50">
              {Math.round(telemetry.twaAbs)}°
            </span>
            <span
              className={`font-mono text-xs font-bold ${
                telemetry.tack === 'STBD' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {telemetry.tack}
            </span>
          </div>
        </div>

        {/* Distance to Line (DTL) */}
        <div className="px-3.5 py-2.5">
          <div className="text-[11px] text-slate-400 font-medium">
            Distance to Line
          </div>
          <div
            className={`mt-0.5 font-mono tabular-nums text-xl font-bold ${
              telemetry.dtl < 0 && isPreStart
                ? 'text-rose-400'
                : Math.abs(telemetry.dtl) < 8 && isPreStart
                ? 'text-emerald-400'
                : 'text-slate-100'
            }`}
          >
            {dtlFormatted}
          </div>
        </div>
      </div>

      {/* Wind Direction / Shift Bar */}
      <div className="px-3.5 py-2.5 border-t border-slate-800/90 bg-slate-900/40 flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] text-slate-400 font-medium">
            Wind / Shift
          </div>
          <div className="font-mono tabular-nums text-sm font-semibold text-sky-300">
            {String(Math.round(telemetry.twd)).padStart(3, '0')}°{' '}
            <span className="text-slate-400">·</span>{' '}
            <span
              className={
                telemetry.windShift > 0.5
                  ? 'text-emerald-400'
                  : telemetry.windShift < -0.5
                  ? 'text-rose-400'
                  : 'text-slate-300'
              }
            >
              {shiftDisplay}
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-slate-400 font-medium">TWS</div>
          <div className="font-mono tabular-nums text-sm font-semibold text-slate-200">
            {telemetry.tws.toFixed(1)} kts
          </div>
        </div>
      </div>

      {/* Tactical Training Actions */}
      <div className="p-2.5 border-t border-slate-800 bg-[#070c16] grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onRetryStart}
          className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-200 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/80 whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>Retry Start (-0:45)</span>
        </button>

        <button
          type="button"
          onClick={onDropBesideLeader}
          className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold text-sky-950 bg-sky-400 hover:bg-sky-300 whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 cursor-pointer"
        >
          <Navigation className="w-3.5 h-3.5 shrink-0" />
          <span>Drop Beside #1</span>
        </button>
      </div>
    </aside>
  );
};
