interface ProgressRingProps {
  value: number;
  max?: number;
  size?: number;
  strokeWidth?: number;
  colorClass?: string;
  label?: string;
  sublabel?: string;
}

export function ProgressRing({
  value,
  max = 100,
  size = 84,
  strokeWidth = 7,
  colorClass = 'text-indigo-600 dark:text-indigo-400',
  label,
  sublabel,
}: ProgressRingProps) {
  const clamped = Math.max(0, Math.min(max, value));
  const pct = max > 0 ? clamped / max : 0;
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct);

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200/80 dark:text-slate-800"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className={`${colorClass} transition-[stroke-dashoffset] duration-500 ease-out`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
        {label !== undefined && (
          <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
            {label}
          </span>
        )}
        {sublabel && (
          <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
}

export function KonAirMark({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="url(#konair_grad)" />
      <path d="M8.5 19.5V8.5M8.5 14.5L14.5 8.5M11.5 11.8L16.5 19.5" stroke="white" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18.5 19.5L21 12.5" stroke="#A5F3FC" strokeWidth="2.1" strokeLinecap="round" />
      <defs>
        <linearGradient id="konair_grad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4F46E5" />
          <stop offset="1" stopColor="#0F766E" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function StudentInitialAvatar({
  name,
  slot,
  photoURL,
  size = 'md',
}: {
  name: string;
  slot: 1 | 2;
  photoURL?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dims = size === 'sm' ? 'w-7 h-7 text-[11px]' : size === 'lg' ? 'w-11 h-11 text-sm' : 'w-9 h-9 text-xs';
  const palette =
    slot === 1
      ? 'bg-indigo-600/12 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300 ring-1 ring-indigo-600/20 dark:ring-indigo-400/25'
      : 'bg-teal-600/12 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300 ring-1 ring-teal-600/20 dark:ring-teal-400/25';

  const initials = name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || String(slot);

  if (photoURL) {
    return (
      <img
        src={photoURL}
        alt={name}
        referrerPolicy="no-referrer"
        className={`${dims} rounded-full object-cover shrink-0 ring-1 ring-slate-200 dark:ring-slate-700`}
      />
    );
  }

  return (
    <div className={`${dims} ${palette} rounded-full font-display font-semibold flex items-center justify-center shrink-0`}>
      {initials}
    </div>
  );
}
