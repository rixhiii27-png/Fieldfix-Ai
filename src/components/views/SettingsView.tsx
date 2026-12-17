import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  LogIn,
  LogOut,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sliders,
  UserCheck,
} from 'lucide-react';
import { SIMULATION_SCENARIOS } from '../../lib/telemetryEngine';
import type { SimulationScenarioId, UserPersona, UserProfileRecord } from '../../types/fieldfix';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PageHeader } from '../ui/PageHeader';
import { StatusBadge } from '../ui/StatusBadge';
import { useToast } from '../ui/ToastContext';

interface SettingsViewProps {
  isAuthenticated: boolean;
  userEmail: string | null;
  userDisplayName: string | null;
  userProfile: UserProfileRecord | null;
  persona: UserPersona;
  firestoreOnline: boolean;
  simRunning: boolean;
  activeScenario: SimulationScenarioId;
  reducedMotion: boolean;
  authBusy: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSwitchPersona: (p: UserPersona) => Promise<void>;
  onToggleSim: () => void;
  onResetSim: () => void;
  onSelectScenario: (id: SimulationScenarioId) => void;
  onToggleReducedMotion: (next: boolean) => void;
  onBack?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  isAuthenticated,
  userEmail,
  userDisplayName,
  userProfile,
  persona,
  firestoreOnline,
  simRunning,
  activeScenario,
  reducedMotion,
  authBusy,
  onSignIn,
  onSignOut,
  onSwitchPersona,
  onToggleSim,
  onResetSim,
  onSelectScenario,
  onToggleReducedMotion,
  onBack,
}) => {
  const { pushToast } = useToast();
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [resetSimConfirmOpen, setResetSimConfirmOpen] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader
        onBack={onBack}
        eyebrow="Workspace Preferences · Governance & Provenance"
        title="Platform Settings & Session Controls"
        description="Manage Firebase authentication, operator role context, telemetry simulation stream, and motion preferences."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Account & Role Card */}
        <section className="ff-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#A9927D]" />
              Account &amp; Cloud Sync
            </h2>
            <StatusBadge
              label={isAuthenticated ? 'Firebase Sync' : 'Local Demo'}
              tone={isAuthenticated ? 'nominal' : 'amber'}
              compact
            />
          </div>

          {isAuthenticated ? (
            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8A7A68] font-mono-tabular">OPERATOR</span>
                  <span className="text-[#F2F4F3] font-medium truncate">
                    {userDisplayName || userEmail}
                  </span>
                </div>
                {userEmail && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8A7A68] font-mono-tabular">EMAIL</span>
                    <span className="text-[#A9927D] font-mono-tabular truncate">{userEmail}</span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8A7A68] font-mono-tabular">API ROLE</span>
                  <span className="text-[#A9927D] font-mono-tabular uppercase">
                    {userProfile?.role || persona}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8A7A68] font-mono-tabular">FIRESTORE</span>
                  <span className={firestoreOnline ? 'text-[#6B9E78]' : 'text-[#C68B45]'}>
                    {firestoreOnline ? 'Connected' : 'Local Cache Fallback'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSignOutConfirmOpen(true)}
                disabled={authBusy}
                className="ff-btn-secondary min-h-[44px] px-4 py-2 text-xs inline-flex items-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign Out of Cloud Workspace
              </button>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[#0A0908] border border-[#C68B45]/45 text-[#A9927D] leading-relaxed">
                <p className="text-[#C68B45] font-semibold mb-1">Local Browser Demo Active</p>
                Work orders, diagnoses, and equipment tweaks stay in this browser until you sign in
                with Google for Cloud Firestore persistence and server-side Gemini 5-agent
                pipelines.
              </div>
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy}
                className="ff-btn-primary min-h-[44px] px-4 py-2 text-xs inline-flex items-center gap-2 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {authBusy ? 'Signing in...' : 'Sign in with Google'}
              </button>
            </div>
          )}

          {/* Persona Switcher */}
          <div className="pt-3 border-t border-[#5E503F]/50 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono-tabular text-[11px] uppercase text-[#A9927D] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#A9927D]" />
                Active Workspace Persona
              </span>
              <span className="font-mono-tabular text-[11px] text-[#8A7A68]">
                Adapts triage &amp; approvals
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(['manager', 'technician'] as const).map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={async () => {
                    await onSwitchPersona(role);
                  }}
                  className={`ff-press min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    persona === role
                      ? 'bg-[#49111C] text-[#F2F4F3] border-[#7A2334]'
                      : 'bg-[#0A0908] text-[#A9927D] border-[#5E503F]/55 hover:border-[#A9927D] hover:text-[#F2F4F3]'
                  }`}
                >
                  {role === 'manager' ? 'Fleet Manager' : 'Field Technician'}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Telemetry Simulation & Accessibility Preferences */}
        <section className="ff-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#5E503F]/50">
            <h2 className="font-display text-base font-semibold text-[#F2F4F3] flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#C68B45]" />
              Telemetry Stream &amp; Display
            </h2>
            <StatusBadge
              label={simRunning ? 'Stream Active' : 'Paused'}
              tone={simRunning ? 'info' : 'neutral'}
              compact
            />
          </div>

          <div className="space-y-3">
            <p className="text-xs text-[#A9927D] leading-relaxed">
              Control the deterministic client-side hardware physics simulator used for live
              demonstration scenarios (clearly separated from stored Cloud Firestore telemetry).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onToggleSim();
                  pushToast({
                    title: simRunning ? 'Simulation stream paused' : 'Simulation stream resumed',
                    tone: 'info',
                  });
                }}
                className="ff-btn-secondary min-h-[44px] px-4 py-2 text-xs inline-flex items-center gap-2 cursor-pointer"
              >
                {simRunning ? (
                  <Pause className="w-4 h-4 text-[#C68B45]" />
                ) : (
                  <Play className="w-4 h-4 text-[#6B9E78]" />
                )}
                {simRunning ? 'Pause Telemetry Stream' : 'Resume Telemetry Stream'}
              </button>
              <button
                type="button"
                onClick={() => setResetSimConfirmOpen(true)}
                className="ff-press min-h-[44px] px-4 py-2 rounded-xl bg-[#0A0908] border border-[#5E503F]/55 text-xs text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Reset Nominal Baseline
              </button>
            </div>

            <label className="block pt-2">
              <span className="font-mono-tabular text-[11px] uppercase text-[#A9927D] block mb-1.5">
                Active Simulation Scenario
              </span>
              <select
                value={activeScenario}
                onChange={(e) => {
                  const id = e.target.value as SimulationScenarioId;
                  onSelectScenario(id);
                  pushToast({
                    title: 'Simulation scenario updated',
                    description: SIMULATION_SCENARIOS.find((s) => s.id === id)?.label,
                    tone: 'info',
                  });
                }}
                className="w-full min-h-[44px] rounded-xl bg-[#0A0908] border border-[#5E503F]/60 px-3 py-2 text-xs text-[#F2F4F3] focus:outline-none focus:border-[#A9927D]"
              >
                {SIMULATION_SCENARIOS.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.label} — {sc.description}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="pt-3 border-t border-[#5E503F]/50 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#F2F4F3] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#A9927D]" />
                  Reduced Motion Mode
                </p>
                <p className="text-[11px] text-[#8A7A68]">
                  Minimizes non-essential transitions and 3D camera motion across the workspace.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={reducedMotion}
                onClick={() => {
                  onToggleReducedMotion(!reducedMotion);
                  pushToast({
                    title: !reducedMotion
                      ? 'Reduced motion enabled'
                      : 'Standard animations enabled',
                    tone: 'info',
                  });
                }}
                className={`ff-press min-w-[72px] min-h-[44px] px-3 rounded-xl text-xs font-mono-tabular border cursor-pointer transition-colors ${
                  reducedMotion
                    ? 'bg-[#6B9E78]/15 border-[#6B9E78]/50 text-[#6B9E78]'
                    : 'bg-[#0A0908] border-[#5E503F]/60 text-[#A9927D]'
                }`}
              >
                {reducedMotion ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#0A0908] border border-[#5E503F]/50 text-[11px] text-[#8A7A68] flex items-start gap-2">
              <Database className="w-3.5 h-3.5 text-[#A9927D] shrink-0 mt-0.5" />
              <span>
                Hardware Transparency: All simulated telemetry is tagged{' '}
                <strong className="text-[#C68B45]">SIMULATED</strong>; real manual inspections and
                ESP32 JSON payloads are tagged separately in Firestore.
              </span>
            </div>
            {userProfile && (
              <div className="text-[11px] text-[#6B9E78] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Verified Cloud Profile active ({userProfile.uid.slice(0, 10)}…)
              </div>
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={signOutConfirmOpen}
        onCancel={() => setSignOutConfirmOpen(false)}
        onConfirm={async () => {
          setSignOutConfirmOpen(false);
          await onSignOut();
        }}
        title="Sign Out of Cloud Workspace?"
        description="You will return to Local Demo Mode. Unsaved browser-only simulation tweaks stay local, while Cloud Firestore equipment and work orders remain safely stored."
        confirmLabel="Sign Out"
        tone="warning"
        busy={authBusy}
      />

      <ConfirmDialog
        open={resetSimConfirmOpen}
        onCancel={() => setResetSimConfirmOpen(false)}
        onConfirm={() => {
          setResetSimConfirmOpen(false);
          onResetSim();
          pushToast({
            title: 'Simulation reset to nominal baseline',
            tone: 'success',
          });
        }}
        title="Reset Simulation to Nominal Baseline?"
        description="This clears active simulated fault injections and restores all simulated Solar PV, Inverter, and BMS telemetry channels to nominal steady-state values. Cloud Firestore records are unaffected."
        confirmLabel="Reset Baseline"
        tone="warning"
      />
    </div>
  );
};
