import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, Pause, Play, SlidersHorizontal } from 'lucide-react';
import { AimAccent, AimItem } from '../lib/types';
import { formatShortDate, getDaysRemaining, pad2 } from '../lib/utils';

export const AIM_ACCENT_STYLES: Record<
  AimAccent,
  {
    label: string;
    surface: string;
    glow: string;
    secondaryGlow: string;
    accentText: string;
    bar: string;
    swatch: string;
  }
> = {
  indigo: {
    label: 'Midnight Indigo',
    surface: 'bg-gradient-to-br from-[#0e1528] via-[#1b214a] to-[#282d6b]',
    glow: 'radial-gradient(ellipse 60% 80% at 88% 12%, rgba(129, 140, 248, 0.36), transparent 70%)',
    secondaryGlow: 'radial-gradient(ellipse 50% 60% at 12% 95%, rgba(56, 189, 248, 0.20), transparent 70%)',
    accentText: 'text-indigo-200',
    bar: 'bg-indigo-300',
    swatch: 'bg-indigo-500',
  },
  teal: {
    label: 'Deep Teal',
    surface: 'bg-gradient-to-br from-[#0a1822] via-[#0e2e38] to-[#114a4f]',
    glow: 'radial-gradient(ellipse 60% 80% at 88% 12%, rgba(45, 212, 191, 0.32), transparent 70%)',
    secondaryGlow: 'radial-gradient(ellipse 50% 60% at 12% 95%, rgba(96, 165, 250, 0.16), transparent 70%)',
    accentText: 'text-teal-200',
    bar: 'bg-teal-300',
    swatch: 'bg-teal-500',
  },
  violet: {
    label: 'Royal Violet',
    surface: 'bg-gradient-to-br from-[#131029] via-[#271a4e] to-[#3f2272]',
    glow: 'radial-gradient(ellipse 60% 80% at 88% 12%, rgba(196, 181, 253, 0.34), transparent 70%)',
    secondaryGlow: 'radial-gradient(ellipse 50% 60% at 12% 95%, rgba(129, 140, 248, 0.18), transparent 70%)',
    accentText: 'text-violet-200',
    bar: 'bg-violet-300',
    swatch: 'bg-violet-500',
  },
  amber: {
    label: 'Warm Amber',
    surface: 'bg-gradient-to-br from-[#1b1410] via-[#382311] to-[#533012]',
    glow: 'radial-gradient(ellipse 60% 80% at 88% 12%, rgba(251, 191, 36, 0.30), transparent 70%)',
    secondaryGlow: 'radial-gradient(ellipse 50% 60% at 12% 95%, rgba(251, 146, 60, 0.18), transparent 70%)',
    accentText: 'text-amber-200',
    bar: 'bg-amber-300',
    swatch: 'bg-amber-500',
  },
  rose: {
    label: 'Crimson Slate',
    surface: 'bg-gradient-to-br from-[#1a1019] via-[#381626] to-[#521b35]',
    glow: 'radial-gradient(ellipse 60% 80% at 88% 12%, rgba(251, 113, 133, 0.30), transparent 70%)',
    secondaryGlow: 'radial-gradient(ellipse 50% 60% at 12% 95%, rgba(192, 132, 252, 0.16), transparent 70%)',
    accentText: 'text-rose-200',
    bar: 'bg-rose-300',
    swatch: 'bg-rose-500',
  },
  emerald: {
    label: 'Forest Emerald',
    surface: 'bg-gradient-to-br from-[#0b1b16] via-[#0f3326] to-[#134e37]',
    glow: 'radial-gradient(ellipse 60% 80% at 88% 12%, rgba(52, 211, 153, 0.30), transparent 70%)',
    secondaryGlow: 'radial-gradient(ellipse 50% 60% at 12% 95%, rgba(45, 212, 191, 0.16), transparent 70%)',
    accentText: 'text-emerald-200',
    bar: 'bg-emerald-300',
    swatch: 'bg-emerald-500',
  },
};

interface AimsCarouselProps {
  aims: AimItem[];
  slideSeconds?: number;
  onManageAims?: () => void;
  preview?: boolean;
}

function AimCarTrack({
  accent,
  durationSeconds,
  slideKey,
  synced,
  paused,
}: {
  accent: AimAccent;
  durationSeconds: number;
  slideKey: string;
  synced: boolean;
  paused: boolean;
}) {
  const accentHex =
    accent === 'teal'
      ? { bodyA: '#2dd4bf', bodyB: '#0f766e', glow: '#5eead4' }
      : accent === 'violet'
      ? { bodyA: '#c4b5fd', bodyB: '#6d28d9', glow: '#ddd6fe' }
      : accent === 'amber'
      ? { bodyA: '#fcd34d', bodyB: '#d97706', glow: '#fde68a' }
      : accent === 'rose'
      ? { bodyA: '#fda4af', bodyB: '#e11d48', glow: '#fecdd3' }
      : accent === 'emerald'
      ? { bodyA: '#6ee7b7', bodyB: '#059669', glow: '#a7f3d0' }
      : { bodyA: '#a5b4fc', bodyB: '#4f46e5', glow: '#c7d2fe' };

  const playState = paused ? 'paused' : 'running';

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative h-9 sm:h-10 w-full overflow-hidden border-t border-white/10 bg-gradient-to-b from-black/10 to-black/30"
    >
      {/* Subtle scrolling dashed lane markings */}
      <div
        className="kon-road-scroll absolute inset-x-0 bottom-[7px] h-[2px] flex items-center"
        style={{
          width: 'calc(100% + 64px)',
          backgroundImage:
            'repeating-linear-gradient(90deg, rgba(255,255,255,0.28) 0 18px, transparent 18px 64px)',
          animationPlayState: playState,
        }}
      />

      {/* Full-width GPU-translated car carrier */}
      <div
        key={synced ? `car-${slideKey}-${durationSeconds}` : 'car-cruise'}
        className={`${synced ? 'kon-aim-car-drive' : 'kon-aim-car-cruise'} absolute inset-y-0 left-0 w-full flex items-end pb-[5px]`}
        style={
          synced
            ? {
                animationDuration: `${durationSeconds}s`,
                animationPlayState: playState,
              }
            : { animationPlayState: playState }
        }
      >
        <div className="relative flex items-center -ml-6">
          {/* Speed streak wake trails behind the rear wing */}
          <div
            className="kon-car-streak mr-[-10px] flex flex-col items-end gap-[3px]"
            style={{ animationPlayState: playState }}
          >
            <span className="block h-[2px] w-11 rounded-full bg-gradient-to-l from-rose-400 via-rose-400/50 to-transparent" />
            <span className="block h-[1.5px] w-16 rounded-full bg-gradient-to-l from-white/60 via-white/25 to-transparent" />
            <span className="block h-[1.5px] w-8 rounded-full bg-gradient-to-l from-sky-300/70 to-transparent" />
          </div>

          {/* Sculpted Aerodynamic GT Sports Racer SVG */}
          <svg
            viewBox="0 0 132 42"
            className="w-[94px] sm:w-[110px] h-[30px] sm:h-[34px] overflow-visible drop-shadow-[0_4px_8px_rgba(0,0,0,0.45)]"
          >
            <defs>
              <linearGradient id={`car_body_${accent}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={accentHex.bodyB} />
                <stop offset="48%" stopColor={accentHex.bodyA} />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0.96" />
              </linearGradient>
              <linearGradient id={`car_beam_${accent}`} x1="0%" y1="50%" x2="100%" y2="50%">
                <stop offset="0%" stopColor={accentHex.glow} stopOpacity="0.72" />
                <stop offset="55%" stopColor="#ffffff" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="car_glass" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#0f172a" />
                <stop offset="55%" stopColor="#1e293b" />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.65" />
              </linearGradient>
            </defs>

            {/* Headlight illumination cone */}
            <polygon points="103,24 134,17 134,34 103,29" fill={`url(#car_beam_${accent})`} />

            {/* Underbody ground shadow */}
            <ellipse cx="56" cy="37" rx="45" ry="2.6" fill="rgba(0,0,0,0.42)" />

            {/* Suspended chassis */}
            <g className="kon-car-chassis" style={{ animationPlayState: playState }}>
              {/* Rear aero wing */}
              <path d="M10 17 L19 17 L21 21 L12 21 Z" fill={accentHex.bodyB} />
              <path d="M7 15.5 L20 15.5 L18 17.5 L8 17.5 Z" fill={accentHex.bodyA} />

              {/* Main hypercar body shell */}
              <path
                d="M12 28 L14 21.5 L28 19.5 L42 12.2 C50 9.5 64 9.5 74 13 L89 19.2 L103 22 C106.5 23 107.5 26 106.5 29.5 L98 31.2 L15 31.2 Z"
                fill={`url(#car_body_${accent})`}
              />

              {/* Glass cockpit canopy */}
              <path
                d="M42.5 13.5 C50 11 63 11 71.5 14 L84 19.3 L38 19.5 Z"
                fill="url(#car_glass)"
              />

              {/* Specular roof highlight */}
              <path
                d="M44 13.2 C52 11.2 62 11.3 70 13.6"
                fill="none"
                stroke="rgba(255,255,255,0.75)"
                strokeWidth="1.1"
                strokeLinecap="round"
              />

              {/* Side aero intake & lower splitter */}
              <path d="M35 23.5 L62 23.5 L57 27 L37 27 Z" fill="rgba(15,23,42,0.42)" />
              <path d="M14 30.8 L106.5 30.5 L104 32 L15 32 Z" fill="rgba(15,23,42,0.75)" />

              {/* LED Headlight & Tail-light */}
              <path d="M98 22.8 L105 24 L103.5 25.8 L97 24.5 Z" fill="#fef08a" />
              <rect x="12.5" y="22.5" width="4.5" height="2.4" rx="1" fill="#fb7185" />
            </g>

            {/* Rear Alloy Wheel */}
            <g className="kon-car-wheel" style={{ animationPlayState: playState }}>
              <circle cx="29" cy="30.5" r="7.2" fill="#0f172a" stroke="#334155" strokeWidth="1.2" />
              <circle cx="29" cy="30.5" r="4.3" fill="none" stroke="#e2e8f0" strokeWidth="1.1" />
              <line x1="29" y1="26.2" x2="29" y2="34.8" stroke="#cbd5e1" strokeWidth="1" />
              <line x1="24.7" y1="30.5" x2="33.3" y2="30.5" stroke="#cbd5e1" strokeWidth="1" />
              <circle cx="29" cy="30.5" r="1.4" fill={accentHex.bodyA} />
            </g>

            {/* Front Alloy Wheel */}
            <g className="kon-car-wheel" style={{ animationPlayState: playState }}>
              <circle cx="86" cy="30.5" r="7.2" fill="#0f172a" stroke="#334155" strokeWidth="1.2" />
              <circle cx="86" cy="30.5" r="4.3" fill="none" stroke="#e2e8f0" strokeWidth="1.1" />
              <line x1="86" y1="26.2" x2="86" y2="34.8" stroke="#cbd5e1" strokeWidth="1" />
              <line x1="81.7" y1="30.5" x2="90.3" y2="30.5" stroke="#cbd5e1" strokeWidth="1" />
              <circle cx="86" cy="30.5" r="1.4" fill={accentHex.bodyA} />
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}

export function AimsCarousel({
  aims,
  slideSeconds = 5,
  onManageAims,
  preview = false,
}: AimsCarouselProps) {
  const safeSeconds = Math.max(3, Math.min(30, Math.round(slideSeconds || 5)));
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [hovered, setHovered] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const count = aims.length;
  const clampedIndex = count > 0 ? activeIndex % count : 0;
  const isPaused = hovered || manualPaused;

  useEffect(() => {
    if (activeIndex >= count && count > 0) {
      setActiveIndex(0);
    }
  }, [count, activeIndex]);

  useEffect(() => {
    if (preview || count <= 1 || isPaused) return;
    const id = window.setInterval(() => {
      setDirection('next');
      setActiveIndex((prev) => (prev + 1) % count);
    }, safeSeconds * 1000);
    return () => window.clearInterval(id);
  }, [preview, count, isPaused, safeSeconds, clampedIndex]);

  const goPrev = () => {
    if (count <= 1) return;
    setDirection('prev');
    setActiveIndex((prev) => (prev - 1 + count) % count);
  };

  const goNext = () => {
    if (count <= 1) return;
    setDirection('next');
    setActiveIndex((prev) => (prev + 1) % count);
  };

  const goToIndex = (idx: number) => {
    if (idx === clampedIndex) return;
    setDirection(idx > clampedIndex ? 'next' : 'prev');
    setActiveIndex(idx);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX === null || count <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? startX;
    const delta = endX - startX;
    if (Math.abs(delta) > 48) {
      if (delta < 0) goNext();
      else goPrev();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (count <= 1) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
    }
  };

  if (count === 0) {
    const style = AIM_ACCENT_STYLES.indigo;
    return (
      <section
        aria-label="Shared Institute AIMs"
        className={`relative overflow-hidden rounded-2xl ${style.surface} border border-white/15 shadow-lg shadow-slate-900/15 dark:shadow-black/45 text-white`}
      >
        <div
          className="pointer-events-none absolute inset-0 animate-aim-orb"
          style={{ backgroundImage: style.glow }}
        />
        <div
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: style.secondaryGlow }}
        />
        {/* Moving top hairline shimmer */}
        <div className="pointer-events-none absolute top-0 inset-x-0 h-px overflow-hidden" aria-hidden="true">
          <div className="h-full w-1/2 bg-gradient-to-r from-transparent via-white/55 to-transparent animate-aim-shimmer" />
        </div>

        <svg
          aria-hidden="true"
          viewBox="0 0 360 360"
          className="pointer-events-none absolute -right-20 -bottom-32 w-[300px] h-[300px] opacity-[0.11] text-white animate-aim-orbit"
        >
          <circle cx="180" cy="180" r="78" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="8 6" />
          <circle cx="180" cy="180" r="122" fill="none" stroke="currentColor" strokeWidth="1" />
          <circle cx="180" cy="180" r="162" fill="none" stroke="currentColor" strokeWidth="0.8" strokeDasharray="3 10" />
        </svg>

        <div className="relative px-6 sm:px-8 py-6 sm:py-7 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="space-y-1.5 max-w-2xl">
            <div className={`flex items-center gap-2 text-xs font-medium ${style.accentText}`}>
              <Compass className="w-3.5 h-3.5" />
              <span>Shared AIMs</span>
              <span aria-hidden="true">·</span>
              <span className="text-white/75">Visible to both aspirants</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white text-balance">
              Set the goals you are both chasing together.
            </h2>
            <p className="text-xs sm:text-sm text-white/80 leading-relaxed">
              Add your target ranks, score milestones, or daily mantras. They will slide gracefully across the top of both dashboards in real time.
            </p>
          </div>
          {onManageAims && (
            <button
              onClick={onManageAims}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-slate-900 hover:bg-indigo-50 text-xs font-semibold shadow-sm transition-all duration-150 hover:-translate-y-0.5 whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Add Shared AIMs
            </button>
          )}
        </div>
        <AimCarTrack
          accent="indigo"
          durationSeconds={safeSeconds}
          slideKey="empty"
          synced={false}
          paused={false}
        />
      </section>
    );
  }

  const current = aims[clampedIndex];
  const style = AIM_ACCENT_STYLES[current.accent] || AIM_ACCENT_STYLES.indigo;
  const daysLeft = current.targetDate ? getDaysRemaining(current.targetDate) : null;

  return (
    <section
      aria-label="Shared Institute AIMs"
      aria-roledescription="carousel"
      tabIndex={count > 1 && !preview ? 0 : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onKeyDown={handleKeyDown}
      className={`relative overflow-hidden rounded-2xl ${style.surface} border border-white/15 shadow-lg shadow-slate-900/15 dark:shadow-black/50 text-white transition-colors duration-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400`}
    >
      {/* Compositor-only ambient glow orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 animate-aim-orb"
        style={{ backgroundImage: style.glow }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: style.secondaryGlow }}
      />

      {/* Moving hairline shimmer sweep along top edge */}
      <div className="pointer-events-none absolute top-0 inset-x-0 h-[1.5px] overflow-hidden" aria-hidden="true">
        <div className="h-full w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent animate-aim-shimmer" />
      </div>

      {/* Smooth slow-rotating architectural concentric rings (GPU transform only) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 360 360"
        className="pointer-events-none absolute -right-24 -top-24 w-[340px] h-[340px] opacity-[0.12] text-white animate-aim-orbit"
      >
        <circle cx="180" cy="180" r="64" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="10 6" />
        <circle cx="180" cy="180" r="108" fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="180" cy="180" r="154" fill="none" stroke="currentColor" strokeWidth="0.8" strokeDasharray="4 10" />
        <line x1="20" y1="180" x2="340" y2="180" stroke="currentColor" strokeWidth="0.6" opacity="0.65" />
        <line x1="180" y1="20" x2="180" y2="340" stroke="currentColor" strokeWidth="0.6" opacity="0.65" />
      </svg>

      <div className={`relative px-5 sm:px-8 ${preview ? 'py-5' : 'pt-6 pb-5 sm:pt-7 sm:pb-6'}`}>
        {/* Top unboxed metadata row */}
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium ${style.accentText} min-w-0`}>
            <Compass className="w-3.5 h-3.5 shrink-0" />
            <span>{current.tag?.trim() || 'Shared AIM'}</span>
            {daysLeft !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-white/95 tabular-nums">
                  {daysLeft > 0
                    ? `${daysLeft}d remaining`
                    : daysLeft === 0
                    ? 'Target today'
                    : formatShortDate(current.targetDate!)}
                </span>
              </>
            )}
            {count > 1 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-white/75 tabular-nums">
                  {pad2(clampedIndex + 1)} / {pad2(count)}
                </span>
              </>
            )}
          </div>

          {onManageAims && !preview && (
            <button
              onClick={onManageAims}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-white/85 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Edit AIMs</span>
            </button>
          )}
        </div>

        {/* Directional Smooth Animated Slide Content (GPU transform + opacity only) */}
        <div className="overflow-hidden">
          <div
            key={`${current.id}-${clampedIndex}`}
            className={`${
              direction === 'prev' ? 'animate-aim-enter-prev' : 'animate-aim-enter'
            } min-h-[70px] sm:min-h-[82px] flex flex-col justify-center`}
          >
            <h2
              className={`font-display ${
                preview ? 'text-xl sm:text-2xl' : 'text-[23px] sm:text-[30px] lg:text-[34px]'
              } font-bold tracking-tight leading-[1.16] text-white text-balance max-w-3xl`}
            >
              {current.title}
            </h2>
            {current.subtitle?.trim() && (
              <p className="mt-2.5 text-xs sm:text-sm text-white/82 leading-relaxed max-w-2xl">
                {current.subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Bottom controls: tactile progress segments + pause/play + prev/next arrows */}
        {count > 1 && !preview && (
          <div className="mt-5 pt-4 border-t border-white/14 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 flex-1 max-w-xs" role="tablist" aria-label="Select AIM slide">
              {aims.map((item, idx) => {
                const isActive = idx === clampedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`Show AIM ${idx + 1}: ${item.title}`}
                    onClick={() => goToIndex(idx)}
                    className={`relative h-1.5 rounded-full overflow-hidden transition-all duration-300 cursor-pointer ${
                      isActive ? 'flex-1 bg-white/25' : 'w-4 bg-white/25 hover:bg-white/50'
                    }`}
                  >
                    {isActive && (
                      <span
                        key={`seg-fill-${clampedIndex}-${safeSeconds}`}
                        className={`block h-full w-full ${style.bar} animate-aim-progress`}
                        style={{
                          animationDuration: `${safeSeconds}s`,
                          animationPlayState: isPaused ? 'paused' : 'running',
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setManualPaused((p) => !p)}
                aria-label={manualPaused ? 'Resume slideshow' : 'Pause slideshow'}
                title={manualPaused ? 'Resume slideshow' : 'Pause slideshow'}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/22 text-white flex items-center justify-center transition-all duration-150 hover:scale-105 cursor-pointer"
              >
                {manualPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={goPrev}
                aria-label="Previous AIM"
                className="w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-white/12 hover:bg-white/24 text-white flex items-center justify-center transition-all duration-150 hover:-translate-x-0.5 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="Next AIM"
                className="w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-white/12 hover:bg-white/24 text-white flex items-center justify-center transition-all duration-150 hover:translate-x-0.5 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Cool GPU-accelerated sports car animation lane */}
      <AimCarTrack
        accent={current.accent || 'indigo'}
        durationSeconds={safeSeconds}
        slideKey={`${current.id}-${clampedIndex}`}
        synced={count > 1 && !preview}
        paused={isPaused}
      />

      {/* Ultra-smooth GPU scaleX timing track */}
      {count > 1 && !preview && (
        <div className="h-[3px] w-full bg-white/10 overflow-hidden" aria-hidden="true">
          <div
            key={`progress-${clampedIndex}-${safeSeconds}`}
            className={`h-full w-full ${style.bar} opacity-90 animate-aim-progress`}
            style={{
              animationDuration: `${safeSeconds}s`,
              animationPlayState: isPaused ? 'paused' : 'running',
            }}
          />
        </div>
      )}
    </section>
  );
}
