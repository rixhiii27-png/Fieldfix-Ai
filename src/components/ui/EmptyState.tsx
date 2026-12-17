import React from 'react';

interface EmptyStateProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  action,
  className = '',
}) => (
  <div
    className={`ff-panel rounded-2xl p-6 sm:p-8 text-center flex flex-col items-center justify-center gap-3 ${className}`}
  >
    <div className="w-11 h-11 rounded-xl border border-[#5E503F]/60 bg-[#181412] flex items-center justify-center text-[#A9927D]">
      <Icon className="w-5 h-5" />
    </div>
    <div className="space-y-1 max-w-md">
      <h3 className="font-display text-sm font-semibold text-[#F2F4F3]">{title}</h3>
      <p className="text-xs text-[#A9927D] leading-relaxed">{description}</p>
    </div>
    {action && <div className="pt-1">{action}</div>}
  </div>
);
