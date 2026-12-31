import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error): void {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let readable = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error) {
          readable = `${parsed.error} (${parsed.operationType} on ${parsed.path})`;
        }
      } catch {
        // Keep raw message
      }
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#f5f7fb] dark:bg-[#090d16] p-6">
          <div className="max-w-lg w-full kon-card p-8 text-center">
            <AlertTriangle className="w-10 h-10 text-rose-600 dark:text-rose-400 mx-auto mb-4" />
            <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100 mb-2">
              Unable to render this view
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 break-words">{readable}</p>
            <button onClick={() => window.location.reload()} className="kon-btn-primary !px-5 !py-2.5 !text-sm">
              <RotateCcw className="w-4 h-4" />
              Reload KON AIR
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
