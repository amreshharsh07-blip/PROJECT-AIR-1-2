import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useInstitute } from '../contexts/InstituteContext';
import { CalendarEventDoc } from '../lib/types';
import { formatShortDate, getDateKey, getWeekStartDate } from '../lib/utils';
import { Modal } from './ui/Modal';
import { MiniCalendarModal } from './ui/MiniCalendarModal';

export function CalendarView() {
  const { institute, events, tasks, tests, user, showToast } = useInstitute();
  const [plannerMode, setPlannerMode] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [selectedDate, setSelectedDate] = useState(getDateKey());
  const [scopeFilter, setScopeFilter] = useState<'all' | 'shared' | 'personal'>('all');

  const [showForm, setShowForm] = useState(false);
  const [showMiniCal, setShowMiniCal] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dateKey, setDateKey] = useState(getDateKey());
  const [time, setTime] = useState('');
  const [scope, setScope] = useState<'shared' | 'personal'>('shared');
  const [category, setCategory] = useState<CalendarEventDoc['category']>('event');
  const [saving, setSaving] = useState(false);

  const instituteId = institute?.id || '';
  const uid = user?.uid || '';

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instituteId || !uid || !title.trim() || saving) return;
    setSaving(true);
    const id = `ev_${Date.now()}`;
    const now = new Date().toISOString();
    try {
      await setDoc(doc(db, `institutes/${instituteId}/events`, id), {
        title: title.trim().slice(0, 140),
        description: description.trim().slice(0, 500),
        dateKey,
        time: time.slice(0, 10),
        scope,
        ownerUid: uid,
        category,
        createdAt: now,
        updatedAt: now,
      });
      setTitle('');
      setDescription('');
      setShowForm(false);
      showToast('Calendar event added.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `institutes/${instituteId}/events/${id}`);
    } finally {
      setSaving(false);
    }
  };

  const visibleRange = useMemo(() => {
    const base = new Date(selectedDate + 'T00:00:00');
    if (plannerMode === 'daily') return { start: selectedDate, end: selectedDate };
    if (plannerMode === 'weekly') {
      const s = getWeekStartDate(base);
      const e = new Date(s);
      e.setDate(s.getDate() + 6);
      return { start: getDateKey(s), end: getDateKey(e) };
    }
    const ym = selectedDate.slice(0, 7);
    return { start: `${ym}-01`, end: `${ym}-31` };
  }, [plannerMode, selectedDate]);

  const combinedItems = useMemo(() => {
    const items: {
      id: string;
      title: string;
      dateKey: string;
      category: string;
      scope: string;
      removable: boolean;
      meta: string;
    }[] = [];

    events.forEach((ev) => {
      if (scopeFilter !== 'all' && ev.scope !== scopeFilter) return;
      if (ev.dateKey >= visibleRange.start && ev.dateKey <= visibleRange.end) {
        items.push({
          id: ev.id,
          title: ev.title,
          dateKey: ev.dateKey,
          category: ev.category,
          scope: ev.scope,
          removable: ev.ownerUid === uid || ev.scope === 'shared',
          meta: ev.time || ev.description || '',
        });
      }
    });

    tasks.forEach((t) => {
      if (t.status !== 'active') return;
      if (t.frequency && t.frequency !== 'daily') return;
      if (scopeFilter !== 'all' && t.scope !== scopeFilter) return;
      if (t.dateKey >= visibleRange.start && t.dateKey <= visibleRange.end) {
        items.push({
          id: `t_${t.id}`,
          title: t.title,
          dateKey: t.dateKey,
          category: 'task deadline',
          scope: t.scope,
          removable: false,
          meta: `${t.points} pts · ${t.priority}`,
        });
      }
    });

    tests.forEach((test) => {
      const d = (test.scheduledFor || test.createdAt).slice(0, 10);
      if (d >= visibleRange.start && d <= visibleRange.end && test.status === 'published') {
        items.push({
          id: `test_${test.id}`,
          title: test.title,
          dateKey: d,
          category: 'test',
          scope: 'shared',
          removable: false,
          meta: `${test.subject} · ${test.durationMinutes} min`,
        });
      }
    });

    return items.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [events, tasks, tests, scopeFilter, visibleRange, uid]);

  const miniCalMarkers = useMemo(() => {
    const map: Record<string, { dotClass: string; cellClass?: string; title?: string }> = {};
    events.forEach((ev) => {
      if (scopeFilter !== 'all' && ev.scope !== scopeFilter) return;
      map[ev.dateKey] =
        ev.category === 'holiday'
          ? { dotClass: 'bg-amber-500', cellClass: 'border-amber-300/70 dark:border-amber-800/70 bg-amber-500/[0.08] text-amber-800 dark:text-amber-200', title: ev.title }
          : ev.category === 'exam'
          ? { dotClass: 'bg-rose-500', cellClass: 'border-rose-300/70 dark:border-rose-800/70 bg-rose-500/[0.08] text-rose-800 dark:text-rose-200', title: ev.title }
          : { dotClass: 'bg-indigo-500', cellClass: 'border-indigo-300/70 dark:border-indigo-800/70 bg-indigo-500/[0.08] text-indigo-800 dark:text-indigo-200', title: ev.title };
    });
    tests.forEach((test) => {
      if (test.status !== 'published') return;
      const d = (test.scheduledFor || test.createdAt).slice(0, 10);
      map[d] = {
        dotClass: 'bg-rose-500',
        cellClass: 'border-rose-300/70 dark:border-rose-800/70 bg-rose-500/[0.08] text-rose-800 dark:text-rose-200',
        title: test.title,
      };
    });
    tasks.forEach((t) => {
      if (t.status !== 'active' || (t.frequency && t.frequency !== 'daily')) return;
      if (scopeFilter !== 'all' && t.scope !== scopeFilter) return;
      if (!map[t.dateKey]) {
        map[t.dateKey] = {
          dotClass: 'bg-teal-500',
          cellClass: 'border-teal-300/70 dark:border-teal-800/70 bg-teal-500/[0.08] text-teal-800 dark:text-teal-200',
          title: t.title,
        };
      }
    });
    return map;
  }, [events, tests, tasks, scopeFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Calendar &amp; Planning
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
            Daily, weekly, and monthly planners combining holidays, tests, task deadlines, events, and reminders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button onClick={() => setShowMiniCal(true)} className="kon-btn-secondary">
            <CalendarDays className="w-4 h-4" />
            Mini Calendar
          </button>
          <button onClick={() => setShowForm(true)} className="kon-btn-primary">
            <Plus className="w-4 h-4" />
            Add Event / Reminder
          </button>
        </div>
      </div>

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        title="Add Event / Reminder"
        subtitle="Schedule holidays, exams, deadlines, or reminders on the shared or personal calendar."
        size="lg"
      >
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Title</label>
            <input
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Institute Revision Holiday"
              className="kon-input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as CalendarEventDoc['category'])}
              className="kon-input"
            >
              <option value="event">Academic Event</option>
              <option value="holiday">Institute Holiday</option>
              <option value="exam">Exam / Test</option>
              <option value="deadline">Deadline</option>
              <option value="reminder">Custom Reminder</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Date</label>
            <input
              type="date"
              required
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              className="kon-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Time (optional)
            </label>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="kon-input font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Calendar</label>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as 'shared' | 'personal')}
              className="kon-input"
            >
              <option value="shared">Shared Institute Calendar</option>
              <option value="personal">Personal Calendar</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <input
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Description (optional)"
              className="kon-input"
            />
          </div>
          <div className="sm:col-span-3 flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
            <button type="button" onClick={() => setShowForm(false)} className="kon-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="kon-btn-primary disabled:opacity-50">
              {saving ? 'Saving...' : 'Save Event'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="kon-seg">
            {(['daily', 'weekly', 'monthly'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPlannerMode(m)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize transition-all cursor-pointer ${
                  plannerMode === m
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          <div className="kon-seg">
            {(['all', 'shared', 'personal'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setScopeFilter(s)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-all cursor-pointer ${
                  scopeFilter === s
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => {
            if (e.target.value) setSelectedDate(e.target.value);
          }}
          className="kon-input !w-auto font-mono !text-xs !py-1.5"
        />
      </div>

      {/* Agenda */}
      <section className="kon-card divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
        <div className="px-5 py-3 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900/40">
          Showing {formatShortDate(visibleRange.start)} — {formatShortDate(visibleRange.end)} (
          {combinedItems.length} items)
        </div>
        {combinedItems.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No scheduled items in this window.
          </p>
        ) : (
          combinedItems.map((it) => (
            <div
              key={it.id}
              className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/25 transition-colors"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {it.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                  {formatShortDate(it.dateKey)} · {it.category} · {it.scope}
                  {it.meta ? ` · ${it.meta}` : ''}
                </div>
              </div>
              {it.removable && (
                <button
                  onClick={async () => {
                    try {
                      await deleteDoc(doc(db, `institutes/${instituteId}/events`, it.id));
                      showToast('Calendar event deleted.');
                    } catch (err) {
                      handleFirestoreError(err, OperationType.DELETE, `institutes/${instituteId}/events/${it.id}`);
                    }
                  }}
                  aria-label="Delete event"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))
        )}
      </section>

      <MiniCalendarModal
        open={showMiniCal}
        onClose={() => setShowMiniCal(false)}
        selectedDate={selectedDate}
        onSelectDate={(d) => {
          setSelectedDate(d);
          setDateKey(d);
        }}
        title="Calendar Overview"
        markers={miniCalMarkers}
        legend={[
          { dotClass: 'bg-indigo-500', label: 'Event' },
          { dotClass: 'bg-amber-500', label: 'Holiday' },
          { dotClass: 'bg-rose-500', label: 'Test / Exam' },
          { dotClass: 'bg-teal-500', label: 'Daily Task' },
        ]}
      />
    </div>
  );
}
