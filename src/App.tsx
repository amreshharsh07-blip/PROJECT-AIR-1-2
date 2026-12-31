import { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InstituteProvider, useInstitute } from './contexts/InstituteContext';
import { AuthOnboarding } from './components/AuthOnboarding';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { TasksView } from './components/TasksView';
import { VillainsView } from './components/VillainsView';
import { KotaSchoolView } from './components/KotaSchoolView';
import { SyllabusView } from './components/SyllabusView';
import { BacklogsView } from './components/BacklogsView';
import { TestCentreView } from './components/TestCentreView';
import { DoubtRoomView } from './components/DoubtRoomView';
import { CalendarView } from './components/CalendarView';
import { LogOut, ShieldAlert } from 'lucide-react';
import { ReportsView } from './components/ReportsView';
import { MoreToolsView } from './components/MoreToolsView';
import { AdminPanelView } from './components/AdminPanelView';
import { KonAirMark } from './components/ui/Primitives';
import { NavSection } from './lib/types';
import { getUserAccountStatus } from './lib/admin';
import { formatDateTime } from './lib/utils';

export type MoreToolShortcut = 'settings' | 'notifications' | 'aims' | null;

function KonAirWorkspace() {
  const { authReady, user, userDoc, dataLoading, isAdmin, isRestricted, logout } = useInstitute();
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [moreToolShortcut, setMoreToolShortcut] = useState<MoreToolShortcut>(null);

  const handleSelectSection = (section: NavSection) => {
    setActiveSection(section);
    if (section !== 'more') {
      setMoreToolShortcut(null);
    }
  };

  const handleOpenMoreTool = (tool: 'settings' | 'notifications' | 'aims') => {
    setMoreToolShortcut(tool);
    setActiveSection('more');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#f5f7fb] dark:bg-[#090d16] flex items-center justify-center p-6">
        <div className="flex flex-col items-center text-center gap-3 animate-fade-in">
          <KonAirMark className="w-10 h-10 kon-brand-icon-float" />
          <div className="font-display text-lg font-extrabold tracking-[0.06em] kon-brand-glow">
            PROJECT AIR 1:2
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">Connecting to cloud workspace...</p>
        </div>
      </div>
    );
  }

  if (user && isRestricted) {
    const status = getUserAccountStatus(userDoc);
    const isBanned = status === 'banned';
    return (
      <div className="min-h-screen bg-[#f5f7fb] dark:bg-[#090d16] flex items-center justify-center p-6">
        <div className="kon-card max-w-md w-full p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
              {isBanned ? 'Account Suspended' : 'Account Removed'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Signed in as {userDoc?.email || user.email}
            </p>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {isBanned
              ? 'Your access to PROJECT AIR 1:2 has been temporarily banned by the administrator.'
              : 'Your account has been removed from the institute by the administrator.'}
          </p>
          {isBanned && userDoc?.bannedReason && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 text-left">
              <div className="font-semibold mb-0.5">Reason</div>
              <div>{userDoc.bannedReason}</div>
            </div>
          )}
          {(userDoc?.bannedAt || userDoc?.removedAt) && (
            <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              Updated {formatDateTime((isBanned ? userDoc?.bannedAt : userDoc?.removedAt) || '')}
            </p>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="kon-btn-secondary w-full justify-center"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </div>
    );
  }

  if (!user || (!userDoc?.instituteId && !(isAdmin && activeSection === 'admin'))) {
    return (
      <AuthOnboarding
        onOpenAdminPanel={isAdmin ? () => setActiveSection('admin') : undefined}
      />
    );
  }

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      onOpenMoreTool={handleOpenMoreTool}
    >
      {dataLoading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-center animate-fade-in">
          <KonAirMark className="w-8 h-8 opacity-80" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Synchronising institute records...</p>
        </div>
      ) : (
        <div key={activeSection} className="animate-page-enter">
          {activeSection === 'dashboard' && (
            <DashboardView
              onNavigate={handleSelectSection}
              onOpenSettings={() => handleOpenMoreTool('settings')}
              onOpenAims={() => handleOpenMoreTool('aims')}
            />
          )}
          {activeSection === 'tasks' && <TasksView />}
          {activeSection === 'villains' && <VillainsView />}
          {activeSection === 'kotaSchool' && <KotaSchoolView />}
          {activeSection === 'attendance' && <KotaSchoolView initialTab="attendance" />}
          {activeSection === 'syllabus' && <SyllabusView />}
          {activeSection === 'backlogs' && <BacklogsView />}
          {activeSection === 'tests' && <TestCentreView />}
          {activeSection === 'doubts' && <DoubtRoomView />}
          {activeSection === 'calendar' && <CalendarView />}
          {activeSection === 'reports' && <ReportsView />}
          {activeSection === 'more' && (
            <MoreToolsView
              initialTool={moreToolShortcut}
              onConsumedInitialTool={() => setMoreToolShortcut(null)}
            />
          )}
          {activeSection === 'admin' && isAdmin && <AdminPanelView />}
        </div>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <InstituteProvider>
        <KonAirWorkspace />
      </InstituteProvider>
    </ErrorBoundary>
  );
}
