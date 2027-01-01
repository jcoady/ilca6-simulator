import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Navigation,
  RotateCcw,
} from 'lucide-react';
import {
  degToRad,
  dist2D,
  normalize360,
  normalizeSigned180,
  radToDeg,
} from '../sim/math';
import {
  CourseConfig,
  HudTelemetry,
  RaceLeg,
  SanPedroAreaMode,
  VilamouraAreaMode,
} from '../types/regatta';

interface VakarosHudProps {
  telemetry: HudTelemetry;
  course: CourseConfig;
  showCurrentCard?: boolean;
  isSanPedroVenue?: boolean;
  sanPedroAreaMode?: SanPedroAreaMode;
  onChangeSanPedroAreaMode?: (mode: SanPedroAreaMode) => void;
  isVilamouraVenue?: boolean;
  vilamouraAreaMode?: VilamouraAreaMode;
  onChangeVilamouraAreaMode?: (mode: VilamouraAreaMode) => void;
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

function getLegLabel(leg: RaceLeg, course: CourseConfig): string {
  if (leg === 0) return 'Pre-Start';
  if (leg > course.steps.length) return 'Finished';
  return course.steps[leg - 1]?.label ?? `Leg ${leg}`;
}

export const VakarosHud: React.FC<VakarosHudProps> = ({
  telemetry,
  course,
  showCurrentCard = true,
  isSanPedroVenue = false,
  sanPedroAreaMode = 'area2',
  onChangeSanPedroAreaMode,
  isVilamouraVenue = false,
  vilamouraAreaMode = 'charlie',
  onChangeVilamouraAreaMode,
  onRetryStart,
  onDropBesideLeader,
}) => {
  const [courseOpen, setCourseOpen] = useState<boolean>(true);
  const isPreStart = telemetry.raceTime < 0;
  const isFinished = telemetry.leg > course.steps.length;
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

  // Course & Start-Line Bias calculations from active course
  const lineDx = course.rcBoat.x - course.pinEnd.x;
  const lineDy = course.rcBoat.y - course.pinEnd.y;
  const lineLength = Math.hypot(lineDx, lineDy);
  const perpStartDeg = normalize360(radToDeg(Math.atan2(-lineDy, lineDx)));
  const startCenterX = (course.pinEnd.x + course.rcBoat.x) * 0.5;
  const startCenterY = (course.pinEnd.y + course.rcBoat.y) * 0.5;
  const distToMark1 = dist2D(startCenterX, startCenterY, course.mark1.x, course.mark1.y);
  const angleDiffDeg = normalizeSigned180(telemetry.twd - perpStartDeg);
  const biasMeters = lineLength * Math.sin(degToRad(angleDiffDeg));
  const biasLabel =
    biasMeters >= 0
      ? `Boat favored: ${biasMeters.toFixed(1)} m`
      : `Pin favored: ${Math.abs(biasMeters).toFixed(1)} m`;

  return (
    <aside
      aria-label="Vakaros Tactical Instrument HUD"
      className="pointer-events-auto w-[312px] rounded-xl bg-[#0a111e]/95 backdrop-blur-md border border-slate-700/70 shadow-2xl overflow-hidden"
    >
      {/* Top Bezel Header: Race Clock & Live Rank */}
      <div className="px-4 py-3 bg-[#060b14]/80 border-b border-slate-800 flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-medium text-slate-400 tracking-wide">
            {getLegLabel(telemetry.leg, course)}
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

      {/* Finished Rank Banner */}
      {isFinished && (
        <div
          role="status"
          className="px-4 py-2 bg-emerald-950/90 border-b border-emerald-500/50 flex items-center justify-between gap-2 text-emerald-200"
        >
          <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-wide">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              FINISHED • Rank #{telemetry.rank} / {telemetry.totalBoats}
            </span>
          </div>
          <span className="text-[10px] font-medium text-emerald-300/90 shrink-0">
            Free sail
          </span>
        </div>
      )}

      {/* OCS Alert Banner */}
      {telemetry.isOcs && (
        <div
          role="alert"
          className="px-4 py-2 bg-rose-950/90 border-b border-rose-500/50 flex items-center justify-between gap-2 text-rose-200"
        >
          <div className="flex items-center gap-2 font-mono text-xs font-bold tracking-wide">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              {!isPreStart && (course.format === 'LA28_SPRINT' || course.inVilamouraCircle)
                ? 'OCS — DIP BELOW LINE TO CLEAR'
                : 'OCS — OVER LINE'}
            </span>
          </div>
          {(isPreStart ||
            (course.format !== 'LA28_SPRINT' && !course.inVilamouraCircle)) && (
            <span className="text-[11px] font-medium text-rose-300 shrink-0">
              {isPreStart ? 'Bear away' : 'Dip back'}
            </span>
          )}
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
        {/* SOG (+ BSP & COG sub-readout) */}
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
          <div className="mt-0.5 font-mono tabular-nums text-[10px] text-slate-400">
            {telemetry.currentPhysicsEnabled ? (
              <>
                BSP {telemetry.bsp.toFixed(1)} · COG{' '}
                {String(Math.round(telemetry.cog)).padStart(3, '0')}°
              </>
            ) : (
              <span>BSP {telemetry.bsp.toFixed(1)} (Current OFF)</span>
            )}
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
      <div className="px-3.5 py-2 border-t border-slate-800/90 bg-slate-900/40 flex items-center justify-between gap-2">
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

      {/* Compact Tide & Current Readout Card (shown when Current Arrows is ON) */}
      {showCurrentCard && (
        <div className="px-3.5 py-2 border-t border-slate-800/90 bg-[#07111c]/80 space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[11px] text-slate-400 font-medium">
              Current
            </span>
            <span className="font-mono tabular-nums text-xs font-semibold text-teal-300">
              {telemetry.currentSpeedKts.toFixed(2)} kts →{' '}
              {String(Math.round(telemetry.currentDirDeg)).padStart(3, '0')}°T{' '}
              <span className="text-[10px] font-normal text-slate-400">
                (Set &amp; Drift)
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[11px] text-slate-400 font-medium">Tide</span>
            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-200">
              {telemetry.tideHeightM !== null
                ? `${telemetry.tideHeightM.toFixed(2)} m`
                : '—'}{' '}
              <span className="text-slate-500">•</span>{' '}
              <span
                className={
                  telemetry.tideState === 'RISING'
                    ? 'text-emerald-300'
                    : telemetry.tideState === 'FALLING'
                    ? 'text-amber-300'
                    : 'text-slate-300'
                }
              >
                {telemetry.tideState === 'RISING'
                  ? 'Rising (Flood)'
                  : telemetry.tideState === 'FALLING'
                  ? 'Falling (Ebb)'
                  : 'Slack'}
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
            <span>
              Source:{' '}
              <span className="font-mono text-slate-300">
                {telemetry.currentSource === 'open-meteo-marine'
                  ? 'Open-Meteo Marine'
                  : telemetry.currentSource === 'tidal-fallback'
                  ? 'Tidal Fallback'
                  : 'Manual'}
              </span>
            </span>
            {!telemetry.currentPhysicsEnabled && (
              <span className="font-mono font-semibold text-amber-400">
                Physics OFF
              </span>
            )}
          </div>

          {telemetry.currentBasinNote && (
            <div
              className={`text-[10px] font-mono font-semibold ${
                course.sanPedroAreaNumber === 1
                  ? 'text-teal-300/90'
                  : 'text-slate-400'
              }`}
            >
              {telemetry.currentBasinNote}
            </div>
          )}
        </div>
      )}

      {/* Collapsible COURSE Info & Start Bias Box */}
      <div className="border-t border-slate-800/90 bg-[#080e1a]/80">
        <button
          type="button"
          onClick={() => setCourseOpen((o) => !o)}
          aria-expanded={courseOpen}
          className="w-full px-3.5 py-2 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
        >
          <span className="font-mono text-[11px] font-bold tracking-wider uppercase text-slate-300">
            Course{' '}
            <span className="text-sky-300">
              · {course.format === 'LA28_SPRINT' ? 'LA28' : course.format}
            </span>
          </span>
          <div className="flex items-center gap-2">
            {!courseOpen && (
              <span className="font-mono text-[11px] font-semibold text-amber-400">
                {biasLabel}
              </span>
            )}
            {courseOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            )}
          </div>
        </button>

        {courseOpen && (
          <div className="px-3.5 pb-2.5 pt-0.5 space-y-1.5 text-xs">
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">⊥ Start</span>
                <span className="font-mono tabular-nums font-semibold text-slate-200">
                  {String(Math.round(perpStartDeg)).padStart(3, '0')}°T
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Line</span>
                <span className="font-mono tabular-nums font-semibold text-slate-200">
                  {Math.round(lineLength)} m
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Axis</span>
                <span className="font-mono tabular-nums font-semibold text-sky-300">
                  {String(Math.round(telemetry.twd)).padStart(3, '0')}°T
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">→ Mark 1</span>
                <span className="font-mono tabular-nums font-semibold text-slate-200">
                  {Math.round(distToMark1)} m
                </span>
              </div>
            </div>

            <div className="pt-1 border-t border-slate-800/70 flex items-center justify-between">
              <span className="text-slate-400 font-medium">Start Bias</span>
              <span className="font-mono tabular-nums font-bold text-amber-400">
                {biasLabel}
              </span>
            </div>

            {(isSanPedroVenue || course.inSanPedroRacingArea) &&
              onChangeSanPedroAreaMode && (
                <div className="pt-1 border-t border-slate-800/70 flex items-center justify-between gap-2">
                  <span className="text-slate-400 font-medium shrink-0">
                    San Pedro Area
                  </span>
                  <div
                    role="group"
                    aria-label="San Pedro racing area selector"
                    className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-900/90 border border-slate-700/70"
                  >
                    {(
                      [
                        { id: 'area2', label: 'Area 2' },
                        { id: 'area1', label: 'Area 1' },
                        { id: 'auto', label: 'Auto' },
                      ] as const
                    ).map((opt) => {
                      const active = sanPedroAreaMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeSanPedroAreaMode(opt.id)}
                          aria-pressed={active}
                          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-rose-500/25 text-rose-200 border border-rose-400/50'
                              : 'text-slate-400 border border-transparent hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

            {(isVilamouraVenue || course.inVilamouraCircle) &&
              onChangeVilamouraAreaMode && (
                <div className="pt-1 border-t border-slate-800/70 flex items-center justify-between gap-2">
                  <span className="text-slate-400 font-medium shrink-0">
                    Vilamoura Area
                  </span>
                  <div
                    role="group"
                    aria-label="Vilamoura racing area selector"
                    className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-900/90 border border-slate-700/70"
                  >
                    {(
                      [
                        { id: 'charlie', label: 'Charlie' },
                        { id: 'alpha', label: 'Alpha' },
                        { id: 'bravo', label: 'Bravo' },
                      ] as const
                    ).map((opt) => {
                      const active = vilamouraAreaMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeVilamouraAreaMode(opt.id)}
                          aria-pressed={active}
                          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-pink-500/25 text-pink-200 border border-pink-400/50'
                              : 'text-slate-400 border border-transparent hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

            <div className="flex items-start justify-between gap-2">
              <span className="text-slate-400 font-medium shrink-0">Clearance</span>
              {course.shoreChecking ? (
                <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-400">
                  Checking...
                </span>
              ) : (() => {
                if (course.inSanPedroRacingArea) {
                  const areaNum = course.sanPedroAreaNumber ?? 2;
                  const inBox = course.insideRacingAreaBox !== false;
                  const channelOk = course.outsideTss !== false;
                  const shoreOk =
                    course.minShoreDistMeters == null ||
                    course.minShoreDistMeters >= 40;
                  const shoreLabel =
                    course.minShoreDistMeters != null
                      ? `Min shore / breakwater: ${Math.round(
                          course.minShoreDistMeters
                        )} m`
                      : 'Shore / breakwater: >= 40 m (Water OK)';
                  const tip = [
                    shoreLabel,
                    course.minTssDistMeters != null
                      ? `Min Shipping Channel: ${Math.round(course.minTssDistMeters)} m`
                      : 'Clear of Shipping Channel',
                  ].join(' · ');

                  if (inBox && channelOk && shoreOk) {
                    return (
                      <div title={tip} className="text-right leading-tight">
                        <div className="font-mono tabular-nums text-[10px] font-semibold text-emerald-400">
                          {areaNum === 1
                            ? 'In Racing Area 1 ✓ (Shore Override)'
                            : course.inSf2ACircle
                            ? 'In Racing Area 2 (SF-2A) ✓'
                            : 'In Racing Area 2 ✓'}
                        </div>
                        <div className="font-mono tabular-nums text-[10px] font-semibold text-emerald-400 mt-0.5">
                          Clear of Shipping Channel ✓
                        </div>
                        <div className="font-mono tabular-nums text-[10px] text-slate-400 mt-0.5">
                          {shoreLabel}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div title={tip} className="text-right leading-tight">
                      <div className="font-mono tabular-nums text-[10px] font-semibold text-amber-400">
                        {!channelOk
                          ? 'In/Near Shipping Channel'
                          : !shoreOk
                          ? 'Too Close to Shore/Breakwater (< 40m)'
                          : `Outside Racing Area ${areaNum} Bounds`}
                      </div>
                      <div className="font-mono tabular-nums text-[10px] text-slate-400 mt-0.5">
                        {shoreLabel}
                      </div>
                    </div>
                  );
                }

                if (course.inVilamouraCircle) {
                  const areaLabel =
                    course.vilamouraArea === 'alpha'
                      ? 'Course Alpha'
                      : course.vilamouraArea === 'bravo'
                      ? 'Course Bravo'
                      : 'Course Charlie';
                  const shoreOk =
                    course.minShoreDistMeters == null ||
                    course.minShoreDistMeters >= 40;
                  const shoreLabel =
                    course.minShoreDistMeters != null
                      ? `Min shore/breakwater: ${Math.round(
                          course.minShoreDistMeters
                        )} m`
                      : 'Shore/breakwater check ready';
                  const tip = `2026 Youth Worlds · ${areaLabel} (850m) · ${shoreLabel} · ARMS Dip-to-Clear OCS`;
                  return (
                    <div title={tip} className="text-right leading-tight">
                      <div className="font-mono tabular-nums text-[10px] font-semibold text-pink-300">
                        In {areaLabel} ✓ (Youth Worlds)
                      </div>
                      <div
                        className={`font-mono tabular-nums text-[10px] font-semibold mt-0.5 ${
                          shoreOk ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {shoreOk
                          ? 'Shore Override (≥ 40m) ✓'
                          : 'Too Close to Shore/Breakwater (< 40m)'}
                      </div>
                      <div className="font-mono tabular-nums text-[10px] text-slate-400 mt-0.5">
                        {shoreLabel}
                      </div>
                    </div>
                  );
                }

                if (course.inIracemaCircle) {
                  const shoreOk =
                    course.minShoreDistMeters == null ||
                    course.minShoreDistMeters >= 40;
                  const shoreLabel =
                    course.minShoreDistMeters != null
                      ? `Min shore/groyne: ${Math.round(course.minShoreDistMeters)} m`
                      : 'Shore/groyne check ready';
                  const tip = `2027 ILCA 6 Worlds · Iracema Circle (1,000m) · ${shoreLabel}`;
                  return (
                    <div title={tip} className="text-right leading-tight">
                      <div className="font-mono tabular-nums text-[10px] font-semibold text-emerald-400">
                        In Iracema Circle ✓ (2027 Worlds)
                      </div>
                      <div
                        className={`font-mono tabular-nums text-[10px] font-semibold mt-0.5 ${
                          shoreOk ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {shoreOk
                          ? 'Shore Override (≥ 40m) ✓'
                          : 'Too Close to Shore/Groyne (< 40m)'}
                      </div>
                      <div className="font-mono tabular-nums text-[10px] text-slate-400 mt-0.5">
                        {shoreLabel}
                      </div>
                    </div>
                  );
                }

                const shoreOk =
                  course.minShoreDistMeters == null ||
                  course.minShoreDistMeters > 1000;
                const tssOk = course.outsideTss !== false;
                const tip = [
                  course.minShoreDistMeters != null
                    ? `Min shore/breakwater: ${Math.round(course.minShoreDistMeters)}m`
                    : 'Shore: Map check',
                  course.minTssDistMeters != null
                    ? `Min TSS/lane: ${Math.round(course.minTssDistMeters)}m`
                    : 'Outside TSS',
                ].join(' · ');

                if (shoreOk && tssOk) {
                  return (
                    <span
                      title={tip}
                      className="font-mono tabular-nums text-[10.5px] font-semibold text-emerald-400 text-right"
                    >
                      &gt; 1000m Shore | Outside TSS ✓
                    </span>
                  );
                }
                if (!tssOk) {
                  return (
                    <span
                      title={tip}
                      className="font-mono tabular-nums text-[10.5px] font-semibold text-amber-400 text-right"
                    >
                      Near/In TSS (&le; 250m)
                    </span>
                  );
                }
                return (
                  <span
                    title={tip}
                    className="font-mono tabular-nums text-[10.5px] font-semibold text-amber-400 text-right"
                  >
                    {Math.round(course.minShoreDistMeters ?? 0)}m Shore | Outside TSS ✓
                  </span>
                );
              })()}
            </div>
          </div>
        )}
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
