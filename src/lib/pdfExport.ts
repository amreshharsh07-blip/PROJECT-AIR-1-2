import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AttendanceDoc,
  BacklogDoc,
  CalendarEventDoc,
  DoubtDoc,
  InstituteDoc,
  MemberDoc,
  MistakeDoc,
  NoticeDoc,
  PenaltyLogDoc,
  RevisionDoc,
  SyllabusDoc,
  TargetDoc,
  TaskDoc,
  TestAttemptDoc,
  TestPaperDoc,
  VillainDoc,
  WeeklyReportDoc,
} from './types';
import {
  formatShortDate,
  getDateKey,
  getSlotLabel,
  getStudentNameByUid,
  getTaskPointsForStudent,
  getVillainLevel,
  getVillainPowerForOwner,
} from './utils';

export type ExportTabKey =
  | 'overview'
  | 'tasks'
  | 'villains'
  | 'attendance'
  | 'backlogs'
  | 'tests'
  | 'doubts'
  | 'calendar'
  | 'revisions'
  | 'mistakes'
  | 'targets'
  | 'notices'
  | 'reports';

export const EXPORT_TAB_OPTIONS: { key: ExportTabKey; label: string; desc: string }[] = [
  { key: 'overview', label: 'Institute Overview & KPIs', desc: 'Both students summary, points, streaks' },
  { key: 'tasks', label: 'Daily Tasks', desc: 'Personal & shared tasks with 100-pt allocations' },
  { key: 'villains', label: 'Villains & Penalty History', desc: 'Active & archived 3D villains + logs' },
  { key: 'attendance', label: 'Attendance', desc: 'Daily presence/absence records' },
  { key: 'backlogs', label: 'Backlogs', desc: 'Pending & cleared backlog counts' },
  { key: 'tests', label: 'Test Centre', desc: 'Papers and visible submitted attempts' },
  { key: 'doubts', label: 'Doubt Room', desc: 'Open and solved doubts' },
  { key: 'calendar', label: 'Calendar Events', desc: 'Shared events & exams' },
  { key: 'revisions', label: 'Revision Tracker', desc: 'Spaced repetition logs' },
  { key: 'mistakes', label: 'Mistakes Notebook', desc: 'Wrong & unattempted test questions' },
  { key: 'targets', label: 'Personal Questions Targets', desc: 'Question practice goals' },
  { key: 'notices', label: 'Notice Board', desc: 'Institute announcements' },
  { key: 'reports', label: 'Weekly Reports', desc: 'Historical weekly summaries' },
];

export interface PdfExportPayload {
  selectedTabs: ExportTabKey[];
  institute: InstituteDoc | null;
  members: MemberDoc[];
  tasks: TaskDoc[];
  villains: VillainDoc[];
  penaltyLogs: PenaltyLogDoc[];
  attendance: AttendanceDoc[];
  syllabus: SyllabusDoc[];
  backlogs: BacklogDoc[];
  tests: TestPaperDoc[];
  myAttempts: Record<string, TestAttemptDoc>;
  partnerAttempts: Record<string, TestAttemptDoc>;
  doubts: DoubtDoc[];
  events: CalendarEventDoc[];
  revisions: RevisionDoc[];
  mistakes: MistakeDoc[];
  targets: TargetDoc[];
  notices: NoticeDoc[];
  reports: WeeklyReportDoc[];
}

const SECTION_COLORS: Record<ExportTabKey, [number, number, number]> = {
  overview: [79, 70, 229],
  tasks: [16, 185, 129],
  villains: [124, 58, 237],
  attendance: [14, 165, 233],
  backlogs: [245, 158, 11],
  tests: [236, 72, 153],
  doubts: [99, 102, 241],
  calendar: [20, 184, 166],
  revisions: [168, 85, 247],
  mistakes: [225, 29, 72],
  targets: [234, 88, 12],
  notices: [37, 99, 235],
  reports: [15, 118, 110],
};

function ensureSpace(doc: jsPDF, y: number, needed = 28): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (y + needed > pageHeight - 16) {
    doc.addPage();
    return 18;
  }
  return y;
}

function getLastTableY(doc: jsPDF, fallback: number): number {
  const withTable = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return withTable.lastAutoTable?.finalY ?? fallback;
}

function drawSectionHeading(doc: jsPDF, title: string, color: [number, number, number], y: number): number {
  y = ensureSpace(doc, y, 22);
  doc.setFillColor(color[0], color[1], color[2]);
  doc.roundedRect(14, y, 4, 8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 21, y + 6.2);
  return y + 12;
}

export function generateInstitutePdf(payload: PdfExportPayload): string {
  const {
    selectedTabs,
    institute,
    members,
    tasks,
    villains,
    penaltyLogs,
    attendance,
    syllabus: _syllabus,
    backlogs,
    tests,
    myAttempts,
    partnerAttempts,
    doubts,
    events,
    revisions,
    mistakes,
    targets,
    notices,
    reports,
  } = payload;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const s1Uid = institute?.student1Uid || '';
  const s2Uid = institute?.student2Uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);
  const today = getDateKey();

  // Header Banner
  doc.setFillColor(24, 24, 58);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(79, 70, 229);
  doc.rect(0, 32, pageWidth * 0.65, 2.5, 'F');
  doc.setFillColor(14, 165, 233);
  doc.rect(pageWidth * 0.65, 32, pageWidth * 0.35, 2.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(255, 255, 255);
  doc.text('PROJECT AIR 1:2', 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(199, 210, 254);
  doc.text(`Institute Data Report  ·  ${s1Name} & ${s2Name}`, 14, 22.5);
  doc.text(`Generated ${formatShortDate(today)}  ·  ${selectedTabs.length} section(s)`, 14, 28);

  let y = 42;
  const studentName = (id: string) => getStudentNameByUid(id, institute, members);

  if (selectedTabs.includes('overview')) {
    y = drawSectionHeading(doc, 'Institute Overview (Both Students)', SECTION_COLORS.overview, y);
    const makeRow = (uid: string, label: string) => {
      const m = members.find((x) => x.uid === uid);
      const pts = tasks.filter((t) => t.completedBy?.[uid]).reduce((s, t) => s + getTaskPointsForStudent(t, uid), 0);
      const att = attendance.filter((a) => a.uid === uid);
      const pres = att.filter((a) => a.status === 'present').length;
      const attPct = att.length ? Math.round((pres / att.length) * 100) : 0;
      const bl = backlogs
        .filter((b) => b.uid === uid && b.status === 'pending')
        .reduce((s, b) => s + (typeof b.count === 'number' ? b.count : 1), 0);
      const vActive = villains.find((v) => v.status === 'active' && (v.ownerUid === uid || !v.ownerUid));
      const vPow = getVillainPowerForOwner(vActive, uid);
      const vLvl = getVillainLevel(vPow);
      return [label, `${pts} pts`, `${attPct}% (${pres}/${att.length})`, `${bl}`, `${vPow} (L${vLvl.level})`, `${m?.streakDays ?? 0}d`];
    };
    const rows = [makeRow(s1Uid, s1Name)];
    if (s2Uid) rows.push(makeRow(s2Uid, s2Name));
    autoTable(doc, {
      startY: y,
      head: [['Student', 'Points', 'Attendance', 'Backlogs', 'Villain Power', 'Streak']],
      body: rows,
      theme: 'grid',
      headStyles: { fillColor: SECTION_COLORS.overview, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('tasks')) {
    y = drawSectionHeading(doc, `Daily Tasks (${tasks.length})`, SECTION_COLORS.tasks, y);
    const body = [...tasks]
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      .slice(0, 120)
      .map((t) => [
        t.dateKey,
        t.title,
        t.scope === 'shared' ? 'Shared' : studentName(t.ownerUid),
        t.priority,
        `${t.points}`,
        t.scope === 'shared'
          ? `${t.completedBy?.[s1Uid] ? 'S1:✓' : 'S1:—'} ${s2Uid ? (t.completedBy?.[s2Uid] ? 'S2:✓' : 'S2:—') : ''}`
          : t.completedBy?.[t.ownerUid]
          ? 'Done'
          : 'Pending',
      ]);
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Title', 'Owner', 'Priority', 'Pts', 'Status']],
      body: body.length ? body : [['—', 'No tasks recorded', '—', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.tasks, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('villains')) {
    y = drawSectionHeading(doc, `Villains & Penalty History (${villains.length})`, SECTION_COLORS.villains, y);
    const vRows = villains.map((v) => {
      const ownerLabel = v.ownerUid ? studentName(v.ownerUid) : 'Shared (Legacy)';
      const pow = v.ownerUid
        ? getVillainPowerForOwner(v, v.ownerUid)
        : Object.values(v.powerByStudent || {}).reduce((s, n) => s + (n || 0), 0);
      const lvl = getVillainLevel(pow);
      return [
        v.name,
        ownerLabel,
        v.status,
        `${pow} (L${lvl.level} ${lvl.name})`,
        `${formatShortDate(v.startDate)} → ${formatShortDate(v.endDate)}`,
        v.endReason || (v.status === 'active' ? 'Ongoing' : 'Expired'),
      ];
    });
    autoTable(doc, {
      startY: y,
      head: [['Villain', 'Student', 'Status', 'Power / Level', 'Timeline', 'Reason']],
      body: vRows.length ? vRows : [['—', 'No villains created yet', '—', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.villains, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 6;
    if (penaltyLogs.length > 0) {
      const pRows = [...penaltyLogs]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 60)
        .map((p) => [p.dateKey, studentName(p.uid), p.reason, `+${p.points}`, p.note || '—']);
      autoTable(doc, {
        startY: y,
        head: [['Date', 'Student', 'Reason', 'Power', 'Note']],
        body: pRows,
        headStyles: { fillColor: [91, 33, 182], textColor: 255, fontSize: 8 },
        bodyStyles: { fontSize: 7.2 },
        margin: { left: 14, right: 14 },
      });
      y = getLastTableY(doc, y + 18) + 10;
    } else {
      y += 4;
    }
  }

  if (selectedTabs.includes('attendance')) {
    y = drawSectionHeading(doc, `Attendance (${attendance.length} logs)`, SECTION_COLORS.attendance, y);
    const body = [...attendance]
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      .slice(0, 120)
      .map((a) => [a.dateKey, studentName(a.uid), a.status.toUpperCase(), a.autoMarked ? 'Auto' : 'Manual', a.penaltyApplied ? 'Yes (+100)' : 'No']);
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Student', 'Status', 'Source', 'Penalty']],
      body: body.length ? body : [['—', 'No attendance logs', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.attendance, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('backlogs')) {
    y = drawSectionHeading(doc, `Backlogs (${backlogs.length})`, SECTION_COLORS.backlogs, y);
    const body = backlogs.map((b) => [
      studentName(b.uid),
      b.subject,
      b.chapter,
      b.title,
      String(typeof b.count === 'number' ? b.count : 1),
      b.status,
    ]);
    autoTable(doc, {
      startY: y,
      head: [['Student', 'Subject', 'Chapter', 'Backlog', 'Count', 'Status']],
      body: body.length ? body : [['—', 'No backlogs logged', '—', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.backlogs, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('tests')) {
    y = drawSectionHeading(doc, `Test Centre (${tests.length} papers)`, SECTION_COLORS.tests, y);
    const body = tests.map((t) => {
      const m = myAttempts[t.id];
      const p = partnerAttempts[t.id];
      return [
        t.title,
        t.subject,
        `${t.questions.length} Qs / ${t.durationMinutes}m`,
        m ? `${m.score}/${m.maxScore} (${m.accuracy}%)` : 'Not visible',
        p ? `${p.score}/${p.maxScore} (${p.accuracy}%)` : 'Blind/Pending',
      ];
    });
    autoTable(doc, {
      startY: y,
      head: [['Test', 'Subject', 'Format', 'Your Score', 'Partner Score']],
      body: body.length ? body : [['—', 'No tests created', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.tests, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('doubts')) {
    y = drawSectionHeading(doc, `Doubt Room (${doubts.length})`, SECTION_COLORS.doubts, y);
    const body = doubts.map((d) => [d.authorName, d.subject, d.title, d.status, String(d.replyCount)]);
    autoTable(doc, {
      startY: y,
      head: [['Author', 'Subject', 'Doubt', 'Status', 'Replies']],
      body: body.length ? body : [['—', 'No doubts posted', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.doubts, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('calendar')) {
    y = drawSectionHeading(doc, `Calendar Events (${events.length})`, SECTION_COLORS.calendar, y);
    const body = [...events]
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .map((e) => [e.dateKey, e.time || '—', e.title, e.category, e.scope]);
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Time', 'Title', 'Category', 'Scope']],
      body: body.length ? body : [['—', 'No events scheduled', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.calendar, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('revisions')) {
    y = drawSectionHeading(doc, `Revision Tracker (${revisions.length})`, SECTION_COLORS.revisions, y);
    const body = revisions.map((r) => [
      studentName(r.ownerUid),
      r.subject,
      r.chapter,
      formatShortDate(r.lastRevisedAt),
      formatShortDate(r.nextRevisionAt),
      `${r.revisionCount}x`,
      r.confidence,
    ]);
    autoTable(doc, {
      startY: y,
      head: [['Student', 'Subject', 'Chapter', 'Last', 'Next', 'Count', 'Conf.']],
      body: body.length ? body : [['—', 'No revisions logged', '—', '—', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.revisions, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.3 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('mistakes')) {
    y = drawSectionHeading(doc, `Mistakes Notebook (${mistakes.length})`, SECTION_COLORS.mistakes, y);
    const body = mistakes.slice(0, 80).map((m) => [
      studentName(m.ownerUid),
      m.subject,
      m.chapter,
      m.yourAnswer ? 'Wrong' : 'Unattempted',
      m.questionText.slice(0, 90),
      m.correctAnswer || '—',
    ]);
    autoTable(doc, {
      startY: y,
      head: [['Student', 'Subject', 'Chapter', 'Type', 'Question', 'Correct']],
      body: body.length ? body : [['—', 'No mistakes saved', '—', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.mistakes, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('targets')) {
    y = drawSectionHeading(doc, `Personal Questions Targets (${targets.length})`, SECTION_COLORS.targets, y);
    const body = targets.map((t) => [
      studentName(t.ownerUid),
      t.title,
      `${t.currentValue} / ${t.targetValue} ${t.unit}`,
      t.status,
    ]);
    autoTable(doc, {
      startY: y,
      head: [['Student', 'Target', 'Progress', 'Status']],
      body: body.length ? body : [['—', 'No targets set', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.targets, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('notices')) {
    y = drawSectionHeading(doc, `Notice Board (${notices.length})`, SECTION_COLORS.notices, y);
    const body = notices.map((n) => [formatShortDate(n.createdAt), n.authorName, n.title, n.body.slice(0, 140)]);
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Author', 'Title', 'Details']],
      body: body.length ? body : [['—', 'No notices posted', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.notices, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
    y = getLastTableY(doc, y + 20) + 10;
  }

  if (selectedTabs.includes('reports')) {
    y = drawSectionHeading(doc, `Weekly Reports (${reports.length})`, SECTION_COLORS.reports, y);
    const body: string[][] = [];
    reports.forEach((r) => {
      Object.values(r.summary || {}).forEach((st) => {
        body.push([
          `${formatShortDate(r.startDate)}–${formatShortDate(r.endDate)}`,
          st.name,
          `${st.weeklyPoints} pts`,
          `${st.attendancePercent}%`,
          `${st.syllabusPercent}%`,
          `${st.villainPower}`,
        ]);
      });
    });
    autoTable(doc, {
      startY: y,
      head: [['Week', 'Student', 'Points', 'Attendance', 'Syllabus', 'Villain Pow']],
      body: body.length ? body : [['—', 'No weekly reports', '—', '—', '—', '—']],
      headStyles: { fillColor: SECTION_COLORS.reports, textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.5 },
      margin: { left: 14, right: 14 },
    });
  }

  // Page footers
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `PROJECT AIR 1:2 · Confidential Academic Export · Page ${i} of ${pageCount}`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 7,
      { align: 'center' }
    );
  }

  const filename = `PROJECT-AIR-1-2-Report-${today}.pdf`;
  doc.save(filename);
  return filename;
}
