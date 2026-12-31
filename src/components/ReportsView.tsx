import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FileDown, FilePlus2 } from 'lucide-react';
import { useInstitute } from '../contexts/InstituteContext';
import {
  downloadFile,
  formatShortDate,
  getActiveSyllabusCheckpoints,
  getDateKey,
  getSlotLabel,
  getSyllabusCompletion,
  getTaskPointsForStudent,
  getVillainPowerForOwner,
  getWeekStartDate,
} from '../lib/utils';

export function ReportsView() {
  const {
    institute,
    members,
    tasks,
    attendance,
    backlogs,
    syllabus,
    villains,
    reports,
    generateWeeklyReport,
    showToast,
  } = useInstitute();
  const [rangeStart, setRangeStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return getDateKey(d);
  });
  const [rangeEnd, setRangeEnd] = useState(getDateKey());
  const [generating, setGenerating] = useState(false);

  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const summaryMetrics = useMemo(() => {
    const metricsFor = (uid: string) => {
      if (!uid) return { pts: 0, attPct: 0, cleared: 0, sylPct: 0, villain: 0 };
      const pts = tasks
        .filter((t) => t.status === 'active' && t.dateKey >= rangeStart && t.dateKey <= rangeEnd && t.completedBy?.[uid])
        .reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0);
      const att = attendance.filter((a) => a.uid === uid && a.dateKey >= rangeStart && a.dateKey <= rangeEnd);
      const attPct = att.length ? Math.round((att.filter((a) => a.status === 'present').length / att.length) * 100) : 0;
      const cleared = backlogs
        .filter(
          (b) =>
            b.uid === uid &&
            b.status === 'cleared' &&
            b.updatedAt.slice(0, 10) >= rangeStart &&
            b.updatedAt.slice(0, 10) <= rangeEnd
        )
        .reduce((s, b) => s + (typeof b.count === 'number' ? b.count : 1), 0);
      const syl = syllabus.filter((s) => s.uid === uid);
      const sylPct = getSyllabusCompletion(syl, getActiveSyllabusCheckpoints(institute)).pct;
      const vActive = villains.find((v) => v.status === 'active' && (v.ownerUid === uid || !v.ownerUid));
      const villain = getVillainPowerForOwner(vActive, uid);
      return { pts, attPct, cleared, sylPct, villain };
    };
    return { m1: metricsFor(s1Uid), m2: metricsFor(s2Uid) };
  }, [s1Uid, s2Uid, tasks, attendance, backlogs, syllabus, villains, institute, rangeStart, rangeEnd]);

  const analyticsData = useMemo(() => {
    const { m1, m2 } = summaryMetrics;
    return [
      { metric: 'Points', student1: m1.pts, student2: m2.pts },
      { metric: 'Attendance %', student1: m1.attPct, student2: m2.attPct },
      { metric: 'Syllabus %', student1: m1.sylPct, student2: m2.sylPct },
      { metric: 'Villain Power', student1: m1.villain, student2: m2.villain },
      { metric: 'Backlogs Cleared', student1: m1.cleared, student2: m2.cleared },
    ];
  }, [summaryMetrics]);

  const dailyPointsTrend = useMemo(() => {
    const days: { date: string; student1: number; student2: number }[] = [];
    const cur = new Date(rangeStart + 'T00:00:00');
    const end = new Date(rangeEnd + 'T00:00:00');
    let guard = 0;
    while (cur <= end && guard < 31) {
      const k = getDateKey(cur);
      const sumFor = (uid: string) =>
        uid
          ? tasks
              .filter((t) => t.status === 'active' && t.dateKey === k && t.completedBy?.[uid])
              .reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0)
          : 0;
      days.push({
        date: k.slice(5),
        student1: sumFor(s1Uid),
        student2: sumFor(s2Uid),
      });
      cur.setDate(cur.getDate() + 1);
      guard++;
    }
    return days;
  }, [tasks, s1Uid, s2Uid, rangeStart, rangeEnd]);

  const handleGenerateNow = async () => {
    setGenerating(true);
    try {
      await generateWeeklyReport(getWeekStartDate(new Date()));
      showToast('Weekly report generated and archived.');
    } finally {
      setGenerating(false);
    }
  };

  const handleExportCsv = () => {
    const header = `Metric,${s1Name},${s2Name}\n`;
    const rows = analyticsData.map((r) => `"${r.metric}",${r.student1},${r.student2}`).join('\n');
    downloadFile(`kon-air-analytics-${rangeStart}-to-${rangeEnd}.csv`, header + rows, 'text/csv');
    showToast('Exported CSV analytics report.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Reports &amp; Analytics
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Weekly institute reports archive every Sunday night alongside custom-range comparative graphs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button onClick={handleExportCsv} className="kon-btn-secondary">
            <FileDown className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button disabled={generating} onClick={handleGenerateNow} className="kon-btn-primary">
            <FilePlus2 className="w-3.5 h-3.5" />
            {generating ? 'Generating...' : 'Archive Weekly Report'}
          </button>
        </div>
      </div>

      {/* Range Filter */}
      <div className="kon-card p-4 flex flex-wrap items-center gap-3 text-xs">
        <span className="font-semibold text-slate-600 dark:text-slate-400">Custom Range</span>
        <input
          type="date"
          value={rangeStart}
          onChange={(e) => setRangeStart(e.target.value)}
          className="kon-input !w-auto font-mono !text-xs !py-1.5"
        />
        <span className="text-slate-400">to</span>
        <input
          type="date"
          value={rangeEnd}
          onChange={(e) => setRangeEnd(e.target.value)}
          className="kon-input !w-auto font-mono !text-xs !py-1.5"
        />
      </div>

      {/* KPI Comparison Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[
          { label: 'Earned Points', v1: `${summaryMetrics.m1.pts}`, v2: `${summaryMetrics.m2.pts}`, unit: 'pts' },
          { label: 'Attendance', v1: `${summaryMetrics.m1.attPct}%`, v2: `${summaryMetrics.m2.attPct}%`, unit: '' },
          { label: 'Syllabus Done', v1: `${summaryMetrics.m1.sylPct}%`, v2: `${summaryMetrics.m2.sylPct}%`, unit: '' },
          { label: 'Active Villain', v1: `${summaryMetrics.m1.villain}`, v2: `${summaryMetrics.m2.villain}`, unit: 'pwr' },
        ].map((card) => (
          <div key={card.label} className="kon-card p-4 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {card.label}
            </div>
            <div className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate font-medium text-indigo-600 dark:text-indigo-400">{s1Name}</span>
                <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                  {card.v1} <span className="text-[10px] font-normal text-slate-400">{card.unit}</span>
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate font-medium text-teal-700 dark:text-teal-400">{s2Name}</span>
                <span className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100 tabular-nums">
                  {card.v2} <span className="text-[10px] font-normal text-slate-400">{card.unit}</span>
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Comparison Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="kon-card p-5">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Comparative Performance Overview
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analyticsData} barGap={6}>
                <defs>
                  <linearGradient id="konBarS1" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366F1" stopOpacity={1} />
                    <stop offset="100%" stopColor="#4338CA" stopOpacity={0.85} />
                  </linearGradient>
                  <linearGradient id="konBarS2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#14B8A6" stopOpacity={1} />
                    <stop offset="100%" stopColor="#0F766E" stopOpacity={0.85} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.16} vertical={false} />
                <XAxis dataKey="metric" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(99,102,241,0.08)' }}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.22)',
                    borderRadius: '12px',
                    fontSize: '12px',
                    color: '#f8fafc',
                    boxShadow: '0 10px 25px rgba(2,6,23,0.35)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="student1" name={s1Name} fill="url(#konBarS1)" radius={[8, 8, 2, 2]} />
                <Bar dataKey="student2" name={s2Name} fill="url(#konBarS2)" radius={[8, 8, 2, 2]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="kon-card p-5">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Daily Points Momentum
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailyPointsTrend}>
                <defs>
                  <linearGradient id="konAreaS1" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366F1" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#6366F1" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="konAreaS2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#14B8A6" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#14B8A6" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#64748b" opacity={0.16} vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} domain={[0, 100]} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.22)',
                    borderRadius: '12px',
                    fontSize: '12px',
                    color: '#f8fafc',
                    boxShadow: '0 10px 25px rgba(2,6,23,0.35)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Area
                  type="monotone"
                  dataKey="student1"
                  name={s1Name}
                  stroke="#6366F1"
                  strokeWidth={2.2}
                  fill="url(#konAreaS1)"
                />
                <Area
                  type="monotone"
                  dataKey="student2"
                  name={s2Name}
                  stroke="#14B8A6"
                  strokeWidth={2.2}
                  fill="url(#konAreaS2)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Permanently Archived Sunday Reports */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Archived Weekly Institute Reports ({reports.length})
        </h2>
        {reports.length === 0 ? (
          <div className="kon-card p-6 text-xs text-slate-500 dark:text-slate-400">
            Weekly reports generate automatically every Sunday night at 8:00 PM or manually above.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[...reports]
              .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
              .map((rep) => (
                <div key={rep.id} className="kon-card kon-card-hover p-5 space-y-3">
                  <div className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Week of {formatShortDate(rep.startDate)} — {formatShortDate(rep.endDate)}
                  </div>
                  <div className="space-y-2 text-xs">
                    {Object.values(rep.summary || {}).map((st) => (
                      <div
                        key={st.uid}
                        className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap justify-between gap-2"
                      >
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{st.name}</span>
                        <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                          {st.weeklyPoints} pts · {st.attendancePercent}% att · {st.syllabusPercent}% syl ·{' '}
                          {st.villainPower} vil
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
