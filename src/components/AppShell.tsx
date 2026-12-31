import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  CheckSquare,
  Cloud,
  CloudOff,
  FileText,
  GraduationCap,
  Grid2x2,
  LayoutDashboard,
  Layers,
  Menu,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { NavSection } from '../lib/types';
import { useInstitute } from '../contexts/InstituteContext';
import { getSlotLabel } from '../lib/utils';
import { KonAirMark, StudentInitialAvatar } from './ui/Primitives';
import { StudentProfileModal } from './StudentProfileModal';

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onOpenMoreTool: (tool: 'settings' | 'notifications' | 'aims') => void;
  children: React.ReactNode;
}

interface NavGroup {
  label: string;
  items: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'tasks', label: 'Tasks', icon: CheckSquare },
      { id: 'villains', label: 'Villains', icon: ShieldAlert },
    ],
  },
  {
    label: 'Academics',
    items: [
      { id: 'kotaSchool', label: 'KOTA SCHOOL', icon: GraduationCap },
      { id: 'syllabus', label: 'Syllabus', icon: BookOpen },
      { id: 'backlogs', label: 'Backlogs', icon: Layers },
      { id: 'tests', label: 'Test Centre', icon: FileText },
    ],
  },
  {
    label: 'Collaboration',
    items: [
      { id: 'doubts', label: 'Doubt Room', icon: MessageSquare },
      { id: 'calendar', label: 'Calendar', icon: Calendar },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    label: 'Workspace',
    items: [{ id: 'more', label: 'More Tools', icon: Grid2x2 }],
  },
];

export function AppShell({ activeSection, onSelectSection, onOpenMoreTool, children }: AppShellProps) {
  const {
    institute,
    members,
    syncState,
    notifications,
    inAppAlerts,
    dismissInAppAlert,
    user,
    isAdmin,
    toast,
    markNotificationRead,
    resetRequest,
  } = useInstitute();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [bellRingKey, setBellRingKey] = useState(0);
  const [profileUid, setProfileUid] = useState<string | null>(null);

  const myNotifs = useMemo(
    () =>
      notifications
        .filter((n) => n.targetUid === user?.uid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [notifications, user?.uid]
  );
  const unreadCount = myNotifs.filter((n) => !n.read).length;

  const s1Member = useMemo(
    () => members.find((m) => m.uid === institute?.student1Uid),
    [members, institute?.student1Uid]
  );
  const s2Member = useMemo(
    () => members.find((m) => m.uid === institute?.student2Uid),
    [members, institute?.student2Uid]
  );
  const s1Uid = institute?.student1Uid || s1Member?.uid || '';
  const s2Uid = institute?.student2Uid || s2Member?.uid || '';
  const s1Name = getSlotLabel(1, institute, members);
  const s2Name = getSlotLabel(2, institute, members);

  const pendingReset = resetRequest?.status === 'pending';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleNav = (id: NavSection) => {
    onSelectSection(id);
    setDrawerOpen(false);
  };

  const navGroups = useMemo<NavGroup[]>(() => {
    if (!isAdmin) return NAV_GROUPS;
    return [
      ...NAV_GROUPS,
      {
        label: 'Owner',
        items: [{ id: 'admin', label: 'Admin Panel', icon: ShieldCheck }],
      },
    ];
  }, [isAdmin]);

  const renderNavGroups = (isMobile = false) => (
    <div className="space-y-5">
      {navGroups.map((group) => (
        <div key={group.label}>
          <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {group.label}
          </div>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNav(item.id)}
                  className={`group relative w-full flex items-center gap-3 px-3 ${
                    isMobile ? 'py-2.5 min-h-[44px]' : 'py-2 min-h-[38px]'
                  } text-[13px] font-medium rounded-xl transition-all duration-150 whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-indigo-600/10 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-r-full bg-indigo-600 dark:bg-indigo-400"
                    />
                  )}
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      active
                        ? 'text-indigo-600 dark:text-indigo-400'
                        : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                  {item.id === 'more' && pendingReset && (
                    <AlertTriangle className="ml-auto w-3.5 h-3.5 text-amber-500 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f5f7fb] dark:bg-[#080c16] text-slate-900 dark:text-slate-100 flex flex-col relative overflow-x-clip">
      {/* Subtle Side Ambient Glow (compositor-only, very soft) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 left-0 w-40 sm:w-72 kon-side-glow-left z-0"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-y-0 right-0 w-40 sm:w-72 kon-side-glow-right z-0"
      />

      {/* Fixed Full-Width Premium Top Bar — Non-Floating Frosted Application Header */}
      <header className="fixed top-0 inset-x-0 z-40 h-15 sm:h-16 bg-white/82 dark:bg-[#0b1120]/84 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-700/60 shadow-[0_4px_24px_-12px_rgba(15,23,42,0.12)] dark:shadow-[0_6px_28px_-12px_rgba(0,0,0,0.65)]">
        {/* Moving luminous hairline sheen along the bottom edge */}
        <div className="pointer-events-none absolute bottom-0 inset-x-0 h-[1.5px] overflow-hidden" aria-hidden="true">
          <div className="h-full w-1/2 kon-header-sheen" />
        </div>

        <div className="h-full px-3 sm:px-5 lg:px-6 flex items-center justify-between gap-2 relative">
          {/* Left: Mobile menu button + refined cloud sync chip */}
          <div className="flex items-center gap-2.5 z-10 min-w-0">
            <button
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 min-w-[40px] min-h-[40px] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100/85 dark:bg-slate-800/65 border border-slate-200/70 dark:border-slate-700/50 text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
              {syncState === 'synced' && <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
              {syncState === 'syncing' && (
                <RefreshCw className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 animate-spin" />
              )}
              {(syncState === 'offline' || syncState === 'error') && (
                <CloudOff className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              )}
              <span>
                {syncState === 'synced'
                  ? 'Synced'
                  : syncState === 'syncing'
                  ? 'Syncing'
                  : syncState === 'offline'
                  ? 'Offline'
                  : 'Sync issue'}
              </span>
            </div>
          </div>

          {/* Center: Prominent Horizontally Centred Institute Brand with Smooth Moving Gradient Animation */}
          <button
            onClick={() => handleNav('dashboard')}
            className="absolute left-1/2 -translate-x-1/2 flex items-center gap-2 sm:gap-2.5 max-w-[62%] sm:max-w-none cursor-pointer group px-3 py-1 rounded-xl transition-transform duration-200 hover:scale-[1.02]"
          >
            <KonAirMark className="w-6 h-6 sm:w-7 sm:h-7 shrink-0 kon-brand-icon-float transition-transform duration-200 group-hover:scale-105" />
            <span className="font-display text-sm sm:text-base lg:text-[19px] font-extrabold tracking-[0.06em] kon-brand-glow whitespace-nowrap truncate">
              PROJECT AIR 1:2
            </span>
          </button>

          {/* Right: Notification Bell Shortcut to More Tools -> Notifications */}
          <div className="flex items-center gap-1.5 z-10">
            <button
              type="button"
              onClick={() => {
                setBellRingKey((prev) => prev + 1);
                onOpenMoreTool('notifications');
              }}
              aria-label="Open notifications"
              className="kon-notif-btn relative min-w-[40px] min-h-[40px] px-3 rounded-xl border flex items-center justify-center gap-1.5 transition-all duration-200 cursor-pointer bg-slate-100/80 dark:bg-slate-800/65 border-slate-200/80 dark:border-slate-700/60 text-slate-700 dark:text-slate-200 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 hover:-translate-y-[0.5px]"
            >
              <span aria-hidden="true" className="kon-notif-sheen-clip" />
              {bellRingKey > 0 && (
                <span key={`ripple_${bellRingKey}`} aria-hidden="true" className="kon-notif-ring-ripple" />
              )}
              <Bell
                key={`bell_${bellRingKey}`}
                className={`w-[18px] h-[18px] relative z-10 ${
                  bellRingKey > 0
                    ? 'kon-notif-bell-ring-click text-indigo-600 dark:text-indigo-300'
                    : unreadCount > 0 || pendingReset
                    ? 'kon-notif-bell-live text-indigo-600 dark:text-indigo-300'
                    : 'kon-notif-bell-hover'
                }`}
              />
              {unreadCount > 0 && (
                <span className="kon-notif-badge-live relative z-10 font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-gradient-to-r from-indigo-600 to-violet-600 text-white leading-none tabular-nums shadow-xs">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
              {unreadCount === 0 && pendingReset && (
                <AlertTriangle className="relative z-10 w-3.5 h-3.5 text-amber-500" />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex min-w-0 relative pt-15 sm:pt-16">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex flex-col w-62 shrink-0 border-r border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-[#0c1220]/80 backdrop-blur-sm sticky top-15 sm:top-16 h-[calc(100vh-3.75rem)] sm:h-[calc(100vh-4rem)] overflow-y-auto">
          <div className="px-3.5 pt-4 pb-3">
            <div className="rounded-xl bg-slate-100/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/50 p-2 space-y-1">
              <button
                type="button"
                disabled={!s1Uid}
                onClick={() => s1Uid && setProfileUid(s1Uid)}
                className="w-full flex items-center gap-2.5 min-w-0 px-2 py-1.5 rounded-lg text-left transition-all duration-150 hover:bg-white/90 dark:hover:bg-slate-700/60 hover:shadow-xs active:scale-[0.98] disabled:opacity-60 disabled:cursor-default cursor-pointer"
              >
                <StudentInitialAvatar name={s1Name} slot={1} photoURL={s1Member?.photoURL} size="sm" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">{s1Name}</span>
              </button>
              <button
                type="button"
                disabled={!s2Uid}
                onClick={() => s2Uid && setProfileUid(s2Uid)}
                className="w-full flex items-center gap-2.5 min-w-0 px-2 py-1.5 rounded-lg text-left transition-all duration-150 hover:bg-white/90 dark:hover:bg-slate-700/60 hover:shadow-xs active:scale-[0.98] disabled:opacity-60 disabled:cursor-default cursor-pointer"
              >
                <StudentInitialAvatar name={s2Name} slot={2} photoURL={s2Member?.photoURL} size="sm" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">{s2Name}</span>
              </button>
            </div>
          </div>

          <nav className="flex-1 px-3 py-2">{renderNavGroups(false)}</nav>
        </aside>

        {/* Mobile Drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-[70] lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] animate-fade-in"
              onClick={() => setDrawerOpen(false)}
            />
            <div className="animate-drawer-in relative w-72 max-w-[85vw] bg-white dark:bg-[#0d1322] h-full flex flex-col border-r border-slate-200 dark:border-slate-800 overflow-y-auto shadow-2xl">
              <div className="h-15 px-4 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <KonAirMark className="w-5 h-5 shrink-0" />
                  <span className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                    KON AIR
                  </span>
                </div>
                <button
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-3 py-3 border-b border-slate-200/70 dark:border-slate-800/80 space-y-1">
                <button
                  type="button"
                  disabled={!s1Uid}
                  onClick={() => {
                    if (!s1Uid) return;
                    setDrawerOpen(false);
                    setProfileUid(s1Uid);
                  }}
                  className="w-full flex items-center gap-2.5 min-w-0 px-2 py-2 rounded-xl text-left transition-all duration-150 hover:bg-slate-100 dark:hover:bg-slate-800/70 active:scale-[0.98] disabled:opacity-60 disabled:cursor-default cursor-pointer"
                >
                  <StudentInitialAvatar name={s1Name} slot={1} photoURL={s1Member?.photoURL} size="sm" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">{s1Name}</span>
                </button>
                <button
                  type="button"
                  disabled={!s2Uid}
                  onClick={() => {
                    if (!s2Uid) return;
                    setDrawerOpen(false);
                    setProfileUid(s2Uid);
                  }}
                  className="w-full flex items-center gap-2.5 min-w-0 px-2 py-2 rounded-xl text-left transition-all duration-150 hover:bg-slate-100 dark:hover:bg-slate-800/70 active:scale-[0.98] disabled:opacity-60 disabled:cursor-default cursor-pointer"
                >
                  <StudentInitialAvatar name={s2Name} slot={2} photoURL={s2Member?.photoURL} size="sm" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">{s2Name}</span>
                </button>
              </div>

              <nav className="flex-1 px-3 py-4">{renderNavGroups(true)}</nav>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 pb-20 lg:pb-12">
          <div className="max-w-7xl mx-auto">{children}</div>
        </main>
      </div>

      {/* Live In-App Notification Alert Stack (works inside embedded preview and standalone HTTPS) */}
      {inAppAlerts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-16 right-3 sm:top-auto sm:bottom-5 sm:right-5 z-[120] w-[min(92vw,360px)] flex flex-col gap-2.5 pointer-events-none"
        >
          {inAppAlerts.map((alert) => (
            <div
              key={alert.id}
              className="animate-modal-in pointer-events-auto kon-card p-3.5 shadow-xl border-indigo-200/80 dark:border-indigo-900/60"
            >
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-600/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                      {alert.category}
                    </span>
                    <button
                      onClick={() => dismissInAppAlert(alert.id)}
                      aria-label="Dismiss alert"
                      className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {alert.title}
                  </div>
                  {alert.body && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                      {alert.body}
                    </p>
                  )}
                  <div className="flex items-center gap-3 mt-2">
                    {alert.notifId && (
                      <button
                        onClick={() => {
                          void markNotificationRead(alert.notifId!);
                          dismissInAppAlert(alert.id);
                        }}
                        className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                      >
                        Mark read
                      </button>
                    )}
                    <button
                      onClick={() => {
                        dismissInAppAlert(alert.id);
                        onOpenMoreTool('notifications');
                      }}
                      className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Open inbox
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Subtle Toast Banner */}
      {toast && (
        <div
          role="status"
          className="animate-modal-in fixed bottom-5 left-1/2 -translate-x-1/2 z-[130] px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-xl border border-slate-800/40 dark:border-slate-200/40 max-w-[90vw] text-center"
        >
          {toast}
        </div>
      )}

      <StudentProfileModal
        open={Boolean(profileUid)}
        studentUid={profileUid}
        onClose={() => setProfileUid(null)}
        onCloseToDashboard={() => {
          setProfileUid(null);
          handleNav('dashboard');
        }}
      />
    </div>
  );
}
