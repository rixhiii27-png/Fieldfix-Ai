import React from 'react';
import {
  Database,
  LogIn,
  LogOut,
  Settings,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type { ModuleId, UserPersona, UserProfileRecord } from '../../types/fieldfix';

interface OperatorProfileModalProps {
  open: boolean;
  onClose: () => void;
  isAuthenticated: boolean;
  userDisplayName: string | null;
  userEmail: string | null;
  userProfile: UserProfileRecord | null;
  persona: UserPersona;
  firestoreOnline: boolean;
  authBusy: boolean;
  onSwitchPersona: (p: UserPersona) => void;
  onSignIn: () => void;
  onRequestSignOut: () => void;
  onNavigateModule: (mod: ModuleId) => void;
}

export const OperatorProfileModal: React.FC<OperatorProfileModalProps> = ({
  open,
  onClose,
  isAuthenticated,
  userDisplayName,
  userEmail,
  userProfile,
  persona,
  firestoreOnline,
  authBusy,
  onSwitchPersona,
  onSignIn,
  onRequestSignOut,
  onNavigateModule,
}) => {
  if (!open) return null;

  const displayName = userDisplayName || (isAuthenticated ? 'FieldFix Operator' : 'Demo Operator');
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'FF';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Operator Profile & Workspace Mode"
    >
      <div
        className="fixed inset-0 bg-[#0A0908]/85 backdrop-blur-xs"
        onClick={onClose}
      />

      <div className="relative z-10 w-full sm:max-w-md bg-[#12100E] border border-[#5E503F]/65 rounded-t-3xl sm:rounded-3xl shadow-2xl shadow-black/80 p-5 sm:p-6 space-y-5 ff-sheet-enter pb-safe">
        <div className="w-10 h-1 rounded-full bg-[#5E503F]/70 mx-auto sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] font-display font-bold text-base flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-[#F2F4F3] truncate">
                {displayName}
              </h3>
              <p className="text-xs text-[#A9927D] truncate">
                {userEmail || 'Local Demo Session · Helios West'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close operator profile"
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#8A7A68] hover:text-[#F2F4F3] hover:bg-[#181412] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cloud & Sync Status */}
        <div className="rounded-2xl bg-[#0A0908] border border-[#5E503F]/50 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8A7A68] font-mono-tabular flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5" />
              DATA SYNC
            </span>
            <span className={isAuthenticated ? 'text-[#6B9E78] font-medium' : 'text-[#C68B45] font-medium'}>
              {isAuthenticated
                ? firestoreOnline
                  ? 'Firebase Synced'
                  : 'Cloud Offline (Cached)'
                : 'Local Demo Mode'}
            </span>
          </div>
          {userProfile?.role && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#8A7A68] font-mono-tabular flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                ACCOUNT ROLE
              </span>
              <span className="text-[#F2F4F3] font-mono-tabular uppercase">
                {userProfile.role}
              </span>
            </div>
          )}
        </div>

        {/* Workspace Persona Switcher */}
        <div className="space-y-2">
          <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-[#8A7A68] flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-[#A9927D]" />
            Active Workspace Role
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onSwitchPersona('manager')}
              className={`min-h-[46px] px-3 py-2.5 rounded-2xl border text-left transition-colors cursor-pointer ff-press ${
                persona === 'manager'
                  ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3]'
                  : 'bg-[#0A0908] border-[#5E503F]/50 text-[#A9927D] hover:text-[#F2F4F3]'
              }`}
            >
              <span className="block text-xs font-semibold">Fleet Manager</span>
              <span className="block text-[10px] opacity-80">Approvals &amp; KPIs</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchPersona('technician')}
              className={`min-h-[46px] px-3 py-2.5 rounded-2xl border text-left transition-colors cursor-pointer ff-press ${
                persona === 'technician'
                  ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3]'
                  : 'bg-[#0A0908] border-[#5E503F]/50 text-[#A9927D] hover:text-[#F2F4F3]'
              }`}
            >
              <span className="block text-xs font-semibold">Field Technician</span>
              <span className="block text-[10px] opacity-80">Triage &amp; Inspection</span>
            </button>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              onNavigateModule('settings');
            }}
            className="ff-btn-secondary min-h-[44px] px-4 py-2.5 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Settings className="w-4 h-4 text-[#A9927D]" />
            <span>Open Platform Settings</span>
          </button>

          {isAuthenticated ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestSignOut();
              }}
              disabled={authBusy}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#C84B59]/45 bg-[#49111C]/25 text-xs font-medium text-[#E07A86] hover:bg-[#49111C]/45 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onSignIn();
              }}
              disabled={authBusy}
              className="ff-btn-primary min-h-[44px] px-4 py-2.5 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>{authBusy ? 'Signing in...' : 'Sign in with Google for Cloud Sync'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
