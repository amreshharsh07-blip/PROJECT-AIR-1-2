import { Difficulty, InstituteDoc, MemberDoc, Priority, SyllabusCheckpoint, SyllabusDoc, TaskDoc, TaskSubject } from './types';
import { DEFAULT_SYLLABUS_CHECKPOINTS, SYLLABUS_CHECKS } from './constants';

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getYesterdayDateKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return getDateKey(d);
}

export function getWeekStartDate(date = new Date()): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  d.setDate(d.getDate() + diff);
  return d;
}

export function getWeekKey(date = new Date()): string {
  const start = getWeekStartDate(date);
  return getDateKey(start);
}

export function getMonthKey(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function getDaysRemaining(targetDate: string): number {
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const parts = targetDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 0;
  const t1 = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
  return Math.ceil((t1 - t0) / 86400000);
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'KA';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function getSlotLabel(
  slot: 1 | 2,
  institute: InstituteDoc | null,
  members: MemberDoc[]
): string {
  const member = members.find((m) => m.slot === slot);
  const raw =
    (member?.displayName && member.displayName.trim()) ||
    (slot === 1 ? institute?.student1Name?.trim() : institute?.student2Name?.trim()) ||
    '';
  if (raw) return raw;
  return slot === 1 ? 'Student 1 (Set Name)' : institute?.student2Uid ? 'Student 2 (Set Name)' : 'Student 2 (Awaiting Join)';
}

export function getStudentNameByUid(
  uid: string | undefined,
  institute: InstituteDoc | null,
  members: MemberDoc[]
): string {
  if (!uid) return 'Unassigned';
  const m = members.find((x) => x.uid === uid);
  if (m?.displayName?.trim()) return m.displayName.trim();
  if (institute?.student1Uid === uid) return institute.student1Name?.trim() || 'Student 1 (Set Name)';
  if (institute?.student2Uid === uid) return institute.student2Name?.trim() || 'Student 2 (Set Name)';
  return 'Student';
}

const PRIORITY_WEIGHT: Record<Priority, number> = {
  High: 3,
  Medium: 2,
  Low: 1,
};

export function taskWeight(priority: Priority, _difficulty?: Difficulty): number {
  return PRIORITY_WEIGHT[priority] ?? 2;
}

/**
 * Largest-remainder rounding guaranteeing that active daily tasks
 * for a student ALWAYS sum to EXACTLY 100 points using priority weights
 * (High = 3, Medium = 2, Low = 1).
 */
export function allocateExact100Points(
  tasks: Pick<TaskDoc, 'id' | 'priority' | 'difficulty'>[]
): Record<string, number> {
  const result: Record<string, number> = {};
  if (tasks.length === 0) return result;

  const weights = tasks.map((t) => ({ id: t.id, w: taskWeight(t.priority, t.difficulty) }));
  const totalWeight = weights.reduce((sum, item) => sum + item.w, 0);
  if (totalWeight <= 0) return result;

  const raw = weights.map((item) => {
    const exact = (item.w / totalWeight) * 100;
    const floored = Math.floor(exact);
    return { id: item.id, floored, remainder: exact - floored };
  });

  let remainderSum = 100 - raw.reduce((s, r) => s + r.floored, 0);
  raw.sort((a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id));

  for (let i = 0; i < raw.length; i++) {
    const add = remainderSum > 0 ? 1 : 0;
    result[raw[i].id] = raw[i].floored + add;
    if (remainderSum > 0) remainderSum -= 1;
  }

  return result;
}

export function getTaskPointsForStudent(task: TaskDoc, uid: string): number {
  if (task.completedBy?.[uid] && typeof task.lockedPoints?.[uid] === 'number') {
    return task.lockedPoints[uid];
  }
  return task.points ?? 0;
}

export const VILLAIN_LEVELS: {
  level: 1 | 2 | 3 | 4 | 5;
  name: 'Awakening' | 'Evolved' | 'Dominant' | 'Nightmare' | 'Final Form';
  minPower: number;
  maxPower: number | null;
  description: string;
}[] = [
  {
    level: 1,
    name: 'Awakening',
    minPower: 0,
    maxPower: 39,
    description: 'Dormant shadow armor awakening from early lapses.',
  },
  {
    level: 2,
    name: 'Evolved',
    minPower: 40,
    maxPower: 89,
    description: 'Energy fractures ignite across the crown and pauldrons.',
  },
  {
    level: 3,
    name: 'Dominant',
    minPower: 90,
    maxPower: 139,
    description: 'Orbital halo ring locks in as dominance builds.',
  },
  {
    level: 4,
    name: 'Nightmare',
    minPower: 140,
    maxPower: 189,
    description: 'Bladed void wings unfold with storm-tier plasma aura.',
  },
  {
    level: 5,
    name: 'Final Form',
    minPower: 190,
    maxPower: null,
    description: 'Maximum sovereign form — dual rings, full wings, and astral surge.',
  },
];

export function getVillainLevel(rawPower: number): {
  level: 1 | 2 | 3 | 4 | 5;
  name: 'Awakening' | 'Evolved' | 'Dominant' | 'Nightmare' | 'Final Form';
  minPower: number;
  maxPower: number | null;
  nextThreshold: number | null;
  progressPct: number;
  description: string;
} {
  const power = Math.max(0, Number.isFinite(rawPower) ? rawPower : 0);
  let tier = VILLAIN_LEVELS[0];
  for (const candidate of VILLAIN_LEVELS) {
    if (power >= candidate.minPower) tier = candidate;
  }
  const nextThreshold = tier.maxPower !== null ? tier.maxPower + 1 : null;
  const progressPct =
    nextThreshold === null
      ? 100
      : Math.min(100, Math.max(0, Math.round(((power - tier.minPower) / (nextThreshold - tier.minPower)) * 100)));
  return {
    ...tier,
    nextThreshold,
    progressPct,
  };
}

export function getVillainPowerForOwner(
  villain: { ownerUid?: string; powerByStudent?: Record<string, number>; totalAbsorbed?: number } | null | undefined,
  uid: string
): number {
  if (!villain) return 0;
  if (typeof villain.powerByStudent?.[uid] === 'number') {
    return villain.powerByStudent[uid];
  }
  if (villain.ownerUid && villain.ownerUid === uid && typeof villain.totalAbsorbed === 'number') {
    return villain.totalAbsorbed;
  }
  return 0;
}

export function formatBytes(bytes: number): string {
  const b = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (b >= GB) return `${(b / GB).toFixed(2)} GB`;
  if (b >= MB) return `${(b / MB).toFixed(2)} MB`;
  return `${(b / KB).toFixed(1)} KB`;
}

export function formatDurationCountdown(msRemaining: number): string {
  if (!Number.isFinite(msRemaining) || msRemaining <= 0) return 'Expired';
  const totalSeconds = Math.floor(msRemaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (days > 0) return `${days}d ${pad2(hours)}h ${pad2(mins)}m`;
  if (hours > 0) return `${pad2(hours)}h ${pad2(mins)}m ${pad2(secs)}s`;
  return `${pad2(mins)}m ${pad2(secs)}s`;
}

export function formatShortDate(isoOrKey: string): string {
  if (!isoOrKey) return '—';
  const datePart = isoOrKey.slice(0, 10);
  const parts = datePart.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoOrKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return formatShortDate(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimeRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${pad2(mins)}:${pad2(secs)}`;
}

export function downloadFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const BUILTIN_CHECK_SET = new Set<string>(SYLLABUS_CHECKS);

export function isBuiltinSyllabusCheck(
  key: string
): key is (typeof SYLLABUS_CHECKS)[number] {
  return BUILTIN_CHECK_SET.has(key);
}

export function getActiveSyllabusCheckpoints(institute: InstituteDoc | null): SyllabusCheckpoint[] {
  const custom = institute?.syllabusCheckpoints;
  if (Array.isArray(custom) && custom.length > 0) {
    return custom;
  }
  return DEFAULT_SYLLABUS_CHECKPOINTS;
}

export function isSyllabusCheckpointDone(doc: SyllabusDoc, key: string): boolean {
  if (isBuiltinSyllabusCheck(key)) {
    return Boolean(doc[key]);
  }
  return Boolean(doc.extraChecks?.[key]);
}

export function getSyllabusCompletion(
  items: SyllabusDoc[],
  checkpoints: SyllabusCheckpoint[]
): { done: number; total: number; pct: number } {
  if (items.length === 0 || checkpoints.length === 0) {
    return { done: 0, total: 0, pct: 0 };
  }
  const total = items.length * checkpoints.length;
  const done = items.reduce(
    (sum, item) => sum + checkpoints.reduce((acc, cp) => acc + Number(isSyllabusCheckpointDone(item, cp.key)), 0),
    0
  );
  return { done, total, pct: Math.round((done / total) * 100) };
}

export interface SubjectTheme {
  text: string;
  badge: string;
  rowTint: string;
  leftBar: string;
  dot: string;
}

const SUBJECT_THEMES: Record<TaskSubject, SubjectTheme> = {
  Physics: {
    text: 'text-sky-700 dark:text-sky-300',
    badge: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30',
    rowTint: 'bg-sky-500/[0.045] hover:bg-sky-500/[0.08] dark:bg-sky-500/[0.06] dark:hover:bg-sky-500/[0.1]',
    leftBar: 'border-l-4 border-l-sky-500',
    dot: 'bg-sky-500',
  },
  Chemistry: {
    text: 'text-emerald-700 dark:text-emerald-300',
    badge: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    rowTint: 'bg-emerald-500/[0.045] hover:bg-emerald-500/[0.08] dark:bg-emerald-500/[0.06] dark:hover:bg-emerald-500/[0.1]',
    leftBar: 'border-l-4 border-l-emerald-500',
    dot: 'bg-emerald-500',
  },
  Mathematics: {
    text: 'text-violet-700 dark:text-violet-300',
    badge: 'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/30',
    rowTint: 'bg-violet-500/[0.045] hover:bg-violet-500/[0.08] dark:bg-violet-500/[0.06] dark:hover:bg-violet-500/[0.1]',
    leftBar: 'border-l-4 border-l-violet-500',
    dot: 'bg-violet-500',
  },
  General: {
    text: 'text-amber-700 dark:text-amber-300',
    badge: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
    rowTint: 'bg-amber-500/[0.045] hover:bg-amber-500/[0.08] dark:bg-amber-500/[0.06] dark:hover:bg-amber-500/[0.1]',
    leftBar: 'border-l-4 border-l-amber-500',
    dot: 'bg-amber-500',
  },
};

export function getSubjectTheme(subject?: string): SubjectTheme {
  if (subject === 'Physics' || subject === 'Chemistry' || subject === 'Mathematics' || subject === 'General') {
    return SUBJECT_THEMES[subject];
  }
  return SUBJECT_THEMES.General;
}
