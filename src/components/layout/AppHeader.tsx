import React from 'react';
import {
  ArrowLeft,
  Bell,
  Menu,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AnomalyRecord,
  ModuleId,
  StoredFaultEventRecord,
  UserPersona,
} from '../../types/fieldfix';

export interface SearchResultItem {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  action: () => void;
}

interface AppHeaderProps {
  activeModule: ModuleId;
  activeSectionLabel: string;
  activeModuleLabel: string;
  searchQuery: string;
  searchFocused: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchResults: SearchResultItem[];
  onSearchQueryChange: (q: string) => void;
  onSearchFocusChange: (focused: boolean) => void;
  onOpenMobileSearch: () => void;
  onOpenMobileDrawer: () => void;
  onOpenProfileModal: () => void;
  totalAlertCount: number;
  notificationsOpen: boolean;
  onToggleNotifications: () => void;
  onCloseNotifications: () => void;
  anomalies: AnomalyRecord[];
  savedFaultEvents: StoredFaultEventRecord[];
  onNavigateModule: (mod: ModuleId) => void;
  persona: UserPersona;
  authReady: boolean;
  userEmail: string | null;
  userDisplayName: string | null;
  isAuthenticated: boolean;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  activeModule,
  activeSectionLabel,
  activeModuleLabel,
  searchQuery,
  searchFocused,
  searchInputRef,
  searchResults,
  onSearchQueryChange,
  onSearchFocusChange,
  onOpenMobileSearch,
  onOpenMobileDrawer,
  onOpenProfileModal,
  totalAlertCount,
  notificationsOpen,
  onToggleNotifications,
  onCloseNotifications,
  anomalies,
  savedFaultEvents,
  onNavigateModule,
  persona,
  authReady,
  userEmail,
  userDisplayName,
  isAuthenticated,
}) => {
  const isHome = activeModule === 'command';
  const displayName = userDisplayName || userEmail || 'FieldFix Operator';
  const initials = isAuthenticated
    ? displayName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || 'OP'
    : 'FF';

  return (
    <header className="sticky top-0 z-30 h-14 pt-safe bg-[#12100E]/96 backdrop-blur-md border-b border-[#5E503F]/45 px-3 sm:px-5 lg:px-8 flex items-center justify-between gap-2.5 no-print">
      {/* Left: Drawer or Back + Screen Title */}
      <div className="flex items-center gap-2 min-w-0">
        {isHome ? (
          <>
            <button
              type="button"
              onClick={onOpenMobileDrawer}
              className="lg:hidden min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#F2F4F3] hover:text-[#A9927D] border border-[#5E503F]/55 bg-[#0A0908] cursor-pointer ff-press shrink-0"
              aria-label="Open all modules menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="lg:hidden w-8 h-8 rounded-xl bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] flex items-center justify-center font-display font-bold text-[11px] tracking-tight shrink-0">
              FF
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => onNavigateModule('command')}
            aria-label="Back to Home Hub"
            className="min-w-[40px] min-h-[40px] lg:hidden rounded-xl flex items-center justify-center text-[#F2F4F3] hover:text-[#A9927D] border border-[#5E503F]/55 bg-[#0A0908] cursor-pointer ff-press shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 text-xs sm:text-sm">
            <span className="hidden lg:inline text-[#8A7A68]">{activeSectionLabel}</span>
            <span className="hidden lg:inline text-[#5E503F]">/</span>
            <h1 className="font-display font-semibold text-sm sm:text-[15px] text-[#F2F4F3] truncate leading-tight">
              {isHome ? 'FieldFix AI' : activeModuleLabel}
            </h1>
          </div>
          <p className="lg:hidden text-[10px] font-mono-tabular text-[#8A7A68] truncate leading-none mt-0.5">
            {persona === 'manager' ? 'Manager' : 'Technician'} ·{' '}
            {isAuthenticated ? 'Cloud Sync' : 'Local Demo'}
          </p>
        </div>
      </div>

      {/* Right: Search + Quick AI + Alerts + Operator Avatar */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Mobile Search Button */}
        <button
          type="button"
          onClick={onOpenMobileSearch}
          aria-label="Search modules, assets, and work orders"
          className="md:hidden min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center border border-[#5E503F]/55 bg-[#0A0908] text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] transition-colors cursor-pointer ff-press"
        >
          <Search className="w-4 h-4" />
        </button>

        {/* Desktop Inline Search */}
        <div className="relative hidden md:block w-56 xl:w-68">
          <Search className="w-3.5 h-3.5 text-[#8A7A68] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onFocus={() => onSearchFocusChange(true)}
            onBlur={() => {
              setTimeout(() => onSearchFocusChange(false), 180);
            }}
            onChange={(e) => {
              onSearchQueryChange(e.target.value);
              onSearchFocusChange(true);
            }}
            placeholder="Search modules, assets, orders..."
            aria-label="Global workspace search"
            className="w-full h-9 pl-8 pr-12 rounded-xl bg-[#0A0908] border border-[#5E503F]/55 text-xs text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono-tabular text-[10px] text-[#8A7A68] border border-[#5E503F]/50 rounded px-1 py-0.5">
            ⌘K
          </span>

          {searchFocused && searchQuery.trim().length > 0 && (
            <div className="absolute left-0 right-0 mt-1.5 bg-[#12100E] border border-[#5E503F]/75 rounded-2xl shadow-2xl shadow-black/75 z-50 max-h-80 overflow-y-auto divide-y divide-[#5E503F]/35">
              {searchResults.length === 0 ? (
                <div className="px-3.5 py-4 text-xs text-[#8A7A68] text-center">
                  No matching modules, equipment, or records.
                </div>
              ) : (
                searchResults.map((res) => (
                  <button
                    key={res.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      res.action();
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-[#181412] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#F2F4F3] truncate">{res.title}</span>
                      <span className="font-mono-tabular text-[9px] text-[#A9927D] shrink-0">
                        {res.kind}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#8A7A68] truncate">{res.subtitle}</p>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Quick AI Copilot Trigger */}
        {activeModule !== 'agent' && (
          <button
            type="button"
            onClick={() => onNavigateModule('agent')}
            aria-label="Open AI Maintenance Copilot"
            title="Open AI Maintenance Copilot"
            className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-[#49111C] border border-[#7A2334] text-xs font-medium text-[#F2F4F3] hover:bg-[#631826] transition-colors cursor-pointer ff-press"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D96B7D]" />
            <span>Copilot</span>
          </button>
        )}

        {/* Notifications Bell */}
        <div className="relative">
          <button
            type="button"
            onClick={onToggleNotifications}
            aria-label="Toggle workspace notifications"
            aria-expanded={notificationsOpen}
            className="min-w-[40px] h-10 md:h-9 px-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-[#5E503F]/55 bg-[#0A0908] text-xs text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] transition-colors cursor-pointer ff-press"
          >
            <Bell className={`w-4 h-4 ${totalAlertCount > 0 ? 'text-[#C84B59]' : 'text-[#A9927D]'}`} />
            <span className="font-mono-tabular text-[11px] text-[#F2F4F3]">{totalAlertCount}</span>
          </button>

          {notificationsOpen && (
            <div className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-[62px] sm:top-auto sm:mt-2 sm:w-80 bg-[#12100E] border border-[#5E503F]/75 rounded-2xl shadow-2xl shadow-black/80 z-50 overflow-hidden ff-sheet-enter">
              <div className="px-4 py-3 border-b border-[#5E503F]/45 flex items-center justify-between bg-[#181412]">
                <span className="font-mono-tabular text-[11px] uppercase text-[#A9927D]">
                  Operational Alerts ({totalAlertCount})
                </span>
                <button
                  type="button"
                  onClick={onCloseNotifications}
                  className="p-1 text-[#8A7A68] hover:text-[#F2F4F3] cursor-pointer"
                  aria-label="Close notifications"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[#5E503F]/35">
                {anomalies.map((an) => (
                  <button
                    key={an.id}
                    type="button"
                    onClick={() => onNavigateModule('monitoring')}
                    className="w-full text-left px-4 py-3 hover:bg-[#181412] transition-colors cursor-pointer space-y-0.5"
                  >
                    <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                      <span className="text-[#E07A86] font-semibold">
                        SIM ALERT · {an.assetId.toUpperCase()}
                      </span>
                      <span className="text-[#8A7A68]">{an.severity.toUpperCase()}</span>
                    </div>
                    <p className="text-xs text-[#F2F4F3] truncate">{an.ruleTriggered}</p>
                  </button>
                ))}
                {savedFaultEvents
                  .filter((f) => f.status !== 'resolved' && f.eventStatus !== 'RESOLVED')
                  .slice(0, 4)
                  .map((f) => (
                    <button
                      key={f.faultId}
                      type="button"
                      onClick={() => onNavigateModule('agent')}
                      className="w-full text-left px-4 py-3 hover:bg-[#181412] transition-colors cursor-pointer space-y-0.5"
                    >
                      <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                        <span className="text-[#C68B45] font-semibold">
                          FAULT EVENT · {f.severity}
                        </span>
                        <span className="text-[#8A7A68]">{f.status}</span>
                      </div>
                      <p className="text-xs text-[#F2F4F3] truncate">{f.faultCategory}</p>
                    </button>
                  ))}
                {totalAlertCount === 0 && (
                  <div className="px-4 py-6 text-center text-xs text-[#A9927D]">
                    All monitored telemetry &amp; cloud fault queues are nominal.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Clean Operator Profile Avatar Button (Krishi Rakshak Pattern) */}
        <button
          type="button"
          onClick={onOpenProfileModal}
          aria-label="Open operator profile and workspace role"
          title={isAuthenticated ? `${displayName} · Cloud Synced` : 'Demo Operator · Role & Sign In'}
          className="relative min-w-[40px] h-10 md:h-9 px-2 rounded-xl flex items-center justify-center gap-2 border border-[#5E503F]/55 bg-[#0A0908] hover:border-[#A9927D] transition-colors cursor-pointer ff-press"
        >
          <span className="w-6 h-6 rounded-lg bg-[#49111C] border border-[#7A2334] text-[#F2F4F3] font-display font-bold text-[10px] flex items-center justify-center">
            {authReady ? initials : '··'}
          </span>
          <span
            className={`hidden xl:inline text-xs font-medium max-w-[110px] truncate ${
              isAuthenticated ? 'text-[#F2F4F3]' : 'text-[#A9927D]'
            }`}
          >
            {isAuthenticated ? displayName.split(' ')[0] : 'Demo'}
          </span>
        </button>
      </div>
    </header>
  );
};
