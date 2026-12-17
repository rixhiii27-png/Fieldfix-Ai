import React from 'react';
import { ArrowUpRight } from 'lucide-react';

export interface KpiCardProps {
  label: string;
  value: string | number;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'cyan' | 'emerald' | 'amber' | 'rose' | 'neutral' | 'burgundy' | 'taupe';
  onClick?: () => void;
}

const TONE_MAP: Record<
  NonNullable<KpiCardProps['tone']>,
  { iconText: string; borderHover: string; valueText: string; surfaceTint: string }
> = {
  cyan: {
    iconText: 'text-[#A9927D]',
    borderHover: 'hover:border-[#A9927D]',
    valueText: 'text-[#F2F4F3]',
    surfaceTint: 'bg-[#12100E]',
  },
  taupe: {
    iconText: 'text-[#A9927D]',
    borderHover: 'hover:border-[#A9927D]',
    valueText: 'text-[#F2F4F3]',
    surfaceTint: 'bg-[#12100E]',
  },
  burgundy: {
    iconText: 'text-[#D96B7D]',
    borderHover: 'hover:border-[#7A2334]',
    valueText: 'text-[#F2F4F3]',
    surfaceTint: 'bg-[#49111C]/20',
  },
  emerald: {
    iconText: 'text-[#6B9E78]',
    borderHover: 'hover:border-[#6B9E78]/70',
    valueText: 'text-[#6B9E78]',
    surfaceTint: 'bg-[#12100E]',
  },
  amber: {
    iconText: 'text-[#C68B45]',
    borderHover: 'hover:border-[#C68B45]/70',
    valueText: 'text-[#C68B45]',
    surfaceTint: 'bg-[#12100E]',
  },
  rose: {
    iconText: 'text-[#C84B59]',
    borderHover: 'hover:border-[#C84B59]/75',
    valueText: 'text-[#C84B59]',
    surfaceTint: 'bg-[#49111C]/22',
  },
  neutral: {
    iconText: 'text-[#A9927D]',
    borderHover: 'hover:border-[#A9927D]',
    valueText: 'text-[#F2F4F3]',
    surfaceTint: 'bg-[#12100E]',
  },
};

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'taupe',
  onClick,
}) => {
  const style = TONE_MAP[tone] || TONE_MAP.taupe;
  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left w-full ${style.surfaceTint} border border-[#5E503F]/50 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2.5 transition-all duration-150 ${
        onClick
          ? `cursor-pointer ff-press ${style.borderHover} hover:bg-[#181412]`
          : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2 w-full">
        <span className="text-[12px] font-medium tracking-tight text-[#A9927D] truncate">
          {label}
        </span>
        <div className="w-8 h-8 rounded-xl border border-[#5E503F]/50 bg-[#0A0908] flex items-center justify-center shrink-0">
          <Icon className={`w-4 h-4 ${style.iconText}`} />
        </div>
      </div>
      <div className="flex items-baseline justify-between gap-2 w-full">
        <span className={`font-display font-bold text-2xl sm:text-[28px] leading-none tabular-nums ${style.valueText}`}>
          {value}
        </span>
        {onClick && <ArrowUpRight className="w-3.5 h-3.5 text-[#8A7A68] shrink-0" />}
      </div>
      <p className="text-[11px] text-[#8A7A68] leading-snug line-clamp-2">{detail}</p>
    </Wrapper>
  );
};
