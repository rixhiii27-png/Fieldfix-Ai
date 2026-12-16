import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  ShieldAlert,
  Wrench,
} from 'lucide-react';

export type BadgeTone = 'nominal' | 'warning' | 'critical' | 'info' | 'neutral' | 'amber' | 'burgundy';

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  compact?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<
  BadgeTone,
  { border: string; bg: string; text: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  nominal: {
    border: 'border-[#6B9E78]/45',
    bg: 'bg-[#6B9E78]/10',
    text: 'text-[#6B9E78]',
    Icon: CheckCircle2,
  },
  warning: {
    border: 'border-[#C68B45]/50',
    bg: 'bg-[#C68B45]/12',
    text: 'text-[#C68B45]',
    Icon: AlertTriangle,
  },
  critical: {
    border: 'border-[#C84B59]/55',
    bg: 'bg-[#49111C]/45',
    text: 'text-[#E07A86]',
    Icon: ShieldAlert,
  },
  burgundy: {
    border: 'border-[#7A2334]',
    bg: 'bg-[#49111C]/45',
    text: 'text-[#F2F4F3]',
    Icon: ShieldAlert,
  },
  info: {
    border: 'border-[#A9927D]/45',
    bg: 'bg-[#A9927D]/10',
    text: 'text-[#A9927D]',
    Icon: Info,
  },
  amber: {
    border: 'border-[#C68B45]/50',
    bg: 'bg-[#C68B45]/12',
    text: 'text-[#C68B45]',
    Icon: Wrench,
  },
  neutral: {
    border: 'border-[#5E503F]/60',
    bg: 'bg-[#181412]',
    text: 'text-[#A9927D]',
    Icon: Clock,
  },
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  tone = 'neutral',
  compact = false,
  className = '',
}) => {
  const meta = TONE_CLASSES[tone] || TONE_CLASSES.neutral;
  const Icon = meta.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border font-mono-tabular tracking-wide whitespace-nowrap shrink-0 ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } ${meta.border} ${meta.bg} ${meta.text} ${className}`}
    >
      <Icon className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
      <span>{label}</span>
    </span>
  );
};
