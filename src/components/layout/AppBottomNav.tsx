import React from 'react';
import {
  ClipboardCheck,
  Home,
  Server,
  Sparkles,
  User,
} from 'lucide-react';
import type { ModuleId } from '../../types/fieldfix';

export type BottomTabId = 'home' | 'assets' | 'assistant' | 'activity' | 'profile';

interface AppBottomNavProps {
  activeModule: ModuleId;
  alertCount: number;
  openWorkOrderCount: number;
  onSelectModule: (mod: ModuleId) => void;
}

export function getActiveBottomTab(mod: ModuleId): BottomTabId {
  if (mod === 'command' || mod === 'hero') return 'home';
  if (
    mod === 'equipment' ||
    mod === 'monitoring' ||
    mod === 'telemetry' ||
    mod === 'analytics' ||
    mod === 'knowledge'
  ) {
    return 'assets';
  }
  if (mod === 'agent' || mod === 'multimodal') return 'assistant';
  if (
    mod === 'work_orders' ||
    mod === 'maintenance' ||
    mod === 'history' ||
    mod === 'reports'
  ) {
    return 'activity';
  }
  return 'profile';
}

const TABS: Array<{
  id: BottomTabId;
  label: string;
  targetModule: ModuleId;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Home', targetModule: 'command', icon: Home },
  { id: 'assets', label: 'Assets', targetModule: 'monitoring', icon: Server },
  { id: 'assistant', label: 'Copilot', targetModule: 'agent', icon: Sparkles },
  { id: 'activity', label: 'Work', targetModule: 'work_orders', icon: ClipboardCheck },
  { id: 'profile', label: 'Settings', targetModule: 'settings', icon: User },
];

export const AppBottomNav: React.FC<AppBottomNavProps> = ({
  activeModule,
  alertCount,
  openWorkOrderCount,
  onSelectModule,
}) => {
  const activeTab = getActiveBottomTab(activeModule);

  return (
    <nav
      aria-label="Primary app navigation"
      className="fixed bottom-0 inset-x-0 z-40 lg:hidden bg-[#12100E]/96 backdrop-blur-md border-t border-[#5E503F]/55 pb-safe no-print"
    >
      <div className="max-w-2xl mx-auto px-1.5 h-[62px] grid grid-cols-5 items-center">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const badgeValue =
            tab.id === 'assistant' && alertCount > 0
              ? alertCount
              : tab.id === 'activity' && openWorkOrderCount > 0
                ? openWorkOrderCount
                : 0;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectModule(tab.targetModule)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative min-h-[46px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 transition-colors cursor-pointer ff-press ${
                isActive ? 'text-[#F2F4F3]' : 'text-[#8A7A68] hover:text-[#A9927D]'
              }`}
            >
              <span
                className={`relative flex items-center justify-center w-10 h-6 rounded-full transition-colors ${
                  isActive ? 'bg-[#49111C] border border-[#7A2334]/80' : 'bg-transparent'
                }`}
              >
                <Icon
                  className={`w-[17px] h-[17px] ${
                    isActive ? 'text-[#F2F4F3]' : 'text-[#8A7A68]'
                  }`}
                />
                {badgeValue > 0 && (
                  <span
                    className={`absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full font-mono-tabular text-[9px] font-bold flex items-center justify-center border ${
                      tab.id === 'assistant'
                        ? 'bg-[#C84B59] text-[#F2F4F3] border-[#0A0908]'
                        : 'bg-[#181412] text-[#A9927D] border-[#5E503F]'
                    }`}
                  >
                    {badgeValue > 9 ? '9+' : badgeValue}
                  </span>
                )}
              </span>
              <span
                className={`text-[10px] leading-none tracking-tight ${
                  isActive ? 'font-semibold text-[#F2F4F3]' : 'font-medium text-[#8A7A68]'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
