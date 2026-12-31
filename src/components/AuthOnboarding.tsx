import React, { useState } from 'react';
import { ArrowRight, KeyRound, LogIn, ShieldCheck, Users } from 'lucide-react';
import { CAMPUS_HERO_IMAGE } from '../lib/constants';
import { useInstitute } from '../contexts/InstituteContext';
import { KonAirMark } from './ui/Primitives';

export function AuthOnboarding({ onOpenAdminPanel }: { onOpenAdminPanel?: () => void } = {}) {
  const { user, userDoc, authError, signInWithGoogle, createInstitute, joinInstitute, logout } = useInstitute();
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'create') {
        await createInstitute(displayName);
      } else {
        await joinInstitute(inviteCode, displayName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb] dark:bg-[#090d16] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Prominent Horizontally Centred Header */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#0d1322]/85 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-center relative">
          <div className="flex items-center gap-2.5">
            <KonAirMark className="w-6 h-6 shrink-0" />
            <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap">
              PROJECT AIR 1:2
            </h1>
          </div>
          {user && (
            <button
              onClick={logout}
              className="absolute right-4 sm:right-6 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap cursor-pointer"
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8 items-stretch animate-page-enter">
        {/* Visual Anchor */}
        <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-200/60 dark:border-slate-800 min-h-[280px] lg:min-h-[540px] flex flex-col justify-end shadow-xl shadow-slate-900/10 dark:shadow-black/40">
          <img
            src={CAMPUS_HERO_IMAGE}
            alt="KON AIR study hall"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090d16]/95 via-[#090d16]/45 to-[#090d16]/15" />
          <div className="relative p-6 sm:p-9 text-white">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-indigo-200 mb-2.5">
              KON AIR · Dual-Aspirant JEE Institute
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold leading-tight text-balance mb-3">
              Disciplined daily execution for two serious JEE aspirants.
            </h2>
            <p className="text-sm text-slate-200/90 max-w-lg leading-relaxed">
              Synchronised 100-point daily targets, midnight attendance accountability, shared villain archives, full 7-stage syllabus tracking with PYQ, blind mock-test comparisons, and weekly Sunday reports.
            </p>
          </div>
        </div>

        {/* Auth / Onboarding Panel */}
        <div className="kon-card p-6 sm:p-10 flex flex-col justify-center">
          {!user ? (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-2">
                Member Authentication
              </p>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50 mb-2">
                Sign in to KON AIR
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mb-8 leading-relaxed">
                Each institute admits exactly two students via Google sign-in. Personal records remain owner-locked and sync across every device in real time.
              </p>

              {(error || authError) && (
                <div className="mb-5 p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300">
                  {error || authError}
                </div>
              )}

              <button
                onClick={handleGoogleSignIn}
                disabled={submitting}
                className="kon-btn-primary w-full !py-3.5 !text-sm !rounded-xl"
              >
                <LogIn className="w-4 h-4" />
                {submitting ? 'Connecting to Google...' : 'Continue with Google'}
              </button>

              <div className="mt-8 pt-6 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                  <span>Rule-enforced two-student isolation and verified Google accounts.</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                  <span>Equal management permissions with owner-only personal edits.</span>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-2">
                Signed in as {userDoc?.email || user.email}
              </p>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50 mb-2">
                Set up your institute seat
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
                Create a new KON AIR institute as <strong>KON AIR-1</strong> to receive an invitation code, or enter your partner&apos;s code to join as <strong>KON AIR-2</strong>.
              </p>

              <div className="kon-seg w-full grid grid-cols-2 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('create');
                    setError(null);
                  }}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'create'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Create Institute
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('join');
                    setError(null);
                  }}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                    mode === 'join'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Join with Code
                </button>
              </div>

              {error && (
                <div className="mb-4 p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSetupSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Your Display Name (optional — editable later in Settings)
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={80}
                    placeholder="Enter your actual name or leave blank"
                    className="kon-input"
                  />
                </div>

                {mode === 'join' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Institute Invitation Code
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                        maxLength={10}
                        placeholder="e.g. KA8F4P2M"
                        className="kon-input pl-9 font-mono uppercase tracking-wider"
                      />
                    </div>
                  </div>
                )}

                <button type="submit" disabled={submitting} className="kon-btn-primary w-full !py-3 !text-sm !rounded-xl">
                  {submitting
                    ? 'Setting up cloud database...'
                    : mode === 'create'
                    ? 'Create KON AIR Institute'
                    : 'Join KON AIR Institute'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              {onOpenAdminPanel && (
                <button
                  type="button"
                  onClick={onOpenAdminPanel}
                  className="kon-btn-secondary w-full mt-3 !py-2.5 !text-xs !rounded-xl justify-center"
                >
                  <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  Open Owner Admin Panel
                </button>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
