import React from 'react';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  eyebrow,
  title,
  description,
  actions,
  className = '',
}) => (
  <div
    className={`flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#5E503F]/45 ${className}`}
  >
    <div className="space-y-1.5 max-w-3xl">
      {eyebrow && (
        <p className="text-[11px] font-mono-tabular tracking-wider text-[#A9927D]">
          {eyebrow}
        </p>
      )}
      <h2 className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-[#F2F4F3]">
        {title}
      </h2>
      {description && (
        <p className="text-sm text-[#A9927D] leading-relaxed">{description}</p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
    )}
  </div>
);
