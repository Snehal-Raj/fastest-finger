import React from 'react';
import { Trophy } from 'lucide-react';
import { formatElapsed } from '../lib/utils';
import logoUrl from '../assets/curiousjr-logo.png';

// large = big stacked logo for sign-in / welcome screens; default = header size
export function BrandLogo({ large = false }) {
  if (large) {
    return (
      <div className="flex flex-col items-center gap-3">
        <img src={logoUrl} alt="Curious Jr by PW" width="128" height="128" className="w-28 h-28 sm:w-32 sm:h-32 drop-shadow-lg" />
        <span className="text-base sm:text-lg font-black tracking-[0.18em] text-white uppercase">
          FASTEST <span className="text-slate-300 font-semibold">FINGER</span>
        </span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2.5">
      <img src={logoUrl} alt="Curious Jr by PW" width="56" height="56" className="w-12 h-12 sm:w-14 sm:h-14 shrink-0 drop-shadow" />
      <span className="text-sm sm:text-base font-black tracking-[0.18em] text-white uppercase">
        FASTEST <span className="text-slate-300 font-semibold">FINGER</span>
      </span>
    </div>
  );
}

export function SectionLabel({ num, children, right }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-[11px] font-bold tracking-[0.2em] uppercase flex items-center gap-3 min-w-0">
        <span className="text-[#D9F933]">{num}</span>
        <span className="text-slate-400">{children}</span>
      </p>
      {right}
    </div>
  );
}

export function Card({ children, className = '' }) {
  return (
    <section className={`rounded-2xl bg-[#111520] border border-white/10 p-5 sm:p-6 space-y-4 ${className}`}>
      {children}
    </section>
  );
}

export function StatusPill({ open }) {
  return (
    <span
      className={`inline-block text-[11px] font-extrabold tracking-widest uppercase px-3 py-1 rounded-full ${
        open
          ? 'bg-[#D9F933]/15 text-[#D9F933] border border-[#D9F933]/30'
          : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
      }`}
    >
      {open ? 'Live — submissions open' : 'Submissions closed'}
    </span>
  );
}

export function ErrorNote({ children }) {
  if (!children) return null;
  return (
    <p className="text-xs font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
      {children}
    </p>
  );
}

function initials(name = '') {
  return name.trim().slice(0, 2).toUpperCase() || '?';
}

function PodiumSpot({ entry, rank, big }) {
  return (
    <div className="flex flex-col items-center min-w-0">
      <Trophy className={big ? 'w-8 h-8 text-[#D9F933] mb-2 drop-shadow' : 'w-6 h-6 text-orange-100/90 mb-2'} />
      <div
        className={`rounded-full flex items-center justify-center font-black text-white bg-black/25 ${
          big
            ? 'w-16 h-16 sm:w-20 sm:h-20 border-2 border-[#D9F933] text-base shadow-lg'
            : 'w-12 h-12 sm:w-14 sm:h-14 border-2 border-white/60 text-sm'
        }`}
      >
        {entry ? initials(entry.studentName) : rank}
      </div>
      <p className={`mt-2 font-bold text-white truncate max-w-full ${big ? 'text-sm sm:text-base' : 'text-xs sm:text-sm'}`}>
        {entry ? entry.studentName : '—'}
      </p>
      {entry?.mentorName && <p className="text-[10px] text-orange-100/70 truncate max-w-full">{entry.mentorName}</p>}
      <p className={`mb-2 ${big ? 'text-xs text-[#D9F933] font-semibold' : 'text-[11px] text-orange-100/80'}`}>
        {entry ? formatElapsed(entry.elapsedMs) : '—'}
      </p>
      <div
        className={`w-full rounded-t-xl border-t ${
          big ? 'h-16 bg-white/20 border-white/35' : rank === 2 ? 'h-12 bg-white/15 border-white/25' : 'h-10 bg-white/10 border-white/20'
        }`}
      />
    </div>
  );
}

export function Top10Leaderboard({ top10 = [] }) {
  const rest = Array.from({ length: 7 }, (_, i) => top10[i + 3] || null);
  return (
    <div className="rounded-3xl overflow-hidden border border-orange-500/25 bg-gradient-to-b from-[#FF8C3B] via-[#C84E14] to-[#1A0D07] shadow-2xl">
      <div className="px-4 sm:px-6 pt-7 pb-6 text-center">
        <h3 className="text-xl sm:text-2xl font-black tracking-[0.22em] text-white uppercase drop-shadow">Leaderboard</h3>
        <div className="mt-7 grid grid-cols-3 items-end gap-3 max-w-xl mx-auto">
          <PodiumSpot entry={top10[1]} rank={2} />
          <PodiumSpot entry={top10[0]} rank={1} big />
          <PodiumSpot entry={top10[2]} rank={3} />
        </div>
      </div>
      <div className="bg-black/45 px-4 sm:px-6 pb-6 pt-3">
        <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-orange-200/70 uppercase px-3 pb-2">
          <div className="flex items-center gap-5">
            <span className="w-8">Rank</span>
            <span>Name</span>
          </div>
          <span>Time</span>
        </div>
        <div className="space-y-1.5">
          {rest.map((entry, idx) => {
            const rankNum = String(idx + 4).padStart(2, '0');
            return (
              <div
                key={rankNum}
                className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.06]"
              >
                <div className="flex items-center gap-5 min-w-0">
                  <span className="w-8 text-xs font-bold text-orange-200/70">{rankNum}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-white truncate">{entry ? entry.studentName : '—'}</span>
                    {entry?.mentorName && <span className="block text-[10px] text-orange-200/60 truncate">Mentor: {entry.mentorName}</span>}
                  </span>
                </div>
                <span className="text-xs font-mono text-orange-100/80">{entry ? formatElapsed(entry.elapsedMs) : ''}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
