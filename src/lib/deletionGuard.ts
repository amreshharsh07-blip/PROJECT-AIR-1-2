export function getLocalDateKeyFromIso(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : '';
  }
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Prevents background maintenance from recreating deleted attendance/penalty
 * records after the user ran Delete All Data and refreshed the page.
 */
export function shouldAutoMarkYesterdayAbsent(params: {
  instituteCreatedAt: string;
  clearedAt?: string | null;
  yesterdayKey: string;
}): boolean {
  const { instituteCreatedAt, clearedAt, yesterdayKey } = params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yesterdayKey)) return false;

  const createdKey = getLocalDateKeyFromIso(instituteCreatedAt);
  if (!createdKey || createdKey > yesterdayKey) {
    return false;
  }

  if (clearedAt) {
    const clearedKey = getLocalDateKeyFromIso(clearedAt);
    // Do not recreate attendance or penalties for the day data was deleted or earlier.
    if (clearedKey && yesterdayKey <= clearedKey) {
      return false;
    }
  }

  return true;
}

/**
 * Prevents background Sunday maintenance from creating empty weekly reports
 * after all user data has been deleted.
 */
export function shouldAutoGenerateWeeklyReport(params: {
  taskCount: number;
  attendanceCount: number;
  backlogCount: number;
  syllabusCount?: number;
  penaltyCount: number;
}): boolean {
  return (
    params.taskCount > 0 ||
    params.attendanceCount > 0 ||
    params.backlogCount > 0 ||
    (params.syllabusCount ?? 0) > 0 ||
    params.penaltyCount > 0
  );
}

export function isDeletionInProgressStatus(status: string | null | undefined): boolean {
  return status === 'approved';
}

export function summarizeDeletionFailures(failedCollections: string[]): string {
  const unique = Array.from(new Set(failedCollections.filter(Boolean)));
  if (unique.length === 0) return '';
  return `Cloud deletion incomplete (${unique.join(', ')}). Check your connection and retry Delete All Data so deleted records cannot reappear.`;
}
