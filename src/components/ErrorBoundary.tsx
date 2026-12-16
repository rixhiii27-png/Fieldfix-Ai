import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { FirestoreErrorInfo } from '../lib/firebase';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  firestoreDetails: FirestoreErrorInfo | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      firestoreDetails: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let parsed: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(error.message);
      if (candidate && typeof candidate === 'object' && 'operationType' in candidate) {
        parsed = candidate as FirestoreErrorInfo;
      }
    } catch {
      parsed = null;
    }

    return {
      hasError: true,
      message: parsed
        ? `Firestore ${parsed.operationType} failed${parsed.path ? ` on ${parsed.path}` : ''}: ${parsed.error}`
        : error.message || 'An unexpected interface error occurred.',
      firestoreDetails: parsed,
    };
  }

  componentDidCatch(error: Error) {
    console.error('FieldFix AI ErrorBoundary caught:', error);
  }

  handleRecover = () => {
    this.setState({ hasError: false, message: '', firestoreDetails: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#0A0908] text-[#F2F4F3] flex items-center justify-center p-6">
        <div className="max-w-lg w-full border border-[#7A2334] rounded-lg bg-[#12100E] p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#E07A86] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-[#F2F4F3]">FieldFix AI Workspace Recovery</h1>
              <p className="text-sm text-[#A9927D] leading-relaxed">{this.state.message}</p>
            </div>
          </div>

          {this.state.firestoreDetails && (
            <div className="border border-[#5E503F]/60 rounded bg-[#0A0908] p-3 text-xs font-mono-tabular text-[#A9927D] space-y-1">
              <div>Operation: {this.state.firestoreDetails.operationType}</div>
              <div>Path: {this.state.firestoreDetails.path || 'unknown'}</div>
              <div>
                Auth: {this.state.firestoreDetails.authInfo?.email || 'Not signed in'} (
                {this.state.firestoreDetails.authInfo?.emailVerified ? 'verified' : 'unverified'})
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={this.handleRecover}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded ff-btn-primary cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Return to Workspace
            </button>
          </div>
        </div>
      </div>
    );
  }
}
