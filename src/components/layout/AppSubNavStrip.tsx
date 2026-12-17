import React from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Box,
  Cpu,
  FileSearch,
  LayoutDashboard,
  Server,
  Sparkles,
} from 'lucide-react';
import type { ModuleId } from '../../types/fieldfix';
import { getActiveBottomTab } from './AppBottomNav';

interface AppSubNavStripProps {
  activeModule: ModuleId;
  alertCount: number;
  onSelectModule: (mod: ModuleId) => void;
}

interface SubItem {
  id: ModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export const AppSubNavStrip: React.FC<AppSubNavStripProps> = ({
  activeModule,
  alertCount,
  onSelectModule,
}) => {
  const tab = getActiveBottomTab(activeModule);

  let items: SubItem[] = [];
  if (tab === 'home') {
    items = [
      { id: 'command', label: 'Command Center', icon: LayoutDashboard },
      { id: 'hero', label: '3D Site Showcase', icon: Sparkles },
    ];
  } else if (tab === 'assets') {
    items = [
      { id: 'equipment', label: 'Equipment', icon: Server },
      { id: 'monitoring', label: '3D Twin', icon: Box, badge: alertCount > 0 ? alertCount : undefined },
      { id: 'telemetry', label: 'Telemetry', icon: Activity },
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'knowledge', label: 'Knowledge RAG', icon: BookOpen },
    ];
  } else if (tab === 'assistant') {
    items = [
      { id: 'agent', label: '5-Agent Copilot', icon: Cpu },
      { id: 'multimodal', label: 'Fault Scan', icon: FileSearch, badge: alertCount > 0 ? alertCount : undefined },
    ];
  }

  if (items.length === 0) return null;

  return (
    <div className="lg:hidden border-b border-[#5E503F]/40 bg-[#0A0908]/95 no-print">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectModule(item.id)}
              className={`shrink-0 min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ff-press ${
                isActive
                  ? 'bg-[#49111C] border-[#7A2334] text-[#F2F4F3] font-semibold'
                  : 'bg-[#12100E] border-[#5E503F]/45 text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#F2F4F3]' : 'text-[#8A7A68]'}`} />
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded-full bg-[#C84B59]/25 text-[#E07A86] border border-[#C84B59]/45 leading-none">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
