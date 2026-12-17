import React from 'react';

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`ff-skeleton rounded-xl border border-[#5E503F]/35 ${className}`} />
);

export const KpiRowSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="ff-panel rounded-2xl p-4 space-y-3">
        <SkeletonBlock className="h-3 w-24" />
        <SkeletonBlock className="h-7 w-16" />
        <SkeletonBlock className="h-2.5 w-32" />
      </div>
    ))}
  </div>
);

export const WorkspaceSkeleton: React.FC = () => (
  <div className="space-y-5 py-2" aria-label="Loading workspace module">
    <div className="ff-panel rounded-2xl p-5 space-y-3">
      <SkeletonBlock className="h-3 w-36" />
      <SkeletonBlock className="h-7 w-72 max-w-full" />
      <SkeletonBlock className="h-4 w-96 max-w-full" />
    </div>
    <KpiRowSkeleton count={4} />
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-7 ff-panel rounded-2xl p-5 space-y-3">
        <SkeletonBlock className="h-4 w-48" />
        <SkeletonBlock className="h-56 w-full" />
      </div>
      <div className="lg:col-span-5 ff-panel rounded-2xl p-5 space-y-3">
        <SkeletonBlock className="h-4 w-40" />
        <SkeletonBlock className="h-20 w-full" />
        <SkeletonBlock className="h-20 w-full" />
      </div>
    </div>
  </div>
);
