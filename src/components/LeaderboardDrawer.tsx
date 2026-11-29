import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Trophy } from 'lucide-react';
import { RankedBoatEntry } from '../types/regatta';

interface LeaderboardDrawerProps {
  entries: RankedBoatEntry[];
  playerRank: number;
  selectedBoatId: string | null;
  followedBoatId: string | null;
  compactHeight?: boolean;
  onSelectBoat: (boatId: string) => void;
}

export const LeaderboardDrawer: React.FC<LeaderboardDrawerProps> = ({
  entries,
  playerRank,
  selectedBoatId,
  followedBoatId,
  compactHeight = false,
  onSelectBoat,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);

  return (
    <div className="pointer-events-auto flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={() => setIsOpen((o) => !o)}
        aria-expanded={isOpen}
        className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b1220]/92 backdrop-blur-md border border-slate-700/70 shadow-lg text-xs font-semibold text-slate-200 hover:bg-slate-800/90 hover:border-slate-600 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 cursor-pointer"
      >
        <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span>Leaderboard</span>
        <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-400/30">
          #{playerRank}/{entries.length}
        </span>
        {isOpen ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
        )}
      </button>

      {isOpen && (
        <aside
          aria-label="Live Fleet Leaderboard"
          className={`w-[264px] rounded-xl bg-[#0a111e]/94 backdrop-blur-md border border-slate-700/70 shadow-2xl overflow-hidden flex flex-col ${
            compactHeight ? 'max-h-[calc(100vh-375px)]' : 'max-h-[calc(100vh-240px)]'
          }`}
        >
          <div className="px-3 py-2 bg-[#060b14]/80 border-b border-slate-800 flex items-center justify-between text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-400">
            <div className="flex items-center gap-3">
              <span className="w-6">Rank</span>
              <span>Sail #</span>
            </div>
            <span>SOG</span>
          </div>

          <div className="overflow-y-auto divide-y divide-slate-800/60">
            {entries.map((entry) => {
              const { rank, boat, isPlayer } = entry;
              const isSelected = selectedBoatId === boat.id;
              const isFollowed = followedBoatId === boat.id;

              return (
                <button
                  key={boat.id}
                  type="button"
                  onClick={() => onSelectBoat(boat.id)}
                  className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left transition-colors duration-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${
                    isPlayer
                      ? 'bg-cyan-500/15 hover:bg-cyan-500/25 border-l-2 border-l-cyan-400'
                      : isSelected || isFollowed
                      ? 'bg-amber-500/12 hover:bg-amber-500/20 border-l-2 border-l-amber-400'
                      : 'hover:bg-slate-800/70 border-l-2 border-l-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`font-mono tabular-nums text-xs font-bold w-6 shrink-0 ${
                        rank === 1
                          ? 'text-amber-400'
                          : isPlayer
                          ? 'text-cyan-300'
                          : 'text-slate-400'
                      }`}
                    >
                      #{rank}
                    </span>

                    <span
                      className={`font-mono text-xs font-semibold truncate ${
                        isPlayer ? 'text-cyan-300' : 'text-slate-200'
                      }`}
                    >
                      {boat.sailNumber}
                    </span>

                    {boat.isOcs && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/60 font-mono text-[9px] font-bold text-rose-300 leading-none shrink-0">
                        OCS
                      </span>
                    )}
                  </div>

                  <span
                    className={`font-mono tabular-nums text-xs font-semibold shrink-0 ${
                      isPlayer ? 'text-cyan-200' : 'text-slate-300'
                    }`}
                  >
                    {boat.speed.toFixed(1)}{' '}
                    <span className="text-[10px] font-normal text-slate-500">
                      kts
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
};
