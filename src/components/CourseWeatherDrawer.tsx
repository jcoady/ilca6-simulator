import React, { useState } from 'react';
import {
  Anchor,
  Clock,
  Compass,
  Crosshair,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Sliders,
  Waves,
  Wind,
  X,
} from 'lucide-react';
import {
  CONDITION_PRESETS,
  fetchOpenMeteoConditions,
  FORTALEZA_2026_VENUE,
  FORTALEZA_OFFLINE_FALLBACK,
  GeocodingResult,
  PALMA_2026_VENUE,
  PALMA_OFFLINE_FALLBACK,
  SAN_PEDRO_2026_VENUE,
  SAN_PEDRO_OFFLINE_FALLBACK,
  searchLocations,
  VILAMOURA_2026_VENUE,
  VILAMOURA_OFFLINE_FALLBACK,
} from '../services/openMeteo';
import { calculateBeatLengthForTargetDuration } from '../sim/course';
import {
  FORTALEZA_IRACEMA_AREA,
  getSanPedroAreaCenter,
  getVilamouraAreaCenter,
  isNearFortaleza,
  isNearSanPedro,
  isNearVilamoura,
  resolveSanPedroActiveArea,
} from '../services/shoreline';
import {
  CourseFormat,
  SanPedroAreaMode,
  TargetRaceDuration,
  VenueConfig,
  VilamouraAreaMode,
  WeatherConfig,
} from '../types/regatta';

interface CourseWeatherDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeFormat: CourseFormat;
  autoScaleToWind: boolean;
  targetDurationMinutes: TargetRaceDuration;
  startBiasDeg: number;
  venue: VenueConfig;
  weather: WeatherConfig;
  sanPedroAreaMode: SanPedroAreaMode;
  vilamouraAreaMode: VilamouraAreaMode;
  onApplySetup: (params: {
    format: CourseFormat;
    autoScaleToWind: boolean;
    targetDurationMinutes: TargetRaceDuration;
    startBiasDeg: number;
    venue: VenueConfig;
    weather: WeatherConfig;
    sanPedroAreaMode: SanPedroAreaMode;
    vilamouraAreaMode: VilamouraAreaMode;
  }) => void;
  onEnterPlaceOnWater: () => void;
}

const COURSE_FORMAT_OPTIONS: {
  id: CourseFormat;
  name: string;
  subtitle: string;
}[] = [
  {
    id: 'LA28_SPRINT',
    name: 'LA28 Finals Sprint',
    subtitle: '10 boats · 420m beat · 85m line · Dip-to-Clear OCS',
  },
  {
    id: 'LA2',
    name: 'LA2 Windward-Leeward',
    subtitle: '25 boats · 2 beats · Offset & Gate · Leeward Finish',
  },
  {
    id: 'LA3',
    name: 'LA3 Windward-Leeward',
    subtitle: '25 boats · 3 beats · Offset & Gate · Leeward Finish',
  },
  {
    id: 'W2',
    name: 'W2 Windward Finish',
    subtitle: '25 boats · 2 beats · Offset & Gate · M1–Fin Pin Finish',
  },
  {
    id: 'W3',
    name: 'W3 Windward Finish (3 Beats)',
    subtitle: '25 boats · 2.5 laps · Offset & Gate · SF-2A Full Regatta',
  },
  {
    id: 'I2',
    name: 'I2 Inner Trapezoid',
    subtitle: '25 boats · 2 laps · M1 → Gate 4 → M1 → M2 → 3p → Finish',
  },
  {
    id: 'I3',
    name: 'I3 Inner Trapezoid (3 Laps)',
    subtitle: '25 boats · 3 laps · 2 inner loops → M1 → M2 → 3p → Finish',
  },
  {
    id: 'O2',
    name: 'O2 Outer Trapezoid',
    subtitle: '25 boats · 2 laps · M1 → M2 → Gate 3 → M2 → 3p → Finish',
  },
  {
    id: 'T2',
    name: 'T2 Triangle-Sausage',
    subtitle: '25 boats · Mark 1 → Wing Mark → Gate → Beat → Run',
  },
];

const DURATION_OPTIONS: {
  id: TargetRaceDuration;
  label: string;
  subtitle: string;
}[] = [
  { id: 15, label: 'Short (< 20m)', subtitle: '14–16m · Sprint' },
  { id: 30, label: '30 min', subtitle: 'Practice Race' },
  { id: 35, label: '35 min', subtitle: 'Youth Worlds' },
  { id: 48, label: 'Full (45–50m)', subtitle: 'Championship' },
];

export const CourseWeatherDrawer: React.FC<CourseWeatherDrawerProps> = ({
  isOpen,
  onClose,
  activeFormat,
  autoScaleToWind,
  targetDurationMinutes,
  startBiasDeg,
  venue,
  weather,
  sanPedroAreaMode,
  vilamouraAreaMode,
  onApplySetup,
  onEnterPlaceOnWater,
}) => {
  const [draftFormat, setDraftFormat] = useState<CourseFormat>(activeFormat);
  const [draftAutoScale, setDraftAutoScale] = useState<boolean>(autoScaleToWind);
  const [draftDuration, setDraftDuration] = useState<TargetRaceDuration>(
    targetDurationMinutes
  );
  const [draftBias, setDraftBias] = useState<number>(startBiasDeg);
  const [draftVenue, setDraftVenue] = useState<VenueConfig>(venue);
  const [draftWeather, setDraftWeather] = useState<WeatherConfig>(weather);
  const [draftAreaMode, setDraftAreaMode] =
    useState<SanPedroAreaMode>(sanPedroAreaMode);
  const [draftVilamouraArea, setDraftVilamouraArea] =
    useState<VilamouraAreaMode>(vilamouraAreaMode);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<GeocodingResult[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isFetchingWeather, setIsFetchingWeather] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Sync draft when opening
  React.useEffect(() => {
    if (isOpen) {
      setDraftFormat(activeFormat);
      setDraftAutoScale(autoScaleToWind);
      setDraftDuration(targetDurationMinutes);
      setDraftBias(startBiasDeg);
      setDraftVenue(venue);
      setDraftWeather(weather);
      setDraftAreaMode(sanPedroAreaMode);
      setDraftVilamouraArea(vilamouraAreaMode);
      setStatusNote(null);
    }
  }, [
    isOpen,
    activeFormat,
    autoScaleToWind,
    targetDurationMinutes,
    startBiasDeg,
    venue,
    weather,
    sanPedroAreaMode,
    vilamouraAreaMode,
  ]);

  if (!isOpen) return null;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim().length < 2) return;
    setIsSearching(true);
    setStatusNote(null);
    try {
      const results = await searchLocations(searchQuery);
      setSearchResults(results);
      if (results.length === 0) {
        setStatusNote('No locations found. Try another coastal city or harbor.');
      }
    } catch {
      setStatusNote('Location search unavailable offline.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleFetchWeather = async (
    targetVenue: VenueConfig = draftVenue,
    fallback: WeatherConfig = draftWeather,
    autoApply: boolean = false,
    formatOverride?: CourseFormat,
    durationOverride?: TargetRaceDuration
  ) => {
    setIsFetchingWeather(true);
    setStatusNote(null);
    const summary = await fetchOpenMeteoConditions(
      targetVenue.originLat,
      targetVenue.originLon,
      targetVenue.date,
      targetVenue.hour,
      fallback,
      targetVenue.minute
    );
    setDraftWeather(summary.weather);
    setIsFetchingWeather(false);

    if (summary.note) {
      setStatusNote(summary.note);
    } else {
      setStatusNote(
        `Loaded ${
          summary.source === 'open-meteo-archive' ? 'historical' : 'forecast'
        } conditions for ${targetVenue.name}`
      );
    }

    if (autoApply) {
      const finalVenue = isNearSanPedro(targetVenue.originLat, targetVenue.originLon)
        ? (() => {
            const area = resolveSanPedroActiveArea({
              mode: draftAreaMode,
              format: formatOverride ?? draftFormat,
              targetDurationMinutes: durationOverride ?? draftDuration,
              windSpeedKts: summary.weather.windSpeedKts,
              currentSpeedKts: summary.weather.currentSpeedKts,
            });
            const center = getSanPedroAreaCenter(area);
            return { ...targetVenue, originLat: center.lat, originLon: center.lon };
          })()
        : isNearFortaleza(targetVenue.originLat, targetVenue.originLon)
        ? {
            ...targetVenue,
            originLat: FORTALEZA_IRACEMA_AREA.lat,
            originLon: FORTALEZA_IRACEMA_AREA.lon,
          }
        : isNearVilamoura(targetVenue.originLat, targetVenue.originLon)
        ? (() => {
            const center = getVilamouraAreaCenter(draftVilamouraArea);
            return { ...targetVenue, originLat: center.lat, originLon: center.lon };
          })()
        : targetVenue;
      onApplySetup({
        format: formatOverride ?? draftFormat,
        autoScaleToWind: draftAutoScale,
        targetDurationMinutes: durationOverride ?? draftDuration,
        startBiasDeg: draftBias,
        venue: finalVenue,
        weather: summary.weather,
        sanPedroAreaMode: draftAreaMode,
        vilamouraAreaMode: draftVilamouraArea,
      });
    }
  };

  const handleSanPedroPreset = async () => {
    const area = resolveSanPedroActiveArea({
      mode: draftAreaMode,
      format: draftFormat,
      targetDurationMinutes: draftDuration,
      windSpeedKts: SAN_PEDRO_OFFLINE_FALLBACK.windSpeedKts,
      currentSpeedKts: SAN_PEDRO_OFFLINE_FALLBACK.currentSpeedKts,
    });
    const center = getSanPedroAreaCenter(area);
    const nextVenue = {
      ...SAN_PEDRO_2026_VENUE,
      originLat: center.lat,
      originLon: center.lon,
    };
    setDraftVenue(nextVenue);
    setSearchResults([]);
    await handleFetchWeather(nextVenue, SAN_PEDRO_OFFLINE_FALLBACK, true);
  };

  const handlePalmaPreset = async () => {
    const nextVenue = { ...PALMA_2026_VENUE };
    const nextFormat: CourseFormat = draftFormat === 'W2' ? 'LA2' : draftFormat;
    const nextDuration: TargetRaceDuration =
      nextFormat === 'LA28_SPRINT'
        ? 15
        : draftDuration === 15
        ? 48
        : draftDuration;
    setDraftVenue(nextVenue);
    setDraftFormat(nextFormat);
    setDraftDuration(nextDuration);
    setSearchResults([]);
    await handleFetchWeather(
      nextVenue,
      PALMA_OFFLINE_FALLBACK,
      true,
      nextFormat,
      nextDuration
    );
  };

  const handleFortalezaPreset = async () => {
    const nextVenue = { ...FORTALEZA_2026_VENUE };
    setDraftVenue(nextVenue);
    setSearchResults([]);
    await handleFetchWeather(nextVenue, FORTALEZA_OFFLINE_FALLBACK, true);
  };

  const handleVilamouraPreset = async () => {
    const center = getVilamouraAreaCenter('charlie');
    const nextVenue = {
      ...VILAMOURA_2026_VENUE,
      originLat: center.lat,
      originLon: center.lon,
    };
    const nextFormat: CourseFormat = 'LA2';
    const nextDuration: TargetRaceDuration = 35;
    setDraftVilamouraArea('charlie');
    setDraftVenue(nextVenue);
    setDraftFormat(nextFormat);
    setDraftDuration(nextDuration);
    setSearchResults([]);
    await handleFetchWeather(
      nextVenue,
      VILAMOURA_OFFLINE_FALLBACK,
      true,
      nextFormat,
      nextDuration
    );
  };

  const handleSelectSearchResult = async (res: GeocodingResult) => {
    const nextVenue: VenueConfig = {
      ...draftVenue,
      name: [res.name, res.admin1, res.country].filter(Boolean).join(', '),
      originLat: Math.round(res.latitude * 10000) / 10000,
      originLon: Math.round(res.longitude * 10000) / 10000,
    };
    setDraftVenue(nextVenue);
    setSearchResults([]);
    await handleFetchWeather(nextVenue, draftWeather, false);
  };

  const estimatedBeatM = calculateBeatLengthForTargetDuration(
    draftFormat,
    draftDuration,
    draftWeather.windSpeedKts
  );

  const biasText =
    Math.abs(draftBias) < 0.2
      ? '0° Square'
      : draftBias < 0
      ? `${draftBias}° Pin Favored`
      : `+${draftBias}° Boat Favored`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Course, Weather & Venue Setup"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[#0a111e] border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#060b14] border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-bold tracking-wide text-slate-100 uppercase font-mono">
              Course, Weather & Venue Setup
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup drawer"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Two-Column Body */}
        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* LEFT COLUMN: Course Format & Line Configuration */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Anchor className="w-3.5 h-3.5 text-sky-400" />
                <span>Regatta Course Format</span>
              </h3>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {COURSE_FORMAT_OPTIONS.map((opt) => {
                const selected = draftFormat === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const prevWasSprint = draftFormat === 'LA28_SPRINT';
                      setDraftFormat(opt.id);
                      if (opt.id === 'LA28_SPRINT') {
                        setDraftDuration(15);
                      } else if (prevWasSprint && draftDuration === 15) {
                        setDraftDuration(48);
                      }
                    }}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-sky-500/15 border-sky-400/60 text-slate-100'
                        : 'bg-slate-900/60 border-slate-800 text-slate-300 hover:bg-slate-800/70 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">{opt.name}</span>
                      {opt.id === 'LA28_SPRINT' && (
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300 border border-amber-400/40">
                          FINALS
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {opt.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Target Race Duration, Polar-VMG Beat Length & Bias Controls */}
            <div className="p-3.5 rounded-xl bg-slate-900/55 border border-slate-800 space-y-3.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-sky-400" />
                    <span>Target Race Duration</span>
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-sky-300">
                    Beat ~{estimatedBeatM.toLocaleString()} m @{' '}
                    {draftWeather.windSpeedKts.toFixed(1)} kts
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {DURATION_OPTIONS.map((dur) => {
                    const active = draftDuration === dur.id;
                    return (
                      <button
                        key={dur.id}
                        type="button"
                        onClick={() => setDraftDuration(dur.id)}
                        className={`px-2 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-500/20 border-sky-400/60 text-slate-100'
                            : 'bg-[#060b14]/80 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="font-mono text-xs font-bold leading-tight">
                          {dur.label}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                          {dur.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    Start Line Bias
                  </span>
                  <span className="font-mono font-bold text-amber-400">
                    {biasText}
                  </span>
                </div>
                <input
                  type="range"
                  min={-10}
                  max={10}
                  step={0.5}
                  value={draftBias}
                  onChange={(e) => setDraftBias(parseFloat(e.target.value))}
                  className="regatta-scrubber w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-slate-500">
                  <span>-10° Pin Favored</span>
                  <span>0°</span>
                  <span>+10° Boat Favored</span>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Venue, Open-Meteo Weather & Manual Controls */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                <span>Venue & Open-Meteo Weather</span>
              </h3>
            </div>

            {/* 1-Click Venue Presets & Place on Water */}
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleSanPedroPreset}
                  disabled={isFetchingWeather}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-400/15 hover:bg-amber-400/25 text-amber-300 border border-amber-400/50 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">San Pedro 2026-07-23</span>
                </button>

                <button
                  type="button"
                  onClick={handlePalmaPreset}
                  disabled={isFetchingWeather}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-400/15 hover:bg-amber-400/25 text-amber-300 border border-amber-400/50 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Palma, Mallorca (Princesa Sofía)</span>
                </button>

                <button
                  type="button"
                  onClick={handleFortalezaPreset}
                  disabled={isFetchingWeather}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-400/15 hover:bg-amber-400/25 text-amber-300 border border-amber-400/50 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Fortaleza, Brazil (2027 Worlds • Iracema)</span>
                </button>

                <button
                  type="button"
                  onClick={handleVilamouraPreset}
                  disabled={isFetchingWeather}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-pink-500/15 hover:bg-pink-500/25 text-pink-300 border border-pink-400/50 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Compass className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Vilamoura, Portugal (2026 Youth Worlds)</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  onEnterPlaceOnWater();
                  onClose();
                }}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-400/45 transition-colors cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>Place Course on Water</span>
              </button>

              {/* San Pedro Area 1 / Area 2 / Auto Selector */}
              {isNearSanPedro(draftVenue.originLat, draftVenue.originLon) && (() => {
                const resolvedArea = resolveSanPedroActiveArea({
                  mode: draftAreaMode,
                  format: draftFormat,
                  targetDurationMinutes: draftDuration,
                  windSpeedKts: draftWeather.windSpeedKts,
                  currentSpeedKts: draftWeather.currentSpeedKts,
                });
                const areaOpts: {
                  id: SanPedroAreaMode;
                  label: string;
                  sub: string;
                }[] = [
                  { id: 'area2', label: 'Area 2 (Outer)', sub: 'Default · Circle SF-2A' },
                  { id: 'area1', label: 'Area 1 (Inner)', sub: 'Inside breakwater' },
                  {
                    id: 'auto',
                    label: 'Auto',
                    sub: `Uses Area ${resolvedArea}`,
                  },
                ];
                return (
                  <div className="p-2.5 rounded-xl bg-slate-900/65 border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-200">
                        San Pedro Racing Area
                      </span>
                      <span className="font-mono text-[10px] text-rose-300">
                        RACING AREA {resolvedArea}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {areaOpts.map((opt) => {
                        const active = draftAreaMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setDraftAreaMode(opt.id);
                              const nextArea = resolveSanPedroActiveArea({
                                mode: opt.id,
                                format: draftFormat,
                                targetDurationMinutes: draftDuration,
                                windSpeedKts: draftWeather.windSpeedKts,
                                currentSpeedKts: draftWeather.currentSpeedKts,
                              });
                              const center = getSanPedroAreaCenter(nextArea);
                              setDraftVenue((v) => ({
                                ...v,
                                originLat: center.lat,
                                originLon: center.lon,
                              }));
                            }}
                            className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-rose-500/20 border-rose-400/60 text-slate-100'
                                : 'bg-[#060b14]/80 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/60'
                            }`}
                          >
                            <div className="font-mono text-[11px] font-bold leading-tight">
                              {opt.label}
                            </div>
                            <div className="text-[9.5px] text-slate-400 mt-0.5 truncate">
                              {opt.sub}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Vilamoura Charlie / Alpha / Bravo Selector */}
              {isNearVilamoura(draftVenue.originLat, draftVenue.originLon) && (
                <div className="p-2.5 rounded-xl bg-slate-900/65 border border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">
                      Vilamoura Racing Area
                    </span>
                    <span className="font-mono text-[10px] text-pink-300 uppercase">
                      {getVilamouraAreaCenter(draftVilamouraArea).label}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'charlie', label: 'Charlie', sub: 'Default · West of marina' },
                        { id: 'alpha', label: 'Alpha', sub: 'South of entrance' },
                        { id: 'bravo', label: 'Bravo', sub: 'East of marina' },
                      ] as const
                    ).map((opt) => {
                      const active = draftVilamouraArea === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setDraftVilamouraArea(opt.id);
                            const center = getVilamouraAreaCenter(opt.id);
                            setDraftVenue((v) => ({
                              ...v,
                              originLat: center.lat,
                              originLon: center.lon,
                            }));
                          }}
                          className={`px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-pink-500/20 border-pink-400/60 text-slate-100'
                              : 'bg-[#060b14]/80 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/60'
                          }`}
                        >
                          <div className="font-mono text-[11px] font-bold leading-tight">
                            {opt.label}
                          </div>
                          <div className="text-[9.5px] text-slate-400 mt-0.5 truncate">
                            {opt.sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Location Search & Date/Hour Picker */}
            <div className="p-3.5 rounded-xl bg-slate-900/55 border border-slate-800 space-y-3">
              <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2">
                <span className="truncate font-medium text-slate-200">
                  {draftVenue.name}
                </span>
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {draftVenue.originLat.toFixed(3)}, {draftVenue.originLon.toFixed(3)}
                </span>
              </div>

              <div className="space-y-1.5">
                <form onSubmit={handleSearch} className="flex gap-1.5">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search city or harbor (e.g. Can Pastilla, Vilamoura, Kingston)"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#060b14] border border-slate-700/80 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    disabled={isSearching}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    {isSearching ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                  </button>
                </form>
                <p className="text-[10.5px] leading-snug text-slate-400">
                  Tip: Search city/harbor names (e.g. &apos;Can Pastilla&apos;, &apos;Vilamoura&apos;, &apos;Kingston&apos;), then click &apos;Place Course on Water&apos; to position offshore.
                </p>
              </div>

              {searchResults.length > 0 && (
                <div className="rounded-lg bg-[#060b14] border border-slate-700/80 divide-y divide-slate-800 max-h-32 overflow-y-auto">
                  {searchResults.map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => handleSelectSearchResult(res)}
                      className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-slate-800/80 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="text-slate-200 truncate">
                        {[res.name, res.admin1, res.country].filter(Boolean).join(', ')}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {res.latitude.toFixed(2)}, {res.longitude.toFixed(2)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-[1fr_auto_auto] gap-2 items-center">
                <input
                  type="date"
                  value={draftVenue.date}
                  onChange={(e) =>
                    setDraftVenue((v) => ({ ...v, date: e.target.value }))
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-[#060b14] border border-slate-700/80 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-400"
                />

                <select
                  value={`${draftVenue.hour}:${draftVenue.minute}`}
                  onChange={(e) => {
                    const [hStr, mStr] = e.target.value.split(':');
                    setDraftVenue((v) => ({
                      ...v,
                      hour: parseInt(hStr, 10),
                      minute: parseInt(mStr, 10),
                    }));
                  }}
                  aria-label="Forecast time"
                  className="px-2 py-1.5 rounded-lg bg-[#060b14] border border-slate-700/80 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-400"
                >
                  {draftVenue.minute !== 0 && draftVenue.minute !== 30 && (
                    <option value={`${draftVenue.hour}:${draftVenue.minute}`}>
                      {String(draftVenue.hour).padStart(2, '0')}:
                      {String(draftVenue.minute).padStart(2, '0')}
                    </option>
                  )}
                  {Array.from({ length: 48 }, (_, idx) => {
                    const h = Math.floor(idx / 2);
                    const m = (idx % 2) * 30;
                    return (
                      <option key={`${h}:${m}`} value={`${h}:${m}`}>
                        {String(h).padStart(2, '0')}:{String(m).padStart(2, '0')}
                      </option>
                    );
                  })}
                </select>

                <button
                  type="button"
                  onClick={() => handleFetchWeather()}
                  disabled={isFetchingWeather}
                  className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-xs font-semibold text-sky-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isFetchingWeather ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Fetch</span>
                </button>
              </div>

              {statusNote && (
                <div className="text-[11px] text-amber-300/90 font-medium">
                  {statusNote}
                </div>
              )}

              {/* Fetched Weather Summary */}
              <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="p-1.5 rounded-lg bg-[#060b14]/80">
                    <div className="text-[10px] text-slate-400">Wind</div>
                    <div className="font-mono text-xs font-bold text-sky-300">
                      {String(Math.round(draftWeather.windDir)).padStart(3, '0')}° /{' '}
                      {draftWeather.windSpeedKts.toFixed(1)}
                    </div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-[#060b14]/80">
                    <div className="text-[10px] text-slate-400">Gusts</div>
                    <div className="font-mono text-xs font-bold text-amber-300">
                      {draftWeather.gustsKts.toFixed(1)} kts
                    </div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-[#060b14]/80">
                    <div className="text-[10px] text-slate-400">Current</div>
                    <div className="font-mono text-xs font-bold text-teal-300">
                      {draftWeather.currentSpeedKts.toFixed(2)}k →{' '}
                      {String(Math.round(draftWeather.currentDirDeg)).padStart(3, '0')}°
                    </div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-[#060b14]/80">
                    <div className="text-[10px] text-slate-400">Waves / Tide</div>
                    <div className="font-mono text-xs font-bold text-slate-200">
                      {draftWeather.waveHeightM !== null
                        ? `${draftWeather.waveHeightM.toFixed(1)}m`
                        : '—'}{' '}
                      / {draftWeather.tideHeightM != null ? `${draftWeather.tideHeightM.toFixed(1)}m` : '—'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Condition Presets */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {CONDITION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setDraftWeather({ ...preset.weather });
                    setStatusNote(`Loaded preset: ${preset.label}`);
                  }}
                  className="px-2 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-slate-700/70 text-[11px] font-semibold text-slate-300 transition-colors cursor-pointer truncate"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Manual Wind & Current Controls */}
            <div className="p-3.5 rounded-xl bg-slate-900/55 border border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Wind className="w-3 h-3 text-sky-400" />
                  Wind Dir (°T)
                </span>
                <input
                  type="number"
                  min={0}
                  max={359}
                  value={Math.round(draftWeather.windDir)}
                  onChange={(e) =>
                    setDraftWeather((w) => ({
                      ...w,
                      windDir: ((Number(e.target.value) % 360) + 360) % 360,
                    }))
                  }
                  className="w-full px-2 py-1 rounded bg-[#060b14] border border-slate-700 font-mono text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">Wind Speed (kts)</span>
                <input
                  type="number"
                  min={4}
                  max={30}
                  step={0.5}
                  value={draftWeather.windSpeedKts}
                  onChange={(e) => {
                    const spd = Math.max(4, Math.min(30, Number(e.target.value) || 4));
                    setDraftWeather((w) => ({
                      ...w,
                      windSpeedKts: spd,
                      gustsKts: Math.max(spd, w.gustsKts),
                    }));
                  }}
                  className="w-full px-2 py-1 rounded bg-[#060b14] border border-slate-700 font-mono text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">Oscillation ±°</span>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  value={draftWeather.oscillationDeg}
                  onChange={(e) =>
                    setDraftWeather((w) => ({
                      ...w,
                      oscillationDeg: Math.max(0, Math.min(25, Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full px-2 py-1 rounded bg-[#060b14] border border-slate-700 font-mono text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Waves className="w-3 h-3 text-emerald-400" />
                  Current (kts)
                </span>
                <input
                  type="number"
                  min={0}
                  max={3}
                  step={0.05}
                  value={draftWeather.currentSpeedKts}
                  onChange={(e) =>
                    setDraftWeather((w) => ({
                      ...w,
                      currentSpeedKts: Math.max(0, Math.min(3, Number(e.target.value) || 0)),
                      hourlyMarine: undefined,
                      tideHeightM: null,
                      tideState: 'SLACK',
                      currentSource: 'manual',
                    }))
                  }
                  className="w-full px-2 py-1 rounded bg-[#060b14] border border-slate-700 font-mono text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">Current Dir (°T)</span>
                <input
                  type="number"
                  min={0}
                  max={359}
                  value={Math.round(draftWeather.currentDirDeg)}
                  onChange={(e) =>
                    setDraftWeather((w) => ({
                      ...w,
                      currentDirDeg: ((Number(e.target.value) % 360) + 360) % 360,
                      hourlyMarine: undefined,
                      tideHeightM: null,
                      tideState: 'SLACK',
                      currentSource: 'manual',
                    }))
                  }
                  className="w-full px-2 py-1 rounded bg-[#060b14] border border-slate-700 font-mono text-slate-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">Gusts (kts)</span>
                <input
                  type="number"
                  min={4}
                  max={40}
                  step={0.5}
                  value={draftWeather.gustsKts}
                  onChange={(e) =>
                    setDraftWeather((w) => ({
                      ...w,
                      gustsKts: Math.max(w.windSpeedKts, Number(e.target.value) || w.windSpeedKts),
                    }))
                  }
                  className="w-full px-2 py-1 rounded bg-[#060b14] border border-slate-700 font-mono text-slate-100"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#060b14] border-t border-slate-800 flex items-center justify-between gap-3">
          <div className="text-[11px] text-slate-400">
            Course aligns automatically into the configured Wind Dir (
            <span className="font-mono text-sky-300">
              {String(Math.round(draftWeather.windDir)).padStart(3, '0')}°T
            </span>
            ).
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-300 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const finalVenue = isNearSanPedro(
                  draftVenue.originLat,
                  draftVenue.originLon
                )
                  ? (() => {
                      const area = resolveSanPedroActiveArea({
                        mode: draftAreaMode,
                        format: draftFormat,
                        targetDurationMinutes: draftDuration,
                        windSpeedKts: draftWeather.windSpeedKts,
                        currentSpeedKts: draftWeather.currentSpeedKts,
                      });
                      const center = getSanPedroAreaCenter(area);
                      return {
                        ...draftVenue,
                        originLat: center.lat,
                        originLon: center.lon,
                      };
                    })()
                  : isNearFortaleza(draftVenue.originLat, draftVenue.originLon)
                  ? {
                      ...draftVenue,
                      originLat: FORTALEZA_IRACEMA_AREA.lat,
                      originLon: FORTALEZA_IRACEMA_AREA.lon,
                    }
                  : isNearVilamoura(draftVenue.originLat, draftVenue.originLon)
                  ? (() => {
                      const center = getVilamouraAreaCenter(draftVilamouraArea);
                      return {
                        ...draftVenue,
                        originLat: center.lat,
                        originLon: center.lon,
                      };
                    })()
                  : draftVenue;
                onApplySetup({
                  format: draftFormat,
                  autoScaleToWind: draftAutoScale,
                  targetDurationMinutes: draftDuration,
                  startBiasDeg: draftBias,
                  venue: finalVenue,
                  weather: draftWeather,
                  sanPedroAreaMode: draftAreaMode,
                  vilamouraAreaMode: draftVilamouraArea,
                });
                onClose();
              }}
              className="px-4 py-2 rounded-lg text-xs font-bold text-slate-950 bg-sky-400 hover:bg-sky-300 transition-colors cursor-pointer"
            >
              Apply & Regenerate Race
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
