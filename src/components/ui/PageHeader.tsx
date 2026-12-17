import React from 'react';
import { ArrowLeft } from 'lucide-react';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  onBack?: () => void;
  backLabel?: string;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  eyebrow,
  title,
  description,
  actions,
  onBack,
  backLabel = 'Home',
  className = '',
}) => (
  <div
    className={`flex flex-col lg:flex-row lg:items-end justify-between gap-3.5 pb-4 sm:pb-5 border-b border-[#5E503F]/45 ${className}`}
  >
    <div className="space-y-1.5 max-w-3xl min-w-0">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 -ml-1 rounded-xl text-xs font-medium text-[#A9927D] hover:text-[#F2F4F3] hover:bg-[#181412] transition-colors cursor-pointer ff-press"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLabel}</span>
        </button>
      )}
      {eyebrow && (
        <p className="text-[11px] font-mono-tabular tracking-wider text-[#A9927D] leading-snug">
          {eyebrow}
        </p>
      )}
      <h2 className="font-display text-xl sm:text-[26px] font-bold tracking-tight text-[#F2F4F3] leading-tight">
        {title}
      </h2>
      {description && (
        <p className="text-[13px] sm:text-sm text-[#A9927D] leading-relaxed">{description}</p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">{actions}</div>
    )}
  </div>
);
